import { describe, expect, it } from 'vitest';
import { copiesText, keptWords, publishLine, savedNotice } from '../src/items/copies.js';

/** The words the editor uses for copies that keep what they were made with (E22a). */

const entry = (copies: number, changed: ('stats' | 'grade' | 'expiry' | 'binding')[]) => ({
  item: 12,
  name: 'Short Sword',
  copies,
  holders: 1,
  changed,
});

describe('the copies words', () => {
  it('counts copies', () => {
    expect(copiesText(1)).toBe('1 copy');
    expect(copiesText(3)).toBe('3 copies');
  });

  it('names what they keep, joined in plain words', () => {
    expect(keptWords(['stats'])).toBe('stats');
    expect(keptWords(['stats', 'grade'])).toBe('stats and grade');
    expect(keptWords(['stats', 'grade', 'expiry', 'binding'])).toBe(
      'stats, grade, expiry time and binding',
    );
  });

  it('says after a save only when copies are held and keep something that changed', () => {
    expect(savedNotice(entry(0, ['stats']))).toBe('');
    expect(savedNotice(entry(2, []))).toBe('');
    expect(savedNotice(entry(2, ['stats']))).toBe(
      'Players hold 2 copies of this item, which keep their stats: only copies made after you publish get the new ones.',
    );
    expect(savedNotice(entry(1, ['stats', 'grade']))).toBe(
      'Players hold 1 copy of this item, which keeps its stats and grade: only copies made after you publish get the new ones.',
    );
  });

  it('gives one line per item at publish', () => {
    expect(publishLine(entry(2, ['stats', 'grade']))).toBe(
      'Short Sword (#12): 2 copies keep their stats and grade.',
    );
    expect(publishLine(entry(1, ['binding']))).toBe('Short Sword (#12): 1 copy keeps its binding.');
  });
});
