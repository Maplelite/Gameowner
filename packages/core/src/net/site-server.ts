import type { FastifyInstance } from 'fastify';
import type { Http, HttpReply, HttpRequest } from '@mmorpg/sdk';
import { PanelRefusal, type PanelBackup, type ServerControl } from './server-control.js';

/**
 * The Server section of the game's own website (owner, 15 November: the live server is run from the
 * new website). Only the owner (the permission `game.transfer`) sees it, on the account page:
 * status, players online, the log, backups, the newest releases with Update and Go back, Restart,
 * Launch and Stop, and announcements. The server asks the server app that started it
 * (server-control.ts); without one (a cloud deploy, the tests) it says so. Every command, allowed
 * or refused, goes in the game's audit log with the account and the outcome. Restoring a backup
 * and going back a version also need a fresh code from the account's authenticator.
 *
 * The page asks again every few seconds (no streams), so every route is a kernel route under
 * `/api/site/server`, with its sessions, permission check and rate limits.
 */

/** Who runs the server from the website. */
export const OWNER_PERMISSION = 'game.transfer';

/** What the Server section does. */
export const SERVER_COMMANDS = [
  'install.start',
  'install.stop',
  'install.restart',
  'install.update',
  'install.rollback',
  'backup.now',
  'backup.restore',
  'game.announce',
  'site.update',
  'site.rollback',
] as const;
export type ServerCommand = (typeof SERVER_COMMANDS)[number];

/** The commands that need a fresh two-step code. */
export const NEEDS_CODE: ReadonlySet<string> = new Set(['backup.restore', 'install.rollback']);

/** The words the section answers with. */
export const SERVER_WORDS = {
  noApp:
    'This server was not started by the server app, so it cannot be run from here. Start it with the server app.',
  apart:
    'Launch and Stop need the website to run apart from the game (the server app does this). Use Restart instead.',
  unknown: 'That is not something the Server section does.',
  csrf: 'This request did not come from this website. Reload the page and try again.',
  twoStepSetup: 'Turn on two-step sign-in on your account first: this needs a code from it.',
  codeNeeded: 'Enter the 6-digit code from your authenticator app.',
  codeUsed: 'That code was just used. Wait for the next one.',
  codeWrong: 'That code is not right. Codes change every 30 seconds.',
  tooMany: 'Too many wrong codes. Wait a few minutes and try again.',
  running: 'The game is running already.',
  starting: 'The game is starting already.',
  stopped: 'The game is stopped already.',
  stoppedUseLaunch: 'The game is stopped: use Launch to start it.',
  confirmStop: 'Confirm that you want to stop the game.',
  stopping: 'The server is stopping for a moment.',
  announceEmpty: 'Write the message first.',
  noPrevious: 'There is no earlier version to go back to.',
  backOne: 'You can only go back to the version before this one:',
  releaseUnknown: 'That version is not in the list of releases. Check for updates and try again.',
  alreadyRunning: 'This version is running already.',
  notNewer: 'Update goes to a newer version only. Use Go back for the one before.',
  failed: 'That did not work. See the log for why.',
  busy: 'Please wait: something is in progress.',
} as const;

/** What the server gives the section. */
export interface SiteServerHost {
  app: FastifyInstance;
  http: Http;
  /** The server app's controls, or null when it did not start this server. */
  control: ServerControl | null;
  /** Whether the website runs apart from the game (it stays up while the game is stopped). */
  apart: boolean;
  /** Players online and the version, as this server knows them. */
  facts(): Promise<{ playersOnline: number; version: string }>;
  players(): Promise<{ name: string; level: number; map: string; since: string }[]>;
  audit(entry: {
    actor: string;
    action: string;
    target?: string;
    data?: Record<string, unknown>;
  }): Promise<void>;
}

const NO_STORE = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const json = (status: number, body: unknown): HttpReply => ({ status, body, headers: NO_STORE });
/** The newest-release list is asked for again when it is older than this. */
const CHECK_AGE_MS = 5 * 60_000;

