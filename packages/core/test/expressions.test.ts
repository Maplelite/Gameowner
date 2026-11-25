import { describe, expect, it } from 'vitest';
import { CoreExpressionEngine, ExpressionRuntimeError } from '../src/registries/expressions.js';
import { Ownership } from '../src/owner.js';

function engine() {
  const warnings: string[] = [];
  const ownership = new Ownership();
  const e = new CoreExpressionEngine(ownership, (msg) => warnings.push(msg), 42);
  e.defineContext('core', {
    name: 'test.damage',
    returns: 'number',
    variables: { 'skill.level': 'number', level: 'number', boss: 'boolean' },
    functions: [
      {
        name: 'a.stat',
        params: ['key'],
        returns: 'number',
        validateKey: (_i, key) =>
          ['str', 'dex', 'luk'].includes(key) ? undefined : `unknown stat '${key}'`,
      },
    ],
  });
  e.defineContext('core', {
    name: 'test.check',
    returns: 'boolean',
    variables: { level: 'number' },
  });
  return { e, warnings, ownership };
}

describe('expression engine', () => {
  it('follows operator precedence', () => {
    const { e } = engine();
    expect(e.compile('1 + 2 * 3 - 4 / 2', 'test.damage').evaluate()).toBe(5);
    expect(e.compile('(1 + 2) * 3', 'test.damage').evaluate()).toBe(9);
    expect(e.compile('-2 * -3 + 10 % 4', 'test.damage').evaluate()).toBe(8);
  });

  it('evaluates the sample damage formula with context functions', () => {
    const { e } = engine();
    const f = e.compile('(a.stat(str) * 1.2 + a.stat(dex)) * skill.level / 100', 'test.damage');
    const stats: Record<string, number> = { str: 100, dex: 50 };
    const v = f.evaluate({
      variables: { 'skill.level': 10, level: 1, boss: false },
      functions: { 'a.stat': (k) => stats[k as string]! },
    });
    expect(v).toBeCloseTo(17);
    expect(f.keys).toEqual({ 'a.stat': ['str', 'dex'] });
    expect(f.variables).toEqual(['skill.level']);
  });

  it('supports booleans, comparison, if and short-circuit logic', () => {
    const { e } = engine();
    const f = e.compile('if(boss and level >= 10, 2, 1) * 100', 'test.damage');
    expect(f.evaluate({ variables: { boss: true, level: 12, 'skill.level': 1 } })).toBe(200);
    expect(f.evaluate({ variables: { boss: false, level: 12, 'skill.level': 1 } })).toBe(100);
    const g = e.compile('level > 5 or level < 0 && not (level == 3)', 'test.check');
    expect(g.evaluate({ variables: { level: 7 } })).toBe(true);
    expect(g.evaluate({ variables: { level: 3 } })).toBe(false);
  });

  it('has the built-in functions from the design', () => {
    const { e } = engine();
    const n = (src: string) => e.compile(src, 'test.damage').evaluate();
    expect(n('min(5, 2, 9)')).toBe(2);
    expect(n('max(5, 2, 9)')).toBe(9);
    expect(n('clamp(15, 0, 10)')).toBe(10);
    expect(n('floor(2.7) + ceil(2.1) + round(2.5) + abs(-1)')).toBe(9);
    expect(n('pow(2, 10) + sqrt(16)')).toBe(1028);
    expect(n('lerp(0, 10, 0.25)')).toBe(2.5);
  });

  it('reads content tables and seeded random numbers', () => {
    const { e } = engine();
    const exp = e.compile('table(exp, level)', 'test.damage');
    expect(
      exp.evaluate({
        variables: { level: 3 },
        table: (name, key) => (name === 'exp' ? key * 100 : 0),
      }),
    ).toBe(300);
    const r = e.compile('rand(10, 20)', 'test.damage');
    const v = r.evaluateNumber();
    expect(v).toBeGreaterThanOrEqual(10);
    expect(v).toBeLessThan(20);
    expect(r.evaluate({ random: () => 0.5 })).toBe(15);
  });

  it('returns 0 and warns on division by zero', () => {
    const { e, warnings } = engine();
    expect(
      e.compile('10 / (level - level)', 'test.damage').evaluate({ variables: { level: 4 } }),
    ).toBe(0);
    expect(warnings).toEqual(['division by zero; using 0']);
  });

  it('rejects unknown names, bad keys and type errors at compile time with a position', () => {
    const { e } = engine();
    expect(e.check('mana * 2', 'test.damage')).toEqual([
      { message: "unknown name 'mana' in context test.damage", position: 0 },
    ]);
    expect(e.check('a.stat(int)', 'test.damage')[0]?.message).toBe("unknown stat 'int'");
    expect(e.check('a.stat(1 + 2)', 'test.damage')[0]?.message).toMatch(/must be a name/);
    expect(e.check('boss + 1', 'test.damage')[0]?.message).toMatch(/needs a number/);
    expect(e.check('level', 'test.check')[0]?.message).toMatch(/must produce a boolean/);
    expect(e.check('1 < 2 < 3', 'test.check')[0]?.message).toMatch(/chained/);
    expect(e.check('nope(1)', 'test.damage')[0]?.message).toMatch(/unknown function/);
    expect(e.check('1 +', 'test.damage')[0]).toEqual({
      message: 'unexpected end of formula',
      position: 3,
    });
    expect(e.check('"text"', 'test.damage')[0]?.message).toMatch(/unexpected character/);
  });

  it('has no loops, assignment or strings', () => {
    const { e } = engine();
    expect(e.check('level = 3', 'test.damage')).not.toEqual([]);
    expect(e.check("'a'", 'test.damage')).not.toEqual([]);
  });

  it('fails at runtime when a context value is missing', () => {
    const { e } = engine();
    expect(() => e.compile('level + 1', 'test.damage').evaluate()).toThrow(ExpressionRuntimeError);
  });

  it('lets modules register functions, removed when the module unloads', () => {
    const { e, ownership } = engine();
    e.registerFunction('stats', {
      name: 'stats.cap',
      params: ['number'],
      returns: 'number',
      impl: (a) => Math.min(a[0] as number, 999),
    });
    expect(e.compile('stats.cap(5000)', 'test.damage').evaluate()).toBe(999);
    expect(() =>
      e.registerFunction('other', {
        name: 'stats.cap',
        params: [],
        returns: 'number',
        impl: () => 1,
      }),
    ).toThrow(/already registered/);
    expect(() =>
      e.registerFunction('weather-plus', {
        name: 'weather-plus.gust',
        params: [],
        returns: 'number',
        impl: () => 1,
      }),
    ).toThrow(/not a valid formula name/);
    ownership.release('stats');
    expect(e.check('stats.cap(1)', 'test.damage')[0]?.message).toMatch(/unknown function/);
  });
});
