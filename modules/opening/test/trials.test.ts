import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { bossDefs, mobDefs } from '@mmorpg/module-mobs';
import { dungeonDefs } from '@mmorpg/module-dungeons';
import { mapEvents, eventPages } from '@mmorpg/module-events';
import { maps, regions } from '@mmorpg/module-core-world';
import { commonEvents } from '@mmorpg/module-events';
import { questDefs } from '@mmorpg/module-quests';
import type { ModuleContext } from '@mmorpg/sdk';
import { skillDefs } from '@mmorpg/module-skills';
import { BASE_JOBS, CL, DUNGEONS, HEART_SKILLS, MAPS, MOBS } from '../src/index.js';
import { PICKS, TRIAL_KITS, Writer } from '../src/index.js';
import { trials } from '../src/parts/trials.js';
import { offerEventId } from '../src/trials/offer.js';
import { trialDoors } from '../src/trials/maps.js';
import { kitOfMap } from '../src/trials/kit.js';
import { solmaraCopy } from '../src/parts/trials.js';
import { STORY } from '../src/story/ids.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

/** The Orchard Heart and the trials as content: it publishes clean and has what the design says. */

const root = resolve(import.meta.dirname, '../../..');
let ts: TestServer | undefined;

afterEach(async () => {
  await ts?.server.stop();
  ts = undefined;
});

async function boot(): Promise<TestServer> {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  return ts;
}

describe('the Orchard Heart', () => {
  it(
    'is an instance with Hollowbough in three phases and an ending event',
    { timeout: 120_000 },
    async () => {
      const t = await boot();
      const c = t.server.content;
      const snap = (def: Parameters<typeof c.drafts>[0]) => c.drafts(def);
      const [heart] = (await snap(maps)).filter(
        (m) => (m.row as { id: number }).id === MAPS.orchardHeart,
      );
      expect(heart!.row).toMatchObject({ kind: 'instance', width: 24, height: 24 });

      const boss = (await snap(bossDefs)).find(
        (b) => (b.row as { mob: number }).mob === MOBS.hollowbough,
      )!.row as {
        phases: {
          hp_below: number;
          adds: { count: number; hp_below: number }[];
          effects: unknown[];
        }[];
      };
      expect(boss.phases.map((p) => p.hp_below)).toEqual([100, 60, 25]);
      // Four ash slimes at 60 percent and four more at 40.
      expect(boss.phases[1]!.adds.map((a) => [a.count, a.hp_below])).toEqual([
        [4, 100],
        [4, 40],
      ]);
      // The withered tint comes in the last phase.
      expect(boss.phases[2]!.effects).toHaveLength(1);

      const mob = (await snap(mobDefs)).find(
        (m) => (m.row as { id: number }).id === MOBS.hollowbough,
      )!.row as {
        hp: number;
        level: number;
        aggro: string;
        skills: { skill: number; phase: number }[];
      };
      expect(mob).toMatchObject({ hp: 5200, level: 10, aggro: 'passive' });
      expect(new Set(mob.skills.filter((s) => s.phase === 1).map((s) => s.skill))).toEqual(
        new Set([HEART_SKILLS.sweep, HEART_SKILLS.snare]),
      );
      expect(mob.skills.some((s) => s.phase === 2 && s.skill === HEART_SKILLS.ashCloud)).toBe(true);

      const dungeon = (await snap(dungeonDefs)).find(
        (d) => (d.row as { id: number }).id === DUNGEONS.orchardHeart,
      )!.row as Record<string, unknown>;
      expect(dungeon).toMatchObject({
        map: MAPS.orchardHeart,
        boss: MOBS.hollowbough,
        time_limit_s: 1200,
        entry_limit: { period: 'none' },
      });
      // The ending: a watcher and twelve trees that turn green.
      const events = (await snap(mapEvents)).filter(
        (e) => (e.row as { map: number }).map === MAPS.orchardHeart,
      );
      expect(events).toHaveLength(13);
      const pages = (await snap(eventPages)).map(
        (p) => p.row as { event: number; conditions: unknown },
      );
      const watcher = events.map((e) => (e.row as { id: number }).id).filter((id) => id === 7341);
      expect(watcher).toHaveLength(1);
      expect(pages.filter((p) => p.event > 7341 && p.event < 7360).length).toBe(24);
    },
  );
});

