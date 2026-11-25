import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = ['summons_defs'];

export const migrations: Migration[] = [
  {
    id: '0001_summons',
    sql: `
-- Design 2.10.3 and 9.7: summons are content. Inherited and added stats and the skill list
-- are lists on the row. Live summons are runtime state only and are never saved.
${contentTableSql(
  'summons_defs',
  `id integer NOT NULL, name text NOT NULL, description text NOT NULL, sprite text NOT NULL,
   kind text NOT NULL, lifespan_ms integer NOT NULL, hp double precision NOT NULL,
   hp_percent double precision NOT NULL, invulnerable boolean NOT NULL,
   radius double precision NOT NULL, speed double precision NOT NULL, weapon text NOT NULL,
   inherit_percent double precision NOT NULL, inherit_stats jsonb NOT NULL, stats jsonb NOT NULL,
   target text NOT NULL, range double precision NOT NULL,
   follow_distance double precision NOT NULL, leash double precision NOT NULL,
   taunt_radius double precision NOT NULL, taunt_ms integer NOT NULL,
   taunt_extra double precision NOT NULL, basic_weight double precision NOT NULL,
   skills jsonb NOT NULL, cap integer NOT NULL, cleanup_logout boolean NOT NULL,
   cleanup_map_change boolean NOT NULL, cleanup_owner_death boolean NOT NULL`,
  'id',
)}
`,
  },
];
