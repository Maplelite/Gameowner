import type { Migration } from '@mmorpg/sdk';

export const TABLES = ['wanted_bounties'];

export const migrations: Migration[] = [
  {
    id: '0001_wanted',
    sql: `
-- B8.2c: one bounty. The gold left the poster when posted; it goes by mail to whoever defeats the
-- target (\`collected\`), or back to the poster after \`ends_at\` (\`returned\`), less the gold tax.
CREATE TABLE wanted_bounties (
  id bigserial PRIMARY KEY,
  character_id bigint NOT NULL,
  target_id bigint NOT NULL,
  gold bigint NOT NULL,
  status text NOT NULL DEFAULT 'active',
  collector_id bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz NOT NULL,
  closed_at timestamptz
);
CREATE INDEX wanted_bounties_target ON wanted_bounties (target_id) WHERE status = 'active';
CREATE INDEX wanted_bounties_ends ON wanted_bounties (ends_at) WHERE status = 'active';
`,
  },
];
