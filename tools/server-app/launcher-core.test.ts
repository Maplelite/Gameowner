import fs from 'node:fs';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The launcher's part of an Update (launcher-core.cjs): it moves the program folders as the
 * plan says, all or none, and never touches data/ or backups/.
 */

interface Core {
  PROTOCOL: number;
  EXIT_FOR_SWAP: number;
  applyPlan(here: string): { ok: boolean; error?: string };
  recover(here: string): boolean;
  rollbackAfterCrash(here: string, code: number | null): boolean;
  supervise(o: {
    here: string;
    start: () => Promise<{ code: number | null; signal: string | null }>;
    log: (t: string) => void;
  }): Promise<{ code: number | null; signal: string | null }>;
}
const core = createRequire(import.meta.url)('./launcher-core.cjs') as Core;

let here: string;
beforeEach(async () => {
  here = await mkdtemp(join(tmpdir(), 'launcher-'));
  await put('app', 'old app');
  await put('node', 'old node');
  await file('data/postgres/PG_VERSION', '16');
  await file('backups/2026-11-07_10-00-00.dump', 'backup bytes');
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(here, { recursive: true, force: true });
});

/** A folder with one marker file in it, so a moved folder can be told by what it holds. */
async function put(folder: string, text: string): Promise<void> {
  await file(join(folder, 'who'), text);
}
async function file(path: string, text: string): Promise<void> {
  await mkdir(join(here, path, '..'), { recursive: true });
  await writeFile(join(here, path), text);
}
const who = (folder: string) => readFile(join(here, folder, 'who'), 'utf8').catch(() => null);
const plan = (action: string, after = 'swapped') =>
  file('update/plan.json', JSON.stringify({ action, after }));
const state = (extra: object = {}) =>
  file(
    'update/state.json',
    JSON.stringify({ stage: 'swapped', kind: 'update', from: 'v1', to: 'v2', ...extra }),
  );
const readState = async () => JSON.parse(await readFile(join(here, 'update/state.json'), 'utf8'));
async function stageNext(tag = 'new') {
  await put('update/next/app', `${tag} app`);
  await put('update/next/node', `${tag} node`);
}
async function dataIsUntouched() {
  expect(await readFile(join(here, 'data/postgres/PG_VERSION'), 'utf8')).toBe('16');
  expect(await readFile(join(here, 'backups/2026-11-07_10-00-00.dump'), 'utf8')).toBe(
    'backup bytes',
  );
}

describe('update', () => {
  it('puts the new folders in, keeps the old ones as the previous version, leaves data alone', async () => {
    await stageNext();
    await state();
    await plan('update');
    expect(core.applyPlan(here)).toEqual({ ok: true });
    expect(await who('app')).toBe('new app');
    expect(await who('node')).toBe('new node');
    expect(await who('app.previous')).toBe('old app');
    expect(await who('node.previous')).toBe('old node');
    expect(fs.existsSync(join(here, 'update/next/app'))).toBe(false);
    expect(fs.existsSync(join(here, 'update/plan.json'))).toBe(false);
    expect(fs.existsSync(join(here, 'update/journal.json'))).toBe(false);
    expect((await readState()).stage).toBe('swapped');
    await dataIsUntouched();
  });

  it('sets an older previous version aside', async () => {
    await put('app.previous', 'oldest app');
    await put('node.previous', 'oldest node');
    await stageNext();
    await state();
    await plan('update');
    expect(core.applyPlan(here).ok).toBe(true);
    expect(await who('app.previous')).toBe('old app');
    expect(await who('app')).toBe('new app');
  });

  it('changes nothing when the new folders are not there', async () => {
    await state();
    await plan('update');
    const done = core.applyPlan(here);
    expect(done.ok).toBe(false);
    expect(await who('app')).toBe('old app');
    expect(await who('node')).toBe('old node');
    expect((await readState()).stage).toBe('failed');
  });

  it('puts every folder back when a rename fails half way', async () => {
    await put('app.previous', 'oldest app');
    await put('node.previous', 'oldest node');
    await stageNext();
    await state();
    await plan('update');
    const real = fs.renameSync;
    let calls = 0;
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      // The journal's own writes are renames too; fail the move of the new node folder.
      if (String(to) === join(here, 'node') && String(from).includes('next')) {
        throw Object.assign(new Error('disk says no'), { code: 'EIO' });
      }
      calls++;
      return real(from, to);
    });
    const done = core.applyPlan(here);
    expect(done).toEqual({ ok: false, error: 'disk says no' });
    expect(calls).toBeGreaterThan(3);
    vi.restoreAllMocks();
    expect(await who('app')).toBe('old app');
    expect(await who('node')).toBe('old node');
    expect(await who('app.previous')).toBe('oldest app');
    expect(await who('node.previous')).toBe('oldest node');
    expect(await who('update/next/app')).toBe('new app');
    expect((await readState()).stage).toBe('failed');
    await dataIsUntouched();
  });
});

