import {
  defineModule,
  standardEvents,
  z,
  type HttpReply,
  type HttpRequest,
  type ModuleContext,
} from '@mmorpg/sdk';
import { AssetLibrary, MAX_ASSET_BYTES } from './assets.js';
import { Bulk } from './bulk.js';
import { registerConfigRoutes, sameOrigin, SETTINGS } from './config.js';
import { Formulas } from './formulas.js';
import { migrations, TABLES } from './migrations.js';
import { describeSchema } from './schema.js';
import { settingsInfo, settingsSchema, type EditorSettings } from './settings.js';
import { GameSaver } from './gamesave.js';
import { Sheets } from './sheets.js';
import { EditorStrings } from './strings.js';
import { EditorFailure, EditorService, editorOf, type Editor } from './service.js';
import { defineTemplateContexts, templateSchema, Templates } from './templates.js';
import { GameFiles, PART_BYTES } from './transfer.js';
import { Usage } from './usage.js';
import { registerWebAppRoutes } from './web-app-routes.js';

export { EditorFailure, EditorService, toJson } from './service.js';
export type { Editor, RowChange } from './service.js';
export type { Lease } from './leases.js';
export { describeSchema, type FieldSpec } from './schema.js';
export { Formulas, type FormulaReport, type FormulaTest } from './formulas.js';
export { AssetLibrary, pngSize, sniff, type LibraryAsset } from './assets.js';
export { settingsSchema as editorSettingsSchema } from './settings.js';
export { EditorStrings, type MissingByLocale, type StringRow } from './strings.js';
export { SETTINGS, sameOrigin, type ConfigGroupView } from './config.js';
export { Bulk, type BulkReport, type Candidate, type RowReport, type RowStatus } from './bulk.js';
export { CsvError, readCsv, writeCsv } from './csv.js';
export { cellOf, sheetColumns, valueOf, READ_KEY, REVISION, SCHEMA, type Column } from './sheet.js';
export { Sheets, type SheetView } from './sheets.js';
export {
  TEMPLATE_CONTEXT,
  TEMPLATE_FLAG_CONTEXT,
  templateSchema,
  Templates,
  type StoredTemplate,
  type TemplateDefinition,
  type TemplateText,
} from './templates.js';
export { Usage, type Use } from './usage.js';
export {
  GAME_FILES_FORMAT,
  buildTree,
  readTree,
  jsonFile,
  rowFileName,
  stable,
  TYPE_FILE,
  type TreeFile,
  type TreeInfo,
} from './gamefiles.js';
export { GameSaver, type SaveResult, type SaveStatus, type LastSave } from './gamesave.js';
export { saveToGitHub, blobSha, GitHubError, type SaveOutcome } from './github.js';
export { makeZip } from './zip.js';
export {
  GAME_FILE_FORMAT,
  GameFileError,
  GameFiles,
  PART_BYTES,
  type GameFile,
  type GameFileHeader,
  type LibraryEntry,
  type TransferReport,
} from './transfer.js';

export {
  buildManifest,
  defaultIconBytes,
  iconProblem,
  MASKABLE_SCALE,
  MIN_ICON_SIDE,
  renderIcon,
  readPicture,
  scalePicture,
  shortNameOf,
  type AppSettings,
  type Manifest,
} from './web-app.js';

export type EditorApi = EditorService;

const services = new WeakMap<ModuleContext, EditorService>();
const serviceOf = (ctx: ModuleContext): EditorService => {
  let s = services.get(ctx);
  if (!s) services.set(ctx, (s = new EditorService(ctx)));
  return s;
};

/** Settings as last read; the publish check runs synchronously, so it reads these. */
const settingsCache = new WeakMap<ModuleContext, EditorSettings>();
const settingsOf = (ctx: ModuleContext) => settingsCache.get(ctx) ?? settingsSchema.parse({});
const reloadSettings = async (ctx: ModuleContext) => {
  const settings = await ctx.settings.get(settingsSchema);
  settingsCache.set(ctx, settings);
  // The languages players may pick in the game's settings (B2.19c).
  ctx.strings.setPlayerLocales(settings.playerLocales);
};

