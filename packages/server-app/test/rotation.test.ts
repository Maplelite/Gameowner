import { describe, expect, it } from 'vitest';
import {
  backupName,
  KEEP_ALL_MS,
  parseBackupName,
  rotate,
  type BackupEntry,
} from '../src/rotation.js';

const NOW = new Date(2026, 10, 7, 12, 7);
const at = (ms: number) => new Date(NOW.getTime() - ms);
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

function entry(date: Date, pinned = false): BackupEntry {
  return { name: backupName(date, pinned), at: date, pinned };
}
/** A save every 15 minutes, `days` days back from now. */
function every15(days: number): BackupEntry[] {
  const out: BackupEntry[] = [];
  const start = Math.floor(NOW.getTime() / (15 * MIN)) * 15 * MIN;
  for (let t = start; t > NOW.getTime() - days * DAY; t -= 15 * MIN) out.push(entry(new Date(t)));
  return out;
}

describe('backup names', () => {
  it('writes and reads YYYY-MM-DD_HH-mm-ss.dump in local time', () => {
    const d = new Date(2026, 10, 7, 9, 5, 42);
    expect(backupName(d)).toBe('2026-11-07_09-05-42.dump');
    expect(backupName(d, true)).toBe('2026-11-07_09-05-42_before-restore.dump');
    expect(parseBackupName('2026-11-07_09-05-42.dump')).toEqual({
      name: '2026-11-07_09-05-42.dump',
      at: d,
      pinned: false,
    });
    expect(parseBackupName('2026-11-07_09-05-42_before-restore.dump')?.pinned).toBe(true);
  });

  it('names the save made before an update, and keeps it 30 days like the one before a restore', () => {
    const d = new Date(2026, 10, 7, 9, 5, 42);
    expect(backupName(d, 'update')).toBe('2026-11-07_09-05-42_before-update.dump');
    expect(parseBackupName('2026-11-07_09-05-42_before-update.dump')).toMatchObject({
      pinned: true,
      kind: 'update',
    });
    expect(parseBackupName('2026-11-07_09-05-42_before-restore.dump')?.kind).toBe('restore');
    expect(parseBackupName('2026-11-07_09-05-42.dump')?.kind).toBeUndefined();
    const old = new Date(Date.now() - 20 * 24 * 3_600_000);
    const entries = [
      { name: backupName(old, 'update'), at: old, pinned: true },
      {
        name: backupName(new Date(old.getTime() + 60_000)),
        at: new Date(old.getTime() + 60_000),
        pinned: false,
      },
    ];
    expect(rotate(entries, new Date(), 0).keep.map((e) => e.pinned)).toContain(true);
  });

  it('names two saves of one minute differently, and still reads the first version names', () => {
    const a = new Date(2026, 10, 7, 14, 30, 5);
    const b = new Date(2026, 10, 7, 14, 30, 50);
    expect(backupName(a, true)).not.toBe(backupName(b, true));
    expect(parseBackupName('2026-11-07_09-05.dump')?.at).toEqual(new Date(2026, 10, 7, 9, 5));
    expect(parseBackupName('2026-11-07_09-05_before-restore.dump')?.pinned).toBe(true);
    expect(parseBackupName('2026-11-07_09-05-61.dump')).toBeUndefined();
  });

  it('refuses other files and dates that do not exist', () => {
    for (const bad of [
      'notes.txt',
      '2026-11-07_09-05.dump.partial',
      '2026-02-31_01-00.dump',
      'x',
    ]) {
      expect(parseBackupName(bad), bad).toBeUndefined();
    }
  });
});

describe('which backups to keep', () => {
  it('keeps every save of the last 24 hours', () => {
    const entries = every15(1);
    const { keep, remove } = rotate(entries, NOW);
    expect(remove).toEqual([]);
    expect(keep).toHaveLength(entries.length);
  });

  it('keeps the first save of each hour between 1 and 7 days old', () => {
    const { keep } = rotate(every15(7), NOW);
    const old = keep.filter((e) => NOW.getTime() - e.at.getTime() > KEEP_ALL_MS);
    // One per clock hour, and each is the first (:00) of its hour.
    expect(new Set(old.map((e) => `${e.at.getDate()}-${e.at.getHours()}`)).size).toBe(old.length);
    // (At the 7-day edge the hour's first save may be the :15 one: its :00 is already a day-save.)
    expect(old.filter((e) => e.at.getMinutes() !== 0).length).toBeLessThanOrEqual(1);
    // 6 days of hours, give or take the hour at the edges.
    expect(old.length).toBeGreaterThanOrEqual(6 * 24 - 1);
    expect(old.length).toBeLessThanOrEqual(6 * 24 + 1);
  });

  it('keeps the first save of each day between 7 and 30 days old, and drops older', () => {
    const entries = every15(45);
    const { keep } = rotate(entries, NOW, 0);
    const week = keep.filter((e) => NOW.getTime() - e.at.getTime() > 7 * DAY);
    expect(new Set(week.map((e) => e.at.toDateString())).size).toBe(week.length);
    expect(week.length).toBeGreaterThanOrEqual(22);
    expect(week.length).toBeLessThanOrEqual(24);
    expect(keep.every((e) => NOW.getTime() - e.at.getTime() <= 30 * DAY)).toBe(true);
    expect(keep.length).toBeLessThan(entries.length / 10);
  });

  it('keeps a save made before a restore for 30 days', () => {
    const pinned = entry(at(3 * DAY + 20 * MIN), true);
    const sibling = entry(at(3 * DAY + 10 * MIN));
    const { keep, remove } = rotate([sibling, pinned, entry(at(3 * DAY))], NOW, 0);
    expect(keep).toContain(pinned);
    // The hour's first save is the pinned one; the other of that hour goes.
    expect(remove).toContain(sibling);
    expect(rotate([entry(at(31 * DAY), true)], NOW, 0).remove).toHaveLength(1);
  });

  it('always keeps the newest few, however old (weeks away must not delete every backup)', () => {
    const old = [40, 41, 42, 50, 60].map((d) => entry(at(d * DAY)));
    expect(rotate(old, NOW).remove).toEqual([]);
    expect(rotate(old, NOW, 2).remove).toHaveLength(3);
    // Of many old ones, exactly the newest 10 survive.
    const many = Array.from({ length: 30 }, (_, i) => entry(at((40 + i) * DAY)));
    const { keep } = rotate(many, NOW);
    expect(keep).toHaveLength(10);
    expect(keep[0]).toBe(many[0]);
  });

  it('is settled: rotating what was kept changes nothing', () => {
    const first = rotate(every15(40), NOW);
    const again = rotate(first.keep, NOW);
    expect(again.remove).toEqual([]);
    expect(again.keep).toEqual(first.keep);
  });

  it('does not lose saves from the future (a clock set back) and returns newest first', () => {
    const future = entry(new Date(NOW.getTime() + HOUR));
    const { keep } = rotate([entry(at(MIN)), future], NOW);
    expect(keep[0]).toBe(future);
    expect(keep).toHaveLength(2);
  });
});
