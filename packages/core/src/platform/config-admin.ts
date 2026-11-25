import {
  formulaContextOf,
  serverLocalPathsOf,
  type ConfigAdmin,
  type ConfigGroup,
  type ConfigSaveResult,
  type SecretResult,
  type SettingsInfo,
  type SettingsIssue,
} from '@mmorpg/sdk';
import type { z } from 'zod';
import type { CoreExpressionEngine } from '../registries/expressions.js';
import {
  changes,
  merge,
  shapeOf,
  sparse,
  stable,
  valueAt,
  withValueAt,
  without,
} from './config-values.js';
import { MAX_SECRET_LENGTH, type CoreSecrets } from './secrets.js';
import type { CoreAudit, CoreSettings } from './services.js';
import { zodDef } from '@mmorpg/sdk';

type Values = Record<string, unknown>;

/** The id of the server's own group, stored as the kernel's (`core`) settings row. */
export const SERVER_GROUP = 'server';
const CORE = 'core';

/** What the settings screen needs from the server for its own group. */
export interface ServerGroup {
  schema: z.ZodTypeAny;
  info: SettingsInfo<unknown>;
  secrets: string[];
  /** The values from the environment, under anything saved. */
  defaults: Values;
  /**
   * What the running server uses: the restart fields as it started, the live ones as now.
   * Saved values that differ wait for a restart, or for the server to reload them.
   */
  running(): Values;
  /** Puts the live fields of a new value into effect. */
  apply(value: Values): void;
}

interface Target {
  id: string;
  moduleId: string;
  schema: z.ZodTypeAny;
  info: SettingsInfo<unknown>;
  secrets: string[];
  defaults: Values;
}

type Def = { typeName?: string; [k: string]: unknown };
const defOf = (t: z.ZodTypeAny): Def => zodDef(t) as Def;

/**
 * Every formula field of a value, with its context. An empty formula is checked too (it
 * does not compile), unless the field's default is empty: then empty means none.
 */
function formulas(
  schema: z.ZodTypeAny,
  value: unknown,
  path: string,
  out: { path: string; context: string; source: string }[] = [],
  emptyAllowed = false,
) {
  if (value === undefined || value === null) return out;
  const def = defOf(schema);
  switch (def.typeName) {
    case 'ZodOptional':
    case 'ZodNullable':
      return formulas(def.innerType as z.ZodTypeAny, value, path, out, emptyAllowed);
    case 'ZodDefault':
      return formulas(
        def.innerType as z.ZodTypeAny,
        value,
        path,
        out,
        (def.defaultValue as () => unknown)() === '',
      );
    case 'ZodEffects':
      return formulas(def.schema as z.ZodTypeAny, value, path, out, emptyAllowed);
    case 'ZodString': {
      const context = formulaContextOf(schema);
      if (context && typeof value === 'string' && (value.trim() !== '' || !emptyAllowed)) {
        out.push({ path, context, source: value });
      }
      return out;
    }
    case 'ZodArray':
      if (Array.isArray(value)) {
        value.forEach((v, i) => formulas(def.type as z.ZodTypeAny, v, `${path}.${i}`, out));
      }
      return out;
    case 'ZodRecord':
      if (typeof value === 'object') {
        for (const [k, v] of Object.entries(value as Values)) {
          formulas(def.valueType as z.ZodTypeAny, v, `${path}.${k}`, out);
        }
      }
      return out;
    case 'ZodObject': {
      const shape = (def.shape as () => Record<string, z.ZodTypeAny>)();
      for (const [k, field] of Object.entries(shape)) {
        formulas(field, (value as Values)[k], path ? `${path}.${k}` : k, out);
      }
      return out;
    }
    default:
      return out;
  }
}

/** The module a change came through, for its audit entry. */
const via = (moduleId: string | undefined) => (moduleId ? { via: moduleId } : {});

const issuesOf = (error: z.ZodError): SettingsIssue[] =>
  error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));

/** Whether a change at `path` touches the field `field` (one holds the other). */
export const touches = (path: string, field: string): boolean =>
  path === field || path.startsWith(`${field}.`) || field.startsWith(`${path}.`);

/**
 * The settings screen's access to all configuration (B4.2c, the `ctx.config` of modules
 * whose manifest says `configAdmin`). Every save is checked with the group's schema, its
 * formulas and its own check before anything is stored; only what differs from the
 * defaults is stored; each change is one audit entry (paths with old and new values; for a
 * secret, only that it was set, replaced or cleared) and one `core.settings.changed`, which
 * modules (and the server, for its own group) reload on before the save answers.
 */