describe('the five trials', () => {
  it(
    'are small instances with a door, a dungeon, a kit and a class-pick quest each',
    { timeout: 120_000 },
    async () => {
      const t = await boot();
      const c = t.server.content;
      const rows = async (def: Parameters<typeof c.drafts>[0]) =>
        (await c.drafts(def)).map((d) => d.row as Record<string, unknown>);
      const trialMaps = [
        MAPS.trialTollbearer,
        MAPS.trialWhetborn,
        MAPS.trialSparkbound,
        MAPS.trialTracer,
        MAPS.trialLonghand,
      ];
      const mapRows = await rows(maps);
      const dungeons = await rows(dungeonDefs);
      const quests = await rows(questDefs);
      const skills = await rows(skillDefs);
      for (const map of trialMaps) {
        const m = mapRows.find((r) => r.id === map)!;
        expect(m).toMatchObject({ kind: 'instance', width: 28, height: 22 });
        const d = dungeons.find((r) => r.map === map)!;
        expect(d).toMatchObject({ max_party: 1, min_level: 10, boss: 0 });
        expect(d.entry_if).toMatchObject({ condition: 'quests.state' });
      }
      expect(trialMaps).toHaveLength(PICKS.length);
      // One quest for each base job; the kit has two skills nobody can learn.
      expect(PICKS.map((p) => p.job).sort()).toEqual(Object.values(BASE_JOBS).sort());
      expect(new Set(PICKS.map((p) => p.quest))).toEqual(new Set(Object.values(CL)));
      for (const p of PICKS) {
        const q = quests.find((r) => r.id === p.quest)!;
        expect(q).toMatchObject({ turn_in: null, level: 10 });
      }
      for (const kit of TRIAL_KITS) {
        expect(kit.skills).toHaveLength(2);
        for (const s of kit.skills) {
          const row = skills.find((r) => r.id === s.row.id)!;
          expect(row).toMatchObject({
            job: kit.job,
            book: true,
            lend_only: true,
            master_level: 0,
            sp_per_level: 0,
          });
        }
      }
      // The regions the events count foes in exist, with their own ids.
      const regionRows = await rows(regions);
      expect(regionRows.filter((r) => r.map === MAPS.trialSparkbound)).toHaveLength(5);
      expect(new Set(regionRows.map((r) => r.id)).size).toBe(regionRows.length);
    },
  );
});

describe('a world made before the trials moved to the capitals', () => {
  it(
    'loses the class pick from the island teacher tips, and keeps the rest of the tip',
    { timeout: 120_000 },
    async () => {
      const t = await boot();
      const ctx = (
        t.server as unknown as { loaded: Map<string, { ctx: ModuleContext }> }
      ).loaded.get('opening')!.ctx;
      const tipOf = async () =>
        (await t.server.content.drafts(commonEvents)).find((d) => d.row.id === STORY.common.corwin)!
          .row;
      const fresh = await tipOf();
      // A new world's tip has no pick in front.
      expect(fresh.commands.some((c) => c.command === 'events.call-common')).toBe(false);
      // An old tip with the pick in front: the part takes it out; a second write changes nothing.
      const gate = [
        { command: 'events.if', params: { condition: { kind: 'condition', when: {} } }, indent: 0 },
        { command: 'events.call-common', params: { id: offerEventId(PICKS[0]!) }, indent: 1 },
        { command: 'events.exit', params: {}, indent: 1 },
        { command: 'events.end', params: {}, indent: 0 },
      ];
      const old = { ...fresh, commands: [...gate, ...fresh.commands] };
      await t.server.content.saveDraft(commonEvents, old as never, { author: 'editor' });
      const once = new Writer(ctx);
      await trials.write(once);
      await once.flush();
      expect((await tipOf()).commands).toEqual(fresh.commands);
      const again = new Writer(ctx);
      await trials.write(again);
      await again.flush();
      expect((await tipOf()).commands).toEqual(fresh.commands);
    },
  );
});

describe('the trials of both sides', () => {
  it('has a door and a trainer in each capital, and Solmara its own copy of each trial', () => {
    const doors = trialDoors();
    expect(doors.filter((d) => d.side === 'a')).toHaveLength(5);
    expect(doors.filter((d) => d.side === 's')).toHaveLength(5);
    for (const d of doors.filter((x) => x.side === 's')) {
      expect(d.map).toBe(MAPS.portSaffron);
      expect(d.trial).toBeGreaterThan(MAPS.trialLonghand);
      expect(kitOfMap(d.trial)).toBeDefined();
    }
    // Solmara's scripts are copies on its maps, with their own ids.
    const page = { id: 73011, event: 7301, commands: [{ params: { region: 3101, map: 31 } }] };
    expect(solmaraCopy(page)).toEqual({
      id: 83011,
      event: 8301,
      commands: [{ params: { region: 8101, map: 81 } }],
    });
  });
});
