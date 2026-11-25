import { afterEach, describe, expect, it } from 'vitest';
import { factionDefs, factionMarks } from '@mmorpg/module-factions';
import { maps, portals } from '@mmorpg/module-core-world';
import { npcDefs, placements } from '@mmorpg/module-npcs';
import { questDefs } from '@mmorpg/module-quests';
import { commonEvents, eventPages } from '@mmorpg/module-events';
import { FACTIONS, MAPS, MOBS, NPCS } from '../src/index.js';
import { FQ, LINE } from '../src/line/ids.js';
import { apis, boot, join, play, state, stopAll } from './bot.js';

/**
 * The faction questline played by a bot on a real server with the opening seeded (G7): the
 * published rows (quests, ferries, Candlemere, the sides' land) and FQ-01 to FQ-05 with the
 * recruiters' scripts, E3 and E4, and the level 10 skip (owner W4). The ride is in
 * tests/e2e/opening-faction-line.test.ts.
 */

afterEach(stopAll);

describe('the faction questline', () => {
  it(
    'publishes the line, the ferries, Candlemere and the sides’ land',
    { timeout: 180_000 },
    async () => {
      const t = await boot();
      const snap = t.server.content.snapshot();
      for (let n = 1; n <= 7; n++) expect(snap.get(questDefs, FQ(n))).toBeDefined();
      const mapIds = [...snap.all(maps).values()].map((m) => m.id);
      for (const id of [
        MAPS.ferryAurenhold,
        MAPS.ferrySolmara,
        MAPS.candlemere,
        MAPS.cathedral,
        MAPS.keep,
        MAPS.shieldhall,
        MAPS.library,
        MAPS.bowLodge,
        MAPS.quietHouse,
        MAPS.chapel,
        MAPS.forge,
        MAPS.cmInn,
        MAPS.auction,
        MAPS.portSaffron,
      ]) {
        expect(mapIds).toContain(id);
      }
      // Each side’s capital is set, and the land is marked.
      expect(snap.get(factionDefs, FACTIONS.aurenhold)!.capital_map).toBe(MAPS.candlemere);
      expect(snap.get(factionDefs, FACTIONS.solmara)!.capital_map).toBe(MAPS.portSaffron);
      const marks = new Map([...snap.all(factionMarks).values()].map((m) => [m.target, m.side]));
      expect(marks.get(MAPS.candlemere)).toBe(FACTIONS.aurenhold);
      expect(marks.get(MAPS.cathedral)).toBe(FACTIONS.aurenhold);
      expect(marks.get(MAPS.ferrySolmara)).toBe(FACTIONS.solmara);
      expect(marks.get(MAPS.portSaffron)).toBe(FACTIONS.solmara);
      expect(marks.has(MAPS.tidewick)).toBe(false);
      // Ten doors in Candlemere, each with its way back, and the East Gate out to the world.
      const doors = [...snap.all(portals).values()].filter((p) => p.map === MAPS.candlemere);
      expect(doors).toHaveLength(11);
      // The people: 25 named, eight guards on posts, four service NPCs (auction, wanted, dye, guild center), the story's Aldo and Kichi, the Dockmaster and the Cart Driver.
      const posts = [...snap.all(placements).values()].filter((p) => p.map === MAPS.candlemere);
      expect(posts).toHaveLength(25 + 8 + 4 + 2 + 1 + 1);
      expect(snap.get(npcDefs, 300 + 25)).toBeDefined();
      // The watch of FQ-02 is thirty seconds, and only for the watch step.
      const watch = [...snap.all(eventPages).values()].find((p) => p.event === LINE.events.watch)!;
      expect(JSON.stringify(watch.commands)).toContain('"ms":30000');
      expect(watch.conditions.when).toMatchObject({
        condition: 'quests.state',
        params: { quest: FQ(2), step: 2 },
      });
      expect(snap.get(commonEvents, LINE.common.twoRoads)).toBeDefined();
    },
  );

  it('plays FQ-01 to FQ-05 with the recruiters’ stories', { timeout: 180_000 }, async () => {
    const t = await boot();
    const b = await join(t, { level: 7, family: false });
    // FQ-01: Saro offers it; talk to both, hand in to Teague.
    expect(state(b, FQ(1))).toBe('available');
    await apis.quests.start(b.id, FQ(1));
    await apis.quests.talked(b.id, NPCS.elsabet);
    await apis.quests.talked(b.id, NPCS.idris);
    expect(state(b, FQ(1))).toBe('ready');
    await apis.quests.complete(b.id, FQ(1), { npcDef: NPCS.teague });
    expect(state(b, FQ(2))).toBe('available');

    // Elsabet offers the watch; the bats and the watch are counted; she takes it back.
    const talk = async (common: number, picks: string[] = []) => {
      const run = apis.events.runCommon(b.id, common)!;
      expect(run).toBeDefined();
      await play(b, picks, () => run.ended !== null);
    };
    await talk(LINE.common.elsabet);
    expect(state(b, FQ(2))).toBe('active');
    const space = apis.world.spaceOf(b.entity)!.id;
    const hit = {
      spaceId: space,
      mobId: MOBS.caveBat,
      contributors: [{ entity: b.entity, damage: 5 }],
    };
    for (let i = 0; i < 10; i++) apis.quests.killed(hit);
    await apis.quests.idle(b.id);
    // The watch is the second step: the lighthouse event counts it.
    await apis.quests.advance(b.id, FQ(2), 'watch');
    expect(state(b, FQ(2))).toBe('ready');
    const gold = await apis.chars.gold.balance(b.id);
    await talk(LINE.common.elsabet);
    expect(state(b, FQ(2))).toBe('complete');
    expect(await apis.chars.gold.balance(b.id)).toBe(gold + 300);

    // The story (FQ-04): the answers come back to the question until "heard enough".
    expect(state(b, FQ(4))).toBe('available');
    await talk(LINE.common.elsabet, ['Why guard it?', 'Candlemere', 'heard enough']);
    expect(b.answers).toHaveLength(3);
    expect(state(b, FQ(4))).toBe('complete');

    // Idris: four lamps, four talks, then his story.
    await talk(LINE.common.idris);
    expect(state(b, FQ(3))).toBe('active');
    for (const n of [NPCS.odo, NPCS.abel, NPCS.oona, NPCS.liesl]) await apis.quests.talked(b.id, n);
    expect(state(b, FQ(3))).toBe('ready');
    await talk(LINE.common.idris);
    expect(state(b, FQ(3))).toBe('complete');
    await talk(LINE.common.idris, ['heard enough']);
    expect(state(b, FQ(5))).toBe('complete');
    // Told twice, not twice rewarded: the recruiter only greets now.
    const greeting = b.dialogs.length;
    await talk(LINE.common.idris);
    expect(b.dialogs.length).toBe(greeting + 1);
  });

  it(
    'lets a level 10 player skip the chain and hear a story at once (W4)',
    { timeout: 180_000 },
    async () => {
      const t = await boot();
      const b = await join(t);
      expect(state(b, FQ(4))).toBe('locked');
      const run = apis.events.runCommon(b.id, LINE.common.elsabet)!;
      await play(b, ['heard enough'], () => run.ended !== null);
      expect(state(b, FQ(4))).toBe('complete');
    },
  );
});