export class CoreConfigAdmin implements ConfigAdmin {
  constructor(
    private readonly settings: CoreSettings,
    private readonly secrets: CoreSecrets,
    private readonly audit: CoreAudit,
    private readonly expressions: CoreExpressionEngine,
    private readonly server: ServerGroup,
  ) {}

  get secretsAvailable(): boolean {
    return this.secrets.available;
  }

  /** The module's own Test for one of its secrets (`SettingsInfo.testSecret`), if it has one. */
  secretTester(id: string): SettingsInfo<unknown>['testSecret'] {
    return this.target(id)?.info.testSecret;
  }

  private target(id: string): Target | undefined {
    if (id === SERVER_GROUP) {
      const s = this.server;
      return { id, moduleId: CORE, ...s };
    }
    if (id === CORE) return undefined;
    const r = this.settings.registration(id);
    if (!r) return undefined;
    return { id, moduleId: id, ...r, defaults: r.schema.parse({}) as Values };
  }

  /**
   * What is in effect: the saved values over the defaults, parsed. For the server, saved
   * values its check refuses are not used either, as at start (the environment's are).
   */
  private async state(t: Target) {
    const row = await this.settings.read(t.moduleId);
    const parsed = t.schema.safeParse(merge(t.schema, t.defaults, row.settings));
    let issues = parsed.success ? [] : issuesOf(parsed.error);
    if (parsed.success && t.id === SERVER_GROUP && t.info.check) {
      const fromEnv = new Set((await t.info.check(t.defaults)).map((i) => i.path));
      issues = (await t.info.check(parsed.data)).filter((i) => !fromEnv.has(i.path));
    }
    const value = issues.length === 0 ? (parsed.data as Values) : structuredClone(t.defaults);
    return { row, value, issues };
  }

  private async describe(t: Target): Promise<ConfigGroup> {
    const { row, value, issues } = await this.state(t);
    const running = t.id === SERVER_GROUP ? this.server.running() : undefined;
    return {
      id: t.id,
      schema: t.schema,
      value: without(value, t.secrets),
      defaults: without(t.defaults, t.secrets),
      saved: without(sparse(t.schema, value, t.defaults), t.secrets),
      revision: row.revision,
      updatedAt: row.updatedAt,
      restart: t.info.restart ?? [],
      pending: running ? this.pending(t, value, running) : [],
      boundSecrets: t.info.boundSecrets ?? {},
      notes: t.info.notes?.(value) ?? {},
      secrets: await this.secrets.status(t.moduleId, t.secrets),
      issues,
    };
  }

  /**
   * Fields saved with a value the running server does not use yet: a restart field until
   * the next start, a live one until the server reloads it (saved by another process).
   */
  private pending(t: Target, value: Values, running: Values): string[] {
    const restart = t.info.restart ?? [];
    const live = Object.keys(shapeOf(t.schema) ?? {}).filter(
      (k) => !restart.some((r) => touches(k, r)),
    );
    return [...restart, ...live].filter(
      (path) => stable(valueAt(value, path)) !== stable(valueAt(running, path)),
    );
  }

  async groups(): Promise<ConfigGroup[]> {
    const ids = [SERVER_GROUP, ...this.settings.registeredIds().filter((id) => id !== CORE)];
    const out: ConfigGroup[] = [];
    for (const id of ids) out.push(await this.describe(this.target(id)!));
    return out;
  }

  async group(id: string): Promise<ConfigGroup | undefined> {
    const t = this.target(id);
    return t && this.describe(t);
  }

  /** Problems with a value beyond its schema: formulas that do not compile, the group's check. */
  private async check(t: Target, value: Values): Promise<SettingsIssue[]> {
    const issues: SettingsIssue[] = [];
    for (const f of formulas(t.schema, value, '')) {
      if (!this.expressions.describe(f.context)) continue;
      const errors = this.expressions.check(f.source, f.context);
      if (errors.length > 0) issues.push({ path: f.path, message: errors[0]!.message });
    }
    if (t.info.check) issues.push(...(await t.info.check(value)));
    return issues;
  }

  /**
   * The `ctx.config` of a module whose manifest says `configAdmin`: the same calls, with
   * the module named in each audit entry (`via`), beside the person it says made the change.
   */
  forModule(moduleId: string): ConfigAdmin {
    return {
      secretsAvailable: this.secretsAvailable,
      groups: () => this.groups(),
      group: (id) => this.group(id),
      save: (id, values, options) => this.save(id, values, { ...options, via: moduleId }),
      setSecret: (id, path, value, by) => this.setSecret(id, path, value, by, moduleId),
      clearSecret: (id, path, by) => this.clearSecret(id, path, by, moduleId),
    };
  }

