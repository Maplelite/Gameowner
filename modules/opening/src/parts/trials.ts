import { portals } from '@mmorpg/module-core-world';
import { dungeonDefs } from '@mmorpg/module-dungeons';
import { commonEvents, eventPages, mapEvents, variableDefs } from '@mmorpg/module-events';
import { questDefs } from '@mmorpg/module-quests';
import { skillDefs } from '@mmorpg/module-skills';
import { npcDefs, placements } from '@mmorpg/module-npcs';
import { CAPITAL_NPC_BASE, DUNGEONS, MAPS, SOLMARA_TRIAL } from '../ids.js';
import { lookOf } from '../world/build.js';
import { TEACHER_EVENTS } from '../story/npcs.js';
import { px } from '../tidewick/build.js';
import { readAtlas } from '../tidewick/world.js';
import { TRIAL_KITS } from '../trials/kit.js';
import { doorOf, heartLinks, instanceMaps, trialDoors } from '../trials/maps.js';
import { offerEventId, offerEventRows } from '../trials/offer.js';
import { PICKS, pickQuestRows } from '../trials/quests.js';
import { trialEvents } from '../trials/scripts.js';
import { writeInstanceMap } from '../trials/write.js';
import { rows, type Part, type Writer } from '../write.js';

/** The dungeon row of each trial, by map. */
const DUNGEON_OF: Record<number, number> = {
  [MAPS.trialTollbearer]: DUNGEONS.trialTollbearer,
  [MAPS.trialWhetborn]: DUNGEONS.trialWhetborn,
  [MAPS.trialSparkbound]: DUNGEONS.trialSparkbound,
  [MAPS.trialTracer]: DUNGEONS.trialTracer,
  [MAPS.trialLonghand]: DUNGEONS.trialLonghand,
};

/**
 * The class pick moved to the capitals (owner, 19 November): a world written before has the
 * island teachers' tips with the pick in front (a call to the offer's common event). Each such
 * tip loses those four commands, and nothing else of it changes (an editor's changes stay).
 */
async function closeTeachers(w: Writer): Promise<void> {
  if (w.dry) return;
  const offers = new Set(PICKS.map((p) => offerEventId(p)));
  const drafts = await w.ctx.content.drafts(commonEvents);
  for (const id of Object.values(TEACHER_EVENTS)) {
    const draft = drafts.find((d) => d.row.id === id);
    if (!draft) continue;
    const cmds = draft.row.commands;
    const at = cmds.findIndex(
      (c) =>
        c.command === 'events.call-common' && offers.has(Number((c.params as { id?: number }).id)),
    );
    // The gate is an if, the call, an exit and the end: the call is its second command.
    if (at < 1) continue;
    const next = [...cmds.slice(0, at - 1), ...cmds.slice(at + 3)];
    await w.ctx.content.saveDraft(
      commonEvents,
      { ...draft.row, commands: next },
      { author: 'seed' },
    );
  }
}

/** The trainers in each capital, one beside each trial door: they offer the class pick. */
const trainerId = (side: 'a' | 's', i: number) =>
  (side === 'a' ? CAPITAL_NPC_BASE.aurenhold : CAPITAL_NPC_BASE.solmara) +
  SOLMARA_TRIAL.trainer +
  i;

/**
 * O13, the level-10 trials with the job pick by quest (opening.md A4, B6, gap 3): five small
 * instance maps, one for each base job, each with its events, counters and kit. A teacher
 * offers the class-pick quest (CL) to a Beginner of level 10 with the stats; the door in the
 * teacher's room leads into the trial, alone; the kit of two skills is lent on the map and
 * taken back when the player leaves it; the win sets the job by `classes.set-job`, counts the
 * quest and clears the run, which pays the reward. A loss sends the player out and the quest
 * stays, so a retry is free. The five trials and their teachers:
 *
 * - Tollbearer: the Pier Gate, Corwin (hold the gate through three waves).
 * - Whetborn: the Rat Cellar, Mags (find the bell in one of six crates).
 * - Sparkbound: the Star Lamp Loft, Ione (keep five lamps lit against bats).
 * - Tracer: the Fish Rack Dunes, Rusk (keep gulls off the racks).
 * - Longhand: the Shrine Yard, Brother Aldo (keep the flame lit through three waves).
 */