/**
 * A trusted device (accounts, B3.1e) passed two-step without a code: when the setting
 * `codeOnPublish` is on, what changes the live game (a publish, a rollback, a game file
 * import, a save of the settings that loosen the code rules) asks for one first. The
 * editor shows its two-step prompt, then retries.
 */
async function codeNeeded(ctx: ModuleContext, req: HttpRequest): Promise<void> {
  await reloadSettings(ctx);
  if (settingsOf(ctx).codeOnPublish && req.session?.trusted === true) {
    throw new EditorFailure(403, 'code_required');
  }
}

/** Routes answer refusals as `{ error, ...details }` with the failure's status. */
function handle(
  fn: (req: HttpRequest, editor: Editor) => Promise<unknown>,
): (req: HttpRequest) => Promise<HttpReply> {
  return async (req) => {
    try {
      return { status: 200, body: await fn(req, editorOf(req.session!)) };
    } catch (err) {
      if (err instanceof EditorFailure) {
        return { status: err.status, body: { error: err.code, ...err.body } };
      }
      throw err;
    }
  };
}

function body<S extends z.ZodTypeAny>(schema: S, req: HttpRequest): z.output<S> {
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) throw new EditorFailure(400, 'bad_request');
  return parsed.data;
}

const VIEW = 'editor.view';
const EDIT = 'editor.edit';
const PUBLISH = 'editor.publish';
/** Play from here (B4.8b): the route is sessions'; the editor only shows the button. */
const PLAY = 'editor.play';
/** Moving a whole game between servers as a file (B4.8b): admin's only by default. */
export const TRANSFER = 'game.transfer';

/** The largest spreadsheet a request may carry (B4.2b), in bytes of the file. */
const MAX_SHEET_BYTES = 8 * 1024 * 1024;
/**
 * The request carries the file as JSON text, where each quote and line break takes two
 * bytes: a file of quoted cells can come close to twice its size.
 */
const SHEET_BODY_LIMIT = 2 * MAX_SHEET_BYTES + 65_536;

