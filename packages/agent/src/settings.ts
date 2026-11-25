import { randomBytes } from 'node:crypto';
import { chmod, mkdir, open, readdir, readFile, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

/**
 * What the app remembers in data/app.json (H1). The secrets key is made once and kept: it
 * encrypts the secrets entered in the game's settings, so losing it loses them.
 */
export interface AppSettings {
  /** Encrypts the game's stored secrets (SECRETS_KEY). Made once. */
  secretsKey: string;
  /** The password of the app's own Postgres. Made once. */
  databasePassword: string;
  /** The account with this email becomes an editor admin (STAFF_EMAIL). */
  staffEmail: string;
  /** The port players and the editor use. */
  gamePort: number;
  /** The address in the game's links, such as https://my-game.example.com; empty: this computer. */
  publicUrl: string;
  /**
   * The website at the front of the address (W0w): `/` is the Kichi game hub's pages and the game
   * is at `/play` (WEBSITE). Off: the game is at `/`, as before.
   */
  website: boolean;
  /** Players come through a tunnel on this computer (Cloudflare Tunnel): trust its proxy header. */
  tunnel: boolean;
  /** Where released versions come from: a GitHub repository, owner/name (H4). */
  releaseRepo: string;
  /**
   * A read-only token for a private releases repository (H4), or empty. A secret like the two
   * above: it is never logged and never sent to the panel's page, which only learns whether
   * one is set.
   */
  releaseToken: string;
  /** When each of the app's keys was last set or removed (H2c), by name. Times only. */
  keyChangedAt: Record<string, string>;
  /** When backups are made and how long they are kept (H4g). */
  backups: BackupSettings;
}

/**
 * When the scheduled backups are made (H4g), in this computer's own time: every few minutes or
 * hours counted from midnight (every 15 minutes is :00, :15, :30, :45; every 5 hours is 00:00,
 * 05:00, 10:00, 15:00, 20:00), every day at a time, or on chosen days of the week at a time.
 */
export type BackupSchedule =
  | { kind: 'every'; minutes: number }
  | { kind: 'daily'; time: string }
  | { kind: 'weekly'; days: number[]; time: string };

/**
 * How long backups are kept (H4g): the default rule (rotation.ts), the newest N, or N days.
 * The saves made before an update or a restore are kept by every rule (rotation.ts, `keepBackups`).
 */
export type BackupKeep =
  { kind: 'default' } | { kind: 'newest'; count: number } | { kind: 'days'; days: number };

export interface BackupSettings {
  /** Backups on a schedule while the game runs. */
  scheduled: boolean;
  schedule: BackupSchedule;
  keep: BackupKeep;
  /** A backup just before an update, a restore and a shutdown. */
  beforeUpdate: boolean;
  beforeRestore: boolean;
  beforeShutdown: boolean;
}

/** Today's behaviour before H4g: every 15 minutes, the default keep rule, every safety backup. */
export function defaultBackupSettings(): BackupSettings {
  return {
    scheduled: true,
    schedule: { kind: 'every', minutes: 15 },
    keep: { kind: 'default' },
    beforeUpdate: true,
    beforeRestore: true,
    beforeShutdown: true,
  };
}

export type EditableSettings = Pick<
  AppSettings,
  'staffEmail' | 'gamePort' | 'publicUrl' | 'website' | 'tunnel' | 'releaseRepo' | 'backups'
>;

/** The public repository that holds only the built zips (docs/server-app.md, "Release source"). */
export const DEFAULT_RELEASE_REPO = 'maplelite/kichicreator-releases';

const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

export const DEFAULT_GAME_PORT = 3000;

const secret = () => randomBytes(32).toString('base64');

export function defaultSettings(): AppSettings {
  return {
    secretsKey: secret(),
    databasePassword: randomBytes(18).toString('hex'),
    staffEmail: '',
    gamePort: DEFAULT_GAME_PORT,
    publicUrl: '',
    website: false,
    tunnel: false,
    releaseRepo: DEFAULT_RELEASE_REPO,
    releaseToken: '',
    keyChangedAt: {},
    backups: defaultBackupSettings(),
  };
}

/** Checks what the person typed in the settings form; throws a sentence they can read. */
export function checkEditable(
  input: unknown,
  current: Partial<Pick<AppSettings, 'releaseRepo' | 'backups'>> = {},
): EditableSettings {
  const o = (input ?? {}) as Record<string, unknown>;
  const staffEmail = String(o.staffEmail ?? '').trim();
  if (staffEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(staffEmail)) {
    throw new Error('That does not look like an email address.');
  }
  const gamePort = Number(o.gamePort);
  if (!Number.isInteger(gamePort) || gamePort < 1024 || gamePort > 65535) {
    throw new Error('The port must be a number from 1024 to 65535.');
  }
  if (gamePort === 7777) throw new Error('7777 is the control panel’s own port.');
  const publicUrl = String(o.publicUrl ?? '')
    .trim()
    .replace(/\/+$/, '');
  if (publicUrl && (!URL.canParse(publicUrl) || !/^https?:$/.test(new URL(publicUrl).protocol))) {
    throw new Error('The public address must look like https://play.example.com');
  }
  // A form that does not carry the release source leaves it as it is.
  const releaseRepo =
    o.releaseRepo === undefined
      ? (current.releaseRepo ?? DEFAULT_RELEASE_REPO)
      : checkReleaseRepo(o.releaseRepo);
  // The same for the backup settings: a form without them leaves them as they are.
  const backups =
    o.backups === undefined
      ? (current.backups ?? defaultBackupSettings())
      : checkBackupSettings(o.backups);
  return {
    staffEmail,
    gamePort,
    publicUrl,
    website: o.website === true || o.website === 'true',
    tunnel: o.tunnel === true || o.tunnel === 'true',
    releaseRepo,
    backups,
  };
}

/** The settings `--set key=value` may change (B1): the same ones the settings form has, minus the backups. */
export const SETTABLE_KEYS = [
  'staffEmail',
  'gamePort',
  'publicUrl',
  'website',
  'tunnel',
  'releaseRepo',
] as const;

/**
 * The non-interactive way to settings (B1): `key=value` pairs from the server app's `--set`
 * options, checked exactly like the settings form. Only the keys in SETTABLE_KEYS; throws a
 * sentence the person can read.
 */
export function applySettingOptions(current: AppSettings, pairs: string[]): AppSettings {
  const wanted: Record<string, unknown> = {};
  for (const pair of pairs) {
    const at = pair.indexOf('=');
    if (at < 1) throw new Error(`"${pair}" must look like key=value, for example website=true.`);
    const key = pair.slice(0, at).trim();
    if (!(SETTABLE_KEYS as readonly string[]).includes(key)) {
      throw new Error(
        `"${key}" is not a setting that --set can change (${SETTABLE_KEYS.join(', ')}).`,
      );
    }
    wanted[key] = pair.slice(at + 1).trim();
  }
  const merged = checkEditable({ ...current, ...wanted }, current);
  return { ...current, ...merged };
}

/** The minutes "every ..." may take: 15, 30, an hour, or 2 to 24 hours. */
export const BACKUP_EVERY_MINUTES = [15, 30, ...Array.from({ length: 24 }, (_, i) => (i + 1) * 60)];

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const yes = (v: unknown, fallback: boolean) =>
  v === undefined ? fallback : v === true || v === 'true';
const whole = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v);

