import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetDatabase, TEST_DATABASE_URL, withClient } from '../../../tests/support/db.js';
import { Manager } from '../src/manager.js';
import { startPanel, type Panel } from '../src/panel.js';
import { portFree } from '../src/postgres.js';
import { unpackRelease } from '../src/update.js';
import {
  fakeReleases,
  zipOf,
  type FakeReleases,
  type FakeVersion,
} from './support/fake-releases.js';

/**
 * The Update button, whole: a fake release server (never the real GitHub), the manager, the
 * launcher's swap (the real launcher-core.cjs) and a second manager standing for the program
 * that the launcher starts again. A small fake game stands in for the real one; the database is
 * the test database, so the backups and the restore are real.
 */

interface Core {
  applyPlan(here: string): { ok: boolean };
  rollbackAfterCrash(here: string, code: number | null): boolean;
}
const launcher = createRequire(import.meta.url)(
  resolve(import.meta.dirname, '../../../tools/server-app/launcher-core.cjs'),
) as Core;

let home: string;
let fake: FakeReleases;
let gamePort: number;
let exits: number[];
const managers: Manager[] = [];
const TOKEN = 'ghp_thisisaprivatetoken0123';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const inside = (m: Manager) => m as any;

async function freePort(): Promise<number> {
  for (let p = 41000 + Math.floor(Math.random() * 2000); ; p++) if (await portFree(p)) return p;
}

/** Puts a version in home/app as if it had been unzipped there by hand (the first install). */
async function install(version: FakeVersion): Promise<void> {
  const staged = join(home, '.stage');
  await rm(staged, { recursive: true, force: true });
  const zip = join(home, '.stage.zip');
  await writeFile(zip, zipOf(version));
  await unpackRelease(zip, staged);
  await rm(join(home, 'app'), { recursive: true, force: true });
  await rm(join(home, 'node'), { recursive: true, force: true });
  await cp(join(staged, 'app'), join(home, 'app'), { recursive: true });
  await cp(join(staged, 'node'), join(home, 'node'), { recursive: true });
  await rm(staged, { recursive: true, force: true });
  await rm(zip);
}

/** One start of the app, the way main.ts does it: a new Manager over the folders as they are now. */
async function start(over: { launcherProtocol?: number } = {}): Promise<Manager> {
  const m = new Manager({
    home,
    appDir: join(home, 'app'),
    launcherProtocol: 'launcherProtocol' in over ? over.launcherProtocol : 2,
    exit: (code) => void exits.push(code),
    releaseApi: fake.url,
    releaseTarget: 'linux-x64',
    startTimeoutMs: 15_000,
    stopGraceMs: 5_000,
  });
  await m.init();
  const db = {
    running: true,
    url: TEST_DATABASE_URL,
    start: async () => void (db.running = true),
    stop: async () => void (db.running = false),
  };
  inside(m).db = db;
  managers.push(m);
  return m;
}

/** The launcher, between two starts: does the plan the first one left. */
function swap(): void {
  exits.length = 0;
  expect(launcher.applyPlan(home).ok).toBe(true);
}

const gameSays = async (): Promise<string> =>
  ((await (await fetch(`http://127.0.0.1:${gamePort}/healthz`)).json()) as { version: string })
    .version;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'update-flow-'));
  gamePort = await freePort();
  exits = [];
  fake = await fakeReleases('maplelite/kichicreator-releases', [
    { tag: 'server-v1', notes: 'The first one' },
    { tag: 'server-v2', notes: 'The second one: better' },
  ]);
  await resetDatabase();
  await withClient((c) => c.query(`CREATE TABLE players (name text)`), TEST_DATABASE_URL);
  await withClient((c) => c.query(`INSERT INTO players VALUES ('Kichi')`), TEST_DATABASE_URL);
  await install({ tag: 'server-v1' });
});
afterEach(async () => {
  for (const m of managers.splice(0)) await m.quit().catch(() => undefined);
  await fake.close();
  await rm(home, { recursive: true, force: true });
});

/** The first install, running version 1 with the game up. */
async function runningV1(): Promise<Manager> {
  const m = await start();
  await m.saveSettings({
    staffEmail: '',
    gamePort,
    publicUrl: '',
    tunnel: false,
    releaseToken: TOKEN,
  });
  await m.launch();
  expect(await gameSays()).toBe('server-v1');
  return m;
}