  async save(
    id: string,
    values: Values,
    options: { by: string; revision: number; via?: string },
  ): Promise<ConfigSaveResult> {
    const t = this.target(id);
    if (!t) return { ok: false, error: 'not_found' };
    const before = await this.state(t);
    // Secret fields are never taken from a form; they have their own calls.
    const asked = without(values, t.secrets);
    const parsed = t.schema.safeParse(merge(t.schema, before.value, asked));
    if (!parsed.success) return { ok: false, error: 'invalid', issues: issuesOf(parsed.error) };
    const next = parsed.data as Values;
    const issues = await this.check(t, next);
    if (issues.length > 0) return { ok: false, error: 'invalid', issues };

    const changed = changes(t.schema, without(before.value, t.secrets), without(next, t.secrets));
    if (changed.length === 0 && before.issues.length === 0) {
      return { ok: true, group: await this.describe(t), changed: [], clearedSecrets: [] };
    }
    const paths = changed.map((c) => c.path);
    // A secret bound to fields that changed is cleared: it is entered again for the new ones.
    // It is cleared BEFORE the new settings are written, so that no moment exists where the
    // new address is saved and the old token still is (a Test or a request in that moment
    // would send the token to the new address). A stale revision clears nothing: the write
    // below refuses it anyway.
    const clearedSecrets: string[] = [];
    const because = new Map<string, string[]>();
    for (const [secret, fields] of Object.entries(t.info.boundSecrets ?? {})) {
      const why = paths.filter((p) => fields.some((f) => touches(p, f)));
      if (why.length > 0) because.set(secret, why);
    }
    if (options.revision === before.row.revision) {
      for (const secret of because.keys()) {
        if (await this.secrets.clear(t.moduleId, secret)) clearedSecrets.push(secret);
      }
    }
    const written = await this.settings.write(
      t.moduleId,
      without(sparse(t.schema, next, t.defaults), t.secrets),
      options.revision,
    );
    if (written) {
      await this.audit.write({
        actor: options.by,
        action: 'settings.saved',
        target: t.id,
        data: { revision: written.revision, changes: changed, ...via(options.via) },
      });
    }
    for (const secret of clearedSecrets) {
      await this.audit.write({
        actor: options.by,
        action: 'settings.secret.cleared',
        target: t.id,
        data: { path: secret, because: because.get(secret), ...via(options.via) },
      });
    }
    if (!written) {
      if (clearedSecrets.length > 0) await this.settings.changed(t.moduleId, clearedSecrets);
      return { ok: false, error: 'conflict', group: await this.describe(t) };
    }
    // The module (for the server group, the server) reloads before the save answers.
    await this.settings.changed(t.moduleId, [...paths, ...clearedSecrets]);
    return { ok: true, group: await this.describe(t), changed: paths, clearedSecrets };
  }

  // ---------------------------------------------------------------- game files (B4.8b)

  /** Module groups, by id: what a game file carries settings for (never the server's). */
  moduleGroups(): string[] {
    return this.settings.registeredIds().filter((id) => id !== CORE);
  }

  /**
   * Fields that stay on this server when a game moves: the module's `serverLocal` ones
   * and every field a secret is bound to (a new value would clear the secret).
   */
  private localPaths(t: Target): string[] {
    const bound = Object.values(t.info.boundSecrets ?? {}).flat();
    return [...new Set([...serverLocalPathsOf(t.schema), ...bound])];
  }

  /** What a module's saved settings carry to another server: no secrets, no local fields. */
  async travelling(id: string): Promise<Values | undefined> {
    const t = id === SERVER_GROUP ? undefined : this.target(id);
    if (!t) return undefined;
    const { value } = await this.state(t);
    const out = without(sparse(t.schema, value, t.defaults), [...t.secrets, ...this.localPaths(t)]);
    // Objects left empty by what stays here go too.
    const prune = (v: Values): Values => {
      for (const [k, x] of Object.entries(v)) {
        if (x === null || typeof x !== 'object' || Array.isArray(x)) continue;
        if (Object.keys(prune(x as Values)).length === 0) delete v[k];
      }
      return v;
    };
    return prune(out);
  }

