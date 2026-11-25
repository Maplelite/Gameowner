import type { Migration } from '@mmorpg/sdk';

export const TABLES = ['editor_leases', 'editor_assets', 'editor_templates', 'editor_game_saves'];

export const migrations: Migration[] = [
  {
    id: '0001_editor',
    sql: `
-- Design 2.26.8: one person edits a map at a time. A lease lasts a few minutes and the
-- editor renews it while the map is open; an expired lease is free to take.
CREATE TABLE editor_leases (
  game_id integer NOT NULL,
  resource text NOT NULL,
  holder_id integer NOT NULL,
  holder_name text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (game_id, resource)
);
`,
  },
  {
    id: '0002_asset_library',
    sql: `
-- Design 21: the asset library. The bytes are in the kernel's asset store by hash; this is
-- what the editor knows about each file: a name, tags, its kind and size, who added it.
CREATE TABLE editor_assets (
  game_id integer NOT NULL,
  hash text NOT NULL,
  name text NOT NULL,
  kind text NOT NULL,
  mime text NOT NULL,
  size integer NOT NULL,
  width integer,
  height integer,
  tags jsonb NOT NULL DEFAULT '[]',
  uploaded_by text NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, hash)
);
`,
  },
  {
    id: '0003_uploader_id',
    sql: `
-- B3.2b (design 2.26.7): the account that added an asset, so a purged account's email
-- (uploaded_by) can go. Assets added before this have none.
ALTER TABLE editor_assets ADD COLUMN uploaded_by_id integer;
`,
  },
  {
    id: '0004_templates',
    sql: `
-- B4.2b: templates kept for use again, so a family of rows can be made again after its
-- formulas or its base row change. Editor working data, not game content; it names nobody.
CREATE TABLE editor_templates (
  game_id integer NOT NULL,
  name text NOT NULL,
  definition jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, name)
);
`,
  },
  {
    id: '0005_game_saves',
    sql: `
-- H4b: each Save to GitHub that made a commit, so the editor can show the last save and its
-- link. It names no one (the audit log says who); never the token.
CREATE TABLE editor_game_saves (
  id serial PRIMARY KEY,
  game_id integer NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  repo text NOT NULL,
  branch text NOT NULL,
  commit_sha text NOT NULL,
  url text NOT NULL,
  message text NOT NULL,
  added integer NOT NULL,
  changed integer NOT NULL,
  removed integer NOT NULL
);
CREATE INDEX editor_game_saves_game ON editor_game_saves (game_id, id DESC);
`,
  },
];
