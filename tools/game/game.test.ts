import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetDatabase, TEST_DATABASE_URL } from '../../tests/support/db.js';

/**
 * pnpm game:export and pnpm game:check (H4b), run as the admin runs them, on the opening:
 * the export writes game/opening/, the check passes it, and fails a folder that was damaged.
 */

const root = resolve(import.meta.dirname, '../..');
const out = mkdtempSync(join(tmpdir(), 'game-export-'));
const world = join(out, 'game/opening');

function run(...args: string[]) {
  const r = spawnSync('pnpm', ['exec', 'tsx', 'tools/game/cli.ts', ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL, GAME_WORLD: 'opening' },
    timeout: 120_000,
  });
  return { code: r.status, text: `${r.stdout}${r.stderr}` };
}

beforeAll(async () => {
  await resetDatabase(TEST_DATABASE_URL);
});
afterAll(() => rmSync(out, { recursive: true, force: true }));

/** The file of the first item. */
function rowFile(): string {
  const name = readdirSync(join(world, 'items.item'))
    .sort()
    .find((f) => f !== '_type.json')!;
  return join(world, 'items.item', name);
}

describe('game:export and game:check', () => {
  it('exports the opening and checks it', { timeout: 180_000 }, () => {
    const exported = run('export', '--seed', '--out', out);
    expect(exported.code, exported.text).toBe(0);
    expect(exported.text).toMatch(/wrote \d+ files to game\/opening/);
    expect(readdirSync(world)).toEqual(
      expect.arrayContaining(['assets', 'game.json', 'items.item']),
    );
    // One file per row, in a folder per content type.
    expect(readdirSync(join(world, 'items.item'))).toContain('_type.json');
    const info = JSON.parse(readFileSync(join(world, 'game.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(info).toMatchObject({ format: 1, world: 'opening' });
    expect(readdirSync(world).length).toBeGreaterThan(20);

    const checked = run('check', world);
    expect(checked.code, checked.text).toBe(0);
    expect(checked.text).toMatch(/content types, \d+ rows, \d+ files, \d+ languages: ok/);
  });

  it('exports the same files again (a stable export)', { timeout: 180_000 }, () => {
    const before = readFileSync(rowFile(), 'utf8');
    const again = run('export', '--out', out);
    expect(again.code, again.text).toBe(0);
    expect(readFileSync(rowFile(), 'utf8')).toBe(before);
  });

  it('fails a folder with a row the engine does not accept, a damaged file and a missing manifest', () => {
    // A row whose field has the wrong kind.
    const file = rowFile();
    const name = file.slice(world.length + 1);
    const good = readFileSync(file, 'utf8');
    const parsed = JSON.parse(good) as Record<string, unknown>;
    parsed.level = 'high';
    writeFileSync(file, JSON.stringify(parsed, null, 2));
    const wrongKind = run('check', world);
    expect(wrongKind.code).toBe(1);
    expect(wrongKind.text).toMatch(/error: items\.item/);
    writeFileSync(file, good);

    // A file that is not JSON.
    writeFileSync(file, '{ not json');
    const damaged = run('check', world);
    expect(damaged.code).toBe(1);
    expect(damaged.text).toContain(`${name}: This file is not valid JSON`);
    writeFileSync(file, good);

    // A row in a file its key does not name.
    const wrongName = join(world, 'items.item/9999.json');
    writeFileSync(wrongName, good);
    const misnamed = run('check', world);
    expect(misnamed.code).toBe(1);
    expect(misnamed.text).toMatch(
      /items\.item\/9999\.json: This row's id is \d+: the file should be called/,
    );
    rmSync(wrongName);

    // The asset manifest names a file that is not there.
    const manifestFile = join(world, 'assets/manifest.json');
    const manifest = readFileSync(manifestFile, 'utf8');
    writeFileSync(manifestFile, manifest.replace(/assets\/files\//, 'assets/gone/'));
    const missing = run('check', world);
    expect(missing.code).toBe(1);
    expect(missing.text).toMatch(/missing/);
    writeFileSync(manifestFile, manifest);

    expect(run('check', world).code).toBe(0);
    // Five real CLI runs (each starts tsx and the engine, 5 to 10 s on a busy machine): the
    // run's own 120 s limit is the bound, so this test's limit is that of five runs.
  }, 90_000);

  it('says what to do without a folder', () => {
    const r = run('check');
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/usage: pnpm game:check game\/<world>/);
  });
});
