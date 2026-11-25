import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import config, {
  partOf,
  scopeOf,
  SERIAL_FILES,
  SLOW_FILES,
  workerCap,
} from '../../vitest.config.js';

/** The test runner's own set-up (T1): parallel files with a cap, a serial group that is real. */

describe('vitest.config.ts', () => {
  it('runs test files in parallel', () => {
    expect(config.test?.fileParallelism).not.toBe(false);
  });

  it('caps the workers at 3 by default, and TEST_WORKERS changes it', () => {
    expect(workerCap({})).toBe(3);
    expect(workerCap({ TEST_WORKERS: '2' })).toBe(2);
    expect(workerCap({ TEST_WORKERS: 'many' })).toBe(3);
    expect(workerCap({ TEST_WORKERS: '0' })).toBe(3);
  });

  it('lists only files that exist, each with a reason', () => {
    expect(Object.keys(SERIAL_FILES).length).toBeGreaterThan(0);
    for (const [file, reason] of Object.entries(SERIAL_FILES)) {
      expect(existsSync(resolve(import.meta.dirname, '../..', file)), file).toBe(true);
      expect(reason.length, file).toBeGreaterThan(10);
    }
  });

  it('splits the parts of a release run: unit, slow and e2e never overlap', () => {
    const unit = scopeOf({ TEST_SCOPE: 'unit' });
    const slow = scopeOf({ TEST_SCOPE: 'slow' });
    const e2e = scopeOf({ TEST_SCOPE: 'e2e' });
    expect(unit.parallelExclude).toEqual(
      expect.arrayContaining(['tests/e2e/**/*.test.ts', ...SLOW_FILES]),
    );
    expect([...slow.parallel, ...slow.serial].sort()).toEqual([...SLOW_FILES].sort());
    expect(e2e.parallel).toEqual(['tests/e2e/**/*.test.ts']);
    expect(e2e.serial.every((f) => f.startsWith('tests/e2e/'))).toBe(true);
    expect(unit.serial.some((f) => f.startsWith('tests/e2e/'))).toBe(false);
  });

  it('runs e2e files one at a time, E2E_WORKERS changes it', () => {
    expect(scopeOf({ TEST_SCOPE: 'e2e' }).workers).toBe(1);
    expect(scopeOf({ TEST_SCOPE: 'e2e', E2E_WORKERS: '2' }).workers).toBe(2);
    expect(scopeOf({ TEST_SCOPE: 'unit' }).workers).toBe(3);
  });

  it('the slow files exist', () => {
    for (const f of SLOW_FILES)
      expect(existsSync(resolve(import.meta.dirname, '../..', f)), f).toBe(true);
  });

  it('TEST_PART takes one half of a scope, so a release run can run the halves apart', () => {
    const both = scopeOf({ TEST_SCOPE: 'unit' });
    const parallel = partOf({ TEST_SCOPE: 'unit', TEST_PART: 'parallel' });
    const serial = partOf({ TEST_SCOPE: 'unit', TEST_PART: 'serial' });
    expect(parallel.serial).toEqual([]);
    expect(parallel.parallel).toEqual(both.parallel);
    expect(serial.parallel).toEqual([]);
    expect(serial.serial).toEqual(both.serial);
    expect(serial.serial.length).toBeGreaterThan(0);
  });
});
