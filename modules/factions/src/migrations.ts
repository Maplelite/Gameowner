import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = ['factions_defs', 'factions_marks', 'factions_members'];

export const migrations: Migration[] = [
  {
    id: '0001_factions',
    sql: `
-- Design 2.13.1: the sides, and the maps and portals marked by side. All content.
${contentTableSql(
  'factions_defs',
  `id integer NOT NULL, name text NOT NULL, color text NOT NULL, emblem text NOT NULL,
   capital_map integer`,
  'id',
)}
${contentTableSql(
  'factions_marks',
  `id integer NOT NULL, kind text NOT NULL, target integer NOT NULL, side integer NOT NULL`,
  'id',
)}

-- A character's side. One row at most: the side is set once, and the primary key holds that.
-- last_seen counts who played lately, for the smaller side's welcome gift (owner, W7).
CREATE TABLE factions_members (
  character_id bigint PRIMARY KEY,
  faction_id integer NOT NULL,
  chosen_at timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX factions_members_faction_idx ON factions_members (faction_id, last_seen);
`,
  },
];
