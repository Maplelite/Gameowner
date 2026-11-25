import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = ['hints_defs', 'hints_seen'];

export const migrations: Migration[] = [
  {
    id: '0001_hints',
    sql: `
-- B9.0: first-time hints are content; which ones a character has seen is player data.
${contentTableSql(
  'hints_defs',
  `id integer NOT NULL, text text NOT NULL, shows_on text NOT NULL, map integer,
   level integer, sort_order integer NOT NULL`,
  'id',
)}

-- One row per hint a character was shown: it never shows again.
CREATE TABLE hints_seen (
  character_id bigint NOT NULL,
  hint_id integer NOT NULL,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (character_id, hint_id)
);
`,
  },
];
