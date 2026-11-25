import type { Migration } from '@mmorpg/sdk';

export const TABLES = ['parties_defs', 'parties_members', 'parties_log', 'parties_notes'];

export const migrations: Migration[] = [
  {
    id: '0001_parties',
    sql: `
-- Design 2.14.4: a party is a persistent record. Every membership change is one
-- transaction, written at once (never by write-behind).
CREATE TABLE parties_defs (
  id bigserial PRIMARY KEY,
  leader_character_id bigint NOT NULL,
  name text NOT NULL DEFAULT '',
  loot_rule text NOT NULL DEFAULT 'shared',
  created_at timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz NOT NULL DEFAULT now()
);

-- A character is in one party at most: the database holds that rule.
CREATE TABLE parties_members (
  party_id bigint NOT NULL REFERENCES parties_defs (id) ON DELETE CASCADE,
  character_id bigint PRIMARY KEY,
  role text NOT NULL DEFAULT 'member',
  joined_at timestamptz NOT NULL DEFAULT now(),
  -- Since when the member has been out of the world; null while it is in.
  offline_since timestamptz
);
CREATE INDEX parties_members_party_idx ON parties_members (party_id);

-- Creation, joins, leaves, kicks and lead changes.
CREATE TABLE parties_log (
  id bigserial PRIMARY KEY,
  party_id bigint NOT NULL,
  kind text NOT NULL,
  character_id bigint NOT NULL,
  other_id bigint,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX parties_log_party_idx ON parties_log (party_id);
`,
  },
  {
    id: '0002_parties_notes',
    sql: `
-- Design 2.14.4: a member the offline rules took out hears so on its next login.
CREATE TABLE parties_notes (
  character_id bigint PRIMARY KEY,
  message_key text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
`,
  },
];