function checkTime(v: unknown): string {
  const time = String(v ?? '').trim();
  if (!TIME.test(time)) throw new Error('The backup time must be a time of day, such as 03:30.');
  return time;
}

/** Checks the backup settings the person chose; throws a sentence they can read. */
export function checkBackupSettings(input: unknown): BackupSettings {
  if (typeof input !== 'object' || input === null) {
    throw new Error('The backup settings are missing.');
  }
  const o = input as Record<string, unknown>;
  const s = (o.schedule ?? {}) as Record<string, unknown>;
  let schedule: BackupSchedule;
  if (s.kind === 'every') {
    const minutes = whole(s.minutes);
    if (!BACKUP_EVERY_MINUTES.includes(minutes as number)) {
      throw new Error(
        'Backups can be made every 15 or 30 minutes, every hour, or every 2 to 24 hours.',
      );
    }
    schedule = { kind: 'every', minutes: minutes as number };
  } else if (s.kind === 'daily') {
    schedule = { kind: 'daily', time: checkTime(s.time) };
  } else if (s.kind === 'weekly') {
    const raw = Array.isArray(s.days) ? s.days.map(whole) : [];
    if (
      raw.length === 0 ||
      raw.some((d) => !Number.isInteger(d) || (d as number) < 0 || (d as number) > 6)
    ) {
      throw new Error('Choose at least one day of the week for the backups.');
    }
    const days = [...new Set(raw as number[])].sort((a, b) => a - b);
    schedule = { kind: 'weekly', days, time: checkTime(s.time) };
  } else {
    throw new Error('Choose when the backups are made.');
  }
  const k = (o.keep ?? {}) as Record<string, unknown>;
  let keep: BackupKeep;
  if (k.kind === 'default') keep = { kind: 'default' };
  else if (k.kind === 'newest') {
    const count = whole(k.count);
    if (!Number.isInteger(count) || (count as number) < 1 || (count as number) > 1000) {
      throw new Error('The number of backups to keep must be from 1 to 1000.');
    }
    keep = { kind: 'newest', count: count as number };
  } else if (k.kind === 'days') {
    const days = whole(k.days);
    if (!Number.isInteger(days) || (days as number) < 1 || (days as number) > 365) {
      throw new Error('The days to keep backups must be from 1 to 365.');
    }
    keep = { kind: 'days', days: days as number };
  } else {
    throw new Error('Choose how long the backups are kept.');
  }
  return {
    scheduled: yes(o.scheduled, true),
    schedule,
    keep,
    beforeUpdate: yes(o.beforeUpdate, true),
    beforeRestore: yes(o.beforeRestore, true),
    beforeShutdown: yes(o.beforeShutdown, true),
  };
}

