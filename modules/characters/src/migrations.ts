import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = [
  'characters',
  'character_appearance',
  'characters_name_rules',
  'characters_creation_options',
  'characters_starting_kit',
  'characters_stat_defs',
  'characters_resource_defs',
  'character_stats',
  'character_resources',
  'character_fame_log',
  'character_gold_log',
  'character_ap_spent',
  'character_ap_auto',
  'character_old_names',
  'characters_slot_grants',
  'characters_rolls',
];

export const migrations: Migration[] = [
  {
    id: '0001_characters',
    sql: `
-- Design 5.2.1. Stats live in their own tables (B3.3); max HP and MP are never stored.
CREATE TABLE characters (
  id bigserial PRIMARY KEY,
  game_id integer NOT NULL DEFAULT 1,
  account_id bigint NOT NULL,
  slot smallint NOT NULL,
  name text NOT NULL,
  level integer NOT NULL DEFAULT 1,
  exp bigint NOT NULL DEFAULT 0,
  job_id integer NOT NULL DEFAULT 0,
  fame integer NOT NULL DEFAULT 0,
  ap integer NOT NULL DEFAULT 0,
  -- Current HP and MP. Null means full: set from the maximum when the character loads.
  hp integer,
  mp integer,
  map_id integer NOT NULL DEFAULT 0,
  x integer NOT NULL DEFAULT 0,
  y integer NOT NULL DEFAULT 0,
  return_map_id integer NOT NULL DEFAULT 0,
  gold bigint NOT NULL DEFAULT 0 CHECK (gold >= 0),
  -- Plain ids with no foreign key; only the characters API writes them.
  faction_id integer,
  guild_id integer,
  last_login timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
-- Only live characters hold a slot or a name (review D27). Names compare without case.
CREATE UNIQUE INDEX characters_slot_idx ON characters (account_id, slot) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX characters_name_idx ON characters (game_id, lower(name)) WHERE deleted_at IS NULL;
CREATE INDEX characters_account_idx ON characters (account_id);
CREATE INDEX characters_guild_idx ON characters (guild_id) WHERE guild_id IS NOT NULL;
CREATE INDEX characters_map_idx ON characters (map_id);
CREATE INDEX characters_deleted_idx ON characters (deleted_at) WHERE deleted_at IS NOT NULL;

-- The creation choices, one option key per category.
CREATE TABLE character_appearance (
  character_id bigint PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
  choices jsonb NOT NULL DEFAULT '{}'
);

${contentTableSql(
  'characters_name_rules',
  `key text NOT NULL, kind text NOT NULL, text text NOT NULL, min integer, max integer`,
  'key',
)}
${contentTableSql(
  'characters_creation_options',
  `key text NOT NULL, category text NOT NULL, part text NOT NULL, palette text NOT NULL,
   body_types jsonb NOT NULL, label text NOT NULL, sort_order integer NOT NULL`,
  'key',
)}
${contentTableSql(
  'characters_starting_kit',
  `key text NOT NULL, map_id integer NOT NULL, x integer NOT NULL, y integer NOT NULL,
   gold integer NOT NULL, items jsonb NOT NULL`,
  'key',
)}
`,
  },
  {
    id: '0002_stats',
    sql: `
-- Design 5.2.2. Stats are rows, so adding one never needs a migration.
${contentTableSql(
  'characters_stat_defs',
  `key text NOT NULL, label text NOT NULL, abbreviation text NOT NULL, description text NOT NULL,
   kind text NOT NULL, value_type text NOT NULL, default_value double precision NOT NULL,
   min double precision, max double precision, formula text NOT NULL,
   ap_cost integer NOT NULL, ap_gain double precision NOT NULL, scrollable boolean NOT NULL,
   display_group text NOT NULL, tooltip_order integer NOT NULL`,
  'key',
)}
${contentTableSql(
  'characters_resource_defs',
  `key text NOT NULL, label text NOT NULL, max_stat text NOT NULL, regen_stat text NOT NULL,
   color text NOT NULL, hud_slot integer NOT NULL`,
  'key',
)}

-- Base values only; derived and rating stats are computed. A stat with no row is at its default.
CREATE TABLE character_stats (
  character_id bigint NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  stat_key text NOT NULL,
  base_value double precision NOT NULL,
  PRIMARY KEY (character_id, stat_key)
);

-- Current values of resources other than HP and MP. No row means full.
CREATE TABLE character_resources (
  character_id bigint NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  resource_key text NOT NULL,
  value double precision NOT NULL,
  PRIMARY KEY (character_id, resource_key)
);
`,
  },
  {
    id: '0003_progress',
    sql: `
-- Fame changes (review D14): one player adjustment per actor and target per day.
CREATE TABLE character_fame_log (
  id bigserial PRIMARY KEY,
  actor_id bigint,
  target_id bigint NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  delta integer NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX character_fame_log_actor_idx ON character_fame_log (actor_id, target_id, created_at);
CREATE INDEX character_fame_log_target_idx ON character_fame_log (target_id);

-- Every gold change with its reason and the balance after it (design 5.2.1).
CREATE TABLE character_gold_log (
  id bigserial PRIMARY KEY,
  character_id bigint NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  delta bigint NOT NULL,
  balance bigint NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX character_gold_log_character_idx ON character_gold_log (character_id, created_at);
`,
  },
  {
    id: '0004_creation_layers',
    sql: `
-- B3.13: the paperdoll layers a creation option dresses (empty: the layer named like its category).
ALTER TABLE characters_creation_options ADD COLUMN layers jsonb NOT NULL DEFAULT '[]'::jsonb;
`,
  },
  {
    id: '0005_services',
    sql: `
-- B3.3b. What each stat's allocations paid and added, so an AP reset gives back exactly
-- that: stat values also hold the creation roll, level-up growth and scrolls, which stay.
CREATE TABLE character_ap_spent (
  character_id bigint NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  stat_key text NOT NULL,
  ap integer NOT NULL CHECK (ap >= 0),
  gained double precision NOT NULL,
  PRIMARY KEY (character_id, stat_key)
);

-- Where AP goes by itself when a level (or a quest) grants it, by weight.
CREATE TABLE character_ap_auto (
  character_id bigint NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  stat_key text NOT NULL,
  weight integer NOT NULL CHECK (weight > 0),
  PRIMARY KEY (character_id, stat_key)
);

-- Names a character had before a rename. Nobody else may take one while it is held (owner,
-- character-names: 30 days); the rows stay until the character is purged.
CREATE TABLE character_old_names (
  id bigserial PRIMARY KEY,
  character_id bigint NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  name text NOT NULL,
  renamed_at timestamptz NOT NULL DEFAULT now(),
  held_until timestamptz NOT NULL
);
CREATE INDEX character_old_names_character_idx ON character_old_names (character_id);
CREATE INDEX character_old_names_name_idx ON character_old_names (lower(name), held_until);

-- Character slots bought or earned on top of the free ones (account scope, design 5.2.5).
-- A grant with a key acts once, so a payment notice delivered twice adds one slot.
CREATE TABLE characters_slot_grants (
  id bigserial PRIMARY KEY,
  game_id integer NOT NULL DEFAULT 1,
  account_id bigint NOT NULL,
  slots integer NOT NULL,
  reason text NOT NULL,
  key text,
  granted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX characters_slot_grants_account_idx ON characters_slot_grants (game_id, account_id);
CREATE UNIQUE INDEX characters_slot_grants_key_idx ON characters_slot_grants (game_id, key)
  WHERE key IS NOT NULL;

-- The starting stats the dice rolled for an account's next character; creating it uses them.
CREATE TABLE characters_rolls (
  game_id integer NOT NULL DEFAULT 1,
  account_id bigint NOT NULL,
  stats jsonb NOT NULL,
  rolled_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, account_id)
);

-- The dice range of a base stat at creation (null: it starts at its default).
ALTER TABLE characters_stat_defs ADD COLUMN roll_min double precision;
ALTER TABLE characters_stat_defs ADD COLUMN roll_max double precision;
`,
  },
  {
    id: '0006_test_characters',
    sql: `
-- A test play's character (B4.8b): made for one test play of unpublished changes in a
-- private copy of the world, never listed, holding no slot or name, and removed when the
-- test play ends. The player's own characters are never used, so nothing a test does
-- reaches them.
ALTER TABLE characters ADD COLUMN test_play boolean NOT NULL DEFAULT false;
-- When the process running its test play last said it is still open: a character whose
-- test play nobody keeps any more (a stopped server) goes after a while.
ALTER TABLE characters ADD COLUMN test_seen_at timestamptz;
DROP INDEX characters_slot_idx;
CREATE UNIQUE INDEX characters_slot_idx ON characters (account_id, slot)
  WHERE deleted_at IS NULL AND NOT test_play;
DROP INDEX characters_name_idx;
CREATE UNIQUE INDEX characters_name_idx ON characters (game_id, lower(name))
  WHERE deleted_at IS NULL AND NOT test_play;
CREATE INDEX characters_test_idx ON characters (game_id) WHERE test_play;
`,
  },
  {
    id: '0007_class_bars',
    sql: `
-- B5.12: resources that belong to jobs, start empty or full, skip the level-up refill, fill by
-- rules and drain. Nullable: older rows have none, and the content type's migration fills them.
ALTER TABLE characters_resource_defs
  ADD COLUMN jobs jsonb,
  ADD COLUMN icon text,
  ADD COLUMN start text,
  ADD COLUMN level_refill boolean,
  ADD COLUMN display text,
  ADD COLUMN rules jsonb,
  ADD COLUMN decay jsonb,
  ADD COLUMN swing jsonb;
`,
  },
  {
    id: '0008_creation_only',
    sql: `
-- Looks a ticket or the salon gives that the creation screen does not offer (cash shop).
ALTER TABLE characters_creation_options ADD COLUMN at_creation boolean NOT NULL DEFAULT true;
-- A look that suits only some others (a skin colour and the races it fits).
ALTER TABLE characters_creation_options ADD COLUMN needs jsonb NOT NULL DEFAULT '[]'::jsonb;
`,
  },
];
