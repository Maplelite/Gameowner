import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = [
  'mobs_defs',
  'mobs_spawners',
  'mobs_map_rules',
  'mobs_bosses',
  'mobs_field_bosses',
  'mobs_field_boss_state',
];

export const migrations: Migration[] = [
  {
    id: '0001_mobs',
    sql: `
-- Design 2.24.1 and 10.2: monsters are content. Stat values, resistances, immunities and the
-- skill pool are lists on the monster's row. Live monsters are runtime state only.
${contentTableSql(
  'mobs_defs',
  `id integer NOT NULL, name text NOT NULL, description text NOT NULL, sprite text NOT NULL,
   level integer NOT NULL, hp double precision NOT NULL, radius double precision NOT NULL,
   type text NOT NULL, aggro text NOT NULL, aggro_radius double precision NOT NULL,
   assist_radius double precision NOT NULL, pack text NOT NULL,
   leash double precision NOT NULL, reset_ms integer NOT NULL,
   wander_radius double precision NOT NULL, speed double precision NOT NULL,
   keep_distance double precision NOT NULL, flee_hp_percent double precision NOT NULL,
   exp integer NOT NULL, loot_table text NOT NULL, boss boolean NOT NULL,
   mini_boss boolean NOT NULL, weapon text NOT NULL, touch_damage double precision NOT NULL,
   touch_ms integer NOT NULL, basic_weight double precision NOT NULL, stats jsonb NOT NULL,
   resistances jsonb NOT NULL, immunities jsonb NOT NULL, skills jsonb NOT NULL,
   behaviours jsonb NOT NULL`,
  'id',
)}
-- Design 2.24.3: where monsters appear, how many, and how soon they come back.
${contentTableSql(
  'mobs_spawners',
  `id integer NOT NULL, map integer NOT NULL, mob integer NOT NULL, region integer NOT NULL,
   x double precision NOT NULL, y double precision NOT NULL, width double precision NOT NULL,
   height double precision NOT NULL, count integer NOT NULL, respawn_ms integer NOT NULL,
   respawn_window_ms integer NOT NULL, region_cap integer NOT NULL, aggro text NOT NULL,
   spawn_if jsonb, marker boolean NOT NULL`,
  'id',
)}
-- Owner (monsters-aggression-respawn): aggression and respawn are set per map.
${contentTableSql(
  'mobs_map_rules',
  `map integer NOT NULL, aggro text NOT NULL, respawn_percent double precision NOT NULL,
   cap integer NOT NULL`,
  'map',
)}
`,
  },
  {
    id: '0002_bosses',
    sql: `
-- Design 2.24.4 (B8.4): a boss's phases, adds and enrage timer are one row, keyed by the
-- monster; field bosses are rows too. The state table keeps when each field boss is due, so a
-- restart does not change a public window.
${contentTableSql(
  'mobs_bosses',
  `mob integer NOT NULL, phases jsonb NOT NULL, enrage jsonb, adds_vanish boolean NOT NULL,
   helper_effects jsonb NOT NULL`,
  'mob',
)}
${contentTableSql(
  'mobs_field_bosses',
  `id integer NOT NULL, mob integer NOT NULL, map integer NOT NULL, spots jsonb NOT NULL,
   spot_order text NOT NULL, times jsonb NOT NULL, respawn_ms integer NOT NULL,
   respawn_window_ms integer NOT NULL, warn_ms integer NOT NULL, warn_text text NOT NULL,
   spawn_text text NOT NULL, defeat_text text NOT NULL, stay_ms integer NOT NULL`,
  'id',
)}
CREATE TABLE mobs_field_boss_state (
  boss integer PRIMARY KEY,
  next_at timestamptz,
  spot integer NOT NULL DEFAULT 0
);
`,
  },
  {
    id: '0003_aggro_from_home',
    sql: `
-- A monster can measure its aggro radius from its home (a fixed aggro area).
ALTER TABLE mobs_defs ADD COLUMN aggro_from_home boolean NOT NULL DEFAULT false;
`,
  },
  {
    id: '0004_aggro_areas',
    sql: `
-- B5.6c: the aggro area is round itself, round its home spot or a region; a fight may end
-- where it stopped. The yes-or-no 'aggro_from_home' of 0003 becomes the area.
ALTER TABLE mobs_defs
  ADD COLUMN aggro_area text NOT NULL DEFAULT 'around_self',
  ADD COLUMN aggro_region integer NOT NULL DEFAULT 0,
  ADD COLUMN return_home boolean NOT NULL DEFAULT true;
UPDATE mobs_defs SET aggro_area = 'around_home' WHERE aggro_from_home;
ALTER TABLE mobs_defs DROP COLUMN aggro_from_home;
ALTER TABLE mobs_spawners
  ADD COLUMN aggro_area text NOT NULL DEFAULT 'map',
  ADD COLUMN aggro_region integer NOT NULL DEFAULT 0,
  ADD COLUMN return_home text NOT NULL DEFAULT 'map';
ALTER TABLE mobs_map_rules
  ADD COLUMN aggro_area text NOT NULL DEFAULT 'monster',
  ADD COLUMN aggro_region integer NOT NULL DEFAULT 0,
  ADD COLUMN return_home text NOT NULL DEFAULT 'monster';
`,
  },
  {
    id: '0005_boss_honor',
    sql: `
-- pvp (owner, 18 November): the honor a monster's killers earn; null: by boss type.
ALTER TABLE mobs_defs ADD COLUMN honor integer;
`,
  },
];
