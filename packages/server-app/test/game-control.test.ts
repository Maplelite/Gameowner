import { afterEach, describe, expect, it } from 'vitest';
import { gameEnv, type GameEnvInput } from '@mmorpg/agent';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HUB_ROUTES, startPanel, startPanelForGame, type Panel } from '../src/panel.js';

/**
 * W0s1, W0s2: the hub (the website apart from the game) asks the server app that started it,
 * through the control panel, with a token made for that purpose only. The panel accepts that token
 * for a closed list of routes: the Server tab's, with Launch and Stop of the game, and nothing else.
 */

const GAME_TOKEN = 'game-token-0123456789abcdef0123';

const input: GameEnvInput = {
  databaseUrl: 'postgres://x',
  port: 3000,
  secretsKey: 'k',
  staffEmail: 'owner@example.com',
  publicUrl: '',
  adminToken: 'admin-token-0123456789abcdef0123',
  clientDir: 'c',
  editorDir: 'e',
};

describe('the hub is given the panel address and its own token, the game is not', () => {
  it('puts both in the hub environment, and nothing when there is no panel', () => {
    const env = gameEnv({
      ...input,
      role: 'hub',
      panelUrl: 'http://127.0.0.1:7777',
      panelToken: GAME_TOKEN,
    });
    expect(env.PANEL_URL).toBe('http://127.0.0.1:7777');
    expect(env.PANEL_TOKEN).toBe(GAME_TOKEN);
    const bare = gameEnv({ ...input, role: 'hub' }, { PANEL_URL: 'x', PANEL_TOKEN: 'y' });
    expect(bare.PANEL_URL).toBeUndefined();
    expect(bare.PANEL_TOKEN).toBeUndefined();
  });

  it('keeps the panel address and token away from the game, and the local door away from the hub', () => {
    const both = {
      ...input,
      hubToken: 'link-token-0123456789abcdef0123',
      panelUrl: 'http://127.0.0.1:7777',
      panelToken: GAME_TOKEN,
    };
    const game = gameEnv({ ...both, role: 'game', port: 3001, publicPort: 3000 });
    expect(game.PANEL_URL).toBeUndefined();
    expect(game.PANEL_TOKEN).toBeUndefined();
    expect(game).toMatchObject({
      SERVER_MODE: 'game',
      HOST: '127.0.0.1',
      PORT: '3001',
      TRUST_PROXY: '1',
      HUB_TOKEN: both.hubToken,
      ADMIN_TOKEN: input.adminToken,
      SEED_EMPTY: '1',
      // Links in mails and the editor's Play from here name the public port, not the game's.
      PUBLIC_URL: 'http://localhost:3000',
    });
    const hub = gameEnv({ ...both, role: 'hub', port: 3000 });
    expect(hub).toMatchObject({ SERVER_MODE: 'hub', PORT: '3000', HUB_TOKEN: both.hubToken });
    expect(hub.HOST).toBeUndefined();
    expect(hub.ADMIN_TOKEN).toBeUndefined();
    expect(hub.SEED_EMPTY).toBeUndefined();
    // No proxy is believed in front of the hub unless the owner says a tunnel is.
    expect(hub.TRUST_PROXY).toBeUndefined();
    expect(gameEnv({ ...both, role: 'hub', tunnel: true }).TRUST_PROXY).toBe('1');
  });

  it('keeps the one-process environment as it was when no role is given', () => {
    const env = gameEnv({ ...input, panelUrl: 'http://127.0.0.1:7777', panelToken: GAME_TOKEN });
    expect(env.SERVER_MODE).toBeUndefined();
    expect(env.HUB_TOKEN).toBeUndefined();
    expect(env.PANEL_TOKEN).toBe(GAME_TOKEN);
  });
});

type Calls = [string, ...unknown[]][];

