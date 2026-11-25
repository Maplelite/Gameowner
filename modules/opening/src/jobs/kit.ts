import type { z } from '@mmorpg/sdk';
import type { skillDefs } from '@mmorpg/module-skills';
import type { statusDefs } from '@mmorpg/module-status-effects';

/**
 * Helpers the job files share (J1): a level table from a few numbers, and the shapes a job
 * file hands to the part that writes it. Skill and status names are string keys, so the text
 * of every job sits next to its numbers.
 */

/** A column of a level table: one number, from and to over the levels, or a function of the level. */
export type Col = number | readonly [number, number] | ((level: number) => number);

const round = (v: number, whole: boolean) => (whole ? Math.round(v) : Math.round(v * 100) / 100);

/** One row for each level 1 to `max`; a `[from, to]` column rises in even steps. */
export function levelRows(max: number, cols: Record<string, Col>): Record<string, number>[] {
  return Array.from({ length: max }, (_, i) => {
    const row: Record<string, number> = {};
    for (const [name, col] of Object.entries(cols)) {
      if (typeof col === 'number') row[name] = col;
      else if (typeof col === 'function') row[name] = col(i + 1);
      else {
        const [from, to] = col;
        const whole = Number.isInteger(from) && Number.isInteger(to);
        row[name] = round(max === 1 ? from : from + ((to - from) * i) / (max - 1), whole);
      }
    }
    return row;
  });
}

type SkillRow = z.input<typeof skillDefs.schema>;
type StatusRow = z.input<typeof statusDefs.schema>;

export interface SkillSpec {
  row: SkillRow;
  /** Game text: the name and a line of what it does. */
  name: string;
  about: string;
  /** A helper another skill casts (a counter, a form, a charge stage): nobody learns it. */
  helper: boolean;
}

export interface StatusSpec {
  row: StatusRow;
  name: string;
  about: string;
}

/** What a job file exports. */
export interface JobSpec {
  id: number;
  /** Lowercase key for strings and tags. */
  key: string;
  name: string;
  about: string;
  /** Main and second stat (the damage formulas read them). */
  primary: string;
  secondary: string;
  /** The weapon types it carries. */
  weapons: readonly string[];
  /** The stat minimums for the class pick. */
  minimums: Record<string, number>;
  skills: SkillSpec[];
  statuses: StatusSpec[];
}

/** The fields a skill spec names; the rest of the row comes through `rest`. */
interface SkillArgs extends Omit<SkillRow, 'name' | 'description' | 'levels' | 'max_level'> {
  key: string;
  name: string;
  about: string;
  max: number;
  /** Level columns. */
  cols?: Record<string, Col>;
  helper?: boolean;
}

/**
 * A skill of a job: a point a level, the level table from `cols`, game text under
 * `opening.skill.<key>`. A helper takes no points and cannot be learned (a locked book skill).
 */
export function skill(job: number, jobKey: string, a: SkillArgs): SkillSpec {
  const { key, name, about, max, cols = {}, helper = false, tags = [], ...rest } = a;
  const row: SkillRow = {
    ...rest,
    name: `opening.skill.${key}`,
    description: `opening.skill.${key}.about`,
    job,
    max_level: max,
    sp_per_level: helper ? 0 : 1,
    tags: [jobKey, ...(helper ? ['helper'] : []), ...tags],
    levels: levelRows(max, cols),
    ...(helper ? { book: true, master_level: 0 } : {}),
    // The job's own skills are learned from the start (B5.4f), at level 0, waiting for points;
    // a book skill or one only a trial lends is not.
    learned: !helper && !rest.book && !rest.lend_only,
  };
  return { row, name, about, helper };
}

export function status(
  key: string,
  name: string,
  about: string,
  row: Omit<StatusRow, 'key' | 'name' | 'description'>,
): StatusSpec {
  return {
    row: { ...row, key, name: `opening.status.${key}`, description: `opening.status.${key}.about` },
    name,
    about,
  };
}

/** The sprite on each target hit, the effect art every plain hit shows. */
export const HIT = { sprite: 'hit', anchor: 'hit' } as const;

/** `status-effects.apply` as an effect entry; a string count or time is a level column (`@name`). */
export const apply = (
  key: string,
  extra: { stacks?: number | string; duration_ms?: number | string } = {},
) => ({ type: 'status-effects.apply', params: { status: key, ...extra } });

export const knockback = (distance: number | string) => ({
  type: 'combat.knockback',
  params: { distance },
});