export const trials: Part = {
  id: 'trials',
  async write(w: Writer) {
    const { atlas } = await readAtlas();
    const trialMaps = [
      ...instanceMaps(atlas.objects).filter((m) => m.id !== MAPS.orchardHeart),
      ...instanceMaps(atlas.objects, 's'),
    ];
    for (const m of trialMaps) {
      const side = m.id > MAPS.trialLonghand ? 's' : 'a';
      await writeInstanceMap(w, m, side === 'a' ? MAPS.candlemere : MAPS.portSaffron);
    }
    for (const l of heartLinks().filter(
      (p) => p.map !== MAPS.orchardHeart && p.map !== MAPS.orchard,
    )) {
      await w.save(portals, { ...l });
    }
    await w.saveAll(
      rows(
        skillDefs,
        TRIAL_KITS.flatMap((k) => k.skills.map((s) => s.row)),
      ),
    );
    await w.saveAll(
      rows(variableDefs, [{ id: 2, name: 'trial_bell', scope: 'player', initial: 0 }]),
    );
    const hasQuests = w.ctx.modules.has('quests');
    const hasClasses = w.ctx.modules.has('classes');
    for (const p of PICKS)
      for (const side of ['a', 's'] as const) {
        const door = doorOf(p.map, side);
        const off = side === 's' ? SOLMARA_TRIAL : { map: 0, dungeon: 0 };
        await w.save(dungeonDefs, {
          id: DUNGEON_OF[p.map]! + off.dungeon,
          name: `opening.dungeon.trial.${p.key}`,
          map: p.map + off.map,
          min_level: 10,
          max_level: 0,
          party_required: false,
          min_party: 1,
          max_party: 1,
          // Only a player who took the class-pick quest may go in.
          entry_if: hasQuests
            ? { condition: 'quests.state', params: { quest: p.quest, state: 'going' } }
            : null,
          time_limit_s: p.seconds,
          grace_s: 30,
          linger_s: 20,
          boss: 0,
          exit_map: door.map,
          exit_x: px(door.out[0]),
          exit_y: px(door.out[1]),
        });
      }
    for (const q of pickQuestRows(hasClasses)) await w.save(questDefs, q);
    if (hasQuests && hasClasses) {
      await w.saveAll(rows(commonEvents, offerEventRows()));
      await closeTeachers(w);
      // The trainers: one beside each trial door, offering that trial's pick when talked to.
      const doors = trialDoors();
      for (const p of PICKS) {
        const i = PICKS.indexOf(p);
        for (const side of ['a', 's'] as const) {
          const d = doors.find(
            (x) => x.side === side && x.trial === p.map + (side === 's' ? SOLMARA_TRIAL.map : 0),
          )!;
          const id = trainerId(side, i);
          await w.save(npcDefs, {
            id,
            name: `opening.npc.trainer.${p.key}`,
            sprite: lookOf(id),
            greeting: `opening.npc.trainer.${p.key}.hi`,
          });
          await w.save(placements, {
            id,
            npc: id,
            map: d.map,
            x: px(d.trainer[0]),
            y: px(d.trainer[1]),
            facing: 'down',
            // The trainer runs the offer in place of a greeting.
            common_event: offerEventId(p),
          });
        }
      }
    }
    // The scripts name commands and conditions of these modules, so they need all of them.
    const has = (m: string) => w.ctx.modules.has(m);
    if (['events', 'dungeons', 'mobs', 'classes', 'quests'].every(has)) {
      const { events, pages } = trialEvents();
      const mine = (id: number) => id >= 7301 && id < 7340;
      for (const e of events.filter((e) => mine(e.id as number))) await w.save(mapEvents, e);
      for (const p of pages.filter((p) => mine(p.event as number))) await w.save(eventPages, p);
      // Solmara's copies: the same scripts on its trial maps.
      for (const e of events.filter((e) => mine(e.id as number)))
        await w.save(mapEvents, solmaraCopy(e));
      for (const p of pages.filter((p) => mine(p.event as number)))
        await w.save(eventPages, solmaraCopy(p));
    }
  },
};

/**
 * Solmara's copy of a trial script row: event ids 7301 on become 8301 on (pages 73011 on become
 * 83011 on), Aurenhold's trial maps become Solmara's, and their regions (map × 100 + n) follow.
 */
export function solmaraCopy<T>(row: T): T {
  const isTrial = (n: number) => n >= MAPS.trialTollbearer && n <= MAPS.trialLonghand;
  const walk = (v: unknown, key: string): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === 'object')
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    if (typeof v !== 'number') return v;
    if ((key === 'id' || key === 'event') && v >= 7301 && v < 7340) return v + 1000;
    if (key === 'id' && v >= 73010 && v < 73400) return v + 10000;
    if (key === 'map' && isTrial(v)) return v + SOLMARA_TRIAL.map;
    if (key === 'region' && isTrial(Math.floor(v / 100))) return v + SOLMARA_TRIAL.map * 100;
    return v;
  };
  return walk(row, '') as T;
}
