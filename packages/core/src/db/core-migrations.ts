import type { Migration } from '@mmorpg/sdk';

/**
 * Operational tables owned by the kernel (design 2.5): migration history, module
 * versions, content versions, settings, reset clock state, the session registry, the
 * string table, the audit log, the asset store and the secrets. Committed and immutable:
 * add a new migration rather than editing one.
 */
/** The deploy tables' migration (B9.0b), which a reset also runs (deploy.ts). */
export const DEPLOY_MIGRATION = '0004_deploy';

export const coreMigrations: Migration[] = [
  {
    id: '0001_core',
    sql: `
CREATE TABLE core_module_versions (
  module_id text PRIMARY KEY,
  version text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core_content_versions (
  id bigserial PRIMARY KEY,
  game_id integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  author text NOT NULL,
  note text NOT NULL DEFAULT ''
);
CREATE INDEX core_content_versions_game_idx ON core_content_versions (game_id, id DESC);
-- Version 0 is the draft set. Every content table row with content_version_id 0 is a draft.
INSERT INTO core_content_versions (id, game_id, author, note) VALUES (0, 0, 'system', 'drafts');

CREATE TABLE core_content_version_schemas (
  version_id bigint NOT NULL REFERENCES core_content_versions(id) ON DELETE CASCADE,
  content_type text NOT NULL,
  module_id text NOT NULL,
  schema_version integer NOT NULL,
  PRIMARY KEY (version_id, content_type)
);

CREATE TABLE core_content_state (
  game_id integer PRIMARY KEY,
  active_version_id bigint NOT NULL REFERENCES core_content_versions(id)
);

CREATE TABLE core_content_audit (
  id bigserial PRIMARY KEY,
  game_id integer NOT NULL,
  content_type text NOT NULL,
  row_key text NOT NULL,
  action text NOT NULL,
  author text NOT NULL,
  revision integer,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX core_content_audit_row_idx ON core_content_audit (game_id, content_type, row_key);

CREATE TABLE core_module_settings (
  game_id integer NOT NULL,
  module_id text NOT NULL,
  settings jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, module_id)
);

CREATE TABLE core_reset_clock_state (
  game_id integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('daily', 'weekly')),
  last_boundary timestamptz NOT NULL,
  PRIMARY KEY (game_id, kind)
);

CREATE TABLE character_sessions (
  character_id bigint PRIMARY KEY,
  world_id integer NOT NULL,
  channel_id integer NOT NULL,
  process_id text NOT NULL,
  heartbeat timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX character_sessions_process_idx ON character_sessions (process_id);

CREATE TABLE i18n_strings (
  game_id integer NOT NULL DEFAULT 1,
  key text NOT NULL,
  locale text NOT NULL,
  text text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, key, locale)
);

CREATE TABLE core_audit_log (
  id bigserial PRIMARY KEY,
  game_id integer NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  actor text NOT NULL,
  action text NOT NULL,
  target text,
  data jsonb
);
CREATE INDEX core_audit_log_at_idx ON core_audit_log (game_id, at DESC);
`,
  },
  {
    id: '0002_assets',
    sql: `
-- Uploaded files by content hash (design 2.26.4): images, sounds and atlases that content
-- names. Served at /assets/<hash>.<ext> and never changed, so clients cache them for good.
CREATE TABLE core_assets (
  game_id integer NOT NULL,
  hash text NOT NULL,
  mime text NOT NULL,
  size integer NOT NULL,
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, hash)
);
`,
  },
  {
    id: '0003_settings_screen',
    sql: `
-- The settings screen (B4.2c): a revision on each settings row, so two people saving the
-- same settings do not overwrite each other.
ALTER TABLE core_module_settings ADD COLUMN revision integer NOT NULL DEFAULT 0;

-- Secrets entered in the settings screen, encrypted with the server's key (AES-256-GCM):
-- the ciphertext ends with the tag; key_id names the key without giving it away. Who
-- changed one is in the audit log.
CREATE TABLE core_secrets (
  game_id integer NOT NULL,
  module_id text NOT NULL,
  path text NOT NULL,
  ciphertext bytea NOT NULL,
  nonce bytea NOT NULL,
  key_id text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, module_id, path)
);
`,
  },
  {
    id: DEPLOY_MIGRATION,
    sql: `
-- A deployed server's wipes (B9.0b): RESET_DATABASE set to a new word empties the database
-- once; the word is kept here, so later starts leave the game alone. The wipe writes it in
-- the same transaction (deploy.ts runs this migration's SQL itself), hence IF NOT EXISTS.
CREATE TABLE IF NOT EXISTS core_resets (
  word text PRIMARY KEY,
  reset_at timestamptz NOT NULL DEFAULT now()
);

-- A new game's seed under way (B9.0b, Server.seedIfEmpty): the drafts that were there
-- before it. A seed killed part way leaves this row, so the next start takes back what it
-- wrote instead of publishing half a world.
CREATE TABLE IF NOT EXISTS core_seeding (
  game_id integer PRIMARY KEY,
  drafts jsonb NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now()
);
`,
  },
  {
    id: '0005_asset_labels',
    sql: `
-- E15: a name and tags a module gives a file it puts in the store (art a seed brings in),
-- so the editor's asset library can list it beside the uploads.
ALTER TABLE core_assets ADD COLUMN name text;
ALTER TABLE core_assets ADD COLUMN tags jsonb NOT NULL DEFAULT '[]';
`,
  },
  {
    id: '0006_hub_admin',
    sql: `
-- The hub's admin backend (H7g2): the website's own team with roles (not a game's roles), the
-- invitations to it, which vault groups the owner opened to which role, and what the keys
-- vault knows about each secret beside its ciphertext (core_secrets, module 'hub'): the last
-- four characters, who changed it and when. A value is never here.
CREATE TABLE core_hub_team (
  game_id integer NOT NULL,
  account_id text NOT NULL,
  role text NOT NULL,
  added_by text NOT NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, account_id)
);

-- An invitation to an existing account (account_id set) or a one-time link (token_hash set; only
-- the hash is kept, the link is shown once). Single use; the link expires.
CREATE TABLE core_hub_invites (
  id bigserial PRIMARY KEY,
  game_id integer NOT NULL,
  account_id text,
  token_hash text,
  role text NOT NULL,
  invited_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  used_by text
);
CREATE UNIQUE INDEX core_hub_invites_token_idx ON core_hub_invites (token_hash) WHERE token_hash IS NOT NULL;

CREATE TABLE core_hub_vault_access (
  game_id integer NOT NULL,
  group_id text NOT NULL,
  role text NOT NULL,
  allowed boolean NOT NULL,
  changed_by text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, group_id, role)
);

CREATE TABLE core_hub_vault_meta (
  game_id integer NOT NULL,
  path text NOT NULL,
  last4 text,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, path)
);
`,
  },
  {
    id: '0007_hub_licences',
    sql: `
-- The hub's licences and games (K2). Only the hub's own database uses them; a game's database
-- has them empty. An account holds at most one free licence and never a free and a paid one
-- together: the store checks that under a lock; the unique index backs the first rule.
CREATE TABLE core_hub_licences (
  id bigserial PRIMARY KEY,
  account_id bigint NOT NULL,
  kind text NOT NULL CHECK (kind IN ('free', 'paid')),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'lapsed', 'ended')),
  game_id bigint,
  granted_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  changed_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);
CREATE INDEX core_hub_licences_account_idx ON core_hub_licences (account_id);
CREATE UNIQUE INDEX core_hub_licences_one_free_idx ON core_hub_licences (account_id)
  WHERE kind = 'free' AND state <> 'ended';

CREATE TABLE core_hub_games (
  id bigserial PRIMARY KEY,
  slug text NOT NULL,
  name text NOT NULL,
  owner_account_id bigint NOT NULL,
  licence_id bigint NOT NULL REFERENCES core_hub_licences(id),
  install_id text NOT NULL,
  port integer,
  state text NOT NULL DEFAULT 'creating' CHECK (state IN ('creating', 'active', 'suspended', 'ended', 'failed')),
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX core_hub_games_slug_idx ON core_hub_games (lower(slug));
CREATE UNIQUE INDEX core_hub_games_licence_idx ON core_hub_games (licence_id);
CREATE UNIQUE INDEX core_hub_games_install_idx ON core_hub_games (install_id);

-- What staff were told (the capacity alert and the machine being full): one open row per key.
CREATE TABLE core_hub_alerts (
  id bigserial PRIMARY KEY,
  key text NOT NULL,
  data jsonb NOT NULL,
  raised_at timestamptz NOT NULL DEFAULT now(),
  cleared_at timestamptz
);
CREATE UNIQUE INDEX core_hub_alerts_open_idx ON core_hub_alerts (key) WHERE cleared_at IS NULL;
`,
  },
  {
    id: '0008_hub_slug_free_on_end',
    sql: `
-- K2 review: an address is held by a game that lives, not by one that ended with its licence.
DROP INDEX core_hub_games_slug_idx;
CREATE UNIQUE INDEX core_hub_games_slug_idx ON core_hub_games (lower(slug)) WHERE state <> 'ended';
`,
  },
  {
    id: '0009_hub_claim',
    sql: `
-- K4: the one-time link that makes the first account the hub's owner (only a hash is kept).
CREATE TABLE core_hub_claims (
  id bigserial PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  used_by bigint
);
`,
  },
  {
    id: '0010_hub_stopped_by_creator',
    sql: `
-- K5: a game its creator stopped stays stopped when the machine restarts or updates.
ALTER TABLE core_hub_games ADD COLUMN stopped_by_creator boolean NOT NULL DEFAULT false;
`,
  },
  {
    id: '0011_hub_our_game',
    sql: `
-- "Our own game" on the hub's front page (owner, 13 November: the test game is a New game like any
-- creator's): at most one game, one of the hub owner's, chosen by the owner or an admin in Admin.
ALTER TABLE core_hub_games ADD COLUMN our_game boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX core_hub_games_our_game_idx ON core_hub_games (our_game) WHERE our_game;
`,
  },
  {
    id: '0012_drop_hub',
    sql: `
-- Our own game only (owner, 14 November: "1 game- just mine. No one else"): the hub's team, keys
-- vault, licences, hosted games and claim links go with its code. Nothing writes them any more, so
-- they are dropped rather than kept holding accounts nobody purges.
DROP TABLE IF EXISTS core_hub_claims, core_hub_alerts, core_hub_games, core_hub_licences,
  core_hub_vault_meta, core_hub_vault_access, core_hub_invites, core_hub_team CASCADE;
`,
  },
  {
    id: '0013_site_creator_applications',
    sql: `
-- "Apply to be a creator" on the website's creators page (owner, 17 November): one application per
-- account, read by the owner in the Admin panel. Purged with the account (account.purged).
CREATE TABLE site_creator_applications (
  account_id integer PRIMARY KEY,
  name text NOT NULL,
  about text NOT NULL,
  links text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
`,
  },
];
