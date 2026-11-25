import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import {
  chmod,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { Unzip, UnzipInflate } from 'fflate';

/**
 * Putting a new version in place (H4). The manager cannot swap its own `app` and `node`
 * folders (it runs from them, and Windows will not rename a folder with a running program in
 * it), so the work is split with the launcher (tools/server-app/launcher-core.cjs), the
 * program that starts the manager and stays outside both folders:
 *
 *  1. the manager downloads, checks and unpacks the new version into update/next/, saves the
 *     game, writes update/state.json and update/plan.json, and ends with exit code 75;
 *  2. the launcher does the renames (app and node become app.previous and node.previous, update/next/ moves in),
 *     and starts the manager again, now from the new folders;
 *  3. the new manager starts the game; when it answers, the update is done and state.json
 *     goes. When it does not, the manager asks for the way back (exit 75 again, a plan to
 *     undo), and the old version starts, restores the backup and starts the game.
 *
 * The files below are the contract with the launcher. Keep both sides in step.
 */

/** The manager asks the launcher to do the plan in update/plan.json and start it again. */
export const EXIT_FOR_SWAP = 75;
/** What the launcher does, told to the manager in the environment (older launchers say nothing). */
export const LAUNCHER_ENV = 'KICHI_LAUNCHER';
/** The newest launcher protocol this app knows. 2 is the first that can do a swap. */
export const LAUNCHER_PROTOCOL = 2;

export type PlanAction = 'update' | 'exchange' | 'undo-update';

export interface Plan {
  action: PlanAction;
  /** What the state becomes once the launcher has done it. */
  after: 'swapped' | 'rolledback';
}

export interface UpdateState {
  /**
   * swapped: the launcher moved the new version in; the manager must check that it runs.
   * undoing: the manager asked the launcher to put the old version back.
   * rolledback: the old version is back; say so, restore the backup if asked, start the game.
   * failed: the launcher could not move the folders; nothing changed.
   */
  stage: 'swapped' | 'undoing' | 'rolledback' | 'failed';
  /** update: a new release; back: the previous version. */
  kind: 'update' | 'back';
  from: string;
  to: string;
  /** The backup saved before the change. */
  backup: string | null;
  /** K4: the backups of the machine's other databases (every game, the hub), put back with it. */
  extras?: { install: string; label: string; backup: string }[];
  /** On the way back, put that backup in (the new version never ran for anyone). */
  restore: boolean;
  /** Why the way back was taken, or what failed. */
  reason?: string;
}

export interface ReleaseFile {
  tag: string;
  builtAt?: string;
  /** The launcher protocol this version needs (1 when absent). */
  launcher?: number;
}

export const updateDir = (home: string) => join(home, 'update');
export const nextDir = (home: string) => join(updateDir(home), 'next');
/** The folders the last version left (app.previous and node.previous), beside app and node. */
export const previousDir = (home: string) => join(home, 'app.previous');

/** app/release.json of a version: which one it is. Null in a copy made from the repository. */
export async function readRelease(appDir: string): Promise<ReleaseFile | null> {
  try {
    const o = JSON.parse(
      await readFile(join(appDir, 'release.json'), 'utf8'),
    ) as Partial<ReleaseFile>;
    if (typeof o.tag !== 'string' || !o.tag) return null;
    return { tag: o.tag, builtAt: o.builtAt, launcher: Number(o.launcher) || 1 };
  } catch {
    return null;
  }
}

export async function readState(home: string): Promise<UpdateState | null> {
  try {
    return JSON.parse(await readFile(join(updateDir(home), 'state.json'), 'utf8')) as UpdateState;
  } catch {
    return null;
  }
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  await writeFile(temp, JSON.stringify(value, null, 2));
  await rename(temp, file);
}

export const writeState = (home: string, state: UpdateState) =>
  writeJson(join(updateDir(home), 'state.json'), state);
export const writePlan = (home: string, plan: Plan) =>
  writeJson(join(updateDir(home), 'plan.json'), plan);

export async function clearState(home: string): Promise<void> {
  await rm(join(updateDir(home), 'state.json'), { force: true });
}

/** The last update's outcome, kept for the panel across the restarts. */
export interface UpdateResult {
  ok: boolean;
  message: string;
  at: string;
}
export const readResult = async (home: string): Promise<UpdateResult | null> =>
  readFile(join(updateDir(home), 'result.json'), 'utf8')
    .then((t) => JSON.parse(t) as UpdateResult)
    .catch(() => null);
export const writeResult = (home: string, result: UpdateResult) =>
  writeJson(join(updateDir(home), 'result.json'), result);

/** Removes what an update leaves behind (the unpacked copy, the folders the launcher set aside). */
export async function cleanLeftovers(home: string): Promise<void> {
  const dir = updateDir(home);
  for (const name of ['next', 'download', 'discard', 'swap-tmp', 'plan.json']) {
    await rm(join(dir, name), { recursive: true, force: true }).catch(() => undefined);
  }
}

const UNPACKED_MAX = 3_000_000_000;

/**
 * Unpacks the `app` and `node` folders of a release zip into `dest` (the zip holds one
 * folder, "KichiCreator Server", with them in it). Streams, so the 140 MB zip is not held in
 * memory. A name that would land outside `dest` ("..", an absolute path, a drive) refuses the
 * whole zip.
 */
export async function unpackRelease(
  zipFile: string,
  dest: string,
  limit = UNPACKED_MAX,
  /** The top folders inside the zip's own folder that are kept (a website zip keeps `site`). */
  keep: readonly string[] = ['app', 'node'],
): Promise<void> {
  await rm(dest, { recursive: true, force: true });
  await mkdir(dest, { recursive: true });
  const root = resolve(dest);
  let problem: Error | undefined;
  let total = 0;
  let written = 0;
  let root1: string | undefined;
  /** Unpacked path (relative to dest, with /) for every file written, to give back the modes. */
  const names = new Map<string, string>();
  const unzip = new Unzip();
  unzip.register(UnzipInflate);
  unzip.onfile = (file) => {
    if (problem) return;
    const parts = file.name.split('/');
    if (parts.some((p) => p === '..' || p.includes('\\') || p.includes(':'))) {
      problem = new Error(`The zip holds a file that does not belong in it (${file.name}).`);
      return;
    }
    if (parts[0] === '') {
      problem = new Error(`The zip holds a file that does not belong in it (${file.name}).`);
      return;
    }
    root1 ??= parts[0];
    if (parts[0] !== root1) {
      problem = new Error('The zip is not laid out like a KichiCreator Server download.');
      return;
    }
    const inside = parts.slice(1);
    if (file.name.endsWith('/') || inside.length === 0) return;
    if (!keep.includes(inside[0]!)) return; // the launcher and README stay
    const target = resolve(root, ...inside);
    if (!target.startsWith(root + sep)) {
      problem = new Error(`The zip holds a file that does not belong in it (${file.name}).`);
      return;
    }
    mkdirSync(dirname(target), { recursive: true });
    names.set(file.name, target);
    const fd = openSync(target, 'w');
    written++;
    file.ondata = (err, chunk, final) => {
      try {
        if (err) problem ??= err;
        else if (!problem) {
          total += chunk.length;
          if (total > limit) problem = new Error('The zip unpacks to far more than expected.');
          else writeSync(fd, chunk);
        }
      } finally {
        if (final || err || problem) closeSync(fd);
      }
    };
    file.start();
  };
  const handle = await open(zipFile, 'r');
  try {
    const buffer = Buffer.alloc(1 << 20);
    for (let at = 0; ;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, at);
      at += bytesRead;
      unzip.push(new Uint8Array(buffer.subarray(0, bytesRead)), bytesRead === 0);
      if (problem || bytesRead === 0) break;
    }
  } catch (err) {
    problem ??= err as Error;
  } finally {
    await handle.close();
  }
  if (problem) throw problem;
  if (written === 0) throw new Error('The download is not a KichiCreator Server zip.');
  // The streaming reader does not see the file modes; give the executable ones back (Linux
  // needs it for esbuild, Postgres and node; Windows ignores it).
  const modes = await zipModes(zipFile);
  for (const [name, target] of names) {
    const mode = modes.get(name);
    if (mode !== undefined && mode & 0o100) await chmod(target, 0o755);
  }
}

