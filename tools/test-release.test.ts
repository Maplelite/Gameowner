import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error a plain .mjs script with no types
import { commandOf, lockFor, PARTS, spawnOf } from './test-release-parts.mjs';

/** pnpm test:release (T1): what it runs, and how the halves and the lock are put together. */

type Part = { name: string; command?: string; scope?: string; halves?: (string | undefined)[] };
const parts = PARTS as Part[];
const part = (name: string) => parts.find((p) => p.name === name)!;

describe('pnpm test:release', () => {
  it('runs the checks, the unit tests, the slow ones and every e2e file', () => {
    expect(parts.map((p) => p.name)).toEqual([
      'typecheck',
      'lint',
      'format:check',
      'unit',
      'build',
      'slow',
      'e2e',
    ]);
  });

  it('builds the client and the editor before the slow tests and the e2e files', () => {
    const names = parts.map((p) => p.name);
    expect(names.indexOf('build')).toBeLessThan(names.indexOf('slow'));
    expect(names.indexOf('build')).toBeLessThan(names.indexOf('e2e'));
    const line = part('build').command as string;
    expect(line).toContain('NODE_ENV=production');
    expect(line).toContain('@mmorpg/client-web build');
    expect(line).toContain('@mmorpg/editor build');
  });

  it('runs a part’s parallel files and its serial group as two runs of one part', () => {
    const line = commandOf(part('unit')) as string;
    expect(line).toContain('TEST_SCOPE=unit TEST_PART=parallel pnpm vitest run');
    expect(line).toContain('TEST_SCOPE=unit TEST_PART=serial pnpm vitest run');
    expect(line.endsWith('exit $r')).toBe(true);
  });

  it('takes the e2e lock once for the whole part, not once per half', () => {
    const e2e = part('e2e') as Part & { lock?: string };
    // The lock wraps the one shell line that holds both halves (spawnOf).
    const locked = { ...e2e, lock: '/tmp/some.lock' };
    const [command, args] = spawnOf(locked) as [string, string[]];
    expect(command).toBe('flock');
    expect(args.slice(0, 3)).toEqual(['/tmp/some.lock', 'sh', '-c']);
    expect(args[3]).toBe(commandOf(locked));
    expect(spawnOf({ ...e2e, lock: undefined })[0]).toBe('sh');
    const line = commandOf(e2e) as string;
    expect(line.match(/flock/g)).toBeNull();
    expect(line.match(/pnpm vitest run/g)).toHaveLength(2);
  });

  it('takes the shared e2e lock beside the checkout by default, and the one asked for first', () => {
    expect(lockFor('/w/t1', {}, () => true)).toBe('/w/.e2e.lock');
    expect(lockFor('/w/t1', {}, () => false)).toBeUndefined();
    expect(lockFor('/w/t1', { TEST_E2E_LOCK: '/x.lock' }, () => true)).toBe('/x.lock');
  });

  it('pnpm test runs the test parts as the release does, never e2e files beside unit files', () => {
    const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts;
    expect(scripts.test).toBe('node tools/test-release.mjs --tests');
  });
});
