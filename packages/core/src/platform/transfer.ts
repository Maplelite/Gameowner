import { createHash } from 'node:crypto';
import { setImmediate as pause } from 'node:timers/promises';
import type {
  GameData,
  GameImportReport,
  GameTransfer,
  Transaction,
  TransferIssue,
} from '@mmorpg/sdk';
import type { CoreContent } from '../content/registry.js';
import type { CorePersistence } from '../db/persistence.js';
import type { CoreLogger } from '../logger.js';
import type { CoreAssets } from './assets.js';
import type { CoreConfigAdmin } from './config-admin.js';
import { isPlainObject, stable } from './config-values.js';
import type { CoreAudit, CoreSettings } from './services.js';
import type { CoreStrings } from './strings.js';

type Row = Record<string, unknown>;

const HASH = /^[0-9a-f]{64}$/;
const LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
/** As the Text panel takes them. */
const MAX_KEY = 200;
const MAX_TEXT = 4000;
/** Files content names that are nowhere: the report lists this many. */
const MAX_MISSING_LISTED = 20;
/** A large game is checked in steps of about this much work, so ticks and players go on. */
const STEP_BYTES = 4 * 1_048_576;
const STEP_ROWS = 2_000;

/** A stable text form of a content value (sorted keys, bytes as base64), to tell rows apart. */
export function canonicalValue(v: unknown): string {
  if (v instanceof Uint8Array) {
    return JSON.stringify(
      `bytes:${Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64')}`,
    );
  }
  if (v instanceof Date) return JSON.stringify(v.toISOString());
  if (Array.isArray(v)) return `[${v.map(canonicalValue).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const o = v as Row;
    const keys = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalValue(o[k])}`).join(',')}}`;
  }
  return v === undefined ? 'null' : JSON.stringify(v);
}

/** Every 64-hex string in a value: the files content names by hash. */
function hashesIn(v: unknown, out: Set<string>): void {
  if (typeof v === 'string') {
    if (HASH.test(v)) out.add(v);
  } else if (Array.isArray(v)) {
    for (const x of v) hashesIn(x, out);
  } else if (v !== null && typeof v === 'object' && !(v instanceof Uint8Array)) {
    for (const x of Object.values(v)) hashesIn(x, out);
  }
}

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

/** The settings of a module were saved while an import was being written. */
class SettingsMoved extends Error {
  constructor(readonly moduleId: string) {
    super(`the settings of ${moduleId} changed during the import`);
  }
}

interface Plan {
  report: GameImportReport;
  content: { id: string; rows: Row[] }[];
  assets: { hash: string; mime: string; data: Uint8Array }[];
  strings: Record<string, Record<string, string>>;
  settings: { moduleId: string; stored: Row; revision: number; changed: string[] }[];
}

/**
 * A whole game between servers (B4.8b, `ctx.transfer` of `configAdmin` modules): its
 * active content, files, translations and the module settings that belong to the game.
 * Never player data, secrets or the server's own config. An import is checked as a whole
 * first (every row against its schema and the running schema version, every check publish
 * runs, every file against its hash, every setting as a save is); then it is written in
 * one transaction under the publish lock, or not at all, and the new version is put into
 * effect as a publish's is.
 */
export class CoreTransfer implements GameTransfer {
  constructor(
    private readonly deps: {
      content: CoreContent;
      assets: CoreAssets;
      strings: CoreStrings;
      settings: CoreSettings;
      configAdmin: CoreConfigAdmin;
      audit: CoreAudit;
      db: CorePersistence;
      log: CoreLogger;
    },
  ) {}

  async read(options: { files?: Iterable<string> } = {}): Promise<GameData> {
    const { content, configAdmin, strings, assets } = this.deps;
    // Every module's, even with nothing saved: in a file that means "all defaults".
    const settings: GameData['settings'] = {};
    for (const id of configAdmin.moduleGroups()) {
      const travelling = await configAdmin.travelling(id);
      if (travelling) settings[id] = travelling;
    }
    const rows = content.exportRows();
    // The files the game uses: those its content names and those asked for. A file no
    // longer named (an import replaced the content that named it) stays out of the game.
    const wanted = new Set(options.files ?? []);
    for (const c of rows) for (const row of c.rows) hashesIn(row, wanted);
    return {
      content: rows,
      strings: strings.allTranslations(),
      settings,
      assets: (await assets.list()).filter((a) => wanted.has(a.hash)),
    };
  }

  async check(game: GameData): Promise<GameImportReport> {
    return (await this.plan(game)).report;
  }

  async apply(
    game: GameData,
    options: { by: string; note?: string; within?: (tx: Transaction) => Promise<void> },
  ): Promise<GameImportReport> {
    const { content, db, assets, strings, settings, audit, log } = this.deps;
    return content.withPublishLock(async () => {
      // Checked again under the lock: the drafts and settings may have moved since.
      const plan = await this.plan(game);
      if (!plan.report.ok) return plan.report;
      const previous = content.activeVersion;
      let versionId: number;
      try {
        versionId = await db.transaction(async (tx) => {
          await assets.putIn(tx, plan.assets);
          const id = await content.writeImport(
            tx,
            plan.content,
            options.by,
            options.note ?? 'game imported',
          );
          await strings.replaceIn(tx, plan.strings);
          for (const s of plan.settings) {
            const written = await settings.write(s.moduleId, s.stored, s.revision, tx);
            if (!written) throw new SettingsMoved(s.moduleId);
          }
          await options.within?.(tx);
          const r = plan.report;
          await audit.writeIn(tx, {
            actor: options.by,
            action: 'game.imported',
            target: `content-version:${id}`,
            data: {
              content: r.content,
              kept: r.kept,
              unpublished: r.unpublished,
              assets: r.assets,
              strings: r.strings,
              settings: r.settings.map((s) => ({ module: s.module, changed: s.changed })),
            },
          });
          return id;
        });
      } catch (err) {
        if (!(err instanceof SettingsMoved)) throw err;
        return {
          ...plan.report,
          ok: false,
          issues: [
            ...plan.report.issues,
            {
              severity: 'error',
              module: err.moduleId,
              message: `the settings of ${err.moduleId} were saved while the game was imported: nothing was imported. Try again.`,
            },
          ],
        };
      }
      await content.activateVersion(versionId, previous);
      await strings.load();
      for (const s of plan.settings) await settings.changed(s.moduleId, s.changed);
      log.info('game imported', { versionId, by: options.by });
      return { ...plan.report, applied: true, versionId };
    });
  }

  private async plan(game: GameData): Promise<Plan> {
    const { content, assets, strings, configAdmin } = this.deps;
    const issues: TransferIssue[] = [];
    const error = (message: string, about: Omit<TransferIssue, 'severity' | 'message'> = {}) =>
      issues.push({ severity: 'error', message, ...about });
    const warn = (message: string, about: Omit<TransferIssue, 'severity' | 'message'> = {}) =>
      issues.push({ severity: 'warning', message, ...about });

    // ---- content: every row against its schema, at the schema version it was written in.
    const plans: { id: string; rows: Row[] }[] = [];
    const seen = new Set<string>();
    for (const item of Array.isArray(game.content) ? game.content : []) {
      if (!isPlainObject(item) || typeof item.type !== 'string' || !Array.isArray(item.rows)) {
        error('a content entry of the file cannot be read');
        continue;
      }
      const contentType = item.type;
      if (seen.has(contentType)) {
        error('this content type is in the file twice', { contentType });
        continue;
      }
      seen.add(contentType);
      const registered = content.typeOf(contentType);
      if (!registered) {
        error(
          `the file has ${contentType} content, but no module here registers it: enable ${String(item.module)} in modules.json first`,
          { contentType, module: String(item.module) },
        );
        continue;
      }
      const { def, owner } = registered;
      const from = item.schemaVersion;
      if (!Number.isInteger(from) || from < 1) {
        error('the file does not say which schema version its rows are in', { contentType });
        continue;
      }
      if (from > def.schemaVersion) {
        error(
          `${contentType} content uses schema version ${from}, newer than module ${owner} supports here (${def.schemaVersion}): update the engine on this server first`,
          { contentType, module: owner },
        );
        continue;
      }
      const rows: Row[] = [];
      const keys = new Set<string>();
      let n = 0;
      for (const raw of item.rows as unknown[]) {
        if (++n % STEP_ROWS === 0) await pause();
        if (!isPlainObject(raw)) {
          error('a row of the file cannot be read', { contentType });
          continue;
        }
        const key = String(raw[def.key]);
        let upgraded: Row;
        try {
          upgraded = content.upgradeRow(contentType, raw, from);
        } catch (err) {
          error(`the row does not upgrade: ${(err as Error).message}`, { contentType, key });
          continue;
        }
        const parsed = def.schema.safeParse(upgraded);
        if (!parsed.success) {
          for (const i of parsed.error.issues.slice(0, 3)) {
            error(`${i.path.join('.')}: ${i.message}`, { contentType, key });
          }
          continue;
        }
        const k = String((parsed.data as Row)[def.key]);
        if (keys.has(k)) {
          error('this key is in the file twice', { contentType, key: k });
          continue;
        }
        keys.add(k);
        rows.push(parsed.data as Row);
      }
      plans.push({ id: contentType, rows });
    }
    const kept = content
      .listTypes()
      .map((t) => t.id)
      .filter((id) => !seen.has(id))
      .sort();
    for (const id of kept) {
      warn(
        'this server has this content type and the file does not: what players have of it stays, and its drafts stay unpublished',
        { contentType: id },
      );
    }
    // What changes, against the drafts here; drafts not published yet are replaced.
    const counts: GameImportReport['content'] = [];
    let unpublished = 0;
    for (const p of plans) {
      const { def } = content.typeOf(p.id)!;
      const canon = (row: Row) => {
        const parsed = def.schema.safeParse(row);
        return canonicalValue(parsed.success ? parsed.data : row);
      };
      const drafts = new Map(
        (await content.draftRows(p.id)).map((d) => [String(d.row[def.key]), canon(d.row)]),
      );
      const live = new Map(
        [...content.activeRows(p.id)].map(([k, row]) => [k, canonicalValue(row)] as const),
      );
      for (const k of new Set([...drafts.keys(), ...live.keys()])) {
        if (drafts.get(k) !== live.get(k)) unpublished++;
      }
      const c = { type: p.id, added: 0, changed: 0, removed: 0, same: 0 };
      const inFile = new Set<string>();
      let n = 0;
      for (const row of p.rows) {
        if (++n % STEP_ROWS === 0) await pause();
        const k = String(row[def.key]);
        inFile.add(k);
        const was = drafts.get(k);
        if (was === undefined) c.added++;
        else if (was === canonicalValue(row)) c.same++;
        else c.changed++;
      }
      for (const k of drafts.keys()) if (!inFile.has(k)) c.removed++;
      counts.push(c);
    }
    if (unpublished > 0) {
      warn(`${unpublished} draft rows here are not published yet: the file's rows replace them`);
    }

    // ---- files, by hash: damaged ones are refused, ones kept here already are not stored again.
    const here = new Set((await assets.list()).map((a) => a.hash));
    const inFile = new Set<string>();
    const fresh: Plan['assets'] = [];
    let present = 0;
    let hashed = 0;
    for (const a of Array.isArray(game.assets) ? game.assets : []) {
      if (hashed > STEP_BYTES) {
        hashed = 0;
        await pause();
      }
      if (!isPlainObject(a) || typeof a.hash !== 'string' || !HASH.test(a.hash)) {
        error('a file in the game file has no valid hash');
        continue;
      }
      if (typeof a.mime !== 'string' || a.mime === '' || !(a.data instanceof Uint8Array)) {
        error(`file ${a.hash} has no type or no bytes`);
        continue;
      }
      hashed += a.data.length;
      if (sha256(a.data) !== a.hash || a.size !== a.data.length) {
        error(`file ${a.hash} is damaged: its bytes do not match its hash`);
        continue;
      }
      if (inFile.has(a.hash)) continue;
      inFile.add(a.hash);
      if (here.has(a.hash)) present++;
      else fresh.push({ hash: a.hash, mime: a.mime, data: a.data });
    }
    const named = new Set<string>();
    for (const p of plans) for (const row of p.rows) hashesIn(row, named);
    // Players would get nothing for these (a tileset with no image): refused.
    const missing = [...named].filter((h) => !inFile.has(h) && !here.has(h)).sort();
    for (const h of missing.slice(0, MAX_MISSING_LISTED)) {
      error(`content names the file ${h}, which is neither in the game file nor on this server`);
    }
    if (missing.length > MAX_MISSING_LISTED) {
      error(`and ${missing.length - MAX_MISSING_LISTED} more files content names are missing`);
    }

    // ---- translations: the file's rows replace this server's.
    const nextStrings: Record<string, Record<string, string>> = {};
    const stringCounts = { added: 0, changed: 0, removed: 0 };
    const current = strings.allTranslations();
    for (const [locale, rows] of Object.entries(isPlainObject(game.strings) ? game.strings : {})) {
      if (!LOCALE.test(locale) || !isPlainObject(rows)) {
        error(`the translations for "${locale}" cannot be read`);
        continue;
      }
      const out: Record<string, string> = {};
      for (const [key, text] of Object.entries(rows)) {
        if (
          key === '' ||
          key.length > MAX_KEY ||
          typeof text !== 'string' ||
          text.length > MAX_TEXT
        ) {
          error(`the ${locale} text of "${key.slice(0, MAX_KEY)}" cannot be read`);
          continue;
        }
        out[key] = text;
        const was = current[locale]?.[key];
        if (was === undefined) stringCounts.added++;
        else if (was !== text) stringCounts.changed++;
      }
      nextStrings[locale] = out;
    }
    for (const [locale, rows] of Object.entries(current)) {
      for (const key of Object.keys(rows))
        if (nextStrings[locale]?.[key] === undefined) stringCounts.removed++;
    }

    // Every check publish runs, over the content as the import would leave it: the file's
    // rows, what players have of the types it does not carry, and the file's translations.
    if (!issues.some((i) => i.severity === 'error')) {
      const replace = new Map<string, Row[]>(plans.map((p) => [p.id, p.rows]));
      for (const id of kept) replace.set(id, [...content.activeRows(id).values()]);
      const found = await content.validate({ replace, translations: nextStrings });
      for (const i of found) {
        issues.push({
          severity: i.severity,
          message: i.message,
          ...(i.contentType && { contentType: i.contentType }),
          ...(i.key !== undefined && { key: i.key }),
        });
      }
    }

    // ---- settings: each module's as a save would check them; this server's own fields stay.
    const groups = new Set(configAdmin.moduleGroups());
    const settingsReport: GameImportReport['settings'] = [];
    const writes: Plan['settings'] = [];
    for (const [module, saved] of Object.entries(
      isPlainObject(game.settings) ? game.settings : {},
    )) {
      if (!groups.has(module)) {
        warn(`the settings of ${module} are left out: that module does not run here`, { module });
        continue;
      }
      if (!isPlainObject(saved)) {
        error(`the settings of ${module} cannot be read`, { module });
        continue;
      }
      const p = (await configAdmin.planImport(module, saved))!;
      for (const i of p.issues) {
        error(`${i.path ? `${i.path}: ` : ''}${i.message}`, { module });
      }
      settingsReport.push({ module, changed: p.changed, kept: p.kept });
      if (stable(p.current) !== stable(p.stored)) {
        writes.push({
          moduleId: p.moduleId,
          stored: p.stored,
          revision: p.revision,
          changed: p.changed,
        });
      }
    }

    return {
      report: {
        ok: !issues.some((i) => i.severity === 'error'),
        applied: false,
        issues,
        content: counts,
        kept,
        unpublished,
        assets: { added: fresh.length, present },
        strings: stringCounts,
        settings: settingsReport,
      },
      content: plans,
      assets: fresh,
      strings: nextStrings,
      settings: writes,
    };
  }
}

/** What a module without `configAdmin` in its manifest gets as `ctx.transfer`: all refused. */
export function refusedTransfer(moduleId: string): GameTransfer {
  const refuse = () =>
    Promise.reject(
      new Error(`${moduleId} cannot move the game: its manifest does not say configAdmin`),
    );
  return { read: refuse, check: refuse, apply: refuse };
}