/**
 * The unix mode of every entry, from the zip's central directory (made by a unix `zip`; other
 * makers give none). Handles the zip64 form that a zip with very many files uses.
 */
export async function zipModes(zipFile: string): Promise<Map<string, number>> {
  const modes = new Map<string, number>();
  const handle = await open(zipFile, 'r');
  try {
    const size = (await handle.stat()).size;
    const read = async (at: number, length: number): Promise<Buffer> => {
      const b = Buffer.alloc(length);
      const { bytesRead } = await handle.read(b, 0, length, at);
      return b.subarray(0, bytesRead);
    };
    const tailLength = Math.min(size, 65_557 + 20);
    const tailAt = size - tailLength;
    const tail = await read(tailAt, tailLength);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error('The download is not a KichiCreator Server zip.');
    let count = tail.readUInt16LE(eocd + 10);
    let dirSize = tail.readUInt32LE(eocd + 12);
    let dirAt = tail.readUInt32LE(eocd + 16);
    if (eocd >= 20 && tail.readUInt32LE(eocd - 20) === 0x07064b50) {
      const z64At = Number(tail.readBigUInt64LE(eocd - 20 + 8));
      const z64 = await read(z64At, 56);
      if (z64.length === 56 && z64.readUInt32LE(0) === 0x06064b50) {
        count = Number(z64.readBigUInt64LE(32));
        dirSize = Number(z64.readBigUInt64LE(40));
        dirAt = Number(z64.readBigUInt64LE(48));
      }
    }
    if (dirAt + dirSize > size) throw new Error('The download is not a KichiCreator Server zip.');
    const dir = await read(dirAt, dirSize);
    for (let at = 0, n = 0; n < count && at + 46 <= dir.length; n++) {
      if (dir.readUInt32LE(at) !== 0x02014b50) break;
      const madeBy = dir.readUInt16LE(at + 4);
      const nameLength = dir.readUInt16LE(at + 28);
      const extraLength = dir.readUInt16LE(at + 30);
      const commentLength = dir.readUInt16LE(at + 32);
      const external = dir.readUInt32LE(at + 38);
      const name = dir.toString('utf8', at + 46, at + 46 + nameLength);
      if (madeBy >> 8 === 3) modes.set(name, external >>> 16);
      at += 46 + nameLength + extraLength + commentLength;
    }
  } finally {
    await handle.close();
  }
  return modes;
}

