import type { Migration } from '@mmorpg/sdk';

export const TABLES = ['friends_links', 'friends_requests', 'friends_blocks', 'friends_extra'];

export const migrations: Migration[] = [
  {
    id: '0001_friends',
    sql: `
-- Design 2.14.3. A friendship is two rows, one per side, so each side keeps its own group
-- and note. character_id is the owner of the row, other_id the other player.
CREATE TABLE friends_links (
  character_id bigint NOT NULL,
  other_id bigint NOT NULL,
  group_name text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (character_id, other_id)
);
CREATE INDEX friends_links_other_idx ON friends_links (other_id);

-- A request waits until it is answered or expires. character_id asked, other_id was asked.
CREATE TABLE friends_requests (
  character_id bigint NOT NULL,
  other_id bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (character_id, other_id)
);
CREATE INDEX friends_requests_other_idx ON friends_requests (other_id);

-- The block list. character_id blocked other_id.
CREATE TABLE friends_blocks (
  character_id bigint NOT NULL,
  other_id bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (character_id, other_id)
);
CREATE INDEX friends_blocks_other_idx ON friends_blocks (other_id);

-- Places added to a friend list by an expansion.
CREATE TABLE friends_extra (
  character_id bigint PRIMARY KEY,
  extra integer NOT NULL DEFAULT 0
);
`,
  },
];
