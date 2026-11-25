import { describe, expect, it } from 'vitest';
import { Aims, type AimRequest } from '../src/index.js';

const request: AimRequest = { filter: 'enemy', range: 50 };

describe('aims (B5.5b)', () => {
  it("says nothing is missing without an aimer or without a rule, and asks the first aimer's rule otherwise", () => {
    const aims = new Aims();
    expect(aims.active).toBe(false);
    expect(aims.missing(1, request)).toBeUndefined();
    const stop = aims.register('plain', () => undefined);
    expect(aims.missing(1, request)).toBeUndefined();
    stop();
    aims.register(
      'strict',
      () => undefined,
      (attacker) => (attacker === 1 ? 'no_target' : undefined),
    );
    expect(aims.missing(1, request)).toBe('no_target');
    expect(aims.missing(2, request)).toBeUndefined();
  });
});