const names = async (dir: string) => (await readdir(join(home, dir))).sort();
const players = async () =>
  (
    await withClient((c) => c.query(`SELECT name FROM players ORDER BY name`), TEST_DATABASE_URL)
  ).rows.map((r: { name: string }) => r.name);
const fileHash = async (path: string) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex');

/** Everything under data/ and backups/ with its hash: it must not change by itself. */
async function snapshot(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const dir of ['data', 'backups']) {
    for (const name of await readdir(join(home, dir), { recursive: true })) {
      const path = join(home, dir, name);
      if ((await readFile(path).catch(() => null)) !== null)
        out[`${dir}/${name}`] = await fileHash(path);
    }
  }
  return out;
}

describe('a good update', () => {
  it('moves from one release to the next and keeps the data and the backups', async () => {
    const m1 = await runningV1();
    await mkdir(join(home, 'backups'), { recursive: true });
    await writeFile(join(home, 'backups', '2026-11-01_10-00-00.dump'), 'an old backup');
    await writeFile(join(home, 'data', 'precious.txt'), 'keys');
    const before = await snapshot();
    // app.json is rewritten by the app itself only when settings are saved: it is not touched here.
    await m1.checkForUpdates();
    const info = (await m1.info()).versions;
    expect(info.running).toBe('server-v1');
    expect(info.checked!.releases.map((r) => [r.tag, r.relation])).toEqual([
      ['server-v2', 'newer'],
      ['server-v1', 'running'],
    ]);
    expect(info.checked!.releases[0]!.notes).toBe('The second one: better');

    await m1.update('server-v2');

    // The first program ended for the launcher; the game is stopped and a backup was saved.
    expect(exits).toEqual([75]);
    expect(await names('backups')).toEqual(
      expect.arrayContaining([
        '2026-11-01_10-00-00.dump',
        expect.stringMatching(/_before-update\.dump$/),
      ]),
    );
    expect(await portFree(gamePort)).toBe(true);
    expect(await readFile(join(home, 'app/release.json'), 'utf8')).toContain('server-v1');

    swap();
    expect(await readFile(join(home, 'app/release.json'), 'utf8')).toContain('server-v2');
    expect(await readFile(join(home, 'app.previous/release.json'), 'utf8')).toContain('server-v1');

    const m2 = await start();
    await m2.resumeUpdate();
    expect(await gameSays()).toBe('server-v2');
    const v = (await m2.info()).versions;
    expect(v.running).toBe('server-v2');
    expect(v.previous).toBe('server-v1');
    expect(v.last).toMatchObject({ ok: true });
    expect(v.last!.message).toMatch(/Updated from server-v1 to server-v2/);
    expect(existsSync(join(home, 'update/state.json'))).toBe(false);
    expect(existsSync(join(home, 'update/next'))).toBe(false);

    // data and backups: every old file is the same; the only new file is the saved-before backup.
    const after = await snapshot();
    for (const [file, hash] of Object.entries(before)) {
      if (file === 'data/app.json') continue; // the app's settings are written by the app
      if (file.startsWith('data/') && !file.startsWith('data/precious')) continue; // lock files
      expect(after[file]).toBe(hash);
    }
    expect(Object.keys(after).filter((f) => f.startsWith('backups/') && !(f in before))).toEqual([
      expect.stringMatching(/backups\/.*_before-update\.dump$/),
    ]);
    expect(await players()).toEqual(['Kichi']);
    expect((await m2.listBackups()).some((b) => b.kind === 'update')).toBe(true);
  });

  it('shows the new version in the panel, with the buttons enabled, and never the token', async () => {
    const m = await runningV1();
    await m.checkForUpdates();
    const page = (await m.info()) as unknown as Record<string, unknown>;
    const json = JSON.stringify(page);
    expect(json).not.toContain(TOKEN);
    expect((page.versions as { source: unknown }).source).toEqual({
      repo: 'maplelite/kichicreator-releases',
      tokenSet: true,
    });
    expect((page.settings as Record<string, unknown>).releaseToken).toBeUndefined();
    expect((page.versions as { cannotUpdate: unknown }).cannotUpdate).toBeNull();

    let panel: Panel | undefined;
    try {
      panel = await startPanel(m, { port: 0 });
      const html = await (await fetch(panel.url)).text();
      expect(html).not.toContain(TOKEN);
      expect(html).not.toMatch(/<button disabled>(Pull from GitHub|Update|Game version)/);
      expect(html).toContain('id="check-updates"');
      // The page's script is one string: a slip in it would break every button, so compile it.
      const script = /<script>([\s\S]*)<\/script>/.exec(html)![1]!;
      expect(() => new Function(script)).not.toThrow();
      const res = await fetch(`${panel.url}api/status`, {
        headers: { 'x-panel-token': panel.token },
      });
      expect(await res.text()).not.toContain(TOKEN);
    } finally {
      await panel?.close();
    }
  });
});

