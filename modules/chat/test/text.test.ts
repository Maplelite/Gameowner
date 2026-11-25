import { describe, expect, it } from 'vitest';
import { chatWords, cleanLine, letters, WordFilter, type ChatWord } from '../src/index.js';
import { firstWord, parseCommand } from '../src/text.js';

const word = (row: Partial<ChatWord> & { word: string }) => chatWords.schema.parse(row);

describe('chat text (B7.3)', () => {
  it('cleans a line: one spelling, no unseen marks, one space at a time', () => {
    expect(cleanLine('  Ｈｅｌｌｏ​‮  there\t\nfriend ')).toBe('Hello there friend');
    expect(cleanLine('\u0000\u0007')).toBe('');
    expect(cleanLine('ﬁne')).toBe('fine');
  });

  it('counts letters, not code units', () => {
    expect(letters('abc')).toBe(3);
    expect(letters('🙂🙂')).toBe(2);
    expect('🙂🙂'.length).toBe(4);
  });

  it('stars out masked words in any case, whole words alone unless a word may be part', () => {
    const f = new WordFilter([
      word({ word: 'darn', action: 'mask', match: 'word' }),
      word({ word: 'Heck', action: 'mask', match: 'part' }),
    ]);
    expect(f.apply('Darn it')).toEqual({ blocked: false, text: '**** it' });
    expect(f.apply('darned darn2 _darn_')).toEqual({ blocked: false, text: 'darned darn2 _****_' });
    expect(f.apply('HECKLE')).toEqual({ blocked: false, text: '****LE' });
    expect(f.apply('nothing here')).toEqual({ blocked: false, text: 'nothing here' });
  });

  it('blocks a line with a blocked word and treats signs in words as plain letters', () => {
    const f = new WordFilter([
      word({ word: 'buy.gold', action: 'block', match: 'part' }),
      word({ word: 'a+b', action: 'mask', match: 'word' }),
    ]);
    expect(f.apply('visit BUY.GOLD now')).toEqual({ blocked: true });
    // The dot is a dot, not "any letter".
    expect(f.apply('buyxgold')).toEqual({ blocked: false, text: 'buyxgold' });
    expect(f.apply('so a+b then')).toEqual({ blocked: false, text: 'so *** then' });
    expect(f.apply('aab')).toEqual({ blocked: false, text: 'aab' });
    // Twice in a row: the pattern keeps no state between lines.
    expect(f.apply('buy.gold')).toEqual({ blocked: true });
    expect(f.apply('buy.gold')).toEqual({ blocked: true });
  });

  it('masks the longest word when two overlap, and an empty list changes nothing', () => {
    const f = new WordFilter([
      word({ word: 'bad', action: 'mask', match: 'part' }),
      word({ word: 'badger', action: 'mask', match: 'part' }),
    ]);
    expect(f.apply('a badger')).toEqual({ blocked: false, text: 'a ******' });
    expect(new WordFilter([]).apply('anything')).toEqual({ blocked: false, text: 'anything' });
  });

  it('splits slash commands and their first word', () => {
    expect(parseCommand('/W Ana hello there')).toEqual({ name: 'w', args: 'Ana hello there' });
    expect(parseCommand('/help')).toEqual({ name: 'help', args: '' });
    expect(firstWord('Ana hello there')).toEqual({ word: 'Ana', rest: 'hello there' });
    expect(firstWord('Ana')).toEqual({ word: 'Ana', rest: '' });
  });
});