  /**
   * What importing a game's saved settings for a module does here: the source's values
   * over the defaults, with this server's local fields kept. Checked as a save is; nothing
   * is written (`write` in the import's transaction does that).
   */
  async planImport(
    id: string,
    saved: Values,
  ): Promise<
    | {
        moduleId: string;
        /** The row to store, and the one stored now: written only when they differ. */
        stored: Values;
        current: Values;
        revision: number;
        changed: string[];
        kept: string[];
        issues: SettingsIssue[];
      }
    | undefined
  > {
    const t = id === SERVER_GROUP ? undefined : this.target(id);
    if (!t) return undefined;
    const before = await this.state(t);
    const local = this.localPaths(t);
    let next = merge(t.schema, t.defaults, without(saved, t.secrets));
    for (const path of local) next = withValueAt(next, path, valueAt(before.value, path));
    const parsed = t.schema.safeParse(next);
    if (!parsed.success) {
      return {
        moduleId: t.moduleId,
        stored: {},
        current: before.row.settings,
        revision: before.row.revision,
        changed: [],
        kept: local,
        issues: issuesOf(parsed.error),
      };
    }
    const value = parsed.data as Values;
    const changed = changes(t.schema, without(before.value, t.secrets), without(value, t.secrets));
    return {
      moduleId: t.moduleId,
      stored: without(sparse(t.schema, value, t.defaults), t.secrets),
      current: before.row.settings,
      revision: before.row.revision,
      changed: changed.map((c) => c.path),
      kept: local,
      issues: await this.check(t, value),
    };
  }

  /** The server's saved config, put into effect at start (its live fields). */
  async applyServer(): Promise<void> {
    const { value } = await this.state(this.target(SERVER_GROUP)!);
    this.server.apply(value);
  }

  /** Back to the defaults (the console's `settings.reset`); secrets stay, except bound ones. */
  async reset(id: string, by: string): Promise<boolean> {
    const t = this.target(id);
    if (!t) return false;
    const removed = await this.settings.reset(t.moduleId);
    if (!removed) return false;
    await this.audit.write({ actor: by, action: 'settings.reset', target: t.id });
    // A secret bound to fields goes back with them: the fields are the defaults again, so the
    // secret would otherwise be sent to a place its owner never gave it to.
    for (const secret of Object.keys(t.info.boundSecrets ?? {})) {
      if (!(await this.secrets.clear(t.moduleId, secret))) continue;
      await this.audit.write({
        actor: by,
        action: 'settings.secret.cleared',
        target: t.id,
        data: { path: secret, because: ['reset'] },
      });
    }
    return true;
  }

  async setSecret(
    id: string,
    path: string,
    value: string,
    by: string,
    viaModule?: string,
  ): Promise<SecretResult> {
    const t = this.target(id);
    if (!t || !t.secrets.includes(path)) return { ok: false, error: 'not_found' };
    if (!this.secrets.available) return { ok: false, error: 'secrets_unavailable' };
    if (typeof value !== 'string' || value === '' || value.length > MAX_SECRET_LENGTH) {
      return { ok: false, error: 'invalid' };
    }
    const action = await this.secrets.set(t.moduleId, path, value);
    await this.audit.write({
      actor: by,
      action: `settings.secret.${action}`,
      target: t.id,
      data: { path, ...via(viaModule) },
    });
    await this.settings.changed(t.moduleId, [path]);
    const [secret] = await this.secrets.status(t.moduleId, [path]);
    return { ok: true, action, secret: secret! };
  }

  async clearSecret(
    id: string,
    path: string,
    by: string,
    viaModule?: string,
  ): Promise<SecretResult> {
    const t = this.target(id);
    if (!t || !t.secrets.includes(path)) return { ok: false, error: 'not_found' };
    const cleared = await this.secrets.clear(t.moduleId, path);
    if (cleared) {
      await this.audit.write({
        actor: by,
        action: 'settings.secret.cleared',
        target: t.id,
        data: { path, ...via(viaModule) },
      });
      await this.settings.changed(t.moduleId, [path]);
    }
    const [secret] = await this.secrets.status(t.moduleId, [path]);
    return { ok: true, action: cleared ? 'cleared' : 'unchanged', secret: secret! };
  }
}

/** What a module without `configAdmin` in its manifest gets as `ctx.config`: all refused. */
export function refusedConfig(moduleId: string): ConfigAdmin {
  const error = () =>
    new Error(`${moduleId} cannot edit the config: its manifest does not say configAdmin`);
  const refuse = () => Promise.reject(error());
  return {
    get secretsAvailable(): boolean {
      throw error();
    },
    groups: refuse,
    group: refuse,
    save: refuse,
    setSecret: refuse,
    clearSecret: refuse,
  };
}
