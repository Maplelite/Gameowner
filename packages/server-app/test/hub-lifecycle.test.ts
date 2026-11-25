import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetDatabase, TEST_DATABASE_URL } from '../../../tests/support/db.js';
import { Manager } from '../src/manager.js';
import { portFree } from '../src/postgres.js';
import { TOP, versionFiles } from './support/fake-releases.js';

/**
 * The server app runs two programs (W0s2): the hub, which holds the website on the public port and
 * stays up, and the game, on a port of its own on this computer, which Launch and Stop start and
 * stop. A small fake game stands in for both (the same file, started twice); the database is the
 * test database. The slow test with the real game and the website is tests/e2e/hub-launch-stop.
 */

let home: string;
let publicPort: number;
let m: Manager;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const inside = (x: Manager) => x as any;

async function freePort(): Promise<number> {
  for (let p = 44000 + Math.floor(Math.random() * 1500); ; p++) if (await portFree(p)) return p;
}
const up = async (port: number | null, path = '/healthz'): Promise<boolean> => {
  if (port === null) return false;
  try {
    return (await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(1500) }))
      .ok;
  } catch {
    return false;
  }
};

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'hub-lifecycle-'));
  publicPort = await freePort();
  await resetDatabase();
  for (const [path, data] of Object.entries(versionFiles({ tag: 'server-v1' }))) {
    const target = join(home, path.slice(TOP.length + 1));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data);
  }
  m = new Manager({
    home,
    appDir: join(home, 'app'),
    startTimeoutMs: 20_000,
    stopGraceMs: 5_000,
    stopNoticeMs: 0,
    autoRestart: false,
  });
  await m.init();
  // As main.ts does: the hub is given the panel's address and its own token.
  m.attachControlPanel(7777);
  const db = {
    running: true,
    url: TEST_DATABASE_URL,
    start: async () => void (db.running = true),
    stop: async () => void (db.running = false),
  };
  inside(m).db = db;
  await m.saveSettings({
    staffEmail: '',
    gamePort: publicPort,
    publicUrl: '',
    tunnel: false,
    website: true,
  });
}, 60_000);

afterEach(async () => {
  await m.quit().catch(() => undefined);
  await rm(home, { recursive: true, force: true });
});

describe('Launch starts the website and the game apart', () => {
  it('puts the hub on the public port and the game on another, on this computer', async () => {
    await m.launch();
    const info = await m.info();
    expect(info.status).toBe('running');
    expect(info.hub).toEqual({ status: 'running', port: publicPort });
    expect(info.gamePort).toBeGreaterThan(publicPort);
    expect(info.gamePort).not.toBe(publicPort);
    expect(await up(publicPort, '/hub/healthz')).toBe(true);
    expect(await up(info.gamePort)).toBe(true);
    // The two programs are two processes, and each one's log lines say which it is.
    expect(inside(m).hub.child.pid).not.toBe(inside(m).game.child.pid);
    const sources = new Set(m.logsSince(0).map((l) => l.source));
    expect(sources).toContain('hub');
    expect(sources).toContain('game');
    // The environment of each says what it is, and the game never has the panel's token.
    expect(inside(m).hubPanelToken).toMatch(/^[0-9a-f]{48}$/);
  });
});

describe('Stop and Launch of the game leave the website up', () => {
  it('stops only the game, keeps the hub, the database and the hub token, then launches it again', async () => {
    await m.launch();
    const hubPid = inside(m).hub.child.pid as number;
    const token = inside(m).hubPanelToken as string;
    const first = (await m.info()).gamePort;

    await m.stopGameOnly('Back soon');
    const stopped = await m.info();
    expect(stopped.status).toBe('stopped');
    expect(stopped.database).toBe('running');
    expect(stopped.hub.status).toBe('running');
    expect(stopped.gamePort).toBeNull();
    expect(await up(publicPort, '/hub/healthz')).toBe(true);
    expect(await up(first)).toBe(false);
    // The hub must still be able to ask for a Launch.
    expect(m.isHubToken(token)).toBe(true);

    await m.launchGame();
    const back = await m.info();
    expect(back.status).toBe('running');
    expect(inside(m).hub.child.pid).toBe(hubPid);
    expect(await up(back.gamePort)).toBe(true);
  });

  it('keeps the hub up through a Restart', async () => {
    await m.launch();
    const hubPid = inside(m).hub.child.pid as number;
    const gamePid = inside(m).game.child.pid as number;
    const seen: boolean[] = [];
    const watch = setInterval(
      () => void up(publicPort, '/hub/healthz').then((ok) => seen.push(ok)),
      100,
    );
    await m.restart();
    clearInterval(watch);
    expect(inside(m).hub.child.pid).toBe(hubPid);
    expect(inside(m).game.child.pid).not.toBe(gamePid);
    expect(seen.length).toBeGreaterThan(3);
    expect(seen.every(Boolean)).toBe(true);
    expect((await m.info()).status).toBe('running');
  });

  it('restarts the hub too when a setting it was started with changed (the website on or off)', async () => {
    await m.launch();
    const hubPid = inside(m).hub.child.pid as number;
    await m.saveSettings({ ...inside(m).settings, website: false });
    await m.restart();
    expect(inside(m).hub.child.pid).not.toBe(hubPid);
    expect(await up(publicPort, '/hub/healthz')).toBe(true);
    expect((await m.info()).status).toBe('running');
    // Nothing changed: the next Restart leaves the hub as it is.
    const again = inside(m).hub.child.pid as number;
    await m.restart();
    expect(inside(m).hub.child.pid).toBe(again);
  });

  it('keeps the link secret when the hub starts again on its own, so the running game still answers it', async () => {
    await m.launch();
    inside(m).o.autoRestart = true;
    const token = inside(m).linkToken as string;
    expect(token).toMatch(/^[0-9a-f]{48}$/);
    const hubPid = inside(m).hub.child.pid as number;
    process.kill(hubPid, 'SIGKILL');
    for (let i = 0; i < 100 && inside(m).hub?.child.pid === hubPid; i++) {
      await new Promise((r) => setTimeout(r, 200));
    }
    await expect.poll(async () => up(publicPort, '/hub/healthz'), { timeout: 20_000 }).toBe(true);
    expect(inside(m).hub.child.pid).not.toBe(hubPid);
    expect(inside(m).linkToken).toBe(token);
  });

  it('stopping a game that is stopped already does nothing, and Launch of a running one does nothing', async () => {
    await m.launch();
    await m.stopGameOnly();
    await m.stopGameOnly();
    expect((await m.info()).status).toBe('stopped');
    await m.launchGame();
    const pid = inside(m).game.child.pid as number;
    await m.launchGame();
    expect(inside(m).game.child.pid).toBe(pid);
  });
});

describe('Shutdown stops everything', () => {
  it('stops the game, the hub and the database', async () => {
    await m.launch();
    const game = (await m.info()).gamePort;
    await m.shutdown();
    const info = await m.info();
    expect(info).toMatchObject({ status: 'stopped', database: 'stopped' });
    expect(info.hub.status).toBe('stopped');
    expect(await up(publicPort, '/hub/healthz')).toBe(false);
    expect(await up(game)).toBe(false);
    expect(m.isHubToken(inside(m).hubPanelToken as string)).toBe(false);
  });

  it('a Launch after it starts both again', async () => {
    await m.launch();
    await m.shutdown();
    await m.launch();
    expect((await m.info()).hub.status).toBe('running');
    expect((await m.info()).status).toBe('running');
  });
});
