import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = ['npcs_defs', 'npcs_placements'];

export const migrations: Migration[] = [
  {
    id: '0001_npcs',
    sql: `
-- Design 2.12.2: who an NPC is and where it stands are content. Live NPCs are runtime
-- entities only.
${contentTableSql(
  'npcs_defs',
  `id integer NOT NULL, name text NOT NULL, sprite text NOT NULL, greeting text NOT NULL,
   roles jsonb NOT NULL, marker text NOT NULL, radius double precision NOT NULL,
   speed double precision NOT NULL, talk_range double precision NOT NULL`,
  'id',
)}
${contentTableSql(
  'npcs_placements',
  `id integer NOT NULL, npc integer NOT NULL, map integer NOT NULL,
   x double precision NOT NULL, y double precision NOT NULL, facing text NOT NULL,
   wander_radius double precision NOT NULL, show_if jsonb`,
  'id',
)}
`,
  },
  {
    id: '0002_placement_events',
    sql: `
-- B6.8: the map event or common event an NPC runs when spoken to (design 2.12.2).
ALTER TABLE npcs_placements ADD COLUMN event integer, ADD COLUMN common_event integer;
`,
  },
  {
    id: '0003_placement_movement',
    sql: `
-- Movement choice, path and idle animation. Older rows read as stand (radius 0) or wander
-- (radius above 0) through the content migration of schema version 3.
ALTER TABLE npcs_placements
  ADD COLUMN movement text NOT NULL DEFAULT 'stand',
  ADD COLUMN path jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN path_mode text NOT NULL DEFAULT 'loop',
  ADD COLUMN idle_animation text NOT NULL DEFAULT 'stand';
`,
  },
  {
    id: '0004_npc_fight_escort',
    sql: `
-- B7.1b: the "Fights" and "Escort" sections of an NPC, read as null for older rows.
ALTER TABLE npcs_defs ADD COLUMN fight jsonb, ADD COLUMN escort jsonb;
`,
  },
  {
    id: '0005_npc_talk',
    sql: `
-- E15: an NPC that does not talk (an animal), read as true for older rows.
ALTER TABLE npcs_defs ADD COLUMN talk boolean NOT NULL DEFAULT true;
`,
  },
  {
    id: '0006_npc_say',
    sql: `
-- The lines it says over its head (MapleStory's chat balloon): text keys, in turn, with how
-- often it says one and how long the balloon stays. Older rows say nothing.
ALTER TABLE npcs_defs
  ADD COLUMN say jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN say_every_ms integer NOT NULL DEFAULT 12000,
  ADD COLUMN say_ms integer NOT NULL DEFAULT 5000;
`,
  },
];