function fakeManager(calls: Calls) {
  const info = {
    status: 'running',
    hub: { status: 'running', port: 3000 },
    gamePort: 3001,
    busy: null,
    error: null,
    players: 2,
    startedAt: '2026-11-11T10:00:00.000Z',
    uptimeSeconds: 5,
    settings: { staffEmail: 'owner@example.com', releaseRepo: 'a/b' },
    addresses: { players: 'http://x/' },
    backups: { count: 1, lastAt: null, nextAt: null, everyMinutes: 15 },
    lastAnnouncement: null,
    lastSave: null,
    versions: { running: 'server-1', previous: null, checked: null },
  };
  const rec =
    (name: string, value: unknown = { ok: true }) =>
    (...a: unknown[]) => {
      calls.push([name, ...a]);
      return Promise.resolve(value);
    };
  return {
    info: rec('info', info),
    logsSince: (id: number) => (
      calls.push(['logs', id]),
      [{ id: 1, at: 'x', source: 'game', text: 'hi' }]
    ),
    listBackups: rec('listBackups', []),
    backupNow: rec('backupNow', { name: 'b', at: 'x', size: 1, pinned: false, kind: null }),
    checkForUpdates: rec('checkForUpdates'),
    update: rec('update'),
    goBack: rec('goBack'),
    checkSiteUpdates: rec('checkSiteUpdates'),
    updateSite: rec('updateSite'),
    goBackSite: rec('goBackSite'),
    restore: rec('restore'),
    restart: rec('restart'),
    launchGame: rec('launchGame'),
    stopGameOnly: rec('stopGameOnly'),
    announce: rec('announce'),
    launch: rec('launch'),
    shutdown: rec('shutdown'),
    saveGame: rec('saveGame'),
    gameZip: rec('gameZip', { name: 'g.zip', data: Buffer.from('z') }),
    saveSettings: rec('saveSettings'),
    reportFailure: () => undefined,
    isHubToken: (t: string) => t === GAME_TOKEN,
    keys: {
      signIn: rec('keys.signIn', {}),
      list: rec('keys.list', {}),
      saveSignIn: rec('keys.saveSignIn', {}),
      set: rec('keys.set'),
      clear: rec('keys.clear'),
      test: rec('keys.test'),
    },
  };
}

let panel: Panel | undefined;
afterEach(async () => {
  await panel?.close();
  panel = undefined;
});

