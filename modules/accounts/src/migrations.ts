import type { Migration } from '@mmorpg/sdk';

export const TABLES = [
  'accounts_accounts',
  'accounts_sessions',
  'accounts_tickets',
  'accounts_tokens',
  'accounts_roles',
  'accounts_login_attempts',
  'accounts_identities',
  'accounts_oauth_states',
  'accounts_oauth_pending',
  'accounts_trusted_devices',
];

export const migrations: Migration[] = [
  {
    id: '0001_accounts',
    sql: `
CREATE TABLE accounts_accounts (
  id bigserial PRIMARY KEY,
  game_id integer NOT NULL DEFAULT 1,
  email text NOT NULL,
  password_hash text NOT NULL,
  email_verified_at timestamptz,
  terms_version text NOT NULL,
  terms_accepted_at timestamptz NOT NULL,
  totp_secret text,
  totp_enabled_at timestamptz,
  locale text NOT NULL DEFAULT 'en',
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE UNIQUE INDEX accounts_accounts_email_idx ON accounts_accounts (game_id, lower(email)) WHERE deleted_at IS NULL;

-- Browser and editor sessions. Only a hash of the token is stored.
CREATE TABLE accounts_sessions (
  id bigserial PRIMARY KEY,
  account_id bigint NOT NULL REFERENCES accounts_accounts(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  mfa boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  ip text,
  user_agent text
);
CREATE INDEX accounts_sessions_account_idx ON accounts_sessions (account_id);

-- Single-use tickets the game client hands to the WebSocket handshake.
CREATE TABLE accounts_tickets (
  token_hash text PRIMARY KEY,
  session_id bigint NOT NULL REFERENCES accounts_sessions(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

-- Email verification and password reset tokens (design 2.26.7): single use, expiring.
CREATE TABLE accounts_tokens (
  token_hash text PRIMARY KEY,
  account_id bigint NOT NULL REFERENCES accounts_accounts(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('verify', 'reset')),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

CREATE TABLE accounts_roles (
  account_id bigint NOT NULL REFERENCES accounts_accounts(id) ON DELETE CASCADE,
  role text NOT NULL,
  PRIMARY KEY (account_id, role)
);

-- Failed logins per key (an email or an IP address) for growing delays.
CREATE TABLE accounts_login_attempts (
  key text PRIMARY KEY,
  failures integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
`,
  },
  {
    id: '0002_second_password',
    sql: `
-- The second password asked at character select (B3.1b, owner 30 October): its hash, when
-- each session passed it, and the device each session signed in from (a hash of a
-- long-lived browser cookie), for one character in play per device.
ALTER TABLE accounts_accounts ADD COLUMN second_password_hash text;
ALTER TABLE accounts_sessions ADD COLUMN second_password_at timestamptz;
ALTER TABLE accounts_sessions ADD COLUMN device_id text;

-- Second-password reset links join the single-use email tokens.
ALTER TABLE accounts_tokens DROP CONSTRAINT accounts_tokens_kind_check;
ALTER TABLE accounts_tokens ADD CONSTRAINT accounts_tokens_kind_check
  CHECK (kind IN ('verify', 'reset', 'second-password'));
`,
  },
  {
    id: '0003_privacy',
    sql: `
-- B3.2b (design 2.26.7): the privacy policy version a player accepted, as the terms'; when
-- the age check at sign-up passed (the birth date itself is never stored); and when the
-- player asked to delete the account. The purge after the recovery window sets deleted_at
-- first (no sign-in from then on), and deletes the row, with its sessions, tickets, tokens
-- and roles, only once every module purged its data, so a purge cut short runs again.
ALTER TABLE accounts_accounts ADD COLUMN privacy_version text;
ALTER TABLE accounts_accounts ADD COLUMN privacy_accepted_at timestamptz;
ALTER TABLE accounts_accounts ADD COLUMN age_checked_at timestamptz;
ALTER TABLE accounts_accounts ADD COLUMN deletion_requested_at timestamptz;
CREATE INDEX accounts_accounts_deletion_idx ON accounts_accounts (deletion_requested_at)
  WHERE deletion_requested_at IS NOT NULL;

-- Deletion links, for the request from the web page (Google Play asks for one).
ALTER TABLE accounts_tokens DROP CONSTRAINT accounts_tokens_kind_check;
ALTER TABLE accounts_tokens ADD CONSTRAINT accounts_tokens_kind_check
  CHECK (kind IN ('verify', 'reset', 'second-password', 'delete'));
`,
  },
  {
    id: '0004_sign_in',
    sql: `
-- B3.1c (owner, 30 October: "Play first, plus Google"): an account may sign in only with
-- Google, Discord or another provider, so it may have no password.
ALTER TABLE accounts_accounts ALTER COLUMN password_hash DROP NOT NULL;

-- Sign-ins with other services linked to an account, one per provider: keyed by the
-- provider's own id for the person, never by the email. They go with the account.
CREATE TABLE accounts_identities (
  game_id integer NOT NULL DEFAULT 1,
  provider text NOT NULL,
  subject text NOT NULL,
  account_id bigint NOT NULL REFERENCES accounts_accounts(id) ON DELETE CASCADE,
  email text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, provider, subject),
  UNIQUE (account_id, provider)
);

-- A sign-in on its way through a provider (single use, ten minutes): hashes of its state,
-- of the browser cookie it started in and of its nonce, and its PKCE verifier; the account
-- when it links a provider. 'native' rows are nonces handed to an app's own sign-in.
CREATE TABLE accounts_oauth_states (
  state_hash text PRIMARY KEY,
  provider text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('sign-in', 'link', 'native')),
  account_id bigint REFERENCES accounts_accounts(id) ON DELETE CASCADE,
  browser_hash text,
  nonce_hash text NOT NULL,
  verifier text,
  expires_at timestamptz NOT NULL
);

-- A provider sign-in waiting for its last step (single use, fifteen minutes): the sign-up
-- questions of a new account (account_id: an unconfirmed account with the provider's
-- confirmed email, which it takes over), or the authenticator code of an account with one.
CREATE TABLE accounts_oauth_pending (
  token_hash text PRIMARY KEY,
  step text NOT NULL CHECK (step IN ('sign-up', 'two-step')),
  provider text NOT NULL,
  subject text NOT NULL,
  email text,
  email_verified boolean NOT NULL DEFAULT false,
  account_id bigint REFERENCES accounts_accounts(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
`,
  },
  {
    id: '0005_sign_in_owner',
    sql: `
-- B3.1c: when the second password was set, so a password reset by the email's owner can
-- remove one set before the email was confirmed (whoever registered the address first
-- may not own it). Older second passwords count as set after it.
ALTER TABLE accounts_accounts ADD COLUMN second_password_set_at timestamptz;

-- When each mailed link was made, so deletion links go out at most every few minutes.
ALTER TABLE accounts_tokens ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();

-- A trip through a provider can also confirm a deletion: an account with no password
-- signs in with a linked provider again instead of typing one.
ALTER TABLE accounts_oauth_states DROP CONSTRAINT accounts_oauth_states_purpose_check;
ALTER TABLE accounts_oauth_states ADD CONSTRAINT accounts_oauth_states_purpose_check
  CHECK (purpose IN ('sign-in', 'link', 'native', 'delete'));
`,
  },
  {
    id: '0006_trusted_devices',
    sql: `
-- B3.1e: browsers a player trusted after entering the authenticator code. A trust is bound to
-- the account and to the device cookie's hash, and needs the random trust token of its own
-- cookie (only its hash is kept), so a copied device id alone is not enough.
CREATE TABLE accounts_trusted_devices (
  id bigserial PRIMARY KEY,
  account_id bigint NOT NULL REFERENCES accounts_accounts(id) ON DELETE CASCADE,
  device_id text NOT NULL,
  token_hash text NOT NULL,
  user_agent text,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  UNIQUE (account_id, device_id)
);

-- A session whose two-step came from a trusted device, not from a code: the editor can ask
-- for the code again for publishing, and chosen staff roles do not count on it.
ALTER TABLE accounts_sessions ADD COLUMN mfa_trusted boolean NOT NULL DEFAULT false;
`,
  },
  {
    id: '0007_kichi_link_step',
    sql: `
-- K6: a Kichi player whose hub email already has a game account links it once with that
-- account's password ('link'); and the hub's word that the player is the game's creator is kept
-- with the pending step, so the role follows the last step too.
ALTER TABLE accounts_oauth_pending DROP CONSTRAINT accounts_oauth_pending_step_check;
ALTER TABLE accounts_oauth_pending ADD CONSTRAINT accounts_oauth_pending_step_check
  CHECK (step IN ('sign-up', 'two-step', 'link'));
ALTER TABLE accounts_oauth_pending ADD COLUMN admin boolean NOT NULL DEFAULT false;
`,
  },
  {
    id: '0008_kichi_account',
    sql: `
-- KACC: one Kichi account. On the hub, each session's shared token (its hash) for every hosted
-- game's address, and the last two-step time step an account used, so a code is good once.
ALTER TABLE accounts_sessions ADD COLUMN sso_hash text;
CREATE UNIQUE INDEX accounts_sessions_sso_idx ON accounts_sessions (sso_hash) WHERE sso_hash IS NOT NULL;
ALTER TABLE accounts_accounts ADD COLUMN totp_last_step bigint;
`,
  },
  {
    id: '0009_kichi_account_codes',
    sql: `
-- KACC: on the hub, the two-step time steps an account used while they could still be good, so a
-- code is good once wherever it is typed (the hub's sign-in, its prompts, a game's step-up); this
-- replaces the last step alone, which refused an older unused code after a newer one.
ALTER TABLE accounts_accounts DROP COLUMN totp_last_step;
ALTER TABLE accounts_accounts ADD COLUMN totp_used_steps bigint[] NOT NULL DEFAULT '{}';
`,
  },
];
