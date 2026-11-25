import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = ['status_effects_defs'];

export const migrations: Migration[] = [
  {
    id: '0001_status_effects',
    sql: `
-- Design 9.6. Active effects live in memory with the entity that has them.
${contentTableSql(
  'status_effects_defs',
  `key text NOT NULL, name text NOT NULL, description text NOT NULL, icon text NOT NULL,
   category text NOT NULL, duration_ms integer NOT NULL, tick_ms integer NOT NULL,
   stacking text NOT NULL, max_stacks integer NOT NULL, dispel text NOT NULL,
   cancellable boolean NOT NULL, blocks jsonb NOT NULL, modifiers jsonb NOT NULL,
   tick_damage double precision NOT NULL, tick_heal double precision NOT NULL,
   damage_kind text NOT NULL, expire_on_death boolean NOT NULL,
   aura_radius double precision NOT NULL, aura_status text NOT NULL, aura_targets text NOT NULL`,
  'key',
)}
`,
  },
  {
    id: '0002_damage_element',
    sql: `
-- B5.1b: the element of damage over time, which the target's resistance to it meets.
ALTER TABLE status_effects_defs ADD COLUMN damage_element text NOT NULL DEFAULT '';
`,
  },
  {
    id: '0003_states',
    sql: `
-- B5.4c, design 9.6: special states (stealth, invincible) and what ends a status early (a
-- hit given or taken). Nullable: schema version 2 rows have none, and the content type's
-- migration fills them.
ALTER TABLE status_effects_defs ADD COLUMN states jsonb, ADD COLUMN ends_on jsonb;
`,
  },
  {
    id: '0004_look',
    sql: `
-- B5.9b: how a status looks on its holder (a colour and a looping effect). Nullable:
-- schema version 3 rows have none, and the content type's migration fills it.
ALTER TABLE status_effects_defs ADD COLUMN look jsonb;
`,
  },
  {
    id: '0005_tick_power',
    sql: `
-- B5.13: ticks that grow with the caster's stat or the skill's level, as formulas added to
-- tick_damage and tick_heal.
ALTER TABLE status_effects_defs
  ADD COLUMN tick_damage_formula text NOT NULL DEFAULT '',
  ADD COLUMN tick_heal_formula text NOT NULL DEFAULT '';
`,
  },
];
