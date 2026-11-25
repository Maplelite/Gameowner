import type { JobSpec } from './kit.js';
import { longhand } from './longhand.js';
import { sparkbound } from './sparkbound.js';
import { tollbearer } from './tollbearer.js';
import { tracer } from './tracer.js';
import { whetborn } from './whetborn.js';

export { levelRows, type Col, type JobSpec, type SkillSpec, type StatusSpec } from './kit.js';

/** The five base jobs at level 10, in the order the class pick lists them. */
export const BASE_JOB_SPECS: readonly JobSpec[] = [
  whetborn,
  tollbearer,
  longhand,
  tracer,
  sparkbound,
];

/** Game text of the jobs, their skills and their statuses. */
export const JOB_STRINGS: Record<string, string> = Object.fromEntries(
  BASE_JOB_SPECS.flatMap((j) => [
    [`opening.job.${j.key}`, j.name],
    [`opening.job.${j.key}.about`, j.about],
    ...j.skills.flatMap((s) => [
      [s.row.name as string, s.name],
      [s.row.description as string, s.about],
    ]),
    ...j.statuses.flatMap((s) => [
      [s.row.name as string, s.name],
      [s.row.description as string, s.about],
    ]),
  ]),
);
