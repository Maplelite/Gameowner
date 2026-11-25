import { describe, expect, it } from 'vitest';
import { refTargets } from '@mmorpg/sdk';
import { pvpZones } from '../src/content.js';
import { coloursApply, relationIn, type Zone } from '../src/zones.js';
import {
  afterAttack,
  afterKill,
  afterOnline,
  colourOf,
  NONE,
  PINK_MS,
  RED_MS,
  type Marks,
} from '../src/colours.js';

/**
 * Who may attack whom on a map, and how names change colour: the owner's rules of 16 November
 * (docs/issues-own-game.md, item 9).
 */

const zone = (rule: Zone['rule'], side: number | null = null): Zone => ({ rule, side });

describe('relationIn', () => {
  it('safe: nobody, whatever the sides', () => {
    expect(relationIn(zone('safe'), 1, 1)).toBe('friendly');
    expect(relationIn(zone('safe'), 1, 2)).toBe('friendly');
    expect(relationIn(zone('safe'), null, null)).toBe('friendly');
  });

  for (const rule of ['normal', 'contested', 'lawless'] as const) {
    it(`${rule}: only the other side; your own side is always safe`, () => {
      expect(relationIn(zone(rule), 1, 2)).toBe('enemy');
      expect(relationIn(zone(rule), 2, 1)).toBe('enemy');
      expect(relationIn(zone(rule), 1, 1)).toBe('friendly');
    });

    it(`${rule}: a player with no side is neither fought nor healed (design 11.1)`, () => {
      expect(relationIn(zone(rule), 1, null)).toBe('neutral');
      expect(relationIn(zone(rule), null, 2)).toBe('neutral');
      expect(relationIn(zone(rule), null, null)).toBe('neutral');
    });
  }

  it('home of side 1: its players attack intruders, who cannot attack back', () => {
    const home = zone('home', 1);
    expect(relationIn(home, 1, 2)).toBe('enemy');
    expect(relationIn(home, 2, 1)).toBe('neutral');
    expect(relationIn(home, 1, 1)).toBe('friendly');
    expect(relationIn(home, 2, 2)).toBe('friendly');
    expect(relationIn(home, null, 2)).toBe('neutral');
  });
});

describe('where names change colour', () => {
  it('normal zones always; contested zones for the side that does not control them; never elsewhere', () => {
    expect(coloursApply(zone('normal'), 1, null)).toBe(true);
    expect(coloursApply(zone('contested'), 1, 2)).toBe(true);
    expect(coloursApply(zone('contested'), 1, 1)).toBe(false);
    for (const rule of ['safe', 'home', 'lawless'] as const) {
      expect(coloursApply(zone(rule, 1), 1, null), rule).toBe(false);
    }
  });
});

describe('name colours', () => {
  const now = 1_000_000;
  const white = NONE;
  const pink: Marks = { pinkUntil: now + 60_000, redLeft: 0 };
  const red: Marks = { pinkUntil: 0, redLeft: 30 * 60_000 };

  it('white attacks white or pink: turns pink for 10 minutes', () => {
    expect(afterAttack(white, white, now)).toEqual({ pinkUntil: now + PINK_MS, redLeft: 0 });
    expect(afterAttack(white, pink, now)).toEqual({ pinkUntil: now + PINK_MS, redLeft: 0 });
  });

  it('white attacks red: stays white', () => {
    expect(colourOf(afterAttack(white, red, now), now)).toBe('white');
  });

  it('pink attacks white: stays pink and the timer restarts; pink attacks red: the timer does not', () => {
    expect(afterAttack(pink, white, now).pinkUntil).toBe(now + PINK_MS);
    expect(afterAttack(pink, red, now)).toBe(pink);
  });

  it('red attacks or kills: nothing changes, the hour does not restart', () => {
    expect(afterAttack(red, white, now)).toBe(red);
    expect(afterKill(red, white, now)).toBe(red);
  });

  it('killing a white player turns the killer red for an hour of time online', () => {
    const killer = afterAttack(white, white, now);
    expect(afterKill(killer, white, now)).toEqual({ pinkUntil: 0, redLeft: RED_MS });
  });

  it('killing a pink player is mutual: the killer stays pink with the timer restarted, never red', () => {
    const killer = afterAttack(white, pink, now - 5_000);
    const after = afterKill(killer, pink, now);
    expect(colourOf(after, now)).toBe('pink');
    expect(after.pinkUntil).toBe(now + PINK_MS);
  });

  it('killing a red player changes nothing', () => {
    expect(afterKill(white, red, now)).toBe(white);
  });

  it('pink ends 10 minutes after the last attack; red runs down only with time online', () => {
    const p = afterAttack(white, white, now);
    expect(colourOf(p, now + PINK_MS - 1)).toBe('pink');
    expect(colourOf(p, now + PINK_MS)).toBe('white');
    const r: Marks = { pinkUntil: 0, redLeft: RED_MS };
    // A day offline changes nothing: only time online is counted (afterOnline).
    expect(colourOf(r, now + 24 * RED_MS)).toBe('red');
    expect(colourOf(afterOnline(r, RED_MS - 1), now)).toBe('red');
    expect(colourOf(afterOnline(r, RED_MS), now)).toBe('white');
  });
});

describe('pvp.zone', () => {
  it('names a map and a side, so the editor and the reference checks follow both', () => {
    const targets = refTargets(pvpZones.schema);
    expect(targets.has('core-world.map')).toBe(true);
    expect(targets.has('factions.faction')).toBe(true);
  });

  it('reads the first names as the new ones: open and guarded are normal, free is lawless', () => {
    const up = pvpZones.migrations![1]!;
    expect(up({ map: 1, rule: 'open' })).toMatchObject({ rule: 'normal' });
    expect(up({ map: 1, rule: 'guarded' })).toMatchObject({ rule: 'normal' });
    expect(up({ map: 1, rule: 'free' })).toMatchObject({ rule: 'lawless' });
    expect(up({ map: 1, rule: 'home', side: 1 })).toMatchObject({ rule: 'home' });
  });
});
