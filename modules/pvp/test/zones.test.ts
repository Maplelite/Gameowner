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
 * Who may attack whom on a map, and how names change colour: a map is a PvP map or it is not
 * (owner, 24 November), with the name effects kept from the owner's rules of 16 November.
 */

const zone = (rule: Zone['rule']): Zone => ({ rule });

describe('relationIn', () => {
  it('safe: nobody, and a player is never its own enemy', () => {
    expect(relationIn(zone('safe'), 1, 1)).toBe('friendly');
    expect(relationIn(zone('safe'), 1, 2)).toBe('friendly');
  });

  it('pvp: any other player is an enemy, whatever their class or side would have been', () => {
    expect(relationIn(zone('pvp'), 1, 2)).toBe('enemy');
    expect(relationIn(zone('pvp'), 2, 1)).toBe('enemy');
    expect(relationIn(zone('pvp'), 1, 1)).toBe('friendly');
  });
});

describe('where names change colour', () => {
  it('only on PvP maps', () => {
    expect(coloursApply(zone('pvp'))).toBe(true);
    expect(coloursApply(zone('safe'))).toBe(false);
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
  it('names a map and nothing else: the side is gone', () => {
    const targets = refTargets(pvpZones.schema);
    expect(targets.has('core-world.map')).toBe(true);
    expect(targets.has('factions.faction')).toBe(false);
    expect(pvpZones.schema.parse({ map: 1 }).rule).toBe('safe');
    expect(pvpZones.schema.parse({ map: 1, rule: 'pvp' }).rule).toBe('pvp');
  });

  it('reads the first names as fights, then turns every fight into the map flag', () => {
    const v1 = pvpZones.migrations![1]!;
    expect(v1({ map: 1, rule: 'open' })).toMatchObject({ rule: 'normal' });
    expect(v1({ map: 1, rule: 'guarded' })).toMatchObject({ rule: 'normal' });
    expect(v1({ map: 1, rule: 'free' })).toMatchObject({ rule: 'lawless' });
    expect(v1({ map: 1, rule: 'home', side: 1 })).toMatchObject({ rule: 'home' });

    const v2 = pvpZones.migrations![2]!;
    expect(v2({ map: 1, rule: 'safe' })).toEqual({ map: 1, rule: 'safe' });
    for (const rule of ['home', 'normal', 'contested', 'lawless']) {
      expect(v2({ map: 2, rule, side: 3 })).toEqual({ map: 2, rule: 'pvp' });
    }
  });
});