/** The game's tag without the app's prefix: `server-2026.11.11` is `2026.11.11`. */
export const versionOf = (tag: string): string => tag.replace(/^server-/, '');
/** A website release's version as the page shows it: `site-2026.11.17` is `2026.11.17`. */
export const siteVersionOf = (tag: string): string => tag.replace(/^(site|server)-/, '');

/** A request that comes from this website's own page: no Origin (same-origin GET), or this host. */
export function sameOrigin(headers: HttpRequest['headers']): boolean {
  const origin = headers.origin;
  if (origin === undefined) return true;
  if (typeof origin !== 'string') return false;
  return origin.replace(/^https?:\/\//, '') === headers.host;
}

const one = (v: string | string[] | undefined): string =>
  Array.isArray(v) ? (v[0] ?? '') : (v ?? '');

export function registerSiteServer(host: SiteServerHost): void {
  const { http } = host;
  /** The last code each account used (never written anywhere): a code is taken once. */
  const usedCodes = new Map<number, string>();

  /** Asks the accounts module, as the person asking (their cookie), for one of its answers. */
  const accounts = async (
    req: HttpRequest,
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: Record<string, unknown> }> => {
    const cookie = one(req.headers.cookie);
    const res = await host.app.inject({
      method,
      url: `/api/accounts${path}`,
      headers: {
        ...(cookie && { cookie }),
        ...(body !== undefined && { 'content-type': 'application/json' }),
        'user-agent': one(req.headers['user-agent']),
      },
      remoteAddress: req.ip,
      ...(body !== undefined && { payload: JSON.stringify(body) }),
    });
    let parsed: Record<string, unknown> = {};
    try {
      parsed = res.json() as Record<string, unknown>;
    } catch {
      parsed = {};
    }
    return { status: res.statusCode, body: parsed };
  };

  /** Why a fresh two-step code is refused, or null when it is good. */
  async function codeRefusal(
    req: HttpRequest,
  ): Promise<{ status: number; body: Record<string, unknown>; why: string } | null> {
    const me = await accounts(req, 'GET', '/me');
    if (me.body.totp !== true) {
      return {
        status: 403,
        body: { error: SERVER_WORDS.twoStepSetup, code: 'two-step-setup' },
        why: 'no-two-step',
      };
    }
    const code = one(req.headers['x-two-step-code']).trim().slice(0, 16);
    if (!code) {
      return {
        status: 401,
        body: { error: SERVER_WORDS.codeNeeded, code: 'two-step' },
        why: 'no-code',
      };
    }
    const accountId = req.session!.accountId;
    if (usedCodes.get(accountId) === code) {
      return {
        status: 401,
        body: { error: SERVER_WORDS.codeUsed, code: 'two-step' },
        why: 'code-reused',
      };
    }
    const r = await accounts(req, 'POST', '/totp/verify', { code });
    if (r.status === 200) {
      usedCodes.set(accountId, code);
      return null;
    }
    if (r.status === 429 || r.body.error === 'locked') {
      return {
        status: 429,
        body: { error: SERVER_WORDS.tooMany, code: 'two-step' },
        why: 'locked',
      };
    }
    return {
      status: 401,
      body: { error: SERVER_WORDS.codeWrong, code: 'two-step' },
      why: 'wrong-code',
    };
  }

  /** The server as the section draws it: the app's status when there is one, else this server's. */
  async function status(): Promise<Record<string, unknown>> {
    const control = host.control;
    const facts = await host.facts();
    const s = control ? await control.status().catch(() => null) : null;
    const busy = s?.busy ?? '';
    const state = /updat/i.test(busy) ? 'updating' : (s?.status ?? 'running');
    return {
      state: ['running', 'starting', 'stopping', 'stopped', 'crashed', 'updating'].includes(state)
        ? state
        : 'running',
      uptimeSec: s?.uptimeSeconds ?? Math.floor(process.uptime()),
      release: s?.versions.running ? versionOf(s.versions.running) : facts.version,
      previous: s?.versions.previous ? versionOf(s.versions.previous) : null,
      playersOnline: s?.players ?? facts.playersOnline,
      lastBackupAt: s?.backups.lastAt ?? null,
      busy: busy || null,
      error: control && !s ? 'The server app did not answer.' : (s?.error ?? null),
      cannotUpdate: s?.versions.cannotUpdate ?? null,
      // How the last update ended, so the page can say it after the restart the update makes.
      lastUpdate: s?.versions.last ?? null,
      // The website's own version, apart from the game's (owner, 16 November).
      site: {
        version: s?.site?.version ? siteVersionOf(s.site.version) : null,
        previous: s?.site?.previous ? siteVersionOf(s.site.previous) : null,
      },
      control: {
        available: control !== null,
        reason: control ? null : SERVER_WORDS.noApp,
        launch: control !== null && host.apart,
        stop: control !== null && host.apart,
        stopReason: control !== null && !host.apart ? SERVER_WORDS.apart : null,
      },
    };
  }

  const owner = { permission: OWNER_PERMISSION } as const;

  http.route({
    method: 'GET',
    path: '/server',
    ...owner,
    rateLimit: { perSecond: 2, burst: 30 },
    handler: async () => json(200, await status()),
  });

  http.route({
    method: 'GET',
    path: '/server/players',
    ...owner,
    rateLimit: { perSecond: 1, burst: 20 },
    handler: async () => json(200, await host.players()),
  });

  http.route({
    method: 'GET',
    path: '/server/log',
    ...owner,
    rateLimit: { perSecond: 2, burst: 30 },
    handler: async (req) => {
      if (!host.control) return json(409, { error: SERVER_WORDS.noApp, code: 'no-panel' });
      const after = Number.parseInt(one(req.query.after), 10);
      const fresh = !(Number.isFinite(after) && after > 0);
      try {
        let lines = await host.control.logs(fresh ? 0 : after);
        if (fresh) lines = lines.slice(-100);
        return json(
          200,
          lines.map((l) => ({
            id: l.id,
            at: l.at,
            level: /^ERROR\b/.test(l.text)
              ? 'error'
              : /^WARN\b|^Could not|failed/i.test(l.text)
                ? 'warn'
                : 'info',
            text: l.text,
          })),
        );
      } catch (err) {
        return json(502, { error: (err as Error).message });
      }
    },
  });

  const kindOf = (b: PanelBackup): string =>
    b.kind === 'update'
      ? 'Before an update'
      : b.kind === 'restore'
        ? 'Before a restore'
        : b.pinned
          ? 'Kept'
          : 'Automatic';

  http.route({
    method: 'GET',
    path: '/server/backups',
    ...owner,
    rateLimit: { perSecond: 1, burst: 20 },
    handler: async () => {
      if (!host.control) return json(409, { error: SERVER_WORDS.noApp, code: 'no-panel' });
      try {
        const list = await host.control.backups();
        return json(
          200,
          list.map((b) => ({
            id: b.name,
            at: b.at,
            kind: kindOf(b),
            sizeMb: Math.max(0.1, Math.round((b.size / 1_048_576) * 10) / 10),
          })),
        );
      } catch (err) {
        return json(502, { error: (err as Error).message });
      }
    },
  });

  http.route({
    method: 'GET',
    path: '/server/releases',
    ...owner,
    rateLimit: { perSecond: 1, burst: 10 },
    handler: async (req) => {
      const control = host.control;
      if (!control) return json(409, { error: SERVER_WORDS.noApp, code: 'no-panel' });
      try {
        let s = await control.status();
        const checked = s.versions.checked;
        const stale =
          !checked || checked.error || Date.now() - Date.parse(checked.at) > CHECK_AGE_MS;
        if (stale || one(req.query.refresh) === '1') {
          await control.checkVersions().catch(() => undefined);
          s = await control.status();
        }
        const list = s.versions.checked?.releases ?? [];
        return json(200, {
          checkError: s.versions.checked?.error ?? null,
          checkedAt: s.versions.checked?.at ?? null,
          releases: list.map((r) => ({
            version: versionOf(r.tag),
            relation: r.relation,
            published: r.publishedAt,
            notes: r.notes || r.name,
            ...(r.problem && { problem: r.problem }),
          })),
        });
      } catch (err) {
        return json(502, { error: (err as Error).message });
      }
    },
  });

  // The website's released versions, apart from the game's (owner, 16 November).
  http.route({
    method: 'GET',
    path: '/server/site-releases',
    ...owner,
    rateLimit: { perSecond: 1, burst: 10 },
    handler: async (req) => {
      const control = host.control;
      if (!control) return json(409, { error: SERVER_WORDS.noApp, code: 'no-panel' });
      try {
        let s = await control.status();
        const checked = s.site?.checked;
        const stale =
          !checked || checked.error || Date.now() - Date.parse(checked.at) > CHECK_AGE_MS;
        if (stale || one(req.query.refresh) === '1') {
          await control.checkSite().catch(() => undefined);
          s = await control.status();
        }
        return json(200, {
          checkError: s.site?.checked?.error ?? null,
          checkedAt: s.site?.checked?.at ?? null,
          releases: (s.site?.checked?.releases ?? []).map((r) => ({
            version: siteVersionOf(r.tag),
            relation: r.relation,
            published: r.publishedAt,
            notes: r.notes || r.name,
            ...(r.problem && { problem: r.problem }),
          })),
        });
      } catch (err) {
        return json(502, { error: (err as Error).message });
      }
    },
  });

  /** A website release's tag for a version the page names, other than the one served. */
  async function siteTagFor(control: ServerControl, asked: string): Promise<string> {
    if (!asked) throw new PanelRefusal(SERVER_WORDS.releaseUnknown, 400);
    const find = async () =>
      (await control.status()).site?.checked?.releases.find(
        (r) => r.tag === asked || siteVersionOf(r.tag) === siteVersionOf(asked),
      );
    let found = await find();
    if (!found) {
      await control.checkSite().catch(() => undefined);
      found = await find();
    }
    if (!found) throw new PanelRefusal(SERVER_WORDS.releaseUnknown, 409);
    if (found.relation === 'running') throw new PanelRefusal(SERVER_WORDS.alreadyRunning, 409);
    return found.tag;
  }

  /** The release's tag for a version the page names: newer than the running one only. */
  async function tagFor(control: ServerControl, asked: string): Promise<string> {
    if (!asked) throw new PanelRefusal(SERVER_WORDS.releaseUnknown, 400);
    const find = async () =>
      (await control.status()).versions.checked?.releases.find(
        (r) => r.tag === asked || versionOf(r.tag) === versionOf(asked),
      );
    // The app keeps the list in memory: a restart (an update, a reboot) empties it. Not in it:
    // ask GitHub again before refusing (owner, 15 November: "it says the version doesnt exist").
    let found = await find();
    if (!found) {
      await control.checkVersions().catch(() => undefined);
      found = await find();
    }
    if (!found) throw new PanelRefusal(SERVER_WORDS.releaseUnknown, 409);
    if (found.relation !== 'newer') {
      throw new PanelRefusal(
        found.relation === 'running' ? SERVER_WORDS.alreadyRunning : SERVER_WORDS.notNewer,
        409,
      );
    }
    return found.tag;
  }

  http.route({
    method: 'POST',
    path: '/server/command',
    ...owner,
    bodyLimit: 4096,
    rateLimit: { perSecond: 0.5, burst: 10 },
    handler: async (req) => {
      const body = (req.body ?? {}) as { cmd?: unknown; args?: unknown };
      const cmd = typeof body.cmd === 'string' ? body.cmd.slice(0, 40) : '';
      const args = (
        body.args && typeof body.args === 'object' && !Array.isArray(body.args) ? body.args : {}
      ) as Record<string, unknown>;
      const text = (v: unknown, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
      const audited = (outcome: string, why?: string, extra: Record<string, unknown> = {}) =>
        host
          .audit({
            actor: `account:${req.session!.accountId}`,
            action: 'site.server.command',
            target: cmd || 'unknown',
            data: { outcome, ...(why && { why }), ...extra },
          })
          .catch(() => undefined);
      const refuse = async (status: number, payload: Record<string, unknown>, why: string) => {
        await audited('refused', why);
        return json(status, payload);
      };

      if (!sameOrigin(req.headers)) {
        return refuse(403, { error: SERVER_WORDS.csrf, code: 'csrf' }, 'csrf');
      }
      if (!(SERVER_COMMANDS as readonly string[]).includes(cmd)) {
        return refuse(400, { error: SERVER_WORDS.unknown }, 'unknown-command');
      }
      const control = host.control;
      if (!control) return refuse(409, { error: SERVER_WORDS.noApp, code: 'no-panel' }, 'no-panel');
      if ((cmd === 'install.start' || cmd === 'install.stop') && !host.apart) {
        return refuse(409, { error: SERVER_WORDS.apart, code: 'apart' }, 'not-apart');
      }
      if (cmd === 'install.update' || cmd === 'install.rollback') {
        const cannot = (await control.status().catch(() => null))?.versions.cannotUpdate;
        if (cannot) return refuse(409, { error: cannot, code: 'cannot-update' }, 'cannot-update');
      }
      if (NEEDS_CODE.has(cmd)) {
        const refused = await codeRefusal(req);
        if (refused) return refuse(refused.status, refused.body, refused.why);
      }

      try {
        switch (cmd as ServerCommand) {
          case 'install.start': {
            const now = await control.status();
            if (now.status !== 'stopped' && now.status !== 'crashed') {
              throw new PanelRefusal(
                now.status === 'running' ? SERVER_WORDS.running : SERVER_WORDS.starting,
                409,
              );
            }
            if (now.busy) throw new PanelRefusal(SERVER_WORDS.busy, 409);
            await control.launch();
            await audited('started');
            break;
          }
          case 'install.stop': {
            if (args.confirm !== true) throw new PanelRefusal(SERVER_WORDS.confirmStop, 400);
            if ((await control.status()).status === 'stopped') {
              throw new PanelRefusal(SERVER_WORDS.stopped, 409);
            }
            const said = text(args.message) || SERVER_WORDS.stopping;
            await control.stop(said);
            await audited('started', undefined, { message: said });
            break;
          }
          case 'game.announce': {
            const message = text(args.message);
            if (!message) throw new PanelRefusal(SERVER_WORDS.announceEmpty, 400);
            await control.announce(message);
            await audited('done', undefined, { message });
            break;
          }
          case 'backup.now': {
            const made = await control.backupNow();
            await audited('done', undefined, { backup: made.name });
            break;
          }
          case 'backup.restore': {
            const name = text(args.backup, 200);
            if (!name) throw new PanelRefusal(SERVER_WORDS.failed, 400);
            // Written first: the restore replaces the database, and this line is in the backup
            // saved just before it.
            await audited('accepted', undefined, { backup: name });
            await control.restore(name);
            break;
          }
          case 'install.restart': {
            if ((await control.status()).status === 'stopped') {
              throw new PanelRefusal(SERVER_WORDS.stoppedUseLaunch, 409);
            }
            await audited('accepted');
            await control.restart();
            break;
          }
          case 'install.update': {
            const tag = await tagFor(control, text(args.release, 100));
            await audited('accepted', undefined, { release: tag });
            await control.update(tag);
            break;
          }
          case 'site.update': {
            const tag = await siteTagFor(control, text(args.release, 100));
            await audited('accepted', undefined, { site: tag });
            await control.updateSite(tag);
            break;
          }
          case 'site.rollback': {
            if (!(await control.status()).site?.previous) {
              throw new PanelRefusal(SERVER_WORDS.noPrevious, 409);
            }
            await audited('accepted');
            await control.goBackSite();
            break;
          }
          case 'install.rollback': {
            const previous = (await control.status()).versions.previous;
            const asked = text(args.release, 100);
            if (!previous) throw new PanelRefusal(SERVER_WORDS.noPrevious, 409);
            if (asked && versionOf(asked) !== versionOf(previous)) {
              throw new PanelRefusal(`${SERVER_WORDS.backOne} ${versionOf(previous)}.`, 409);
            }
            await audited('accepted', undefined, { release: previous });
            await control.goBack();
            break;
          }
        }
      } catch (err) {
        const code =
          err instanceof PanelRefusal
            ? err.status >= 400 && err.status < 600
              ? err.status
              : 502
            : 500;
        const message = err instanceof Error ? err.message : SERVER_WORDS.failed;
        await audited('failed', message.slice(0, 200));
        return json(code === 403 ? 409 : code, { error: message });
      }
      return json(202, { cmd, state: 'accepted' });
    },
  });
}
