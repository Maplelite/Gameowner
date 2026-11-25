import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = [
  'core_world_maps',
  'core_world_map_chunks',
  'core_world_regions',
  'core_world_portals',
  'core_world_tilesets',
  'core_world_object_sets',
  'core_world_objects',
  'core_world_loading_tips',
];

export const migrations: Migration[] = [
  {
    id: '0001_core_world',
    sql: `
-- Design 3.1 and 2.5: a map row plus compressed 16x16-tile chunks per layer, never one blob.
${contentTableSql(
  'core_world_maps',
  `id integer NOT NULL, name text NOT NULL, width integer NOT NULL, height integer NOT NULL,
   tile_size integer NOT NULL, tileset text NOT NULL, bgm text NOT NULL, kind text NOT NULL,
   pitch double precision NOT NULL, tilt_shift boolean NOT NULL, spawn_x integer NOT NULL,
   spawn_y integer NOT NULL, return_map integer`,
  'id',
)}
${contentTableSql(
  'core_world_map_chunks',
  `key text NOT NULL, map integer NOT NULL, layer text NOT NULL, cx integer NOT NULL,
   cy integer NOT NULL, data bytea NOT NULL`,
  'key',
)}
CREATE INDEX core_world_map_chunks_map_idx ON core_world_map_chunks (game_id, content_version_id, map);
${contentTableSql(
  'core_world_regions',
  `id integer NOT NULL, map integer NOT NULL, name text NOT NULL, kind text NOT NULL,
   data jsonb NOT NULL`,
  'id',
)}
${contentTableSql(
  'core_world_portals',
  `id integer NOT NULL, map integer NOT NULL, x integer NOT NULL, y integer NOT NULL,
   radius double precision NOT NULL, target_map integer NOT NULL, target_x integer NOT NULL,
   target_y integer NOT NULL, requirement jsonb, label text NOT NULL`,
  'id',
)}
`,
  },
  {
    id: '0002_tilesets',
    sql: contentTableSql(
      'core_world_tilesets',
      `key text NOT NULL, name text NOT NULL, image text NOT NULL, image_mime text NOT NULL,
       columns integer NOT NULL, rows integer NOT NULL, cell_px integer NOT NULL,
       wall_tile integer NOT NULL, tiles jsonb NOT NULL`,
      'key',
    ),
  },
  {
    id: '0003_objects',
    sql: `
${contentTableSql(
  'core_world_object_sets',
  `key text NOT NULL, name text NOT NULL, image text NOT NULL, image_mime text NOT NULL,
   width integer NOT NULL, height integer NOT NULL, credits text NOT NULL, objects jsonb NOT NULL`,
  'key',
)}
${contentTableSql(
  'core_world_objects',
  `id integer NOT NULL, map integer NOT NULL, set text NOT NULL, object text NOT NULL,
   x double precision NOT NULL, y double precision NOT NULL`,
  'id',
)}
`,
  },
  {
    // B2.17: a map's atmosphere (fog, sun, glow and the rest) as one validated jsonb field.
    // Maps stored before it get {}: every effect off, so they look as they did.
    id: '0004_atmosphere',
    sql: `ALTER TABLE core_world_maps ADD COLUMN atmosphere jsonb NOT NULL DEFAULT '{}'::jsonb;`,
  },
  {
    // B3.10b: tips on the loading screen, for every map or for one.
    id: '0005_loading_tips',
    sql: contentTableSql(
      'core_world_loading_tips',
      `id integer NOT NULL, text text NOT NULL, map integer`,
      'id',
    ),
  },
  {
    // Object creator: how an object was put together from blocks; null for older sets.
    id: '0006_object_composition',
    sql: `ALTER TABLE core_world_object_sets ADD COLUMN composition jsonb;`,
  },
  {
    // A map lists the tilesets it uses. The old single tileset becomes the first entry of
    // every stored map, drafts and published versions alike (empty is the starter tileset),
    // so tiles keep their meaning. The old column stays, now optional, for older exports.
    id: '0007_map_tilesets',
    sql: `
ALTER TABLE core_world_maps ADD COLUMN tilesets jsonb NOT NULL DEFAULT '[""]'::jsonb;
UPDATE core_world_maps SET tilesets = jsonb_build_array(tileset);
ALTER TABLE core_world_maps ALTER COLUMN tileset DROP NOT NULL;
`,
  },
  {
    // The editor's map tree: the map a map is listed under (null: top level) and its order
    // among its siblings. Stored maps get the top level and 0, so the list looks as before.
    id: '0008_map_tree',
    sql: `
ALTER TABLE core_world_maps ADD COLUMN parent integer;
ALTER TABLE core_world_maps ADD COLUMN sort integer NOT NULL DEFAULT 0;
`,
  },
  {
    // A map's lane (side view): its footholds and ropes, in the map's pixels. Maps stored
    // before the side view have none, and stand on the starter level until they are painted.
    id: '0010_map_level',
    sql: `ALTER TABLE core_world_maps ADD COLUMN level jsonb NOT NULL DEFAULT '{"footholds":[],"ropes":[]}'::jsonb;`,
  },
  {
    // Terrains (E14): a tileset's fill, edge and corner tiles for the terrain brush. Stored
    // tilesets have none.
    id: '0009_tileset_terrains',
    sql: `
ALTER TABLE core_world_tilesets ADD COLUMN terrains jsonb NOT NULL DEFAULT '[]'::jsonb;
`,
  },
  {
    // A map's sky (side view): layers drawn behind the lane, each with its own parallax and
    // distance. Maps stored before it have none, and the schema's default bands fill them.
    id: '0011_map_background',
    sql: `ALTER TABLE core_world_maps ADD COLUMN background jsonb NOT NULL DEFAULT '[]'::jsonb;`,
  },
];
