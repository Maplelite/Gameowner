import { describe, expect, it } from 'vitest';
import { bandOf, inBar, splitGroups, type Band } from '../src/toolbar.js';

/** The editor's toolbar at every width (E21b): four bands, and what the bar holds at each. */

const BANDS: Band[] = ['phone', 'tablet', 'laptop', 'wide'];

describe('the bands', () => {
  it('splits the width at 760, 1000 and 1200', () => {
    expect([320, 759].map(bandOf)).toEqual(['phone', 'phone']);
    expect([760, 999].map(bandOf)).toEqual(['tablet', 'tablet']);
    expect([1000, 1199].map(bandOf)).toEqual(['laptop', 'laptop']);
    expect([1200, 1440].map(bandOf)).toEqual(['wide', 'wide']);
  });
});

describe('what is in the bar', () => {
  it('holds each control from its own band on', () => {
    const from: Record<string, Band> = {
      maps: 'phone',
      database: 'phone',
      events: 'tablet',
      assets: 'tablet',
      objects: 'tablet',
      sprites: 'tablet',
      warnings: 'laptop',
      publish: 'laptop',
      transfer: 'wide',
      settings: 'wide',
      'two-step': 'wide',
      play: 'wide',
      // A section added later sits in More until there is room for it.
      'something-new': 'wide',
    };
    for (const [id, first] of Object.entries(from)) {
      BANDS.forEach((band, i) => {
        expect(inBar(id, band), `${id} at ${band}`).toBe(i >= BANDS.indexOf(first));
      });
    }
  });

  it('splits the groups into the bar and More, in order, with empty groups dropped', () => {
    const ids = (g: { id: string }[][]) => g.map((x) => x.map((c) => c.id));
    const of = (...lists: string[][]) => lists.map((l) => l.map((id) => ({ id })));
    const groups = of(
      ['maps', 'events', 'database'],
      ['assets', 'objects', 'sprites'],
      ['warnings', 'publish'],
      ['transfer', 'settings', 'two-step'],
      ['play'],
    );
    const phone = splitGroups(groups, 'phone');
    expect(ids(phone.bar)).toEqual([['maps', 'database']]);
    expect(ids(phone.more)).toEqual([
      ['events'],
      ['assets', 'objects', 'sprites'],
      ['warnings', 'publish'],
      ['transfer', 'settings', 'two-step'],
      ['play'],
    ]);
    const laptop = splitGroups(groups, 'laptop');
    expect(ids(laptop.bar)).toEqual([
      ['maps', 'events', 'database'],
      ['assets', 'objects', 'sprites'],
      ['warnings', 'publish'],
    ]);
    expect(ids(laptop.more)).toEqual([['transfer', 'settings', 'two-step'], ['play']]);
    const wide = splitGroups(groups, 'wide');
    expect(ids(wide.bar)).toEqual(ids(groups));
    expect(wide.more).toEqual([]);
  });
});
