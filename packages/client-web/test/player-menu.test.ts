import { describe, expect, it } from 'vitest';
import { playerActions, playerTones, type PlayerRef } from '../src/game/player-menu.js';
import { playerBadges } from '../src/game/player-badges.js';

const ann: PlayerRef = { character: 1, entity: 1, name: 'Ann', level: 5, facts: {} };

describe('the player menu registry (B7.6b)', () => {
  it('lists only the entries whose check says they apply, in order, and names no module', () => {
    const stops = [
      playerActions.add({ id: 'b', label: 'b', order: 20, applies: () => true, run: () => {} }),
      playerActions.add({ id: 'a', label: 'a', order: 10, applies: () => true, run: () => {} }),
      playerActions.add({
        id: 'guild',
        label: 'g',
        order: 15,
        applies: (p) => p.facts.guild === undefined,
        run: () => {},
      }),
      playerActions.add({
        id: 'broken',
        label: 'x',
        order: 1,
        applies: () => {
          throw new Error('a module failed');
        },
        run: () => {},
      }),
    ];
    expect(playerActions.for(ann).map((a) => a.id)).toEqual(['a', 'guild', 'b']);
    // Someone in a guild: no guild invite. A check that throws only hides its own entry.
    expect(playerActions.for({ ...ann, facts: { guild: 'Owls' } }).map((a) => a.id)).toEqual([
      'a',
      'b',
    ]);
    for (const stop of stops) stop();
    expect(playerActions.for(ann)).toEqual([]);
  });

  it('takes an entry away only when it is still the one that was added', () => {
    const first = playerActions.add({
      id: 'x',
      label: 'x',
      order: 1,
      applies: () => true,
      run: () => {},
    });
    const second = playerActions.add({
      id: 'x',
      label: 'y',
      order: 1,
      applies: () => true,
      run: () => {},
    });
    first();
    expect(playerActions.for(ann).map((a) => a.label)).toEqual(['y']);
    second();
  });

  it('gives a name its colour from the first module that has one', () => {
    const stops = [
      playerTones.add({ id: 'late', order: 20, colorOf: () => 'friend' }),
      playerTones.add({
        id: 'early',
        order: 10,
        colorOf: (p) => (p.facts.party ? 'party' : undefined),
      }),
    ];
    expect(playerTones.colorOf(ann)).toBe('friend');
    expect(playerTones.colorOf({ ...ann, facts: { party: '3' } })).toBe('party');
    for (const stop of stops) stop();
    expect(playerTones.colorOf(ann)).toBeUndefined();
  });
});

describe('badges (B7.6b)', () => {
  it('draws what a module described, lets the editor change it, and skips an unknown id', () => {
    const stop = playerBadges.add({ id: 'honor.3', text: 'R3', color: '#ff0000', label: 'Rank 3' });
    expect(playerBadges.resolve('honor.3', [])).toEqual({
      text: 'R3',
      icon: '',
      color: '#ff0000',
      label: 'Rank 3',
    });
    // The editor's row for the id wins, so each faction's badge can look its own way.
    expect(
      playerBadges.resolve('honor.3', [
        { id: 'honor.3', label: 'Captain', text: 'C', icon: '', color: '#00ff00' },
      ]),
    ).toEqual({ text: 'C', icon: '', color: '#00ff00', label: 'Captain' });
    expect(playerBadges.resolve('nobody.knows', [])).toBeUndefined();
    stop();
    expect(playerBadges.resolve('honor.3', [])).toBeUndefined();
  });
});
