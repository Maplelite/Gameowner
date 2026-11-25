import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = ['titles_defs', 'titles_earned', 'titles_shown'];

export const migrations: Migration[] = [
  {
    id: '0001_titles',
    sql: `
-- C5 (owner, 18 November): titles, the ones each character has earned, and the one it shows.
${contentTableSql(
  'titles_defs',
  `id integer NOT NULL, name text NOT NULL, color text NOT NULL, rule text NOT NULL,
  board text NOT NULL, top integer NOT NULL, job integer, value integer NOT NULL`,
  'id',
)}
CREATE TABLE titles_earned (
  character_id integer NOT NULL,
  title_id integer NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (character_id, title_id)
);
CREATE TABLE titles_shown (
  character_id integer PRIMARY KEY,
  title_id integer NOT NULL
);
`,
  },
];
