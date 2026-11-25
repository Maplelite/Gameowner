import { defineModule, standardEvents, z, type ModuleContext } from '@mmorpg/sdk';
import { characterIdOf, type CharactersApi } from '@mmorpg/module-characters';
import type { ClassesApi } from '@mmorpg/module-classes';
import type { CombatApi } from '@mmorpg/module-combat';
import { SkillFailure, type SkillsApi } from '@mmorpg/module-skills';
import { addMissingParts, updateOpening } from './seed.js';
import { settingsSchema } from './settings.js';
import { OPENING_STRINGS } from './strings.js';
import {
  makeTestCharacter,
  registerTestCharacterCommand,
  type TestCharacterReport,
  type TestLevel,
  type TestPick,
} from './test-characters.js';
import { kitOfMap } from './trials/kit.js';

export * from './ids.js';
export { EXP_FORMULA, EXP_TABLE, EXP_TO_40 } from './exp.js';
export {
  BANDS,
  KINDS,
  TIER_PERCENT,
  TIERS,
  WARNING_MS,
  kitSkills,
  monsterSkillId,
  type Band,
  type Tier,
} from './monster-kit.js';
export { damageFormula, WEAPONS, type WeaponSpec } from './weapons.js';
export { ROLL_TOTAL, STAT_MINIMUM } from './parts/foundations.js';
export { PARTS } from './parts/index.js';
export { BASE_JOB_SPECS, JOB_STRINGS, type JobSpec } from './jobs/index.js';
export { TIDEWICK_SPAWN } from './tidewick/town.js';
export { SHORE_SPAWN } from './parts/shore.js';
export { RINGS, ringItemId } from './parts/cash-shop.js';
export { PLAN as TIDEWICK_PLAN } from './tidewick/plan.js';
export { FIELD_LINKS, type FieldPortal } from './fields/maps.js';
export { SPOTS } from './fields/spots.js';
export { LEVEL_GIFTS, DEATH_CHARMS } from './parts/island-items.js';
export { PEOPLE } from './tidewick/people.js';
export { kitOfMap, TRIAL_KITS, TRIAL_MAP_IDS } from './trials/kit.js';
export { PICKS, type PickSpec } from './trials/quests.js';
export { CRATES, heartLinks, trialDoors } from './trials/maps.js';
export { HOLLOWBOUGH_HP } from './trials/foes.js';
export {
  OPENING_STARTER_ITEMS,
  OPENING_STARTER_SKILLS,
  settingsSchema as openingSettingsSchema,
  type OpeningSettings,
} from './settings.js';
export { OPENING_STRINGS } from './strings.js';
export { Writer, rows, type Part, type Row } from './write.js';
export { addMissingParts, updateOpening } from './seed.js';
export {
  TEST_LEVELS,
  type TestCharacterReport,
  type TestJob,
  type TestLevel,
  type TestPick,
} from './test-characters.js';

/**
 * Gives a new character its starter skills at level 1 and puts them on its skill bar from
 * the first slot, and the starter items on their slots. A skill the character cannot learn
 * is left out; a second call learns nothing more. Answers how many slots it filled.
 */
async function giveStarters(ctx: ModuleContext, characterId: number): Promise<number> {
  const skills = ctx.modules.api<SkillsApi>('skills');
  if (!skills) return 0;
  const { starterSkills, starterItems } = await ctx.settings.get(settingsSchema);
  for (const { slot, item } of starterItems) {
    await skills.setHotbar(characterId, slot, { kind: 'item', ref: item });
  }
  let given = 0;
  for (const skill of starterSkills) {
    try {
      await skills.learn(characterId, skill);
    } catch (err) {
      if (!(err instanceof SkillFailure)) throw err;
      ctx.log.debug('a starter skill was left out', { characterId, skill, reason: err.code });
      continue;
    }
    await skills.setHotbar(characterId, given++, { kind: 'skill', ref: skill });
  }
  return given + starterItems.length;
}

/** How long a new character's first entry still sends the skill bar again (milliseconds). */
const FIRST_ENTRY_MS = 60_000;
const pending = new WeakMap<ModuleContext, Map<number, Promise<number | void>>>();
const pendingOf = (ctx: ModuleContext) => {
  let p = pending.get(ctx);
  if (!p) pending.set(ctx, (p = new Map()));
  return p;
};

/** What other modules (and tests) may ask the opening. */
export interface OpeningApi {
  /** Resolves once a new character's starter skills are on its skill bar. */
  starting(characterId: number): Promise<void>;
  /**
   * Makes a new character (level 1, no job) a test character: level 10, 20 or 30 in a base
   * job (or `none`: a level-10 Beginner), with its skills learned and island gear worn (G20).
   */
  testCharacter(characterId: number, job: TestPick, level: TestLevel): Promise<TestCharacterReport>;
}

/**
 * The real game's content (levels 1 to 40): a content module. Its seed writes every part
 * of the game when GAME_WORLD=opening, through the content types of the modules that are
 * on (a module that is off leaves its rows out). Its only code gives new characters their
 * starter skills.
 */
