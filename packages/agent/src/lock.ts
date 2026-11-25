import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * One app per folder (H1). The panel port keeps two copies from both opening, but a copy
 * started with another panel port would share the data folder, and its Restore would work on
 * the database under the first copy's running game. The folder holds app.lock with the
 * process id of the copy that owns it; a lock whose process is gone is stale and taken over.
 */

export const LOCK_FILE = 'app.lock';

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: it exists, and belongs to someone else.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Takes the folder's lock. Returns a function that gives it back, or the pid that holds it. */
export async function takeLock(
  dataDir: string,
  pid = process.pid,
): Promise<{ release: () => Promise<void> } | { heldBy: number }> {
  const file = join(dataDir, LOCK_FILE);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await writeFile(file, String(pid), { flag: 'wx', mode: 0o600 });
      return { release: () => rm(file, { force: true }) };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    const held = Number((await readFile(file, 'utf8').catch(() => '')).trim());
    if (held && held !== pid && alive(held)) return { heldBy: held };
    // Stale (or ours from an earlier run with the same id): remove and try again.
    await rm(file, { force: true });
  }
  throw new Error(`Cannot take the lock ${file}.`);
}
