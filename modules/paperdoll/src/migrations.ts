import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = ['paperdoll_sprite_defs', 'paperdoll_looks'];

export const migrations: Migration[] = [
  {
    id: '0001_paperdoll',
    sql: contentTableSql(
      'paperdoll_sprite_defs',
      `key text NOT NULL, name text NOT NULL, frame_width integer NOT NULL,
       frame_height integer NOT NULL, columns integer NOT NULL, rows integer NOT NULL,
       oversize_frame integer NOT NULL, animations jsonb NOT NULL, layer_order jsonb NOT NULL`,
      'key',
    ),
  },
  {
    // B2.20: whether player creation may offer monster parts.
    id: '0002_creation_monster_parts',
    sql: `ALTER TABLE paperdoll_sprite_defs ADD COLUMN creation_monster_parts boolean NOT NULL DEFAULT false;`,
  },
  {
    // B4.6b: looks built in the editor and saved by name.
    id: '0003_looks',
    sql: contentTableSql(
      'paperdoll_looks',
      `key text NOT NULL, name text NOT NULL, body_type text NOT NULL, layers jsonb NOT NULL`,
      'key',
    ),
  },
];