export default defineModule<EditorApi>({
  manifest: {
    id: 'editor',
    version: '0.1.0',
    layer: 'meta',
    // The app names and colours follow the game's name and the UI theme when they are loaded.
    optional: { accounts: '^0.1.0', themes: '^0.1.0' },
    tables: TABLES,
    // The settings screen edits all configuration through ctx.config (B4.2c).
    configAdmin: true,
  },

  register(ctx) {
    const editor = serviceOf(ctx);
    const strings = new EditorStrings(ctx, () => settingsOf(ctx));
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema, settingsInfo);
    ctx.content.addValidator('editor.strings', (v) => strings.check(v));
    defineTemplateContexts(ctx);
    const route = (
      method: 'GET' | 'PUT' | 'POST' | 'DELETE',
      path: string,
      permission: string,
      fn: (req: HttpRequest, who: Editor) => Promise<unknown>,
      bodyLimit?: number,
    ) =>
      ctx.http.route({
        method,
        path,
        access: 'signed-in',
        permission,
        // A change through the editor shows in the next publish diff at once.
        handler: handle(
          method === 'GET'
            ? fn
            : async (req, who) => {
                try {
                  return await fn(req, who);
                } finally {
                  editor.forgetDiff();
                }
              },
        ),
        ...(bodyLimit && { bodyLimit }),
      });

    // What the signed-in person may open, so the web app shows only their tabs.
    ctx.http.route({
      method: 'GET',
      path: '/access',
      access: 'signed-in',
      rateLimit: { perSecond: 5, burst: 30 },
      handler: (req) => {
        const roles = req.session!.roles;
        const can = (p: string) => ctx.permissions.can(roles, p);
        return {
          status: 200,
          body: {
            view: can(VIEW),
            edit: can(EDIT),
            publish: can(PUBLISH),
            settings: can(SETTINGS),
            play: can(PLAY),
            transfer: can(TRANSFER),
            // Painter is open to whoever can edit, where this server serves it (W0x).
            painter: ctx.painter && can(EDIT),
            mfa: req.session!.mfa === true,
            // A test or a live server (B4.8b): the editor says which at the top.
            role: ctx.serverRole,
            // The game is at /play when the website is at the front of the address (W0w).
            playUrl: ctx.website
              ? `${settingsOf(ctx).playUrl.replace(/\/+$/, '')}/play`
              : settingsOf(ctx).playUrl,
          },
        };
      },
    });

    // The manifests and icons that let a phone install the game and the editor (B9.3).
    registerWebAppRoutes(ctx);

    // The settings screen (B4.2c): all configuration, staff with two-step sign-in only.
    registerConfigRoutes(ctx, (req) => codeNeeded(ctx, req));

    // Content types and rows (forms are generated from the schemas, B4.2).
    route('GET', '/types', VIEW, async () => ({
      types: editor.types().map((t) => ({
        id: t.id,
        module: t.module,
        key: t.key,
        schemaVersion: t.schemaVersion,
        leased: Boolean(t.def.lease),
      })),
    }));
    // A type's schema as form fields, so its editor needs no hand-written UI.
    route('GET', '/types/:type/schema', VIEW, async (req) => {
      const info = editor.type(req.params.type!);
      return {
        id: info.id,
        key: info.key,
        leased: Boolean(info.def.lease),
        schema: describeSchema(info.def.schema),
      };
    });
    route('GET', '/content/:type', VIEW, (req) => {
      const where = Object.fromEntries(
        Object.entries(req.query).filter((e): e is [string, string] => typeof e[1] === 'string'),
      );
      return editor.rows(req.params.type!, where);
    });
    route('POST', '/content/:type/batch', EDIT, (req, who) =>
      editor.saveMany(
        who,
        req.params.type!,
        body(
          z.object({
            rows: z
              .array(z.object({ row: z.unknown(), revision: z.number().int().nonnegative() }))
              .max(5000),
          }),
          req,
        ).rows,
      ),
    );
    route('GET', '/content/:type/:key', VIEW, (req) =>
      editor.row(req.params.type!, req.params.key!),
    );
    route('PUT', '/content/:type/:key', EDIT, (req, who) =>
      editor.save(
        who,
        req.params.type!,
        req.params.key!,
        body(z.object({ row: z.unknown(), revision: z.number().int().nonnegative() }), req),
      ),
    );
    route('DELETE', '/content/:type/:key', EDIT, async (req, who) => {
      const revision = Number(req.query.revision);
      if (!Number.isInteger(revision) || revision < 1) throw new EditorFailure(400, 'bad_request');
      await editor.remove(who, req.params.type!, req.params.key!, revision);
      return { ok: true };
    });

    // Bulk editing (B4.2b): any type as a spreadsheet, CSV files, templates that make a
    // family of rows, and where each row is used. Every row is checked before any is saved;
    // then all save in one transaction, or none do.
    const bulk = new Bulk(ctx, editor.leases);
    const sheets = new Sheets(ctx, editor);
    const maxRows = () => settingsOf(ctx).bulkMaxRows;
    const templates = new Templates(ctx, editor, bulk, maxRows);
    const usage = new Usage(ctx, editor);
    route('GET', '/sheets/:type', VIEW, (req) => sheets.view(req.params.type!));
    ctx.http.route({
      method: 'GET',
      path: '/sheets/:type/csv',
      access: 'signed-in',
      permission: VIEW,
      handler: async (req) => {
        try {
          const type = req.params.type!;
          return {
            status: 200,
            body: await sheets.csv(type),
            headers: {
              'content-type': 'text/csv; charset=utf-8',
              'content-disposition': `attachment; filename="${type.replace(/[^\w.-]/g, '_')}.csv"`,
              'cache-control': 'no-store',
            },
          };
        } catch (err) {
          if (!(err instanceof EditorFailure)) throw err;
          return { status: err.status, body: { error: err.code, ...err.body } };
        }
      },
    });
    const sheetBody = z.object({
      /** A CSV file's text (or a paste from a spreadsheet: tabs between cells). */
      csv: z.string().optional(),
      /** Or the grid's cells: a header and rows. */
      header: z.array(z.string().max(500)).max(1000).optional(),
      rows: z
        .array(
          z.object({
            line: z.number().int().positive(),
            cells: z.array(z.string().max(100_000)).max(1000),
          }),
        )
        .optional(),
      /** The file's name, for the audit log. */
      name: z.string().max(200).optional(),
    });
    const sheetInput = async (req: HttpRequest) => {
      await reloadSettings(ctx);
      const b = body(sheetBody, req);
      const type = req.params.type!;
      // An unknown type, or one with no sheet, answers so whatever the file holds.
      sheets.columns(editor.type(type));
      if (b.csv !== undefined) {
        if (Buffer.byteLength(b.csv, 'utf8') > MAX_SHEET_BYTES) {
          throw new EditorFailure(413, 'too_large', { maxBytes: MAX_SHEET_BYTES });
        }
        const { input, errors } = sheets.parse(b.csv, maxRows());
        return {
          b,
          ...(input ? await sheets.candidates(type, input) : { candidates: [], errors }),
        };
      }
      if (!b.header || !b.rows) throw new EditorFailure(400, 'bad_request');
      if (b.rows.length > maxRows()) {
        throw new EditorFailure(400, 'too_many_rows', { max: maxRows() });
      }
      return {
        b,
        ...(await sheets.candidates(type, { header: b.header, rows: b.rows, guarded: false })),
      };
    };
    route(
      'POST',
      '/sheets/:type/check',
      VIEW,
      async (req, who) => {
        const { candidates, errors } = await sheetInput(req);
        return (await bulk.check(who, candidates, errors)).report;
      },
      SHEET_BODY_LIMIT,
    );
    route(
      'POST',
      '/sheets/:type/import',
      EDIT,
      async (req, who) => {
        const { b, candidates, errors } = await sheetInput(req);
        return bulk.commit(who, candidates, errors, {
          action: 'import',
          target: req.params.type!,
          data: { file: b.name ?? null, rows: candidates.length },
        });
      },
      SHEET_BODY_LIMIT,
    );

    const templateName = (req: HttpRequest) => {
      const name = req.params.name!;
      if (name.trim() === '' || name.length > 100) throw new EditorFailure(400, 'bad_request');
      return name;
    };
    route('GET', '/templates', VIEW, async () => ({ templates: await templates.list() }));
    route('PUT', '/templates/:name', EDIT, async (req) => ({
      template: await templates.save(
        templateName(req),
        body(z.object({ definition: templateSchema }), req).definition,
      ),
    }));
    route('DELETE', '/templates/:name', EDIT, async (req) => ({
      removed: await templates.remove(templateName(req)),
    }));
    route('POST', '/templates/preview', VIEW, async (req, who) => {
      await reloadSettings(ctx);
      return templates.preview(who, body(z.object({ definition: templateSchema }), req).definition);
    });
    route('POST', '/templates/run', EDIT, async (req, who) => {
      await reloadSettings(ctx);
      const b = body(
        z.object({
          definition: templateSchema,
          /** The revision of each row the preview showed (`<type>/<key>`); new rows have none. */
          expect: z.record(z.string(), z.number().int().nonnegative()).prefault({}),
        }),
        req,
      );
      return templates.run(who, b.definition, b.expect);
    });

    route('GET', '/usage/:type', VIEW, async (req) => ({
      counts: await usage.counts(req.params.type!),
    }));
    route('GET', '/usage/:type/:key', VIEW, (req) => usage.of(req.params.type!, req.params.key!));

    // The formula field: names to complete, and a check with error positions, the
    // dependencies and a test run.
    const formulas = new Formulas(ctx);
    route('GET', '/formulas/:context', VIEW, (req) => formulas.context(req.params.context!));
    route('POST', '/formulas/check', VIEW, async (req) => {
      const value = z.union([z.number(), z.boolean()]);
      const b = body(
        z.object({
          context: z.string(),
          source: z.string().max(10_000),
          test: z
            .object({
              variables: z.record(z.string(), value).optional(),
              keys: z.record(z.string(), z.record(z.string(), z.number())).optional(),
              results: z.record(z.string(), value).optional(),
            })
            .optional(),
        }),
        req,
      );
      return formulas.check(b.context, b.source, b.test);
    });

    // The asset library: uploads by content hash, with names and tags.
    const library = new AssetLibrary(ctx);
    ctx.http.route({
      method: 'POST',
      path: '/assets',
      access: 'signed-in',
      permission: EDIT,
      // Base64 grows files by a third.
      bodyLimit: Math.ceil((MAX_ASSET_BYTES * 4) / 3) + 65_536,
      handler: handle(async (req, who) => {
        const b = body(
          z.object({
            name: z.string().min(1).max(200),
            tags: z.array(z.string().min(1).max(40)).max(20).default([]),
            data: z.string().min(1),
          }),
          req,
        );
        return {
          asset: await library.upload(who, {
            name: b.name,
            tags: b.tags,
            data: new Uint8Array(Buffer.from(b.data, 'base64')),
          }),
        };
      }),
    });
    route('GET', '/assets', VIEW, async (req) => {
      const q = (name: string) =>
        typeof req.query[name] === 'string' ? (req.query[name] as string) : undefined;
      return { assets: await library.list({ kind: q('kind'), tag: q('tag'), q: q('q') }) };
    });
    route('PUT', '/assets/:hash', EDIT, async (req) => ({
      asset: await library.update(
        req.params.hash!,
        body(
          z.object({
            name: z.string().min(1).max(200).optional(),
            tags: z.array(z.string().min(1).max(40)).max(20).optional(),
          }),
          req,
        ),
      ),
    }));
    route('DELETE', '/assets/:hash', EDIT, async (req) => {
      await library.remove(req.params.hash!);
      return { ok: true };
    });

    registerTransferRoutes(ctx);

    // A purged account (B3.2b): its leases and its name on assets go. The kernel's audit
    // anonymize takes its email from content versions and edits. accounts waits for this.
    ctx.events.on(standardEvents.accountPurged, async ({ accountId }) => {
      await editor.leases.forget(accountId);
      await library.forget(accountId);
    });

    // Map leases: take or renew while a map is open, release on close.
    route('GET', '/leases', VIEW, async () => ({ leases: await editor.leases.list() }));
    route('POST', '/leases', EDIT, async (req, who) => {
      const { resource } = body(z.object({ resource: z.string().min(1).max(200) }), req);
      const result = await editor.leases.acquire(resource, who, await editor.leaseSeconds());
      if (!result.ok) throw new EditorFailure(423, 'leased', { lease: result.lease });
      return { lease: result.lease };
    });
    route('DELETE', '/leases/:resource', EDIT, async (req, who) => ({
      released: await editor.leases.release(req.params.resource!, who.id),
    }));

    // The Text panel (design 2.26.6): every string with its text per locale, and what is
    // missing in each locale.
    const LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
    const localeOf = (v: unknown) => {
      if (typeof v !== 'string' || !LOCALE.test(v)) throw new EditorFailure(400, 'bad_locale');
      return v;
    };
    route('GET', '/strings', VIEW, async (req) => {
      await reloadSettings(ctx);
      const locale = localeOf(req.query.locale ?? ctx.strings.defaultLocale);
      return {
        defaultLocale: ctx.strings.defaultLocale,
        locales: strings.locales(),
        locale,
        rows: await strings.table(locale),
      };
    });
    route('GET', '/strings/missing', VIEW, async () => {
      await reloadSettings(ctx);
      return { locales: await strings.missing() };
    });
    route('PUT', '/strings/:locale/:key', EDIT, async (req, who) => {
      const locale = localeOf(req.params.locale);
      const key = req.params.key!;
      const { text } = body(z.object({ text: z.string().max(4000) }), req);
      // An empty text removes the locale's row, so the key falls back again.
      if (text === '') await ctx.strings.removeTranslation(key, locale);
      else await ctx.strings.setTranslation(key, locale, text);
      ctx.log.info('translation saved', { key, locale, editor: who.name });
      return { key, locale, text: text === '' ? null : text };
    });

    // Validation runner, diff, publish and rollback (the publish panel).
    route('POST', '/validate', VIEW, async () => {
      await reloadSettings(ctx);
      const issues = await editor.validate();
      return { ok: !issues.some((i) => i.severity === 'error'), issues };
    });
    route('GET', '/diff', VIEW, async () => ({ changes: await editor.diff() }));
    const codeForPublish = (req: HttpRequest) => codeNeeded(ctx, req);
    route('POST', '/publish', PUBLISH, async (req, who) => {
      await codeForPublish(req);
      const { note, announce } = body(
        z.object({
          note: z.string().max(500).default(''),
          announce: z.string().max(500).default(''),
        }),
        req,
      );
      await reloadSettings(ctx);
      const result = await editor.publish(who, note);
      if (!result.ok) throw new EditorFailure(422, 'invalid_content', { issues: result.issues });
      // An optional line for the players online, through the chat announcement when the game has it.
      if (announce.trim()) {
        await ctx.commands
          .execute('chat.announce', { text: announce.trim() }, { kind: 'console', roles: [] })
          .catch(() => undefined);
      }
      return result;
    });
    route('POST', '/rollback', PUBLISH, async (req, who) => {
      await codeForPublish(req);
      const { versionId } = body(z.object({ versionId: z.number().int().positive() }), req);
      await editor.rollback(who, versionId);
      return { ok: true, versionId };
    });
    route('GET', '/versions', VIEW, async () => ({
      active: ctx.content.activeVersion,
      versions: await ctx.content.versions(),
    }));

    // The content audit view: every save, delete and rollback with its author.
    route('GET', '/audit', VIEW, async (req) => {
      const q = (name: string) => {
        const v = req.query[name];
        return typeof v === 'string' && v !== '' ? v : undefined;
      };
      const num = (name: string) => (q(name) === undefined ? undefined : Number(q(name)));
      return {
        entries: await ctx.content.audit({
          contentType: q('type'),
          key: q('key'),
          author: q('author'),
          beforeId: num('before'),
          limit: num('limit'),
        }),
      };
    });
  },

  api: (ctx) => serviceOf(ctx),

  async start(ctx) {
    await reloadSettings(ctx);
    ctx.jobs.every('purge-leases', 600_000, () => serviceOf(ctx).leases.purge());
    ctx.settings.watch(() => reloadSettings(ctx));
  },
});

