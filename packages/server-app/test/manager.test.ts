import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetDatabase, TEST_DATABASE_URL, withClient } from '../../../tests/support/db.js';
import { Manager } from '../src/manager.js';
import { backupName } from '../src/rotation.js';
import { defaultSettings } from '../src/settings.js';

/** The manager's own rules, without starting Postgres or the game. */

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'manager-'));
  await mkdir(join(home, 'backups'), { recursive: true });
});
afterEach(async () => {
  vi.useRealTimers();
  await rm(home, { recursive: true, force: true });
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const inside = (m: Manager) => m as any;

describe('starting the game again after a crash', () => {
  function crashed() {
    const m = new Manager({ home, appDir: home });
    const launch = vi.spyOn(m, 'launch').mockResolvedValue();
    return { m, launch };
  }

  it('waits for a backup that is running instead of dropping the restart', async () => {
    vi.useFakeTimers();
    const { m, launch } = crashed();
    inside(m).busy = 'Saving a backup';
    inside(m).armRestart();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(launch).not.toHaveBeenCalled();
    inside(m).busy = null;
    await vi.advanceTimersByTimeAsync(3_100);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it('does not start it when the owner shut down meanwhile', async () => {
    vi.useFakeTimers();
    const { m, launch } = crashed();
    inside(m).armRestart();
    inside(m).cancelRestart();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(launch).not.toHaveBeenCalled();
    // Nor does a timer that fires while the game is not stopped, or the app is closing.
    inside(m).armRestart();
    inside(m).quitting = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(launch).not.toHaveBeenCalled();
  });
});

describe('backups the manager makes', () => {
  async function manager() {
    await resetDatabase();
    await withClient((c) => c.query(`CREATE TABLE t (a int)`), TEST_DATABASE_URL);
    const m = new Manager({ home, appDir: home });
    inside(m).db = { running: true, url: TEST_DATABASE_URL };
    // No init() here (it would tidy the backups folder these tests fill), so the settings the
    // keeping rules read (H4g) are set by hand: the defaults, as a new install has them.
    inside(m).settings = defaultSettings();
    return m;
  }
  const names = async () => (await readdir(join(home, 'backups'))).sort();

  it('never writes over a save that exists: the save before an undo keeps the first state', async () => {
    const m = await manager();
    const a = await inside(m).doBackup(true);
    const b = await inside(m).doBackup(true);
    const c = await inside(m).doBackup(true);
    expect(new Set([a.name, b.name, c.name]).size).toBe(3);
    expect(await names()).toHaveLength(3);
  });

  it('does not thin the backups while it makes the save before a restore', async () => {
    const m = await manager();
    // A week of saves from 35 days ago: the keeping rules would delete every one of them.
    const old = new Date(Date.now() - 35 * 86_400_000);
    for (let i = 0; i < 12; i++) {
      const name = backupName(new Date(old.getTime() + i * 900_000));
      await writeFile(join(home, 'backups', name), 'x');
    }
    await inside(m).doBackup(true);
    expect(await names()).toHaveLength(13);
    // A normal save thins, but the newest 10 stay however old.
    await inside(m).doBackup(false);
    expect(await names()).toHaveLength(10);
  });

  it('removes the half-written saves a killed app left', async () => {
    const m = await manager();
    await writeFile(join(home, 'backups', '2026-11-07_14-30-05.dump.partial'), 'x');
    await writeFile(join(home, 'backups', '2026-11-07_14-30-05.dump'), 'x');
    await m.cleanPartials();
    expect(await names()).toEqual(['2026-11-07_14-30-05.dump']);
  });

  it('keeps its folders for its owner only (Linux)', async () => {
    if (process.platform === 'win32') return;
    const m = new Manager({ home: join(home, 'fresh'), appDir: home });
    await m.init();
    expect((await stat(join(home, 'fresh', 'backups'))).mode & 0o077).toBe(0);
    expect((await stat(join(home, 'fresh', 'data'))).mode & 0o077).toBe(0);
    expect((await stat(join(home, 'fresh', 'data', 'app.json'))).mode & 0o077).toBe(0);
  });
});
