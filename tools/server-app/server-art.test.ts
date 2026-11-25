import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The release carries every folder of the client's public art that the server's own code reads
 * as it starts (owner, 15 November: the update to the first island stopped the game on the
 * live server, "no such file ... opening-objects/isle/isle-objects.json"): the folders the
 * modules and packages name under `client-web/public/assets/`, each copied by build.mjs.
 */
const root = join(__dirname, '..', '..');

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'test' || name === 'dist') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) out.push(path);
  }
  return out;
}

describe('the server app build ships the art the server reads', () => {
  it('copies every client art folder named in the server code', () => {
    const build = readFileSync(join(__dirname, 'build.mjs'), 'utf8');
    const named = new Set<string>();
    for (const dir of ['modules', 'packages/core/src', 'packages/shared/src', 'packages/sdk/src']) {
      for (const file of sources(join(root, dir))) {
        // Code only: a comment may name a folder the server never reads.
        const code = readFileSync(file, 'utf8')
          .split('\n')
          .filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l))
          .join('\n');
        for (const m of code.matchAll(
          /client-web\/public\/assets\/([a-z0-9-]+(?:\/[a-z0-9-]+)?)\//g,
        )) {
          named.add(m[1]!);
        }
      }
    }
    expect(named.size).toBeGreaterThan(0);
    for (const folder of named) {
      const shipped = [...build.matchAll(/'packages\/client-web\/public\/assets\/([a-z0-9/-]+)'/g)]
        .map((m) => m[1]!)
        .some((s) => folder === s || folder.startsWith(`${s}/`) || s.startsWith(`${folder}/`));
      expect(shipped, `${folder} (named in the server code) is not copied by build.mjs`).toBe(true);
    }
    expect(relative(root, __dirname)).toBe(join('tools', 'server-app'));
  });
});
