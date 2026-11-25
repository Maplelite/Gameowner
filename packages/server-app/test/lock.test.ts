import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LOCK_FILE, takeLock } from '../src/lock.js';

let dir: string | undefined;
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

describe('one app per folder', () => {
  it('refuses a second copy whatever its panel port, and frees the folder when released', async () => {
    dir = await mkdtemp(join(tmpdir(), 'app-lock-'));
    const first = await takeLock(dir);
    expect('release' in first).toBe(true);
    expect(await readFile(join(dir, LOCK_FILE), 'utf8')).toBe(String(process.pid));
    // Held by a process that is alive (this test's parent).
    await writeFile(join(dir, LOCK_FILE), String(process.ppid));
    expect(await takeLock(dir)).toEqual({ heldBy: process.ppid });
    await writeFile(join(dir, LOCK_FILE), String(process.pid));
    if ('release' in first) await first.release();
    expect('release' in (await takeLock(dir))).toBe(true);
  });

  it('takes over the lock of an app that is gone', async () => {
    dir = await mkdtemp(join(tmpdir(), 'app-lock-'));
    await writeFile(join(dir, LOCK_FILE), '2147483000');
    const lock = await takeLock(dir);
    expect('release' in lock).toBe(true);
    expect(await readFile(join(dir, LOCK_FILE), 'utf8')).toBe(String(process.pid));
  });
});
