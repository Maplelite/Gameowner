import { coreEvents, defineModule, standardEvents, z, type ModuleContext } from '@mmorpg/sdk';
import { migrations, TABLES } from './migrations.js';
import { SecurityService, type Flag } from './service.js';
import { settingsSchema, type SecuritySettings } from './settings.js';

export { SecurityService } from './service.js';
export type { Flag, FlagStatus, SharedLogin } from './service.js';
export { settingsSchema as securitySettingsSchema } from './settings.js';

export type SecurityApi = SecurityService & { reloadSettings(): Promise<void> };

/** Staff read and close flags with this permission; the default gm role (gm.*) has it. */
export const PERMISSION = 'gm.security';

interface Runtime {
  service: SecurityApi;
  settings: SecuritySettings;
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: Object.assign(new SecurityService(ctx, () => created.settings), {
        reloadSettings: async () => {
          created.settings = await ctx.settings.get(settingsSchema);
        },
      }),
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

const status = z.enum(['open', 'reviewed', 'dismissed', 'all']);
const closing = z.enum(['reviewed', 'dismissed']);

/** One line per flag for the console and GM commands. */
function line(f: Flag): string {
  const who = f.accountId === null ? f.subject : `account ${f.accountId}`;
  const character = f.characterId === null ? '' : ` (character ${f.characterId})`;
  const closed = f.status === 'open' ? '' : ` [${f.status} by ${f.reviewedBy}]`;
  return `#${f.id} ${f.kind} ${who}${character} x${f.count}, last ${f.lastAt.toISOString()} from ${f.address ?? '?'}${closed} ${JSON.stringify(f.detail)}`;
}

export default defineModule<SecurityApi>({
  manifest: { id: 'security', version: '0.1.0', layer: 'meta', tables: TABLES },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema, { restart: ['longSessionCheckMinutes'] });
    const run = (what: string, p: Promise<unknown>) =>
      void p.catch((err: unknown) => ctx.log.error(`${what} failed`, { err: String(err) }));

    // Flags come from the gateway (floods, violations) and from modules (early casts and
    // attacks); sign-ins and game connections feed the shared device and network list.
    ctx.events.on(coreEvents.connectionFlagged, (flag) =>
      run('storing a flag', service.flagged(flag)),
    );
    ctx.events.on(coreEvents.connectionOpened, ({ connectionId }) => {
      const conn = ctx.connections.get(connectionId);
      if (conn) run('recording a login', service.opened(conn));
    });
    ctx.events.on(standardEvents.accountSignedIn, ({ accountId, remoteAddress, deviceId }) =>
      run('recording a sign-in', service.seen(accountId, remoteAddress, deviceId)),
    );
    ctx.events.on(coreEvents.connectionClosed, ({ connectionId }) =>
      run('storing held flags', service.closed(connectionId)),
    );
    // accounts waits for this and keeps the account to try again when it fails.
    ctx.events.on(standardEvents.accountPurged, ({ accountId }) => service.forget(accountId));

    ctx.commands.register({
      name: 'security.flags',
      description: 'List flags for review (open by default), newest first',
      contexts: ['console', 'gm'],
      permission: PERMISSION,
      params: z.object({
        status: status.default('open'),
        kind: z.string().optional(),
        accountId: z.number().int().optional(),
        limit: z.number().int().positive().max(500).default(50),
      }),
      run: async (p) => {
        const list = await service.flags(p);
        return list.length === 0 ? 'no flags' : list.map(line).join('\n');
      },
    });
    ctx.commands.register({
      name: 'security.review',
      description: 'Close a flag as reviewed or dismissed, with an optional note',
      contexts: ['console', 'gm'],
      permission: PERMISSION,
      params: z.object({
        id: z.number().int(),
        status: closing,
        note: z.string().max(500).optional(),
      }),
      run: async ({ id, status: to, note }, caller) => {
        const f = await service.review(id, to, caller.id ?? caller.kind, note);
        if (!f) throw new Error(`no flag #${id}`);
        return `flag #${id} ${to}`;
      },
    });
    ctx.commands.register({
      name: 'security.shared',
      description: 'List devices and networks that several accounts connected from',
      contexts: ['console', 'gm'],
      permission: PERMISSION,
      params: z.object({
        accountId: z.number().int().optional(),
        limit: z.number().int().positive().max(500).default(50),
      }),
      run: async (p) => {
        const list = await service.shared(p);
        if (list.length === 0) return 'no shared devices or networks';
        return list
          .map(
            (s) =>
              `${s.kind} ${s.value}: accounts ${s.accounts.join(', ')} (${s.firstAt.toISOString()} to ${s.lastAt.toISOString()})`,
          )
          .join('\n');
      },
    });

    // The same for the admin console (B8.9) and other tools.
    const query = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
    ctx.http.route({
      method: 'GET',
      path: '/flags',
      permission: PERMISSION,
      handler: async (req) => {
        const parsed = z
          .object({
            status: status.default('open'),
            kind: z.string().optional(),
            accountId: z.coerce.number().int().optional(),
            limit: z.coerce.number().int().positive().max(500).default(50),
          })
          .safeParse({
            status: query(req.query.status),
            kind: query(req.query.kind),
            accountId: query(req.query.accountId),
            limit: query(req.query.limit),
          });
        if (!parsed.success) return { status: 400, body: { error: 'bad_request' } };
        return { status: 200, body: { flags: await service.flags(parsed.data) } };
      },
    });
    ctx.http.route({
      method: 'POST',
      path: '/flags/:id',
      permission: PERMISSION,
      handler: async (req) => {
        const parsed = z
          .object({ status: closing, note: z.string().max(500).optional() })
          .safeParse(req.body ?? {});
        const id = Number(req.params.id);
        if (!parsed.success || !Number.isInteger(id)) {
          return { status: 400, body: { error: 'bad_request' } };
        }
        const by = `account:${req.session!.accountId}`;
        const f = await service.review(id, parsed.data.status, by, parsed.data.note);
        return f
          ? { status: 200, body: { flag: f } }
          : { status: 404, body: { error: 'not_found' } };
      },
    });
    ctx.http.route({
      method: 'GET',
      path: '/shared',
      permission: PERMISSION,
      handler: async (req) => {
        const accountId = query(req.query.accountId);
        const id = accountId === undefined ? undefined : Number(accountId);
        if (id !== undefined && !Number.isInteger(id)) {
          return { status: 400, body: { error: 'bad_request' } };
        }
        return { status: 200, body: { shared: await service.shared({ accountId: id }) } };
      },
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    await runtime.service.reloadSettings();
    ctx.settings.watch(() => runtime.service.reloadSettings());
    ctx.jobs.every('long-sessions', runtime.settings.longSessionCheckMinutes * 60_000, () =>
      runtime.service.checkLongSessions(),
    );
    ctx.jobs.every('flush-held', 1000, () => runtime.service.flushHeld());
    ctx.jobs.every('purge', 3_600_000, () => runtime.service.purge());
  },
});
