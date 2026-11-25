/**
 * Which backups to keep (H2). Pure: the manager lists the files, this says which to delete.
 *
 *  - every save from the last 24 hours;
 *  - then one per hour (the first of each hour) while it is under 7 days old;
 *  - then one per day (the first of each day) while it is under 30 days old;
 *  - older ones go, except that the newest 10 are always kept, whatever their age.
 *
 * A save made by hand before a restore ("before-restore") is kept 30 days whatever its age,
 * so the state you came from is not thinned away the next day.
 */

import type { BackupKeep, BackupSchedule } from './settings.js';

export interface BackupEntry {
  /** The file name without its folder, such as 2026-11-07_14-30.dump. */
  name: string;
  /** When it was made (local time, read from the name). */
  at: Date;
  /** True for a save made just before a restore or an update. */
  pinned: boolean;
  /** Which of the two, for a pinned save. */
  kind?: 'restore' | 'update';
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const KEEP_ALL_MS = DAY;
export const KEEP_HOURLY_MS = 7 * DAY;
export const KEEP_DAILY_MS = 30 * DAY;

/** The seconds are optional: the first version of the app named saves to the minute. */
const NAME =
  /^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})(?:-(\d{2}))?(?:_before-(restore|update))?\.dump$/;

/** However old, this many of the newest saves are always kept. */
export const KEEP_NEWEST = 10;

/** The file name of a save made at `at` (local time), such as 2026-11-07_14-30-05.dump. */
export function backupName(at: Date, pinned: boolean | 'restore' | 'update' = false): string {
  const tag = pinned === 'update' ? '_before-update' : pinned ? '_before-restore' : '';
  const p = (n: number) => String(n).padStart(2, '0');
  return (
    `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}` +
    `_${p(at.getHours())}-${p(at.getMinutes())}-${p(at.getSeconds())}${tag}.dump`
  );
}

/** Reads a backup file name; undefined for any other file. */
export function parseBackupName(name: string): BackupEntry | undefined {
  const m = NAME.exec(name);
  if (!m) return undefined;
  const [y, mo, d, h, mi] = m.slice(1, 6).map(Number) as [number, number, number, number, number];
  const sec = m[6] === undefined ? 0 : Number(m[6]);
  const at = new Date(y, mo - 1, d, h, mi, sec);
  // 2026-02-31 is no date: Date would roll it over.
  if (at.getMonth() !== mo - 1 || at.getDate() !== d || sec > 59) return undefined;
  return {
    name,
    at,
    pinned: m[7] !== undefined,
    ...(m[7] === undefined ? {} : { kind: m[7] as 'restore' | 'update' }),
  };
}

/** The backups to keep and to delete at `now`, newest first. */
export function rotate(
  entries: BackupEntry[],
  now: Date,
  keepNewest = KEEP_NEWEST,
): { keep: BackupEntry[]; remove: BackupEntry[] } {
  const sorted = [...entries].sort((a, b) => b.at.getTime() - a.at.getTime());
  const keep = new Set<BackupEntry>();
  const hours = new Set<string>();
  const days = new Set<string>();
  // Oldest first, so the first save of each hour or day is the one kept.
  for (const e of [...sorted].reverse()) {
    const age = now.getTime() - e.at.getTime();
    const day = `${e.at.getFullYear()}-${e.at.getMonth()}-${e.at.getDate()}`;
    if (age < 0 || age <= KEEP_ALL_MS) keep.add(e);
    else if (e.pinned && age <= KEEP_DAILY_MS) {
      keep.add(e);
      // It stands for its hour (or day): another save of it is not also needed.
      if (age <= KEEP_HOURLY_MS) hours.add(`${day}-${e.at.getHours()}`);
      else days.add(day);
    } else if (age <= KEEP_HOURLY_MS) {
      const hour = `${day}-${e.at.getHours()}`;
      if (!hours.has(hour)) {
        hours.add(hour);
        keep.add(e);
      }
    } else if (age <= KEEP_DAILY_MS) {
      if (!days.has(day)) {
        days.add(day);
        keep.add(e);
      }
    }
  }
  // After weeks away every save is old: the newest few stay whatever their age.
  for (const e of sorted.slice(0, keepNewest)) keep.add(e);
  return {
    keep: sorted.filter((e) => keep.has(e)),
    remove: sorted.filter((e) => !keep.has(e)),
  };
}

/**
 * The keep rule the person chose (H4g). The default is `rotate` above. "The newest N" and
 * "N days" apply to the scheduled and hand-made saves; the saves made before an update or a
 * restore are never removed by them: they are kept 30 days as in the default rule (longer
 * when "N days" is longer) and do not count towards N. "N days" also keeps the newest
 * KEEP_NEWEST plain saves whatever their age, as the default rule does: after a long break the
 * first new save must not delete every save from before it.
 */
export function keepBackups(
  entries: BackupEntry[],
  now: Date,
  rule: BackupKeep,
): { keep: BackupEntry[]; remove: BackupEntry[] } {
  if (rule.kind === 'default') return rotate(entries, now);
  const sorted = [...entries].sort((a, b) => b.at.getTime() - a.at.getTime());
  const keep = new Set<BackupEntry>();
  const pinFor = rule.kind === 'days' ? Math.max(KEEP_DAILY_MS, rule.days * DAY) : KEEP_DAILY_MS;
  let plain = 0;
  for (const e of sorted) {
    const age = now.getTime() - e.at.getTime();
    if (e.pinned) {
      if (age <= pinFor) keep.add(e);
    } else if (rule.kind === 'newest') {
      if (plain++ < rule.count) keep.add(e);
    } else if (plain++ < KEEP_NEWEST || age <= rule.days * DAY) keep.add(e);
  }
  return {
    keep: sorted.filter((e) => keep.has(e)),
    remove: sorted.filter((e) => !keep.has(e)),
  };
}

const minutesOf = (time: string) => {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return h * 60 + m;
};

/** `day` (any time on it) at `minutes` after its midnight, local time; DST shifts as Date does. */
const atMinutes = (day: Date, minutes: number) =>
  new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes);

/**
 * When the next scheduled backup is due after `now` (H4g), in this computer's local time.
 * "Every N minutes" counts from midnight, so every 15 minutes lands on the quarter hours as
 * before H4g; a step that does not divide the day starts again at midnight.
 */
export function nextBackupAt(schedule: BackupSchedule, now: Date): Date {
  const today = atMinutes(now, 0);
  if (schedule.kind === 'every') {
    for (let m = schedule.minutes; m < 24 * 60; m += schedule.minutes) {
      const at = atMinutes(today, m);
      if (at > now) return at;
    }
    return atMinutes(today, 24 * 60);
  }
  const minutes = minutesOf(schedule.time);
  for (let d = 0; d <= 7; d++) {
    const at = atMinutes(
      new Date(today.getFullYear(), today.getMonth(), today.getDate() + d),
      minutes,
    );
    if (at <= now) continue;
    if (schedule.kind === 'daily' || schedule.days.includes(at.getDay())) return at;
  }
  // Unreachable for a checked schedule (at least one day): a week ahead.
  return atMinutes(today, 7 * 24 * 60 + minutes);
}