async function open() {
  const calls: Calls = [];
  panel = await startPanel(fakeManager(calls) as never, { port: 0 });
  const call = (method: string, path: string, token: string | null, body?: unknown) =>
    fetch(`http://127.0.0.1:${panel!.port}${path}`, {
      method,
      headers: {
        ...(token !== null && { 'x-panel-token': token }),
        'content-type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { calls, call };
}

const ALLOWED: [string, string, unknown?][] = [
  ['GET', '/api/status'],
  ['GET', '/api/logs?since=0'],
  ['GET', '/api/backups'],
  ['POST', '/api/backups', {}],
  ['POST', '/api/restore', { name: 'x.dump' }],
  ['POST', '/api/versions/check', {}],
  ['POST', '/api/update', { tag: 'server-2' }],
  ['POST', '/api/go-back', {}],
  ['POST', '/api/restart', {}],
  ['POST', '/api/announce', { text: 'hi' }],
  // W0s2: Launch and Stop of the game (the hub stays up), and nothing of the app itself.
  ['POST', '/api/game/launch', {}],
  ['POST', '/api/game/stop', { message: 'Back soon' }],
  // The website's own version, apart from the game's (owner, 16 November).
  ['POST', '/api/site/check', {}],
  ['POST', '/api/site/update', { tag: 'site-2' }],
  ['POST', '/api/site/go-back', {}],
];
const REFUSED: [string, string, unknown?][] = [
  ['GET', '/api/sign-in'],
  ['GET', '/api/keys'],
  ['POST', '/api/launch', {}],
  ['POST', '/api/shutdown', {}],
  ['POST', '/api/save-game', {}],
  ['POST', '/api/game-zip', {}],
  ['POST', '/api/settings', { staffEmail: 'x@example.com' }],
  ['POST', '/api/sign-in/settings', {}],
  ['POST', '/api/keys/set', { id: 'a', value: 'b' }],
  ['POST', '/api/keys/clear', { id: 'a' }],
  ['POST', '/api/keys/test', { id: 'a' }],
  ['POST', '/api/quit', {}],
];

describe('the panel and the hub token', () => {
  it('lists exactly the closed set of routes the website may use, with launch and stop', () => {
    expect([...HUB_ROUTES].sort()).toEqual(
      ALLOWED.map(([m, p]) => `${m} ${p.split('?')[0]}`).sort(),
    );
  });

  it.each(ALLOWED)('accepts the hub token for %s %s', async (method, path, body) => {
    const { call } = await open();
    const res = await call(method, path, GAME_TOKEN, body);
    expect(res.status).toBeLessThan(300);
  });

  it.each(REFUSED)(
    'refuses the hub token for %s %s, and does nothing',
    async (method, path, body) => {
      const { call, calls } = await open();
      const res = await call(method, path, GAME_TOKEN, body);
      expect(res.status).toBe(403);
      expect(calls.map((c) => c[0]).filter((n) => n !== 'info')).toEqual([]);
    },
  );

  it('refuses a wrong or missing token on every route', async () => {
    const { call, calls } = await open();
    for (const [m, p, b] of [...ALLOWED, ...REFUSED]) {
      expect((await call(m, p, 'wrong-token', b)).status).toBe(403);
      expect((await call(m, p, null, b)).status).toBe(403);
      expect((await call(m, p, '', b)).status).toBe(403);
    }
    expect(calls).toEqual([]);
  });

  it('keeps the page token for everything, as before', async () => {
    const { call } = await open();
    for (const [m, p, b] of REFUSED.filter(
      ([, p]) => !p.includes('quit') && !p.includes('shutdown'),
    )) {
      expect((await call(m, p, panel!.token, b)).status, `${m} ${p}`).toBeLessThan(300);
    }
  });

  it('gives the hub a status without the settings and addresses, and never a token', async () => {
    const { call } = await open();
    const body = (await (await call('GET', '/api/status', GAME_TOKEN)).json()) as Record<
      string,
      unknown
    >;
    expect(body.status).toBe('running');
    expect(body.gamePort).toBe(3001);
    expect(body.players).toBe(2);
    expect(body).not.toHaveProperty('settings');
    expect(body).not.toHaveProperty('addresses');
    expect(JSON.stringify(body)).not.toContain(GAME_TOKEN);
    expect(JSON.stringify(body)).not.toContain(panel!.token);
  });
});

describe('the panel is always given to the game it starts', () => {
  it('startPanelForGame attaches the panel it started, and main.ts uses it', async () => {
    const calls: Calls = [];
    const manager = {
      ...fakeManager(calls),
      attachControlPanel: (port: number) => void calls.push(['attach', port]),
    };
    const panel = await startPanelForGame(manager as never, { port: 0 });
    try {
      expect(calls.filter((c) => c[0] === 'attach')).toEqual([['attach', panel.port]]);
    } finally {
      await panel.close();
    }
    const main = readFileSync(join(import.meta.dirname, '../src/main.ts'), 'utf8');
    expect(main).toContain('startPanelForGame(manager');
    expect(main).not.toMatch(/\bstartPanel\(/);
  });
});

describe('Launch and Stop through the panel (W0s2)', () => {
  it('starts and stops only the game, with the message the owner wrote', async () => {
    const { call, calls } = await open();
    expect((await call('POST', '/api/game/launch', GAME_TOKEN, {})).status).toBe(202);
    expect(
      (await call('POST', '/api/game/stop', GAME_TOKEN, { message: 'Back soon' })).status,
    ).toBe(202);
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.filter(([n]) => n !== 'info')).toEqual([
      ['launchGame'],
      ['stopGameOnly', 'Back soon'],
    ]);
  });
});
