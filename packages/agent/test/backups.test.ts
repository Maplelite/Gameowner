import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Install } from '../src/install.js';
import {
  backupName,
  KEEP_NEWEST,
  keepBackups,
  nextBackupAt,
  rotate,
  type BackupEntry,
} from '../src/rotation.js';
import {
  checkBackupSettings,
  checkEditable,
  defaultBackupSettings,
  loadSettings,
  type BackupSchedule,
  type BackupSettings,
} from '../src/settings.js';

/**
 * Backups, optional and timed (H4g, owner: "Make backups optional and be able to set time"):
 * when the scheduled ones are due, which are kept, the switches for the ones before an update,
 * a restore and a shutdown, and the settings that hold them. Times are local, as on the PC.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const local = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) =>
  new Date(y, mo - 1, d, h, mi, s);

describe('when the next scheduled backup is due', () => {
  it('every 15 minutes: the next quarter hour, and past midnight the first quarter of the next day', () => {
    const every15 = { kind: 'every', minutes: 15 } as const;
    expect(nextBackupAt(every15, local(2026, 11, 11, 10, 7))).toEqual(local(2026, 11, 11, 10, 15));
    expect(nextBackupAt(every15, local(2026, 11, 11, 10, 15))).toEqual(local(2026, 11, 11, 10, 30));
    expect(nextBackupAt(every15, local(2026, 11, 11, 23, 50))).toEqual(local(2026, 11, 12, 0, 0));
  });

  it('every 3 hours: counted from midnight, and over a month end', () => {
    const every3h = { kind: 'every', minutes: 180 } as const;
    expect(nextBackupAt(every3h, local(2026, 11, 11, 10, 7))).toEqual(local(2026, 11, 11, 12, 0));
    expect(nextBackupAt(every3h, local(2026, 11, 30, 22, 0))).toEqual(local(2026, 12, 1, 0, 0));
    // A step that does not divide the day starts again at midnight.
    const every5h = { kind: 'every', minutes: 300 } as const;
    expect(nextBackupAt(every5h, local(2026, 11, 11, 21, 0))).toEqual(local(2026, 11, 12, 0, 0));
  });

  it('daily at 03:30: today when it is still to come, else tomorrow, over a month end', () => {
    const daily = { kind: 'daily', time: '03:30' } as const;
    expect(nextBackupAt(daily, local(2026, 11, 11, 1, 0))).toEqual(local(2026, 11, 11, 3, 30));
    expect(nextBackupAt(daily, local(2026, 11, 11, 3, 30))).toEqual(local(2026, 11, 12, 3, 30));
    expect(nextBackupAt(daily, local(2026, 10, 31, 23, 59))).toEqual(local(2026, 11, 1, 3, 30));
  });

  it('weekly on Monday and Thursday at 22:00', () => {
    const weekly: BackupSchedule = { kind: 'weekly', days: [1, 4], time: '22:00' };
    // 11 November 2026 is a Wednesday.
    expect(nextBackupAt(weekly, local(2026, 11, 11, 10, 0))).toEqual(local(2026, 11, 12, 22, 0));
    expect(nextBackupAt(weekly, local(2026, 11, 12, 22, 0))).toEqual(local(2026, 11, 16, 22, 0));
    // Monday 30 November, after 22:00: Thursday 3 December, over the month end.
    expect(nextBackupAt(weekly, local(2026, 11, 30, 23, 0))).toEqual(local(2026, 12, 3, 22, 0));
  });
});

const NOW = local(2026, 11, 11, 12, 7);
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const save = (at: Date, pinned: false | 'update' | 'restore' = false): BackupEntry => ({
  name: backupName(at, pinned),
  at,
  pinned: pinned !== false,
  ...(pinned ? { kind: pinned } : {}),
});
const names = (list: BackupEntry[]) => list.map((e) => e.name).sort();

describe('how long backups are kept', () => {
  const plain = [1, 2, 3, 5, 10, 40].map((d) => save(ago(d * DAY)));
  const pinned = [save(ago(4 * DAY), 'update'), save(ago(20 * DAY), 'restore')];
  const all = [...plain, ...pinned];

  it('the default is the rule from before (rotation.ts)', () => {
    expect(names(keepBackups(all, NOW, { kind: 'default' }).keep)).toEqual(
      names(rotate(all, NOW).keep),
    );
  });

  it('the newest N keeps that many plain saves, and the pinned ones besides', () => {
    const { keep, remove } = keepBackups(all, NOW, { kind: 'newest', count: 2 });
    expect(names(keep)).toEqual(names([...plain.slice(0, 2), ...pinned]));
    expect(names(remove)).toEqual(names(plain.slice(2)));
  });

  it('N days keeps the plain saves of the last N days and the newest 10, and the pinned ones at least 30 days', () => {
    // Fourteen plain saves, one a day: the newest 10 stay whatever their age, older ones past N days go.
    const daily = Array.from({ length: 14 }, (_, i) => save(ago((i + 1) * DAY - HOUR)));
    const { keep, remove } = keepBackups([...daily, ...pinned], NOW, { kind: 'days', days: 3 });
    expect(KEEP_NEWEST).toBe(10);
    expect(names(keep)).toEqual(names([...daily.slice(0, 10), ...pinned]));
    expect(names(remove)).toEqual(names(daily.slice(10)));
    // A pinned save older than 30 days goes, unless N days is longer.
    const old = save(ago(45 * DAY), 'update');
    expect(keepBackups([old], NOW, { kind: 'days', days: 3 }).remove).toEqual([old]);
    expect(keepBackups([old], NOW, { kind: 'days', days: 60 }).keep).toEqual([old]);
  });

  it('N days does not empty the folder after a long break: the newest 10 stay', () => {
    // A PC off for 40 days: ten saves 40 to 49 days old, then the first new save.
    const before = Array.from({ length: 10 }, (_, i) => save(ago((40 + i) * DAY)));
    const fresh = save(NOW);
    const { keep, remove } = keepBackups([fresh, ...before], NOW, { kind: 'days', days: 7 });
    expect(names(keep)).toEqual(names([fresh, ...before.slice(0, 9)]));
    expect(names(remove)).toEqual(names(before.slice(9)));
  });
});

describe('the backup settings', () => {
  const good: BackupSettings = {
    scheduled: false,
    schedule: { kind: 'weekly', days: [4, 1], time: '22:00' },
    keep: { kind: 'newest', count: 20 },
    beforeUpdate: false,
    beforeRestore: true,
    beforeShutdown: true,
  };

  it('are checked: good values pass, the days in order', () => {
    expect(checkBackupSettings(good)).toEqual({
      ...good,
      schedule: { kind: 'weekly', days: [1, 4], time: '22:00' },
    });
    expect(checkBackupSettings({ ...good, keep: { kind: 'days', days: '7' } }).keep).toEqual({
      kind: 'days',
      days: 7,
    });
  });

  it('refuse bad values with a plain message', () => {
    const bad: [unknown, RegExp][] = [
      [{ ...good, schedule: { kind: 'every', minutes: 20 } }, /every 15 or 30 minutes/],
      [{ ...good, schedule: { kind: 'every', minutes: 25 * 60 } }, /2 to 24 hours/],
      [{ ...good, schedule: { kind: 'daily', time: '25:00' } }, /time of day/],
      [{ ...good, schedule: { kind: 'weekly', days: [], time: '22:00' } }, /at least one day/],
      [{ ...good, schedule: { kind: 'weekly', days: [7], time: '22:00' } }, /at least one day/],
      [{ ...good, schedule: { kind: 'yearly' } }, /when the backups are made/],
      [{ ...good, keep: { kind: 'newest', count: 0 } }, /from 1 to 1000/],
      [{ ...good, keep: { kind: 'newest', count: 1001 } }, /from 1 to 1000/],
      [{ ...good, keep: { kind: 'days', days: 366 } }, /from 1 to 365/],
      [{ ...good, keep: { kind: 'days', days: 1.5 } }, /from 1 to 365/],
      [{ ...good, keep: { kind: 'forever' } }, /how long/],
    ];
    for (const [input, message] of bad) {
      expect(
        () => checkEditable({ gamePort: 3000, backups: input }),
        JSON.stringify(input),
      ).toThrow(message);
    }
  });

  it('stay as they are when a form does not carry them', () => {
    const edited = checkEditable({ gamePort: 3000 }, { backups: good });
    expect(edited.backups).toEqual(good);
  });

  let home: string;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'backup-settings-'));
  });
  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it('load from a settings file made before them as the behaviour from before', async () => {
    const file = join(home, 'app.json');
    const before = {
      secretsKey: 'k',
      databasePassword: 'p',
      staffEmail: '',
      gamePort: 3000,
      publicUrl: '',
      releaseRepo: 'maplelite/kichicreator-releases',
      releaseToken: '',
      keyChangedAt: {},
    };
    await writeFile(file, JSON.stringify(before));
    const loaded = await loadSettings(file);
    expect(loaded.backups).toEqual(defaultBackupSettings());
    expect(loaded.backups).toEqual({
      scheduled: true,
      schedule: { kind: 'every', minutes: 15 },
      keep: { kind: 'default' },
      beforeUpdate: true,
      beforeRestore: true,
      beforeShutdown: true,
    });
    expect(JSON.parse(await readFile(file, 'utf8')).secretsKey).toBe('k');
  });
});

describe('the scheduled backups of a running install, with a fake clock', () => {
  let home: string;
  let install: Install;
  let made: Date[];

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'backup-timer-'));
    await mkdir(join(home, 'data'), { recursive: true });
    install = new Install({ home, appDir: home });
    await install.init();
    made = [];
    // A running game and its database need a real Postgres; the timer only needs the install
    // to think it runs. There is no public door for that, so the private parts are set by a cast.
    const inside = install as unknown as Record<string, unknown>;
    inside.status = 'running';
    inside.health = async () => ({ ok: true, connections: 0 });
    inside.doBackup = async () => {
      made.push(new Date());
      return { name: 'x', at: new Date().toISOString(), size: 0, pinned: false, kind: null };
    };
    vi.useFakeTimers({ now: local(2026, 11, 11, 10, 7) });
  });
  afterEach(async () => {
    (install as unknown as { stopTimers(): void }).stopTimers();
    vi.useRealTimers();
    await rm(home, { recursive: true, force: true });
  });

  const start = () => (install as unknown as { startTimers(): void }).startTimers();
  const settings = (backups: Partial<BackupSettings>) =>
    install.saveSettings({ gamePort: 3000, backups: { ...defaultBackupSettings(), ...backups } });

  it('makes one on each quarter hour by default, and says when the next is due', async () => {
    start();
    expect((await install.info()).backups.nextAt).toBe(local(2026, 11, 11, 10, 15).toISOString());
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(made).toEqual([
      local(2026, 11, 11, 10, 15),
      local(2026, 11, 11, 10, 30),
      local(2026, 11, 11, 10, 45),
      local(2026, 11, 11, 11, 0),
    ]);
  });

  it('makes none when scheduled backups are off, and says so', async () => {
    await settings({ scheduled: false });
    start();
    await vi.advanceTimersByTimeAsync(3 * DAY);
    expect(made).toEqual([]);
    expect((await install.info()).backups).toMatchObject({ scheduled: false, nextAt: null });
  });

  it('follows a schedule changed while it runs: daily at 03:30 from then on', async () => {
    start();
    await settings({ schedule: { kind: 'daily', time: '03:30' } });
    expect((await install.info()).backups.nextAt).toBe(local(2026, 11, 12, 3, 30).toISOString());
    await vi.advanceTimersByTimeAsync(2 * DAY);
    expect(made).toEqual([local(2026, 11, 12, 3, 30), local(2026, 11, 13, 3, 30)]);
  });

  it('keeps the settings in the file, so they are there after a restart or an update', async () => {
    await settings({ scheduled: false, keep: { kind: 'days', days: 9 } });
    const again = new Install({ home, appDir: home });
    await again.init();
    expect((await again.info()).settings.backups).toMatchObject({
      scheduled: false,
      keep: { kind: 'days', days: 9 },
    });
  });
});