export default defineModule<OpeningApi>({
  manifest: {
    id: 'opening',
    version: '0.1.0',
    layer: 'social',
    requires: {
      'core-world': '^0.1.0',
      characters: '^0.1.0',
    },
    optional: {
      classes: '^0.1.0',
      combat: '^0.1.0',
      crafting: '^0.1.0',
      travel: '^0.1.0',
      'status-effects': '^0.1.0',
      skills: '^0.1.0',
      items: '^0.1.0',
      inventory: '^0.1.0',
      npcs: '^0.1.0',
      shops: '^0.1.0',
      mobs: '^0.1.0',
      loot: '^0.1.0',
      'hot-time': '^0.1.0',
      'season-pass': '^0.1.0',
      'cash-shop': '^0.1.0',
      pets: '^0.1.0',
      summons: '^0.1.0',
      titles: '^0.1.0',
      events: '^0.1.0',
      quests: '^0.1.0',
      mail: '^0.1.0',
      factions: '^0.1.0',
      dungeons: '^0.1.0',
      // The ears and tails at creation turn on the default sprite definition's monster parts.
      paperdoll: '^0.1.0',
    },
  },

  register(ctx) {
    ctx.settings.register(settingsSchema);
    ctx.strings.register(OPENING_STRINGS);
    registerTestCharacterCommand(ctx);
    const waiting = pendingOf(ctx);

    ctx.events.on(standardEvents.characterCreated, ({ characterId }) => {
      const work = giveStarters(ctx, characterId).catch((err: unknown) =>
        ctx.log.error('the starter skills were not given', { characterId, err: String(err) }),
      );
      waiting.set(characterId, work);
      setTimeout(() => {
        if (waiting.get(characterId) === work) waiting.delete(characterId);
      }, FIRST_ENTRY_MS).unref();
    });
    // The class pick (G6): level 10, still a Beginner, and the base job's stat minimums. The
    // teacher's talk and the quest's prerequisite both ask it.
    ctx.conditions.register({
      name: 'opening.job-ready',
      description: 'The character has the stat minimums of this base job (level and job apart)',
      params: z.object({ job: z.number().int().positive() }),
      check: (entity, p, context) => {
        const id = characterIdOf(entity, context);
        const chars = ctx.modules.api<CharactersApi>('characters');
        const job = ctx.modules.api<ClassesApi>('classes')?.service.job(p.job);
        const c = id === undefined ? undefined : chars?.stats.ifLoaded(id);
        if (!c || !job) return false;
        return Object.entries(job.stat_minimums).every(
          ([stat, min]) => c.block.getBase(stat) >= min,
        );
      },
    });
    // A trial's kit is lent while the player is on the trial's map and taken back on any other
    // (a win, a loss, the clock, a dropped signal that comes back elsewhere).
    ctx.events.on(standardEvents.mapChanged, async ({ characterId, mapId }) => {
      const skills = ctx.modules.api<SkillsApi>('skills');
      if (!skills) return;
      const entity = ctx.modules.api<CombatApi>('combat')?.entityOf(characterId);
      try {
        const kit = kitOfMap(mapId);
        if (kit) {
          // One kit at a time: another map's is taken back first.
          if (skills.lentTo(characterId).length > 0) await skills.unlend(characterId, entity);
          await skills.lend(
            characterId,
            kit.skills.map((s) => s.row.id as number),
            entity,
          );
        } else if (skills.lentTo(characterId).length > 0) await skills.unlend(characterId, entity);
      } catch (err) {
        ctx.log.error('the trial kit was not set', { characterId, mapId, err: String(err) });
      }
    });
    // A new character's first entry gets the skill bar again once the skills are on it.
    ctx.events.on(standardEvents.characterEnteredWorld, async ({ characterId }) => {
      const work = waiting.get(characterId);
      if (!work) return;
      waiting.delete(characterId);
      if (!(await work)) return;
      const combat = ctx.modules.api<CombatApi>('combat');
      const skills = ctx.modules.api<SkillsApi>('skills');
      const entity = combat?.entityOf(characterId);
      if (entity !== undefined && skills) await skills.sendHotbar(characterId, entity);
    });
  },

  api: (ctx) => ({
    starting: async (characterId) => {
      await pendingOf(ctx).get(characterId);
    },
    testCharacter: (characterId, job, level) => makeTestCharacter(ctx, characterId, job, level),
  }),

  /**
   * A new game gets the opening when the `seed` setting is on (GAME_WORLD=opening): every
   * part, with its settings. The kernel publishes it.
   */
  async seed(ctx) {
    if (!(await ctx.settings.get(settingsSchema)).seed) return;
    const added = await addMissingParts(ctx);
    await added.record();
  },

  /**
   * Each start adds the parts an update brought to a world that has the opening, and
   * publishes them (modules/opening/README.md, "Adding a part").
   */
  async start(ctx) {
    await updateOpening(ctx);
  },
});
