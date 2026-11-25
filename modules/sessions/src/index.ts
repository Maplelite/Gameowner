import {
  coreEvents,
  defineModule,
  sameOrigin,
  standardEvents,
  z,
  type HttpReply,
  type HttpRequest,
  type HttpSession,
  type ModuleContext,
} from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import { enteredWorld, enterRefused, enterWorld, mapEntered, resumeWorld } from './messages.js';
import { SessionService } from './sessions.js';
import { SESSION_STRINGS } from './strings.js';
import { settingsSchema } from './settings.js';
import { TestPlayFailure, type TestPlay } from './test-play.js';

export { enteredWorld, enterRefused, enterWorld, mapEntered, resumeWorld } from './messages.js';
export { SessionService } from './sessions.js';
export type { CloseReason, RefuseReason, TestPlayRefusal } from './strings.js';
export { settingsSchema as sessionSettingsSchema } from './settings.js';
export {
  TestPlayFailure,
  TestPlays,
  type Spot,
  type TestPlay,
  type TestPlayer,
  type TestPlayView,
} from './test-play.js';

/**
 * The editor's Play from here (B4.8b). Designers and publishers have it by default
 * (publisher through `editor.*`); players and moderators do not.
 */
export const PLAY = 'editor.play';

export type SessionsApi = SessionService;

const services = new WeakMap<ModuleContext, SessionService>();
const serviceOf = (ctx: ModuleContext): SessionService => {
  let s = services.get(ctx);
  if (!s) services.set(ctx, (s = new SessionService(ctx)));
  return s;
};

export default defineModule<SessionsApi>({
  manifest: {
    id: 'sessions',
    version: '0.1.0',
    layer: 'foundation',
    requires: { characters: '^0.1.0', 'core-world': '^0.1.0', movement: '^0.1.0' },
  },

  register(ctx) {
    const service = serviceOf(ctx);
    ctx.strings.register(SESSION_STRINGS);
    ctx.settings.register(settingsSchema, { restart: ['idleCheckSeconds'] });
    for (const m of [enterWorld, resumeWorld, enteredWorld, enterRefused, mapEntered]) {
      ctx.protocol.register(m as never);
    }
    const run = (what: string, p: Promise<unknown>) =>
      void p.catch((err: unknown) => ctx.log.error(`${what} failed`, { err: String(err) }));
    ctx.protocol.on(enterWorld, (conn, m) => run('enter', service.enter(conn, m.characterId)));
    ctx.protocol.on(resumeWorld, (conn, m) => run('resume', service.resume(conn, m.token)));
    ctx.events.on(coreEvents.connectionClosed, ({ connectionId, silentMs }) =>
      run('leave', service.disconnected(connectionId, silentMs)),
    );
    // Entering the world is told by sessions.entered; later map changes by sessions.map.
    ctx.events.on(standardEvents.mapChanged, ({ characterId, fromSpaceId, mapId }) => {
      if (fromSpaceId !== null) service.arrived(characterId, mapId);
    });
    // Walking speed follows the move speed stat (buffs, passives, gear).
    ctx.events.on(standardEvents.characterStatsChanged, ({ characterId }) =>
      service.statsChanged(characterId),
    );
    registerTestPlayRoutes(ctx, service);
  },

  api: (ctx) => serviceOf(ctx),

  async start(ctx) {
    const service = serviceOf(ctx);
    const settings = await service.loadSettings();
    ctx.settings.watch(async () => {
      await service.loadSettings();
    });
    ctx.jobs.every('idle', settings.idleCheckSeconds * 1000, async () => {
      service.checkIdle();
    });
    // Test plays nobody is in end; test characters a stopped server left behind go.
    ctx.jobs.every('test-plays', 30_000, async () => {
      await service.testPlays.sweep((await service.loadSettings()).testPlayIdleSeconds);
    });
    // This process's open test plays keep their characters, whoever is in the world.
    const chars = ctx.modules.api<CharactersApi>('characters')!;
    const purge = () => chars.service.purgeTests({ keep: (id) => service.testPlays.holds(id) });
    ctx.jobs.every('test-play-characters', 600_000, async () => {
      await purge();
    });
    await purge();
  },

  async stop(ctx) {
    // Shutdown saves every character before the kernel flushes and disconnects (2.26.3).
    await serviceOf(ctx).leaveAll('shutdown');
  },
});

const spotSchema = z.object({
  map: z.number().int().positive(),
  x: z.number().finite(),
  y: z.number().finite(),
});

/** A test play as its member sees it: no one else's characters. */
const viewOf = (play: TestPlay, session: HttpSession) => {
  const me = play.members.get(session.accountId)!;
  return {
    id: play.id,
    code: play.code,
    owner: play.owner === session.accountId,
    characterId: me.characterId,
    name: me.name,
    start: play.start,
    players: play.members.size,
  };
};

/**
 * Play from here (B4.8b): start a test play at a spot of a draft map, join one with its
 * invite code, list and stop your own. Each needs `editor.play`; changes need the app's own
 * page (`sameOrigin`), and no answer is kept by a browser or a proxy.
 */
function registerTestPlayRoutes(ctx: ModuleContext, service: SessionService): void {
  const plays = service.testPlays;
  const route = (
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    fn: (req: HttpRequest, session: HttpSession) => Promise<unknown>,
  ) =>
    ctx.http.route({
      method,
      path,
      access: 'signed-in',
      permission: PLAY,
      rateLimit: { perSecond: 1, burst: 10 },
      handler: async (req): Promise<HttpReply> => {
        const headers = { 'cache-control': 'no-store' };
        if (method !== 'GET' && !sameOrigin(req)) {
          return { status: 403, body: { error: 'bad_origin' }, headers };
        }
        try {
          return { status: 200, body: await fn(req, req.session!), headers };
        } catch (err) {
          if (!(err instanceof TestPlayFailure)) throw err;
          return {
            status: err.status,
            body: { error: err.code, messageKey: `sessions.test_play.${err.code}` },
            headers,
          };
        }
      },
    });
  const parse = <S extends z.ZodTypeAny>(schema: S, req: HttpRequest): z.output<S> => {
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) throw new TestPlayFailure(400, 'bad_request');
    return parsed.data;
  };

  route('POST', '/test-plays', async (req, session) => {
    const spot = parse(spotSchema, req);
    const { play, issues } = await plays.start(session.accountId, {
      mapId: spot.map,
      x: spot.x,
      y: spot.y,
    });
    return { testPlay: { ...viewOf(plays.get(play.id)!, session) }, issues };
  });
  route('POST', '/test-plays/:id/join', async (req, session) => {
    const { code } = parse(z.object({ code: z.string().min(1).max(100) }), req);
    const play = await plays.join(req.params.id!, code, session.accountId);
    return { testPlay: viewOf(plays.get(play.id)!, session) };
  });
  route('GET', '/test-plays', async (_req, session) => ({
    testPlays: plays.list(session.accountId).map((p) => viewOf(p, session)),
  }));
  route('DELETE', '/test-plays/:id', async (req, session) => {
    const play = plays.get(req.params.id!);
    if (!play || !play.members.has(session.accountId)) throw new TestPlayFailure(404, 'not_found');
    if (play.owner !== session.accountId) throw new TestPlayFailure(403, 'not_owner');
    await plays.end(play.id, 'stopped');
    return { ended: true };
  });
}