/**
 * Moving a whole game between servers (B4.8b): what an export would hold, the export as one
 * file, and an import in parts (the file may be far larger than one request), checked, then
 * applied. Each needs `game.transfer` and a session that used two-step sign-in; changes need
 * the editor's own page, and no answer is kept by a browser or a proxy. Every export and
 * import is in the audit log.
 */
function registerTransferRoutes(ctx: ModuleContext): void {
  const files = new GameFiles(ctx, () => settingsOf(ctx).transferMaxMb * 1_048_576);
  const route = (
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    fn: (req: HttpRequest, who: Editor) => Promise<unknown>,
    options: { bodyLimit?: number; perSecond?: number; burst?: number; raw?: boolean } = {},
  ) =>
    ctx.http.route({
      method,
      path,
      access: 'signed-in',
      permission: TRANSFER,
      mfa: true,
      rateLimit: { perSecond: options.perSecond ?? 1, burst: options.burst ?? 20 },
      ...(options.bodyLimit && { bodyLimit: options.bodyLimit }),
      handler: async (req): Promise<HttpReply> => {
        const headers = { 'cache-control': 'no-store' };
        if (method !== 'GET' && !sameOrigin(req)) {
          return { status: 403, body: { error: 'bad_origin' }, headers };
        }
        try {
          await reloadSettings(ctx);
          const out = await fn(req, editorOf(req.session!));
          if (options.raw)
            return {
              ...(out as HttpReply),
              headers: { ...headers, ...(out as HttpReply).headers },
            };
          return { status: 200, body: out, headers };
        } catch (err) {
          if (!(err instanceof EditorFailure)) throw err;
          return { status: err.status, body: { error: err.code, ...err.body }, headers };
        }
      },
    });

  // Save to GitHub (H4b): the published game as readable files, committed to a content/...
  // branch with the Save token, or downloaded as a zip. The same admin-only, two-step door as
  // the game file; a save is rare, so the limit is low.
  const saver = new GameSaver(ctx, files);
  const SAVE_LIMIT = { perSecond: 0.2, burst: 2 };
  route('GET', '/github', () => saver.status());
  route(
    'POST',
    '/github/save',
    async (req, who) => {
      const { message } = body(z.object({ message: z.string().max(500).default('') }), req);
      return saver.save(`account:${who.id}`, message);
    },
    SAVE_LIMIT,
  );
  route(
    'POST',
    '/github/zip',
    async (_req, who) => {
      const { name, data } = await saver.zip(`account:${who.id}`);
      return {
        status: 200,
        body: data,
        headers: {
          'content-type': 'application/zip',
          'content-disposition': `attachment; filename="${name}"`,
        },
      };
    },
    { ...SAVE_LIMIT, raw: true },
  );
  // The server app's buttons reach the same save through its local door (H1): the door has
  // no staff session, so it runs these console commands, which only the server itself can.
  const failure = (err: unknown, doing: string): never => {
    if (err instanceof EditorFailure) {
      const message = (err.body as { message?: string } | undefined)?.message;
      throw new Error(message ?? `${doing} did not work (${err.code}).`);
    }
    throw err;
  };
  ctx.commands.register({
    name: 'game.save-github',
    description: 'Save the published game to GitHub (the same as the editor’s Save to GitHub).',
    contexts: ['console'],
    permission: TRANSFER,
    params: z.object({ message: z.string().max(500).default('') }),
    run: async ({ message }) => {
      try {
        return JSON.stringify(await saver.save('server-app', message));
      } catch (err) {
        return failure(err, 'Saving');
      }
    },
  });
  ctx.commands.register({
    name: 'game.files-zip',
    description: 'The published game as a zip of readable files, as base64 text.',
    contexts: ['console'],
    permission: TRANSFER,
    params: z.object({}),
    run: async () => {
      try {
        const { name, data } = await saver.zip('server-app');
        return JSON.stringify({ name, data: data.toString('base64') });
      } catch (err) {
        return failure(err, 'Making the files');
      }
    },
  });

  route('GET', '/transfer', () => files.summary());
  route(
    'POST',
    '/transfer/export',
    async (_req, who) => {
      const { stream, name } = await files.export(who);
      return {
        status: 200,
        body: stream,
        headers: {
          'content-type': 'application/gzip',
          'content-disposition': `attachment; filename="${name}"`,
        },
      };
    },
    { raw: true },
  );
  route('POST', '/transfer/uploads', async (_req, who) => ({ id: files.begin(who) }));
  route(
    'PUT',
    '/transfer/uploads/:id/parts/:index',
    async (req, who) => files.part(who, req.params.id!, Number(req.params.index), req.body),
    { bodyLimit: PART_BYTES + 1024, perSecond: 20 },
  );
  route('DELETE', '/transfer/uploads/:id', async (req, who) => ({
    discarded: files.discard(who, req.params.id!),
  }));
  route('POST', '/transfer/uploads/:id/check', (req, who) => files.check(who, req.params.id!));
  route('POST', '/transfer/uploads/:id/import', async (req, who) => {
    await codeNeeded(ctx, req);
    const { note } = body(z.object({ note: z.string().max(500).default('') }), req);
    return files.import(who, req.params.id!, note);
  });
}