describe('exchange and undo', () => {
  it('swaps the current and the previous version, and swaps back', async () => {
    await put('app.previous', 'prev app');
    await put('node.previous', 'prev node');
    await state({ kind: 'back' });
    await plan('exchange');
    expect(core.applyPlan(here).ok).toBe(true);
    expect(await who('app')).toBe('prev app');
    expect(await who('app.previous')).toBe('old app');
    expect(await who('node')).toBe('prev node');
    await plan('exchange', 'rolledback');
    expect(core.applyPlan(here).ok).toBe(true);
    expect(await who('app')).toBe('old app');
    expect(await who('node.previous')).toBe('prev node');
    expect((await readState()).stage).toBe('rolledback');
    await dataIsUntouched();
  });

  it('undoes an update: the new version goes aside for good, the old one is back', async () => {
    await stageNext();
    await state();
    await plan('update');
    core.applyPlan(here);
    await file('update/plan.json', JSON.stringify({ action: 'undo-update', after: 'rolledback' }));
    expect(core.applyPlan(here).ok).toBe(true);
    expect(await who('app')).toBe('old app');
    expect(await who('node')).toBe('old node');
    expect(fs.existsSync(join(here, 'app.previous'))).toBe(false);
    expect((await readState()).stage).toBe('rolledback');
  });

  it('refuses a plan it does not know and a way back with nothing to go back to', async () => {
    await plan('format-everything');
    expect(core.applyPlan(here).ok).toBe(false);
    await plan('exchange');
    expect(core.applyPlan(here).ok).toBe(false);
    expect(await who('app')).toBe('old app');
  });
});

describe('a launcher that was cut off', () => {
  it('puts the folders back at the next start', async () => {
    // As if the power went after the first two renames of an update.
    await stageNext();
    const steps = [
      [join(here, 'app'), join(here, 'app.previous')],
      [join(here, 'node'), join(here, 'node.previous')],
      [join(here, 'update/next/app'), join(here, 'app')],
      [join(here, 'update/next/node'), join(here, 'node')],
    ];
    await file('update/journal.json', JSON.stringify({ steps }));
    fs.renameSync(join(here, 'app'), join(here, 'app.previous'));
    fs.renameSync(join(here, 'node'), join(here, 'node.previous'));
    expect(core.recover(here)).toBe(true);
    expect(await who('app')).toBe('old app');
    expect(await who('node')).toBe('old node');
    expect(fs.existsSync(join(here, 'update/journal.json'))).toBe(false);
    expect(core.recover(here)).toBe(false);
  });
});

