import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = [
  'crafting_professions',
  'crafting_recipes',
  'crafting_nodes',
  'crafting_placements',
  'crafting_disassembly',
  'crafting_progress',
  'crafting_node_state',
  'crafting_requests',
];

export const migrations: Migration[] = [
  {
    id: '0001_crafting',
    sql: `
-- Design 2.14: professions, recipes (with their ingredients), gathering nodes, where they
-- stand and disassembly tables are content.
${contentTableSql(
  'crafting_professions',
  `id integer NOT NULL, name text NOT NULL, icon text NOT NULL, kind text NOT NULL,
   max_level integer NOT NULL, xp_per_level integer NOT NULL`,
  'id',
)}
${contentTableSql(
  'crafting_recipes',
  `id integer NOT NULL, name text NOT NULL, profession integer NOT NULL, level integer NOT NULL,
   product integer NOT NULL, quantity integer NOT NULL, grade text NOT NULL,
   ingredients jsonb NOT NULL, gold integer NOT NULL, conditions jsonb, locked_text text NOT NULL,
   craft_ms integer NOT NULL, success_percent integer NOT NULL, loss_percent integer NOT NULL,
   xp integer NOT NULL, sort integer NOT NULL`,
  'id',
)}
${contentTableSql(
  'crafting_nodes',
  `id integer NOT NULL, name text NOT NULL, profession integer NOT NULL, level integer NOT NULL,
   item integer NOT NULL, min_amount integer NOT NULL, max_amount integer NOT NULL,
   gather_ms integer NOT NULL, respawn_seconds integer NOT NULL, xp integer NOT NULL,
   conditions jsonb, locked_text text NOT NULL`,
  'id',
)}
${contentTableSql(
  'crafting_placements',
  `id integer NOT NULL, node integer NOT NULL, map integer NOT NULL,
   x integer NOT NULL, y integer NOT NULL, radius integer NOT NULL`,
  'id',
)}
${contentTableSql(
  'crafting_disassembly',
  `id integer NOT NULL, name text NOT NULL, item integer NOT NULL, grade text NOT NULL,
   min_level integer NOT NULL, max_level integer NOT NULL, gold integer NOT NULL,
   results jsonb NOT NULL`,
  'id',
)}

-- A character's level in each profession and the points toward the next (the design's
-- character_crafting).
CREATE TABLE crafting_progress (
  character_id bigint NOT NULL,
  profession_id integer NOT NULL,
  level integer NOT NULL DEFAULT 1,
  xp integer NOT NULL DEFAULT 0,
  PRIMARY KEY (character_id, profession_id)
);

-- A node placement that is empty until respawn_at. The space is the map space it stands in
-- (a dungeon copy of a map has its own nodes).
CREATE TABLE crafting_node_state (
  space text NOT NULL,
  placement_id integer NOT NULL,
  respawn_at timestamptz NOT NULL,
  PRIMARY KEY (space, placement_id)
);

-- Request ids: the same id from the same character applies once.
CREATE TABLE crafting_requests (
  character_id bigint NOT NULL,
  request text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (character_id, request)
);
`,
  },
  {
    id: '0002_crafting_review',
    sql: `
-- A profession's own points curve (points to go from level n to n + 1, entry n - 1); empty
-- keeps the linear n x xp_per_level.
ALTER TABLE crafting_professions ADD COLUMN xp_table jsonb NOT NULL DEFAULT '[]';
-- The sweep deletes old request ids by time.
CREATE INDEX crafting_requests_at ON crafting_requests (at);
`,
  },
];
