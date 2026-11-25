import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = ['loot_tables', 'loot_rates'];

export const migrations: Migration[] = [
  {
    id: '0001_loot',
    sql: `
-- Design 2.10.3, 10.5: drop tables are content. Ground items and rolls are runtime state.
${contentTableSql(
  'loot_tables',
  `key text NOT NULL, name text NOT NULL, shared boolean NOT NULL, families jsonb NOT NULL,
   min_level integer NOT NULL, max_level integer NOT NULL, includes jsonb NOT NULL,
   gold_chance double precision NOT NULL, gold_min integer NOT NULL, gold_max integer NOT NULL,
   entries jsonb NOT NULL`,
  'key',
)}

-- Personal rates (B5.7b): a coupon or a GM's EXP, drop or gold rate for one character,
-- until it ends. One row per character, kind and source; the highest of a kind applies.
CREATE TABLE loot_rates (
  character_id bigint NOT NULL,
  kind text NOT NULL,
  source text NOT NULL,
  multiplier double precision NOT NULL,
  ends_at timestamptz NOT NULL,
  PRIMARY KEY (character_id, kind, source)
);
`,
  },
];