/** The release source: owner/name, nothing else (it ends up in a web address). */
export function checkReleaseRepo(input: unknown): string {
  const repo = String(input ?? '')
    .trim()
    .replace(/^https:\/\/github\.com\//, '')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '');
  if (!REPO.test(repo)) {
    throw new Error('The release source must look like owner/name, for example maplelite/my-game.');
  }
  return repo;
}

/**
 * What the person typed for the release token: a new token, or undefined to keep the one that
 * is saved. A token is one word of letters, digits and a few symbols (GitHub's are).
 */
export function checkReleaseToken(input: unknown): string | undefined {
  if (input === undefined || input === null) return undefined;
  const token = String(input).trim();
  if (token === '') return undefined;
  if (token.length > 255 || !/^[A-Za-z0-9_\-.=+/]+$/.test(token)) {
    throw new Error('That does not look like a GitHub token. Paste it again, with nothing else.');
  }
  return token;
}

/** Reads data/app.json, making it (with new secrets) the first time. */
export async function loadSettings(file: string): Promise<AppSettings> {
  await removeTempLeftovers(file);
  try {
    const found = JSON.parse(await readFile(file, 'utf8')) as Partial<AppSettings>;
    const merged = { ...defaultSettings(), ...found };
    // Backup settings a hand edit broke start as before H4g rather than stop the app.
    try {
      merged.backups = checkBackupSettings(merged.backups);
    } catch {
      merged.backups = defaultBackupSettings();
    }
    // A file made loose by an older version or a copy is closed to other users (H2c). It is
    // closed in place, not copied: a copy would hold the keys in a second file for a while.
    await chmod(file, 0o600).catch(() => undefined);
    // Written again only when a field is new, so a start does not depend on a rename.
    if (Object.keys(merged).some((k) => !(k in found))) await saveSettings(file, merged);
    return merged;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new Error(`Cannot read ${file}: ${(err as Error).message}`);
    }
    const fresh = defaultSettings();
    await saveSettings(file, fresh);
    return fresh;
  }
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Temp files a crash, a kill or a power loss left between writing and moving: they hold the
 * keys (and a release token that may since have been cleared), and the older version's
 * fixed-name one may be readable by others. Only one app runs on a folder, so none is in use.
 */
async function removeTempLeftovers(file: string): Promise<void> {
  const name = basename(file);
  const mine = new RegExp(`^${escapeRegExp(name)}\\.\\d+\\.[0-9a-f]{12}\\.tmp$`);
  const names = await readdir(dirname(file)).catch(() => [] as string[]);
  for (const n of names) {
    if (n === `${name}.tmp` || mine.test(n)) {
      await rm(join(dirname(file), n), { force: true }).catch(() => undefined);
    }
  }
}

/** A rename that an antivirus scanner or an indexer briefly blocks (Windows) is tried again. */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 6 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw err;
      await new Promise((r) => setTimeout(r, 40 * attempt));
    }
  }
}

/**
 * Writes the file so that it is never readable by others, not even for a moment: a new
 * temp file is made with mode 600 (`wx`: it fails rather than reuse a file that is already
 * there with another mode), written, flushed to disk and moved over the old one. The temp
 * file is removed again if anything fails. On Windows the mode has no effect beyond the
 * read-only flag: the file is protected by the folder's rights, which are the app user's own
 * (the app's folder is in that user's profile).
 */
export async function saveSettings(file: string, settings: AppSettings): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    const handle = await open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(settings, null, 2));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await renameWithRetry(temp, file);
  } catch (err) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw err;
  }
}
