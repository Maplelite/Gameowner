import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkUnpacked, unpackRelease } from '../src/update.js';
import { TOP, versionFiles, zipOf } from './support/fake-releases.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'unpack-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

async function put(name: string, bytes: Uint8Array): Promise<string> {
  const file = join(dir, name);
  await writeFile(file, bytes);
  return file;
}

describe('unpacking a release zip', () => {
  it('unpacks the app and node folders and leaves the launcher and README out', async () => {
    const zip = await put('a.zip', zipOf({ tag: 'server-v1' }));
    await unpackRelease(zip, join(dir, 'out'));
    expect(await readFile(join(dir, 'out/app/release.json'), 'utf8')).toContain('server-v1');
    expect(existsSync(join(dir, 'out/node/node'))).toBe(true);
    expect(existsSync(join(dir, 'out/README.txt'))).toBe(false);
    expect(existsSync(join(dir, 'out/KichiCreator Server.exe'))).toBe(false);
  });

  it('unpacks a zip made by the zip program, as the release workflow makes it', async () => {
    const tree = join(dir, 'tree');
    for (const [name, bytes] of Object.entries(versionFiles({ tag: 'server-v1' }))) {
      await mkdir(join(tree, name, '..'), { recursive: true });
      await writeFile(join(tree, name), bytes);
    }
    // A big file, so the zip streams it in pieces.
    await writeFile(join(tree, TOP, 'app', 'big.bin'), Buffer.alloc(5_000_000, 'abc'));
    const made = spawnSync('zip', ['-q', '-r', '-9', '-y', join(dir, 'z.zip'), TOP], { cwd: tree });
    expect(made.status).toBe(0);
    await unpackRelease(join(dir, 'z.zip'), join(dir, 'out'));
    expect((await readFile(join(dir, 'out/app/big.bin'))).length).toBe(5_000_000);
    expect(await readFile(join(dir, 'out/app/packages/server-app/src/main.ts'), 'utf8')).toBe(
      '// server-v1\n',
    );
  });

  it.skipIf(process.platform === 'win32')(
    'keeps the executable bit of a file the zip program stored as 755',
    async () => {
      const tree = join(dir, 'tree');
      const bin = join(tree, TOP, 'app', 'node_modules', '@esbuild', 'linux-x64', 'bin');
      await mkdir(bin, { recursive: true });
      await writeFile(join(bin, 'esbuild'), '#!/bin/sh\n', { mode: 0o755 });
      await writeFile(join(tree, TOP, 'app', 'plain.txt'), 'x', { mode: 0o644 });
      await writeFile(join(tree, TOP, 'app', 'release.json'), '{"tag":"server-v1"}');
      const made = spawnSync('zip', ['-q', '-r', '-9', '-y', join(dir, 'm.zip'), TOP], {
        cwd: tree,
      });
      expect(made.status).toBe(0);
      await unpackRelease(join(dir, 'm.zip'), join(dir, 'out'));
      const mode = (f: string) => statSync(join(dir, 'out', f)).mode & 0o777;
      expect(mode('app/node_modules/@esbuild/linux-x64/bin/esbuild') & 0o111).toBe(0o111);
      expect(mode('app/plain.txt') & 0o111).toBe(0);
    },
  );

  it('refuses a zip that unpacks to more than the limit, leaving nothing behind in the caller', async () => {
    const zip = await put('big.zip', zipOf({ tag: 'server-v1' }));
    await expect(unpackRelease(zip, join(dir, 'out'), 5)).rejects.toThrow(/far more than expected/);
  });

  it('refuses a zip with a file that would land outside the folder, writing nothing there', async () => {
    const evil = zipSync({
      [`${TOP}/app/release.json`]: new Uint8Array([123, 125]),
      [`${TOP}/app/../../evil.txt`]: new Uint8Array([1, 2, 3]),
    });
    await expect(unpackRelease(await put('e.zip', evil), join(dir, 'out/inner'))).rejects.toThrow(
      /does not belong/,
    );
    expect(existsSync(join(dir, 'evil.txt'))).toBe(false);
    expect(existsSync(join(dir, 'out/evil.txt'))).toBe(false);
    const absolute = zipSync({ '/etc/evil.txt': new Uint8Array([1]) });
    await expect(unpackRelease(await put('f.zip', absolute), join(dir, 'out2'))).rejects.toThrow(
      /does not belong/,
    );
    const drive = zipSync({ [`${TOP}/app/C:/evil.txt`]: new Uint8Array([1]) });
    await expect(unpackRelease(await put('g.zip', drive), join(dir, 'out3'))).rejects.toThrow(
      /does not belong/,
    );
  });

  it('refuses a file that is not a zip', async () => {
    await expect(
      unpackRelease(
        await put('n.zip', new TextEncoder().encode('not a zip at all')),
        join(dir, 'o'),
      ),
    ).rejects.toThrow();
  });
});

describe('checking an unpacked version before anything is changed', () => {
  async function unpacked(over: Parameters<typeof zipOf>[0]) {
    const out = join(dir, `out-${Math.random().toString(36).slice(2)}`);
    await unpackRelease(await put(`${Math.random()}.zip`, zipOf(over)), out);
    return out;
  }

  it('accepts a complete version that says it is the one asked for', async () => {
    const out = await unpacked({ tag: 'server-v2' });
    expect((await checkUnpacked(out, 'server-v2', 'node', 2)).tag).toBe('server-v2');
  });

  it('refuses a zip that says it is another version', async () => {
    const out = await unpacked({ tag: 'server-v2', insideTag: 'server-v1' });
    await expect(checkUnpacked(out, 'server-v2', 'node', 2)).rejects.toThrow(
      /says it is server-v1, not server-v2/,
    );
  });

  it('refuses a version with a file missing', async () => {
    const out = await unpacked({ tag: 'server-v2' });
    await rm(join(out, 'app/packages/core/src/main.ts'));
    await expect(checkUnpacked(out, 'server-v2', 'node', 2)).rejects.toThrow(
      /not a complete version/,
    );
  });

  it('refuses a version that needs a newer program file than the one running', async () => {
    const out = await unpacked({ tag: 'server-v2', launcher: 3 });
    await expect(checkUnpacked(out, 'server-v2', 'node', 2)).rejects.toThrow(/newer program file/);
  });
});
