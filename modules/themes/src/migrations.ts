import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = ['themes_defs', 'themes_choice', 'themes_player'];

export const migrations: Migration[] = [
  {
    id: '0001_themes',
    sql: `
-- B4.10: the game's UI themes are content. The premade ones are code; these are the game's
-- own, and which theme the game uses.
${contentTableSql(
  'themes_defs',
  `id text NOT NULL, name text NOT NULL, based_on text NOT NULL, title_font text NOT NULL,
   read_font text NOT NULL, light jsonb NOT NULL, dark jsonb NOT NULL`,
  'id',
)}
${contentTableSql('themes_choice', `key text NOT NULL, theme text NOT NULL`, 'key')}
`,
  },
  {
    id: '0002_themes_players',
    sql: `
-- B4.10: the themes players may pick, and each character's own pick (kept on the server so
-- it follows the character to any device). theme is empty for the game's own.
ALTER TABLE themes_choice ADD COLUMN available jsonb NOT NULL DEFAULT '[]';

CREATE TABLE themes_player (
  character_id bigint PRIMARY KEY,
  theme text NOT NULL,
  color_mode text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
`,
  },
];
