import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = [
  'guilds_applications',
  'guilds_defs',
  'guilds_members',
  'guilds_log',
  'guilds_symbols',
  'guilds_skill_defs',
  'guilds_skills',
];

export const migrations: Migration[] = [
  {
    id: '0001_guilds',
    sql: `
-- Design 2.14.5 and 16: guilds, their members and what happened in them. Player data.
CREATE TABLE guilds_defs (
  id bigserial PRIMARY KEY,
  game_id integer NOT NULL,
  name text NOT NULL,
  slots integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Names are unique in a world without case (owner, worlds).
CREATE UNIQUE INDEX guilds_defs_name_idx ON guilds_defs (game_id, lower(name));
CREATE TABLE guilds_members (
  character_id bigint PRIMARY KEY,
  guild_id bigint NOT NULL REFERENCES guilds_defs (id) ON DELETE CASCADE,
  rank smallint NOT NULL CHECK (rank BETWEEN 1 AND 5),
  joined_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX guilds_members_guild_idx ON guilds_members (guild_id);
-- One master (rank 1) per guild: the database holds that rule.
CREATE UNIQUE INDEX guilds_members_master_idx ON guilds_members (guild_id) WHERE rank = 1;
CREATE TABLE guilds_log (
  id bigserial PRIMARY KEY,
  guild_id bigint NOT NULL,
  kind text NOT NULL,
  character_id bigint NOT NULL,
  other_id bigint,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX guilds_log_guild_idx ON guilds_log (guild_id);
`,
  },
  {
    id: '0002_guilds_ranks',
    sql: `
-- b77c and b77e: the guild's notice, its own rank names ('' keeps the game's) and the rights
-- of each rank (NULL: the game's defaults), and when the notice last changed.
ALTER TABLE guilds_defs ADD COLUMN notice text NOT NULL DEFAULT '';
ALTER TABLE guilds_defs ADD COLUMN rank_names text[] NOT NULL DEFAULT '{}';
ALTER TABLE guilds_defs ADD COLUMN rights integer[];
`,
  },
  {
    id: '0003_guilds_symbols',
    sql: `
-- b77h: one 16x16 symbol per guild (design 16.4): 1024 bytes of RGBA, its hash, a version,
-- who drew it and when. A guild GMs blocked from editing, and when its symbol last changed.
CREATE TABLE guilds_symbols (
  guild_id bigint PRIMARY KEY REFERENCES guilds_defs (id) ON DELETE CASCADE,
  pixels bytea NOT NULL CHECK (length(pixels) = 1024),
  hash text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  editor_id bigint,
  at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE guilds_defs ADD COLUMN symbol_blocked boolean NOT NULL DEFAULT false;
`,
  },
  {
    id: '0004_guilds_points_skills',
    sql: `
-- b77f and b77g: guild points earned by members, and the skills a guild bought with them.
ALTER TABLE guilds_defs ADD COLUMN points integer NOT NULL DEFAULT 0 CHECK (points >= 0);
${contentTableSql(
  'guilds_skill_defs',
  `key text NOT NULL, name text NOT NULL, description text NOT NULL, max_level integer NOT NULL,
   points integer NOT NULL, modifiers jsonb NOT NULL`,
  'key',
)}
CREATE TABLE guilds_skills (
  guild_id bigint NOT NULL REFERENCES guilds_defs (id) ON DELETE CASCADE,
  skill text NOT NULL,
  level integer NOT NULL CHECK (level > 0),
  PRIMARY KEY (guild_id, skill)
);
`,
  },
  {
    id: '0005_guilds_applications',
    sql: `
-- The Guild Center (owner, 18 November): a player applies to a guild of its side there; the
-- master or an officer with the invite right accepts or declines in the guild window.
CREATE TABLE guilds_applications (
  character_id bigint NOT NULL,
  guild_id bigint NOT NULL REFERENCES guilds_defs (id) ON DELETE CASCADE,
  note text NOT NULL DEFAULT '',
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (character_id, guild_id)
);
`,
  },
];
