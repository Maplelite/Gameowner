import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = ['combat_weapon_types', 'combat_elements'];

export const migrations: Migration[] = [
  {
    id: '0001_combat',
    sql: `
-- Review D29: weapon types are combat content. HP lives in characters (Review D13).
${contentTableSql(
  'combat_weapon_types',
  `key text NOT NULL, name text NOT NULL, hands integer NOT NULL, kind text NOT NULL,
   ammo text NOT NULL, attack_ms integer NOT NULL, range double precision NOT NULL,
   shape text NOT NULL, width double precision NOT NULL, max_targets integer NOT NULL,
   damage_max text NOT NULL, damage_min text NOT NULL, mastery_percent double precision NOT NULL`,
  'key',
)}
`,
  },
  {
    id: '0002_elements',
    sql: `
-- B5.1b, design 9.9: elements and the stat that resists each.
${contentTableSql(
  'combat_elements',
  'key text NOT NULL, name text NOT NULL, resist_stat text NOT NULL',
  'key',
)}
`,
  },
  {
    id: '0003_swing_animation',
    sql: `
-- B5.9b: the animation clients play for a weapon type's basic attack. Nullable: schema
-- version 1 rows have none, and the content type's migration fills it.
ALTER TABLE combat_weapon_types ADD COLUMN animation text;
`,
  },
  {
    id: '0004_weapon_animations',
    sql: `
-- B5.11: the skill animations a weapon type's art has. Nullable: older rows have none, and
-- the content type's migration fills it.
ALTER TABLE combat_weapon_types ADD COLUMN animations jsonb;
`,
  },
  {
    id: '0005_weapon_stats',
    sql: `
-- B5.1e: the stats a weapon's formula means by primary and secondary. Nullable: older
-- rows have none, and the content type's migration fills it.
ALTER TABLE combat_weapon_types ADD COLUMN primary_stat text;
ALTER TABLE combat_weapon_types ADD COLUMN secondary_stat text;
`,
  },
];
