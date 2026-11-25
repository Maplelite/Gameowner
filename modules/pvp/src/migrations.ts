import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = [
  'pvp_zones',
  'pvp_marks',
  'pvp_kills',
  'pvp_honor',
  'pvp_honor_ranks',
  'pvp_contest_exp',
  'pvp_control',
];

export const migrations: Migration[] = [
  {
    id: '0001_pvp',
    sql: `
-- B8.2: each map's PvP rule. Content.
${contentTableSql('pvp_zones', `map integer NOT NULL, rule text NOT NULL, side integer`, 'map')}
`,
  },
  {
    id: '0002_marks',
    sql: `
-- The owner's rules of 16 November: each character's name colour, pink until a time and red for
-- an amount of time online, kept across sessions.
CREATE TABLE pvp_marks (
  character_id integer PRIMARY KEY,
  pink_until timestamptz,
  red_left_ms integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
`,
  },
  {
    id: '0003_kills_honor',
    sql: `
-- B8.2 kill log (who defeated whom, where, and the honor it moved) and B8.1b honor.
CREATE TABLE pvp_kills (
  id bigserial PRIMARY KEY,
  killer_id integer NOT NULL,
  victim_id integer NOT NULL,
  map_id integer NOT NULL,
  rule text NOT NULL,
  killer_colour text NOT NULL,
  victim_colour text NOT NULL,
  honor_gained integer NOT NULL DEFAULT 0,
  honor_lost integer NOT NULL DEFAULT 0,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pvp_kills_victim ON pvp_kills (victim_id, at DESC);
CREATE INDEX pvp_kills_killer ON pvp_kills (killer_id, at DESC);
CREATE TABLE pvp_honor (
  character_id integer PRIMARY KEY,
  honor integer NOT NULL DEFAULT 0 CHECK (honor >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
${contentTableSql('pvp_honor_ranks', `id integer NOT NULL, faction integer, name text NOT NULL, honor integer NOT NULL`, 'id')}
`,
  },
  {
    id: '0004_contested',
    sql: `
-- Contested maps: the EXP each side earned on a map in each window, and who controls it.
CREATE TABLE pvp_contest_exp (
  map_id integer NOT NULL,
  side integer NOT NULL,
  window_start timestamptz NOT NULL,
  exp bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (map_id, side, window_start)
);
CREATE TABLE pvp_control (
  map_id integer PRIMARY KEY,
  side integer,
  since timestamptz NOT NULL DEFAULT now()
);
`,
  },
];
