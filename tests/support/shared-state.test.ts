import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SERIAL_FILES } from '../../vitest.config.js';

/**
 * Test files run side by side (T1), so none may listen on a fixed port, scan for a free port
 * from a fixed number, or use the one database name. Ports come from the system (port 0, or
 * freePort() in packages/server-app/test/support/live-app.ts).
 */

const root = resolve(import.meta.dirname, '../..');

function testFiles(dir: string, found: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) testFiles(path, found);
    else if (
      (/\.test\.ts$/.test(name) || /[\\/]support([\\/]|\.ts$)/.test(path)) &&
      /\.ts$/.test(name) &&
      !path.endsWith('shared-state.test.ts')
    ) {
      found.push(path);
    }
  }
  return found;
}

const files = ['packages', 'modules', 'tools', 'tests', 'site'].flatMap((d) =>
  testFiles(resolve(root, d)),
);

/** A fixed number handed to a listener: .listen(3000), listen({ port: 3000 }), freePort(3100). */
const FIXED = [
  /\.listen\(\s*\d{3,5}\b/,
  /\.listen\(\s*\{[^}]*\bport:\s*\d{3,5}\b/,
  /\b(freePort|pickPort)\(\s*\d{3,5}\b/,
  /let\s+\w*[pP]ort\w*\s*=\s*\d{4,5}\s*;\s*\n\s*while\s*\(\s*!\s*\(\s*await\s+portFree/,
];

describe('test files side by side', () => {
  it('finds the test files', () => {
    expect(files.length).toBeGreaterThan(300);
  });

  it('none listens on a fixed port or scans for one from a fixed number', () => {
    const bad: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      if (FIXED.some((re) => re.test(text))) bad.push(relative(root, file));
    }
    expect(bad, 'use port 0 or freePort()').toEqual([]);
  });

  it('none names the test database itself', () => {
    const bad: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      if (file.endsWith('tests/support/db.ts')) continue; // the one default name lives here
      if (/postgres:\/\/[^'"`\s]*\/mmorpg_test\b/.test(text)) bad.push(relative(root, file));
    }
    expect(bad, 'use TEST_DATABASE_URL from tests/support/db.ts').toEqual([]);
  });

  it('none ends or counts backends of the whole cluster: every pg_stat_activity statement is filtered by datname', () => {
    // Each quoted statement on its own: one filtered query does not excuse an unfiltered one.
    const literal =
      /(['"`])((?:(?!\1)[^\\]|\\.)*?(?:pg_stat_activity|pg_terminate_backend)(?:(?!\1)[^\\]|\\.)*)\1/g;
    const bad: string[] = [];
    for (const file of files) {
      for (const m of readFileSync(file, 'utf8').matchAll(literal)) {
        if (!/datname/.test(m[2]!)) bad.push(`${relative(root, file)}: ${m[2]!.slice(0, 60)}`);
      }
    }
    expect(bad, 'another worker has backends in the same cluster').toEqual([]);
  });

  it('every file that builds into packages/*/dist is in the serial group', () => {
    // Vite empties dist before it writes, and other files serve it (or read dist/sw.js).
    const builds =
      /\bsh\(\s*['"`][^)]*(--filter @mmorpg\/(client-web|editor) build|\bvite build\b)|of readDockerfile\(\)\.builds\)\s*await sh/;
    const bad: string[] = [];
    for (const file of files) {
      const name = relative(root, file).split('\\').join('/');
      if (/[\\/]support([\\/]|\.ts$)/.test(file)) continue;
      if (builds.test(readFileSync(file, 'utf8')) && !(name in SERIAL_FILES)) bad.push(name);
    }
    expect(bad, 'add it to SERIAL_FILES in vitest.config.ts with the reason').toEqual([]);
  });
});
