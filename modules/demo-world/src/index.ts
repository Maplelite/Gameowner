import { defineModule, standardEvents, type ModuleContext } from '@mmorpg/sdk';
import type { CombatApi } from '@mmorpg/module-combat';
import { SkillFailure, type SkillsApi } from '@mmorpg/module-skills';
import { seedDemo } from './seed.js';
import { DEMO_STARTER_ITEMS, DEMO_STARTER_SKILLS, settingsSchema } from './settings.js';
import { DEMO_STRINGS } from './strings.js';

export { DEMO_ROWS, seedDemo } from './seed.js';
export { EXP_TABLE } from './content.js';
export { ITEMS, JOBS, MAPS, MOBS, OBJECT_SET, SKILLS } from './ids.js';
export * from './maps.js';
export {
  DEMO_STARTER_ITEMS,
  DEMO_STARTER_SKILLS,
  settingsSchema as demoSettingsSchema,
  type DemoSettings,
} from './settings.js';
export { DEMO_STRINGS } from './strings.js';

/**
 * Gives a new character the starter skills at level 1 and puts them on its skill bar from
 * the first slot, so the four skills are on keys 1 to 4 when the player first enters, and
 * the starter items (the kit's potions) on their slots, keys 6 and 7. Answers how many
 * slots it filled. A skill the character cannot learn (another class's, or one the game has
 * not got) is left out; a second call learns nothing more.
 */
async function giveStarterSkills(ctx: ModuleContext, characterId: number): Promise<number> {
  const { starterSkills, starterItems } = await ctx.settings.get(settingsSchema);
  const skills = ctx.modules.api<SkillsApi>('skills')!;
  for (const { slot, item } of starterItems) {
    await skills.setHotbar(characterId, slot, { kind: 'item', ref: item });
  }
  const given: number[] = [];
  for (const skill of starterSkills) {
    try {
      await skills.learn(characterId, skill);
    } catch (err) {
      if (!(err instanceof SkillFailure)) throw err;
      ctx.log.debug('a starter skill was left out', { characterId, skill, reason: err.code });
      continue;
    }
    await skills.setHotbar(characterId, given.length, { kind: 'skill', ref: skill });
    given.push(skill);
  }
  return given.length + starterItems.length;
}

/** How long a new character's first entry still sends the skill bar again (milliseconds). */
const FIRST_ENTRY_MS = 60_000;

/** Each new character's starter skills, until it first enters or a minute has gone. */
const pending = new WeakMap<ModuleContext, Map<number, Promise<number | void>>>();
const pendingOf = (ctx: ModuleContext) => {
  let p = pending.get(ctx);
  if (!p) pending.set(ctx, (p = new Map()));
  return p;
};

/** What other modules (and tests) may ask the demo world. */
export interface DemoWorldApi {
  /**
   * Resolves once a new character's starter skills and items are on its skill bar (at
   * once for one that has none coming, or entered the world a while ago).
   */
  starting(characterId: number): Promise<void>;
}

/**
 * The investor demo's world (B9.0): a content module. Its seed writes a town, a hunting
 * field and a small dungeon with their monsters, the Warrior with a basic attack and four
 * skills, gear and potions, drops, the starting kit and first-time hints, through the other
 * modules' content types; its only code gives new characters their starter skills.
 */
export default defineModule<DemoWorldApi>({
  manifest: {
    id: 'demo-world',
    version: '0.1.0',
    layer: 'gameplay',
    requires: {
      'core-world': '^0.1.0',
      characters: '^0.1.0',
      classes: '^0.1.0',
      combat: '^0.1.0',
      'status-effects': '^0.1.0',
      skills: '^0.1.0',
      mobs: '^0.1.0',
      items: '^0.1.0',
      inventory: '^0.1.0',
      loot: '^0.1.0',
      hints: '^0.1.0',
    },
  },

  register(ctx) {
    ctx.settings.register(settingsSchema);
    ctx.strings.register(DEMO_STRINGS);
    const waiting = pendingOf(ctx);

    ctx.events.on(standardEvents.characterCreated, ({ characterId }) => {
      const work = giveStarterSkills(ctx, characterId).catch((err: unknown) =>
        ctx.log.error('the starter skills were not given', { characterId, err: String(err) }),
      );
      waiting.set(characterId, work);
      // Kept a while after it ends: skills may have sent the bar of a player who entered just
      // before the last skill was put on it.
      setTimeout(() => {
        if (waiting.get(characterId) === work) waiting.delete(characterId);
      }, FIRST_ENTRY_MS).unref();
    });
    // A new character's first entry gets the skill bar again once the skills are on it.
    ctx.events.on(standardEvents.characterEnteredWorld, async ({ characterId }) => {
      const work = waiting.get(characterId);
      if (!work) return;
      waiting.delete(characterId);
      if (!(await work)) return;
      const entity = ctx.modules.api<CombatApi>('combat')!.entityOf(characterId);
      if (entity !== undefined) {
        await ctx.modules.api<SkillsApi>('skills')!.sendHotbar(characterId, entity);
      }
    });
  },

  api: (ctx) => ({
    starting: async (characterId) => {
      await pendingOf(ctx).get(characterId);
    },
  }),

  /**
   * A new game gets the demo world when the `seed` setting is on (DEMO_WORLD=1), and its
   * new characters the Warrior's four skills and the potions on keys 6 and 7. Only
   * `starterSkills` and `starterItems` are stored: the `seed` switch keeps following the
   * environment.
   */
  async seed(ctx) {
    if (!(await ctx.settings.get(settingsSchema)).seed) return;
    if (!(await seedDemo(ctx))) return;
    await ctx.settings.set({
      starterSkills: [...DEMO_STARTER_SKILLS],
      starterItems: DEMO_STARTER_ITEMS.map((s) => ({ ...s })),
    });
  },
});