/**
 * Checks an unpacked version before anything is changed: its files are all there, it says it
 * is `tag`, and the launcher this copy runs under is new enough for it. Returns its release.json.
 */
export async function checkUnpacked(
  dir: string,
  tag: string,
  node: string,
  launcherProtocol: number,
): Promise<ReleaseFile> {
  for (const need of [
    join('app', 'packages', 'server-app', 'src', 'main.ts'),
    join('app', 'packages', 'core', 'src', 'main.ts'),
    join('node', node),
  ]) {
    const info = await stat(join(dir, need)).catch(() => null);
    if (!info?.isFile()) {
      throw new Error(
        `The download is not a complete version (${need} is missing). Nothing was changed.`,
      );
    }
  }
  const release = await readRelease(join(dir, 'app'));
  if (!release)
    throw new Error('The download does not say which version it is. Nothing was changed.');
  if (release.tag !== tag) {
    throw new Error(`The download says it is ${release.tag}, not ${tag}. Nothing was changed.`);
  }
  if ((release.launcher ?? 1) > launcherProtocol) {
    throw new Error(
      `${tag} needs a newer program file than the one you started (the .exe). Download its zip once, unzip it in a new folder and copy the folders data and backups across; the steps are in docs/server-app.md. Nothing was changed.`,
    );
  }
  await chmod(join(dir, 'node', node), 0o755).catch(() => undefined);
  return release;
}

/** The folders of the previous version, or null when there is none. */
export async function previousVersion(home: string): Promise<ReleaseFile | null> {
  return readRelease(previousDir(home));
}

/** True when a folder exists and has something in it. */
export async function hasFiles(dir: string): Promise<boolean> {
  return (await readdir(dir).catch(() => [])).length > 0;
}
