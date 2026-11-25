import { z, type ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { ClassesApi } from '@mmorpg/module-classes';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { SkillFailure, type SkillsApi } from '@mmorpg/module-skills';
import { EXP_TABLE } from './exp.js';
import { BASE_JOBS, ITEMS } from './ids.js';
import { BASE_JOB_SPECS } from './jobs/index.js';

/**
 * Test characters for showing the game (G20, B4.8b): a character at level 10, 20 or 30 in
 * any of the five base jobs, with the job's skills learned and the island gear worn. The owner
 * makes a character in the game as usual, then runs `opening.test-character` on it (the
 * console, docs/demo-script.md). The levels come from real EXP, so the AP and skill points
 * are the ones a player would have had.
 */

export const TEST_LEVELS = [10, 20, 30] as const;
export type TestLevel = (typeof TEST_LEVELS)[number];
export type TestJob = keyof typeof BASE_JOBS;
/** `none` is a level-10 Beginner with its AP free, ready to try a job trial. */
export type TestPick = TestJob | 'none';

/** The weapon of each base job: its practice weapon, or the cudgel for the Tollbearer's club. */
const WEAPON: Record<TestJob, number> = {
  whetborn: ITEMS.practiceSword,
  tollbearer: ITEMS.orchardCudgel,
  longhand: ITEMS.practiceSpear,
  tracer: ITEMS.practiceBow,
  sparkbound: ITEMS.practiceWand,
};

/** The rest of the island gear every test character wears (the game has no more yet). */
const ARMOUR = [
  ITEMS.fishersCap,
  ITEMS.oilskinGloves,
  ITEMS.netmendersVest,
  ITEMS.netmendersTrousers,
];

export interface TestCharacterReport {
  level: number;
  job: number;
  /** Skills learned, with their levels. */
  skills: [skill: number, level: number][];
  /** Item ids now worn. */
  worn: number[];
}

/** EXP in all from level `from` up to level `to`. */
const expBetween = (from: number, to: number) =>
  EXP_TABLE.slice(from - 1, to - 1).reduce((a, b) => a + b, 0);

/**
 * Takes a new character (still a Beginner at level 1) to `level` as `job`. A character that is
 * past level 1 or has a job already is refused, so a played character is never changed.
 */
export async function makeTestCharacter(
  ctx: ModuleContext,
  characterId: number,
  job: TestPick,
  level: TestLevel,
): Promise<TestCharacterReport> {
  const chars = ctx.modules.api<CharactersApi>('characters');
  const classes = ctx.modules.api<ClassesApi>('classes');
  const skills = ctx.modules.api<SkillsApi>('skills');
  const inventory = ctx.modules.api<InventoryApi>('inventory');
  if (!chars || !classes || !skills || !inventory) {
    throw new Error('test characters need characters, classes, skills and inventory');
  }
  if (!TEST_LEVELS.includes(level)) throw new Error(`level must be 10, 20 or 30, not ${level}`);
  if (job === 'none' && level !== 10) throw new Error('a test character with no job is level 10');
  const spec = job === 'none' ? undefined : BASE_JOB_SPECS.find((j) => j.key === job);
  if (job !== 'none' && !spec) throw new Error(`no base job ${job}`);

  const state = await chars.stats.state(characterId);
  const now = await chars.progress.progress(characterId);
  if (now.level !== 1 || now.exp !== 0 || state.jobId !== 0) {
    throw new Error('only a new character (level 1, no job) can become a test character');
  }

  // AP goes to the job's two stats by itself: three to one, so the minimums are met at 10.
  if (spec) {
    await chars.stats.setAutoAssign(characterId, { [spec.primary]: 3, [spec.secondary]: 1 }, 5);
  }
  await chars.progress.give(characterId, expBetween(1, 10));
  if (job === 'none' || !spec) {
    const done = await chars.progress.progress(characterId);
    return { level: done.level, job: 0, skills: [], worn: [] };
  }
  await classes.service.setJob(characterId, BASE_JOBS[job]);
  if (level > 10) await chars.progress.give(characterId, expBetween(10, level));

  // Learn: one level of each skill in turn, round and round, until the points are gone.
  const learnable = spec.skills.filter((s) => !s.helper).map((s) => s.row.id as number);
  for (let progress = true; progress;) {
    progress = false;
    for (const skill of learnable) {
      try {
        await skills.learn(characterId, skill);
        progress = true;
      } catch (err) {
        if (!(err instanceof SkillFailure)) throw err;
      }
    }
  }

  // Gear: the weapon of the job, the armour and, for a Tollbearer, the buckler. A Tracer also
  // gets a thousand arrows.
  const gear = [WEAPON[job], ...ARMOUR, ...(job === 'tollbearer' ? [ITEMS.driftwoodBuckler] : [])];
  const reason = { reason: 'gm', other: 'made' };
  for (const item of gear) {
    const made = await inventory.add(characterId, [{ item }], reason);
    const stack = made.value![0]!;
    await inventory.equip(characterId, stack.tab, stack.slot, undefined);
  }
  if (job === 'tracer') {
    await inventory.add(characterId, [{ item: ITEMS.woodenArrow, quantity: 1000 }], reason);
  }

  const learned = [...(await skills.learned(characterId)).entries()];
  const worn = Object.values(await inventory.worn(characterId)).map((i) => i.itemId);
  const after = await chars.progress.progress(characterId);
  return { level: after.level, job: BASE_JOBS[job], skills: learned, worn };
}

/** The console command that does it for a character. */
export function registerTestCharacterCommand(ctx: ModuleContext): void {
  ctx.commands.register({
    name: 'opening.test-character',
    description:
      'Makes a new character a test character: level 10, 20 or 30 in a base job (or a level-10 Beginner with job `none`), with its skills learned and island gear worn',
    contexts: ['console', 'gm'],
    permission: 'gm.opening',
    params: z.object({
      /** The character's name (as in the game) or its id. */
      character: z.union([z.string().min(1), z.number().int().positive()]),
      job: z.enum(['whetborn', 'tollbearer', 'longhand', 'tracer', 'sparkbound', 'none']),
      level: z.union([z.literal(10), z.literal(20), z.literal(30)]),
    }),
    run: async ({ character, job, level }) => {
      let id: number;
      if (typeof character === 'number') id = character;
      else {
        const found = await ctx.modules
          .api<CharactersApi>('characters')
          ?.service.findByName(character);
        if (!found) throw new Error(`no character is named ${character}`);
        id = found.id;
      }
      const done = await makeTestCharacter(ctx, id, job, level);
      return `character ${character} is level ${done.level}, ${job}, ${done.skills.length} skills, ${done.worn.length} items worn`;
    },
  });
}
