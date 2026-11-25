import { afterEach, describe, expect, it } from 'vitest';
import { FACTIONS, MAPS } from '@mmorpg/module-opening';
import { CAPITAL_SPOTS } from '../../modules/opening/src/capitals/layout.js';
import { FQ, LINE } from '../../modules/opening/src/line/ids.js';
import {
  apis,
  boot,
  join,
  mapOf,
  play,
  posOf,
  state,
  stopAll,
  useGangway,
} from '../../modules/opening/test/bot.js';
import { until } from '../support/wait.js';

/**
 * The ferry played by a bot (G7, the done-when): a player at level 10 with a family walks to
 * the gangway on Tidewick's ferry pier, picks Aurenhold, rides the lake ferry and arrives at
 * the Lake Docks of Candlemere; a Solmara pick lands at Port Saffron's quay. The refusals:
 * no level 10 or no family, "Not yet", and a player who chose and was cut off before the ride.
 */

afterEach(stopAll);

describe('the ferry', () => {
  it(
    'picks Aurenhold, rides the lake ferry and arrives at the Lake Docks of Candlemere',
    { timeout: 180_000 },
    async () => {
      const t = await boot();
      const b = await join(t);
      expect(mapOf(b)).toBe(MAPS.tidewick);
      expect(apis.factions.sideOf(b.id)).toBeNull();
      expect(state(b, FQ(6))).toBe('available');

      useGangway(b);
      // "Tell me about them again" first, then Aurenhold, then sail; on the ferry keep watching.
      await play(
        b,
        ['Tell me about them', 'Aurenhold', 'Sail for Aurenhold'],
        () => mapOf(b) === MAPS.ferryAurenhold,
      );
      expect(apis.factions.sideOf(b.id)).toBe(FACTIONS.aurenhold);
      expect(apis.events.switchOn(LINE.switches.leftIsland, b.id)).toBe(false);
      await play(b, ['Keep watching'], () => mapOf(b) === MAPS.candlemere);

      const at = posOf(b);
      expect(Math.abs(at.x - CAPITAL_SPOTS.docks.x * 32)).toBeLessThan(40);
      expect(Math.abs(at.y - CAPITAL_SPOTS.docks.y * 32)).toBeLessThan(40);
      expect(apis.events.switchOn(LINE.switches.leftIsland, b.id)).toBe(true);
      expect(state(b, FQ(6))).toBe('complete');
      expect(state(b, FQ(7))).toBe('complete');
      expect(await apis.mail.unread(b.id)).toBeGreaterThan(0);
      // The capital is Candlemere: a return scroll or a death sends the player to its steps.
      expect(apis.factions.capitalFor(b.id, MAPS.candlemere)).toBe(MAPS.candlemere);
      // Candlemere is Aurenhold’s land.
      const portal = { id: 3000 } as never;
      expect(apis.factions.entryRefusal(b.id, portal, MAPS.cathedral)).toBeUndefined();
      expect(apis.factions.entryRefusal(b.id, portal, MAPS.portSaffron)).toBe(
        'factions.side_barred',
      );
    },
  );

  it(
    'picks Solmara, skips the crossing and lands at Port Saffron’s quay',
    { timeout: 180_000 },
    async () => {
      const t = await boot();
      const b = await join(t);
      useGangway(b);
      await play(b, ['Solmara', 'Sail for Solmara'], () => mapOf(b) === MAPS.ferrySolmara);
      expect(apis.factions.sideOf(b.id)).toBe(FACTIONS.solmara);
      await play(b, ['Skip'], () => mapOf(b) === MAPS.portSaffron);
      const at = posOf(b);
      expect(Math.abs(at.x - CAPITAL_SPOTS.docks.x * 32)).toBeLessThan(40);
      expect(Math.abs(at.y - CAPITAL_SPOTS.docks.y * 32)).toBeLessThan(40);
      expect(apis.events.switchOn(LINE.switches.leftIsland, b.id)).toBe(true);
      expect(apis.factions.capitalFor(b.id, MAPS.portSaffron)).toBe(MAPS.portSaffron);
      const portal = { id: 3000 } as never;
      expect(apis.factions.entryRefusal(b.id, portal, MAPS.candlemere)).toBe(
        'factions.side_barred',
      );
    },
  );

  it(
    'turns back a player with no level 10 or no family, and keeps "Not yet" free',
    { timeout: 180_000 },
    async () => {
      const t = await boot();
      const young = await join(t, { level: 9 });
      useGangway(young);
      await until(() => young.dialogs.length > 0, 5000, 'the harbourmaster');
      await play(
        young,
        [],
        () => mapOf(young) !== undefined && apis.events.runs(young.id).length === 0,
      );
      expect(apis.factions.sideOf(young.id)).toBeNull();
      expect(mapOf(young)).toBe(MAPS.tidewick);

      const unschooled = await join(t, { family: false });
      useGangway(unschooled);
      await play(unschooled, [], () => apis.events.runs(unschooled.id).length === 0);
      expect(apis.factions.sideOf(unschooled.id)).toBeNull();

      // Both questions answered "Not yet": nothing changes.
      const careful = await join(t);
      useGangway(careful);
      await play(
        careful,
        ['Aurenhold', 'Not yet', 'Not yet'],
        () => apis.events.runs(careful.id).length === 0,
      );
      expect(apis.factions.sideOf(careful.id)).toBeNull();
      expect(mapOf(careful)).toBe(MAPS.tidewick);
      expect(state(careful, FQ(6))).not.toBe('complete');
    },
  );

  it(
    'sends a player who chose but was cut off straight to their ferry',
    { timeout: 180_000 },
    async () => {
      const t = await boot();
      const b = await join(t);
      await apis.factions.choose(b.id, FACTIONS.solmara);
      useGangway(b);
      await play(b, [], () => mapOf(b) === MAPS.ferrySolmara);
      // The ride goes on from there to the quay, and the choice is not asked again.
      await play(b, ['Skip'], () => mapOf(b) === MAPS.portSaffron);
      expect(apis.factions.sideOf(b.id)).toBe(FACTIONS.solmara);
    },
  );
});