describe('a journal lost with the power', () => {
  it('puts the old version back when the journal is empty and app and node are gone', async () => {
    await stageNext();
    await file('update/journal.json', '');
    fs.renameSync(join(here, 'app'), join(here, 'app.previous'));
    fs.renameSync(join(here, 'node'), join(here, 'node.previous'));
    // Both new folders are still waiting: the update is finished, as a pair.
    expect(core.recover(here)).toBe(true);
    expect(await who('app')).toBe('new app');
    expect(await who('node')).toBe('new node');
    expect(fs.existsSync(join(here, 'update/journal.json'))).toBe(false);
    await dataIsUntouched();
  });

  it('never makes a new app with an old node', async () => {
    await stageNext();
    await file('update/journal.json', '\0\0\0');
    // app is in already; node is missing, its new copy and the old one both wait.
    fs.renameSync(join(here, 'app'), join(here, 'app.previous'));
    fs.renameSync(join(here, 'node'), join(here, 'node.previous'));
    fs.renameSync(join(here, 'update/next/app'), join(here, 'app'));
    expect(core.recover(here)).toBe(true);
    expect(await who('app')).toBe('new app');
    expect(await who('node')).toBe('new node');
  });

  it('puts the old app back when only app is gone and the new pair has not started', async () => {
    await stageNext();
    fs.renameSync(join(here, 'app'), join(here, 'app.previous'));
    expect(core.recover(here)).toBe(true);
    expect(await who('app')).toBe('old app');
    expect(await who('node')).toBe('old node');
  });

  it('does nothing when the folders are all there', () => {
    expect(core.recover(here)).toBe(false);
  });
});

describe('the new version ends badly while it is being checked', () => {
  it('goes back by itself, once, and says why', async () => {
    await stageNext();
    await state();
    await plan('update');
    core.applyPlan(here);
    expect(core.rollbackAfterCrash(here, 1)).toBe(true);
    expect(await who('app')).toBe('old app');
    const s = await readState();
    expect(s.stage).toBe('rolledback');
    expect(s.restore).toBe(false);
    expect(s.reason).toMatch(/stopped while starting/);
    // The old version ending badly later is not an update's business.
    expect(core.rollbackAfterCrash(here, 1)).toBe(false);
    expect(await who('app')).toBe('old app');
  });

  it('does nothing when no update is being checked', async () => {
    expect(core.rollbackAfterCrash(here, 1)).toBe(false);
  });
});

describe('the loop', () => {
  const run = (results: { code: number | null; signal: string | null }[], onStart = () => {}) => {
    const lines: string[] = [];
    let n = 0;
    const done = core.supervise({
      here,
      log: (t) => lines.push(t),
      start: async () => {
        onStart();
        return results[n++] ?? { code: 0, signal: null };
      },
    });
    return { done, lines, starts: () => n };
  };

  it('does the plan on exit code 75 and starts the manager again, from the new folders', async () => {
    await stageNext();
    await state();
    await plan('update');
    const seen: (string | null)[] = [];
    const r = run(
      [
        { code: core.EXIT_FOR_SWAP, signal: null },
        { code: 0, signal: null },
      ],
      () => {
        seen.push(fs.readFileSync(join(here, 'app/who'), 'utf8'));
      },
    );
    expect((await r.done).code).toBe(0);
    expect(r.starts()).toBe(2);
    expect(seen).toEqual(['old app', 'new app']);
  });

  it('starts again even when the plan could not be done', async () => {
    await state();
    await plan('update');
    const r = run([{ code: core.EXIT_FOR_SWAP, signal: null }]);
    expect((await r.done).code).toBe(0);
    expect(r.starts()).toBe(2);
    expect(r.lines.join(' ')).toMatch(/could not be changed/);
    expect(await who('app')).toBe('old app');
  });

  it('puts the old version back when the new one ends badly before it is checked', async () => {
    await stageNext();
    await state();
    await plan('update');
    const seen: string[] = [];
    const r = run(
      [
        { code: core.EXIT_FOR_SWAP, signal: null },
        { code: 1, signal: null },
        { code: 0, signal: null },
      ],
      () => seen.push(fs.readFileSync(join(here, 'app/who'), 'utf8')),
    );
    await r.done;
    expect(seen).toEqual(['old app', 'new app', 'old app']);
  });

  it('ends when the manager ends for good, and does not loop on a failing old version', async () => {
    const r = run([{ code: 1, signal: null }]);
    expect((await r.done).code).toBe(1);
    expect(r.starts()).toBe(1);
  });

  it('says it can do the swap (protocol 2), which the manager checks', () => {
    expect(core.PROTOCOL).toBe(2);
    expect(core.EXIT_FOR_SWAP).toBe(75);
  });
});