describe('a running version that the release source does not list', () => {
  it('marks the releases built after it as newer, so Update has a target', async () => {
    await install({ tag: 'server-old', builtAt: '2026-11-01T00:00:00Z' });
    const m = await start();
    await m.checkForUpdates();
    const rel = (await m.info()).versions.checked!.releases;
    expect(rel.map((r) => [r.tag, r.relation])).toEqual([
      ['server-v2', 'newer'],
      ['server-v1', 'newer'],
    ]);
  });

  it('marks them unknown without a build time; the page then offers the newest', async () => {
    await install({ tag: 'server-old' });
    const m = await start();
    await m.checkForUpdates();
    const info = await m.info();
    expect(info.versions.checked!.releases.every((r) => r.relation === 'unknown')).toBe(true);
    const panel = await startPanel(m, { port: 0 });
    try {
      const html = await (await fetch(panel.url)).text();
      expect(html).toContain('is not in this list. The newest here is');
    } finally {
      await panel.close();
    }
  });
});

describe('the hub updates the server through the panel with its own token (W0s1, W0s2)', () => {
  it('checks the releases and updates to the newer one from the fake release source, and only that', async () => {
    const m = await start();
    await m.saveSettings({
      staffEmail: '',
      gamePort,
      publicUrl: '',
      tunnel: false,
      releaseToken: TOKEN,
    });
    const panel = await startPanel(m, { port: 0 });
    try {
      m.attachControlPanel(panel.port);
      await m.launch();
      const token = inside(m).hubPanelToken as string;
      expect(token).toMatch(/^[0-9a-f]{48}$/);
      expect(token).not.toBe(panel.token);
      expect(m.isHubToken(token)).toBe(true);
      expect(m.isHubToken('')).toBe(false);
      const call = (method: string, path: string, body?: unknown) =>
        fetch(`${panel.url}${path}`, {
          method,
          headers: { 'x-panel-token': token, 'content-type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      // It may not stop or launch the server, or read the settings.
      expect((await call('POST', 'api/shutdown', {})).status).toBe(403);
      expect((await call('POST', 'api/launch', {})).status).toBe(403);
      expect((await call('GET', 'api/keys')).status).toBe(403);
      expect(await gameSays()).toBe('server-v1');
      // It may check the releases, and update.
      expect((await call('POST', 'api/versions/check', {})).status).toBe(200);
      const status = (await (await call('GET', 'api/status')).json()) as {
        versions: { checked: { releases: { tag: string; relation: string }[] } };
      };
      expect(status.versions.checked.releases.map((r) => [r.tag, r.relation])).toEqual([
        ['server-v2', 'newer'],
        ['server-v1', 'running'],
      ]);
      expect((await call('POST', 'api/update', { tag: 'server-v2' })).status).toBe(202);
      const end = Date.now() + 60_000;
      while (exits.length === 0 && Date.now() < end) await new Promise((r) => setTimeout(r, 200));
      expect(exits).toEqual([75]);
      // The hub stopped with the app: its token is no good any more.
      expect(m.isHubToken(token)).toBe(false);
      expect((await call('GET', 'api/status')).status).toBe(403);
    } finally {
      await panel.close();
    }
  });
});

describe('the update routes of the panel', () => {
  it('refuse a call with no token, a wrong token or a foreign origin, before anything is fetched', async () => {
    const m = await runningV1();
    await m.checkForUpdates();
    const panel = await startPanel(m, { port: 0 });
    try {
      fake.requests.length = 0;
      exits.length = 0;
      const post = (path: string, headers: Record<string, string>) =>
        fetch(`${panel.url}${path.slice(1)}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers },
          body: JSON.stringify({ tag: 'server-v2' }),
        });
      for (const path of ['/api/update', '/api/go-back', '/api/versions/check']) {
        expect((await post(path, {})).status).toBe(403);
        expect((await post(path, { 'x-panel-token': 'wrong' })).status).toBe(403);
        expect(
          (await post(path, { 'x-panel-token': panel.token, origin: 'https://evil.example' }))
            .status,
        ).toBe(403);
      }
      expect(fake.requests).toEqual([]);
      expect(exits).toEqual([]);
      expect(await gameSays()).toBe('server-v1');
    } finally {
      await panel.close();
    }
  });
});

describe('the fake release server', () => {
  it('builds the same zip whenever it is asked, so a checksum made on one request matches the zip of the next', () => {
    // The checksum file and the zip are two requests and each builds the zip again. A zip
    // records when its files were made (to 2 seconds): two requests either side of that step
    // gave a zip that did not match its own checksum, and an update test failed now and then.
    vi.useFakeTimers({ now: new Date(2026, 10, 11, 10, 0, 0), toFake: ['Date'] });
    try {
      const first = zipOf({ tag: 'server-v3' });
      vi.setSystemTime(new Date(2026, 10, 11, 10, 0, 2));
      expect(Buffer.from(zipOf({ tag: 'server-v3' })).equals(Buffer.from(first))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a download that is not what the release says', () => {
  async function refused(version: FakeVersion, why: RegExp): Promise<void> {
    fake.versions.push(version);
    const m = await runningV1();
    const before = await snapshot();
    const backupsBefore = await names('backups');
    await expect(m.update(version.tag)).rejects.toThrow(why);
    // Nothing was changed: the same version, the game still running, no exit, no backup, nothing left over.
    expect(exits).toEqual([]);
    expect(await gameSays()).toBe('server-v1');
    expect(await readFile(join(home, 'app/release.json'), 'utf8')).toContain('server-v1');
    expect(existsSync(join(home, 'app.previous'))).toBe(false);
    expect(await names('backups')).toEqual(backupsBefore);
    expect(existsSync(join(home, 'update/state.json'))).toBe(false);
    expect(existsSync(join(home, 'update/plan.json'))).toBe(false);
    expect(existsSync(join(home, 'update/next'))).toBe(false);
    expect(existsSync(join(home, 'update/download'))).toBe(false);
    const after = await snapshot();
    for (const [file, hash] of Object.entries(before)) {
      if (file.startsWith('backups/')) expect(after[file]).toBe(hash);
    }
    expect(m.currentStatus).toBe('running');
  }

  it('refuses a zip with one changed byte', async () => {
    await refused({ tag: 'server-v3', tamper: true }, /does not match its checksum/);
  });

  it('refuses a zip that does not match the checksum file', async () => {
    await refused({ tag: 'server-v3', wrongSum: true }, /does not match its checksum/);
  });

  it('refuses a release with no checksum file', async () => {
    await refused({ tag: 'server-v3', noSums: true }, /no checksum file/);
  });

  it('refuses a zip that says it is another version', async () => {
    await refused({ tag: 'server-v3', insideTag: 'server-v1' }, /says it is server-v1/);
  });

  it('refuses a version that needs a newer program file (.exe)', async () => {
    await refused({ tag: 'server-v3', launcher: 3 }, /newer program file/);
  });

  it('refuses a zip with a file that would land outside the folders', async () => {
    await refused({ tag: 'server-v3', files: { 'app/../../evil.txt': 'x' } }, /does not belong/);
    expect(existsSync(join(home, '..', 'evil.txt'))).toBe(false);
  });

  it('refuses a version that is not in the list any more', async () => {
    const m = await runningV1();
    await expect(m.update('server-v9')).rejects.toThrow(/not among the released versions/);
    expect(exits).toEqual([]);
  });
});

describe('a new version that does not start', () => {
  it('goes back to the old version by itself, puts the data back, and the game runs again', async () => {
    fake.versions.push({ tag: 'server-v3', game: 'broken' });
    const m1 = await runningV1();
    await m1.update('server-v3');
    expect(exits).toEqual([75]);
    swap();

    // The new version "migrated" the database before it failed to start.
    await withClient(
      (c) => c.query(`INSERT INTO players VALUES ('Half-migrated')`),
      TEST_DATABASE_URL,
    );
    expect(await players()).toEqual(['Half-migrated', 'Kichi']);

    // The new program starts the game, sees it end, and asks the launcher for the old version.
    const m3 = await start();
    await m3.resumeUpdate();
    expect(exits).toEqual([75]);
    expect(m3.currentStatus).toBe('stopped');
    expect(await readFile(join(home, 'app/release.json'), 'utf8')).toContain('server-v3');
    expect(JSON.parse(await readFile(join(home, 'update/state.json'), 'utf8'))).toMatchObject({
      stage: 'undoing',
      restore: true,
    });
    swap();
    expect(await readFile(join(home, 'app/release.json'), 'utf8')).toContain('server-v1');

    // The old program is back: it says so, restores the backup and starts the game.
    const m1b = await start();
    await m1b.resumeUpdate();
    expect(await gameSays()).toBe('server-v1');
    expect(m1b.currentStatus).toBe('running');
    expect(await players()).toEqual(['Kichi']);
    const info = await m1b.info();
    expect(info.error).toMatch(/did not start on server-v3/);
    expect(info.error).toMatch(/server-v1 is back/);
    expect(info.versions.last).toMatchObject({ ok: false });
    expect(info.versions.running).toBe('server-v1');
    expect(info.versions.previous).toBeNull();
    const log = m1b
      .logsSince(0)
      .map((l) => l.text)
      .join('\n');
    expect(log).toMatch(/Putting the data back as it was before the update/);
    expect(existsSync(join(home, 'update/state.json'))).toBe(false);
    expect(existsSync(join(home, 'app.previous'))).toBe(false);
  });

  it('goes back by itself when the new program ends before it can say anything', async () => {
    const m1 = await runningV1();
    await m1.update('server-v2');
    swap();
    // The new program crashes at once; the launcher sees it and undoes the swap.
    expect(launcher.rollbackAfterCrash(home, 1)).toBe(true);
    expect(await readFile(join(home, 'app/release.json'), 'utf8')).toContain('server-v1');
    const m1b = await start();
    await m1b.resumeUpdate();
    expect(await gameSays()).toBe('server-v1');
    const info = await m1b.info();
    expect(info.error).toMatch(/stopped while starting/);
    expect(info.versions.last).toMatchObject({ ok: false });
    expect(await players()).toEqual(['Kichi']);
  });

  it('keeps going as before when the launcher could not move the folders', async () => {
    const m1 = await runningV1();
    await m1.update('server-v2');
    await rm(join(home, 'update/next/node'), { recursive: true }); // as if the staged copy were damaged
    exits.length = 0;
    expect(launcher.applyPlan(home).ok).toBe(false);
    const again = await start();
    await again.resumeUpdate();
    expect(await gameSays()).toBe('server-v1');
    expect((await again.info()).error).toMatch(/Nothing was changed; server-v1 still runs/);
  });
});

describe('a state file that is older than the folders', () => {
  it('says nothing was changed when the swap never happened, and does not claim an update', async () => {
    const m1 = await runningV1();
    await m1.update('server-v2');
    exits.length = 0;
    // The launcher was killed before it did anything: the old version starts again.
    const again = await start();
    expect(await again.resumeUpdate()).toBe(true);
    expect(await gameSays()).toBe('server-v1');
    const info = await again.info();
    expect(info.versions.last).toMatchObject({ ok: false });
    expect(info.versions.last?.message).toMatch(/Nothing was changed; server-v1 still runs/);
    expect(existsSync(join(home, 'update/state.json'))).toBe(false);
    expect(existsSync(join(home, 'update/plan.json'))).toBe(false);
    expect(existsSync(join(home, 'update/next'))).toBe(false);
  });

  it('asks again for the way back when the broken new version still runs', async () => {
    const m1 = await runningV1();
    await m1.update('server-v2');
    swap();
    // The way back was asked for, but the launcher was cut off and the new folders stayed.
    await writeFile(
      join(home, 'update/state.json'),
      JSON.stringify({
        stage: 'undoing',
        kind: 'update',
        from: 'server-v1',
        to: 'server-v2',
        backup: null,
        restore: true,
      }),
    );
    const m2 = await start();
    expect(await m2.resumeUpdate()).toBe(true);
    expect(exits).toEqual([75]);
    expect(JSON.parse(await readFile(join(home, 'update/plan.json'), 'utf8'))).toMatchObject({
      action: 'undo-update',
      after: 'rolledback',
    });
    expect(m2.currentStatus).toBe('stopped');
  });
});

describe('Game version: going back', () => {
  it('goes back to the previous version with a backup first, and forward again', async () => {
    const m1 = await runningV1();
    await m1.update('server-v2');
    swap();
    const m2 = await start();
    await m2.resumeUpdate();
    expect(await gameSays()).toBe('server-v2');

    const backupsBefore = await names('backups');
    await m2.goBack();
    expect(exits).toEqual([75]);
    expect((await names('backups')).length).toBe(backupsBefore.length + 1);
    swap();
    const m1b = await start();
    await m1b.resumeUpdate();
    expect(await gameSays()).toBe('server-v1');
    const v = (await m1b.info()).versions;
    expect(v).toMatchObject({ running: 'server-v1', previous: 'server-v2' });
    expect(v.last!.message).toMatch(/Went back from server-v2 to server-v1/);
    expect(await players()).toEqual(['Kichi']);

    // And forward again with the same button.
    await m1b.goBack();
    swap();
    const m2b = await start();
    await m2b.resumeUpdate();
    expect(await gameSays()).toBe('server-v2');
  });

  it('has nothing to go back to on a first install', async () => {
    const m = await runningV1();
    await expect(m.goBack()).rejects.toThrow(/no previous version/);
    expect(exits).toEqual([]);
    expect(await gameSays()).toBe('server-v1');
  });

  it('returns to the version that ran when the older one will not start', async () => {
    const m1 = await runningV1();
    await m1.update('server-v2');
    swap();
    const m2 = await start();
    await m2.resumeUpdate();
    // The previous version cannot start against the newer data.
    await writeFile(join(home, 'app.previous/packages/core/src/main.ts'), 'process.exit(1);\n');
    await m2.goBack();
    swap();
    const old = await start();
    await old.resumeUpdate();
    expect(exits).toEqual([75]);
    swap();
    const back = await start();
    await back.resumeUpdate();
    expect(await gameSays()).toBe('server-v2');
    expect((await back.info()).error).toMatch(/did not start on server-v1/);
    expect(await players()).toEqual(['Kichi']);
  });
});

describe('where an update cannot work', () => {
  it('says why when the program file (.exe) is too old, or the app was not started from it', async () => {
    const old = await start({ launcherProtocol: 1 });
    expect((await old.info()).versions.cannotUpdate).toMatch(/older and cannot change/);
    await expect(old.update('server-v2')).rejects.toThrow(/older and cannot change/);
    await expect(old.goBack()).rejects.toThrow();
    const dev = await start({ launcherProtocol: undefined });
    expect((await dev.info()).versions.cannotUpdate).toMatch(/not started from the program file/);
    await expect(dev.update('server-v2')).rejects.toThrow(/not started from the program file/);
    expect(exits).toEqual([]);
  });

  it('can still list the versions', async () => {
    const old = await start({ launcherProtocol: 1 });
    await old.checkForUpdates();
    expect((await old.info()).versions.checked!.releases).toHaveLength(2);
  });

  it('starts when the update left a folder with nothing to finish', async () => {
    await mkdir(join(home, 'update/next'), { recursive: true });
    const m = await start();
    expect(await m.resumeUpdate()).toBe(false);
    expect(existsSync(join(home, 'update/next'))).toBe(false);
  });
});

describe('the release token', () => {
  it('is kept in app.json, sent only as a bearer token to the API, and not written to the log', async () => {
    fake.requireToken = TOKEN;
    fake.redirectDownloads = true;
    const m = await runningV1();
    expect(JSON.parse(await readFile(join(home, 'data/app.json'), 'utf8')).releaseToken).toBe(
      TOKEN,
    );
    await m.checkForUpdates();
    await m.update('server-v2');
    swap();
    const m2 = await start();
    await m2.resumeUpdate();
    for (const manager of [m, m2]) {
      const log = JSON.stringify(manager.logsSince(0));
      expect(log).not.toContain(TOKEN);
      expect(JSON.stringify(await manager.info())).not.toContain(TOKEN);
    }
    expect(fake.requests.filter((r) => r.host?.startsWith('localhost'))).not.toHaveLength(0);
    expect(
      fake.requests.filter((r) => r.host?.startsWith('localhost')).every((r) => !r.authorization),
    ).toBe(true);
  });

  it('is cut out of an error that would carry it, and a wrong token says so in words', async () => {
    const m = await runningV1();
    fake.requireToken = 'a-different-token';
    const err = await m.checkForUpdates().catch((e: Error) => e);
    expect((err as Error).message).toMatch(/cannot read it/);
    expect((err as Error).message).not.toContain(TOKEN);
    inside(m).log('app', `something said ${TOKEN}`);
    expect(JSON.stringify(m.logsSince(0))).not.toContain(TOKEN);
  });

  it('keeps the saved token when settings are saved without one, and removes it when asked', async () => {
    const m = await runningV1();
    const form = { staffEmail: '', gamePort, publicUrl: '', tunnel: false };
    await m.saveSettings({ ...form, releaseRepo: 'someone/else-releases' });
    expect(inside(m).settings.releaseToken).toBe(TOKEN);
    expect((await m.info()).settings.releaseRepo).toBe('someone/else-releases');
    await m.saveSettings({ ...form, clearReleaseToken: true });
    expect(inside(m).settings.releaseToken).toBe('');
    expect((await m.info()).versions.source.tokenSet).toBe(false);
    expect((await m.info()).settings.releaseRepo).toBe('someone/else-releases');
    await expect(m.saveSettings({ ...form, releaseRepo: 'not a repo' })).rejects.toThrow(
      /owner\/name/,
    );
    await expect(m.saveSettings({ ...form, releaseToken: 'has spaces in it' })).rejects.toThrow(
      /does not look like a GitHub token/,
    );
  });
});

describe('the backup settings and an update (H4g)', () => {
  const backups = {
    scheduled: false,
    schedule: { kind: 'weekly', days: [1, 4], time: '22:00' },
    keep: { kind: 'newest', count: 30 },
    beforeUpdate: false,
    beforeRestore: true,
    beforeShutdown: true,
  };

  it('updates with the before-update backup off, says no backup was made, and keeps the settings', async () => {
    const m1 = await runningV1();
    await m1.saveSettings({ staffEmail: '', gamePort, publicUrl: '', tunnel: false, backups });
    await m1.update('server-v2');

    expect(exits).toEqual([75]);
    expect(existsSync(join(home, 'backups'))).toBe(true);
    expect((await names('backups')).filter((n) => n.endsWith('_before-update.dump'))).toEqual([]);
    const log = m1
      .logsSince(0)
      .map((l) => l.text)
      .join('\n');
    expect(log).toMatch(
      /No backup of this install was made before the update: it is turned off in Backups/,
    );
    expect(JSON.parse(await readFile(join(home, 'update/state.json'), 'utf8'))).toMatchObject({
      backup: null,
    });

    swap();
    const m2 = await start();
    await m2.resumeUpdate();
    expect(await gameSays()).toBe('server-v2');
    expect((await m2.info()).versions.last).toMatchObject({ ok: true });
    expect((await m2.info()).settings.backups).toEqual(backups);
    expect(await players()).toEqual(['Kichi']);
  });

  it('restores and shuts down with no backup when those are off, and says so', async () => {
    const m = await runningV1();
    const saved = await m.backupNow();
    const off = { ...backups, beforeRestore: false, beforeShutdown: false };
    await m.saveSettings({ staffEmail: '', gamePort, publicUrl: '', tunnel: false, backups: off });
    await m.restore(saved.name);
    expect(await gameSays()).toBe('server-v1');
    await m.shutdown();
    expect(await names('backups')).toEqual([saved.name]);
    const log = m
      .logsSince(0)
      .map((l) => l.text)
      .join('\n');
    expect(log).toMatch(/No backup of the current state was made: it is turned off in Backups/);
    expect(log).toMatch(/No backup was made before the shutdown: it is turned off in Backups/);
  });
});
