import { describe, expect, it } from 'vitest';
import {
  checksumFor,
  LAUNCHER_PROTOCOL,
  readmeText,
  releaseJson,
  releaseNotes,
  sha256sums,
  tsconfigPaths,
  wantedPackages,
  TARGETS,
  zipName,
  // @ts-expect-error plain JavaScript beside the build script
} from './lib.mjs';
import { createRequire } from 'node:module';

describe('the server app build helpers', () => {
  it('finds a file in SHASUMS256.txt', () => {
    const sums = `${'a'.repeat(64)}  node-v22.0.0-win-x64.zip\n${'b'.repeat(64)}  node-v22.0.0-linux-x64.tar.xz\n`;
    expect(checksumFor(sums, 'node-v22.0.0-linux-x64.tar.xz')).toBe('b'.repeat(64));
    expect(() => checksumFor(sums, 'other.zip')).toThrow(/not in SHASUMS256/);
  });

  it('points @mmorpg packages at their source, subpaths included', () => {
    const paths = tsconfigPaths([
      { dir: 'packages/sdk', name: '@mmorpg/sdk', exports: { '.': './src/index.ts' } },
      {
        dir: 'modules/chat',
        name: '@mmorpg/module-chat',
        exports: { '.': './src/index.ts', './client': './src/client.ts' },
      },
      { dir: 'packages/editor', name: '@mmorpg/editor' },
    ]);
    expect(paths).toEqual({
      '@mmorpg/sdk': ['./packages/sdk/src/index.ts'],
      '@mmorpg/module-chat': ['./modules/chat/src/index.ts'],
      '@mmorpg/module-chat/client': ['./modules/chat/src/client.ts'],
    });
  });

  it('copies every workspace package the server and the modules reach, auth-kit included', async () => {
    const { readdirSync, readFileSync, existsSync } = await import('node:fs');
    const root = new URL('../../', import.meta.url);
    const packages = [];
    for (const parent of ['packages', 'modules']) {
      for (const name of readdirSync(new URL(`${parent}/`, root))) {
        const file = new URL(`${parent}/${name}/package.json`, root);
        if (existsSync(file)) {
          packages.push({ dir: `${parent}/${name}`, ...JSON.parse(readFileSync(file, 'utf8')) });
        }
      }
    }
    const wanted = wantedPackages(packages);
    for (const dir of ['packages/core', 'packages/sdk', 'packages/shared', 'packages/auth-kit']) {
      expect(wanted.has(dir)).toBe(true);
    }
    expect(wanted.has('packages/editor')).toBe(false);
    // Every @mmorpg dependency of a copied package is copied too, and gets a tsconfig path.
    const names = new Map(packages.map((p: { name: string; dir: string }) => [p.name, p.dir]));
    const paths = tsconfigPaths(packages.filter((p: { dir: string }) => wanted.has(p.dir)));
    for (const p of packages.filter((q: { dir: string }) => wanted.has(q.dir))) {
      for (const dep of Object.keys(p.dependencies ?? {})) {
        if (!names.has(dep)) continue;
        expect(wanted.has(names.get(dep) as string), `${p.dir} needs ${dep}`).toBe(true);
        expect(paths[dep], `${dep} has a tsconfig path`).toBeDefined();
      }
    }
  });

  it('names the launcher for each platform and tells where to double-click', () => {
    expect(TARGETS['win-x64'].launcher).toBe('KichiCreator Server.exe');
    expect(TARGETS['linux-x64'].launcher).toBe('kichicreator-server');
    expect(readmeText('win-x64')).toContain('Double-click "KichiCreator Server.exe"');
  });

  it('writes a checksum file that sha256sum reads and the app parses', () => {
    const text = sha256sums([
      { name: zipName('win-x64'), hash: 'a'.repeat(64) },
      { name: zipName('linux-x64'), hash: 'b'.repeat(64) },
    ]);
    expect(text).toBe(
      `${'a'.repeat(64)}  kichicreator-server-win-x64.zip\n${'b'.repeat(64)}  kichicreator-server-linux-x64.zip\n`,
    );
    expect(checksumFor(text, 'kichicreator-server-linux-x64.zip')).toBe('b'.repeat(64));
  });

  it('writes release.json with the version and the launcher it needs', () => {
    expect(JSON.parse(releaseJson({ tag: 'server-v1', builtAt: '2026-11-07T10:00:00Z' }))).toEqual({
      tag: 'server-v1',
      builtAt: '2026-11-07T10:00:00Z',
      launcher: LAUNCHER_PROTOCOL,
    });
  });

  it('says the same launcher protocol as the launcher and the app', () => {
    const core = createRequire(import.meta.url)('./launcher-core.cjs') as { PROTOCOL: number };
    expect(LAUNCHER_PROTOCOL).toBe(core.PROTOCOL);
  });

  it('writes short release notes with what changed and how to update', () => {
    const notes = releaseNotes({
      tag: 'server-v2',
      sha: '0123456789abcdef',
      commits: ['Add the Update button', 'Fix a typo'],
      extra: 'Careful: a new launcher.',
    });
    expect(notes).toContain('KichiCreator Server server-v2');
    expect(notes).toContain('Built from 0123456.');
    expect(notes).toContain('- Add the Update button');
    expect(notes).toContain('Careful: a new launcher.');
    expect(notes).toContain('Check for updates');
    expect(notes).toContain('SHA256SUMS.txt');
    // A user of a version with no Update button installs by hand: close the old app first.
    expect(notes).toMatch(/press Shutdown, then close its window/);
    expect(notes).toMatch(/copy the folders data and backups/);
    expect(notes).toContain('double-click KichiCreator Server.exe');
    const many = releaseNotes({
      tag: 't',
      sha: 'abc',
      commits: Array.from({ length: 30 }, (_, i) => `c${i}`),
    });
    expect(many).toContain('- and 10 more');
  });
});

describe('the packaged server app', () => {
  it('copies every client-web public art folder the server code imports', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join, resolve } = await import('node:path');
    const root = resolve(import.meta.dirname, '../..');
    const build = readFileSync(join(root, 'tools/server-app/build.mjs'), 'utf8');
    const used = new Set<string>();
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
          if (name !== 'node_modules' && name !== 'test') walk(path);
        } else if (/\.(ts|mjs)$/.test(name)) {
          // An import or a path read, not a comment.
          for (const line of readFileSync(path, 'utf8').split('\n')) {
            if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
            for (const m of line.matchAll(/client-web\/public\/assets\/([a-z-]+)/g))
              used.add(m[1]!);
          }
        }
      }
    };
    for (const top of ['packages', 'modules']) {
      for (const pkg of readdirSync(join(root, top))) {
        if (['client-web', 'editor'].includes(pkg)) continue;
        const src = join(root, top, pkg, 'src');
        try {
          walk(src);
        } catch {
          // No src folder.
        }
      }
    }
    expect([...used]).toContain('lpc-effects');
    for (const folder of used) {
      expect(build, `the server app build copies ${folder}`).toContain(
        `packages/client-web/public/assets/${folder}`,
      );
    }
  });
});
