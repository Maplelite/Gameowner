import { describe, expect, it } from 'vitest';
import { parseMobLook, savedLookKey } from '../src/index.js';

describe('monster looks (B5.9b)', () => {
  it('reads a sheet, a paper-doll look and nothing', () => {
    expect(parseMobLook('')).toEqual({ look: { kind: 'none' } });
    expect(parseMobLook('  sheet:slime ')).toEqual({ look: { kind: 'sheet', sheet: 'slime' } });
    expect(
      parseMobLook('body=lpc.male.body_skeleton@cloth.white  head=lpc.male.heads_skeleton'),
    ).toEqual({
      look: {
        kind: 'paperdoll',
        layers: {
          body: { part: 'lpc.male.body_skeleton', palette: 'cloth.white' },
          head: { part: 'lpc.male.heads_skeleton' },
        },
      },
    });
  });

  it('refuses what it cannot read, saying why', () => {
    expect(parseMobLook('sheet:Big Slime')).toEqual({
      error: 'a sheet name is lowercase letters, digits, - and _',
    });
    expect(parseMobLook('lpc.male.body_skeleton')).toEqual({
      error: '"lpc.male.body_skeleton" is not layer=part',
    });
    expect(parseMobLook('snout=lpc.x')).toEqual({ error: 'snout is not a paper-doll layer' });
    expect(parseMobLook('body=a body=b')).toEqual({ error: 'body is listed twice' });
    expect(parseMobLook('body=a@b@c')).toEqual({
      error: '"body=a@b@c" is not layer=part or layer=part@palette',
    });
  });

  it('reads a saved look through the resolver, as the typed code (B4.6b)', () => {
    const code = 'body=lpc.male.body@body.light head=lpc.male.heads_human_male@body.light';
    const saved = (key: string) => (key === 'hero' ? code : undefined);
    expect(savedLookKey(' look:hero ')).toBe('hero');
    expect(savedLookKey('look:Hero')).toBeUndefined();
    expect(parseMobLook('look:hero', saved)).toEqual(parseMobLook(code));
    // Missing, unresolved or pointing at another saved look: a stand-in, never an error.
    expect(parseMobLook('look:gone', saved)).toEqual({ look: { kind: 'none' } });
    expect(parseMobLook('look:hero')).toEqual({ look: { kind: 'none' } });
    expect(parseMobLook('look:a', () => 'look:b')).toEqual({ look: { kind: 'none' } });
    expect('error' in parseMobLook('look:Not Ok')).toBe(true);
  });
});
