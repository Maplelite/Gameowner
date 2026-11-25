import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = ['classes_jobs', 'classes_growth', 'classes_ap_gains', 'classes_exp'];

export const migrations: Migration[] = [
  {
    id: '0001_classes',
    sql: `
-- Design 6 and 5.2.2. All content; a character's job is characters.job_id.
${contentTableSql(
  'classes_jobs',
  `id integer NOT NULL, name text NOT NULL, description text NOT NULL, tier integer NOT NULL,
   parent integer, advance_level integer NOT NULL, advance_mode text NOT NULL, requirement jsonb,
   primary_stat text NOT NULL, secondary_stat text NOT NULL, weapons jsonb NOT NULL,
   ap_per_level integer NOT NULL, sp_per_level integer NOT NULL, sp_on_advance integer NOT NULL`,
  'id',
)}
${contentTableSql(
  'classes_growth',
  `key text NOT NULL, job integer NOT NULL, stat text NOT NULL,
   min double precision NOT NULL, max double precision NOT NULL`,
  'key',
)}
${contentTableSql(
  'classes_ap_gains',
  `key text NOT NULL, job integer NOT NULL, stat text NOT NULL,
   min double precision NOT NULL, max double precision NOT NULL`,
  'key',
)}
${contentTableSql('classes_exp', `level integer NOT NULL, exp double precision NOT NULL`, 'level')}
`,
  },
  {
    id: '0002_stat_minimums',
    sql: `
-- B3.3b (owner: "Original MapleStory: rolled stats, pick at 10"): the base stats a character
-- needs to take a job, by stat key.
ALTER TABLE classes_jobs ADD COLUMN stat_minimums jsonb NOT NULL DEFAULT '{}'::jsonb;
`,
  },
  {
    id: '0003_advance_stats',
    sql: `
-- The one-time stats a job gives on advancing to it (the Project's hp-mp-and-advancement.md,
-- 19 November: each advancement adds HP and MP once).
ALTER TABLE classes_jobs ADD COLUMN advance_stats jsonb NOT NULL DEFAULT '[]'::jsonb;
`,
  },
];
