import type { Migration } from '@mmorpg/sdk';

export const TABLES = ['security_flags', 'security_logins'];

export const migrations: Migration[] = [
  {
    id: '0001_security',
    sql: `
-- Flags for staff to review (B3.1b): suspicions, never punishments. One open flag per kind
-- and subject (an account, or an address for anonymous connections) counts repeats, so a
-- flood cannot fill the table. The admin console (B8.9) reviews them.
CREATE TABLE security_flags (
  id bigserial PRIMARY KEY,
  game_id integer NOT NULL DEFAULT 1,
  kind text NOT NULL,
  subject text NOT NULL,
  account_id bigint,
  character_id bigint,
  address text,
  device_id text,
  count integer NOT NULL DEFAULT 1,
  detail jsonb NOT NULL DEFAULT '{}',
  first_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'dismissed')),
  reviewed_by text,
  reviewed_at timestamptz,
  note text
);
CREATE UNIQUE INDEX security_flags_open_idx ON security_flags (game_id, kind, subject)
  WHERE status = 'open';
CREATE INDEX security_flags_account_idx ON security_flags (game_id, account_id);
CREATE INDEX security_flags_last_idx ON security_flags (game_id, last_at DESC);

-- Which accounts connected from each device and network address, for the shared-login
-- list (owner, 30 October: listed for GMs, never punished automatically).
CREATE TABLE security_logins (
  game_id integer NOT NULL DEFAULT 1,
  kind text NOT NULL CHECK (kind IN ('device', 'network')),
  value text NOT NULL,
  account_id bigint NOT NULL,
  count integer NOT NULL DEFAULT 1,
  first_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, kind, value, account_id)
);
CREATE INDEX security_logins_account_idx ON security_logins (game_id, account_id);
`,
  },
];
