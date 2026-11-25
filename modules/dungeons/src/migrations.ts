import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = ['dungeons_defs', 'dungeons_runs', 'dungeons_entries', 'dungeons_rewards'];

export const migrations: Migration[] = [
  {
    id: '0001_dungeons',
    sql: `
-- Design 2.23: a dungeon is content. The reward chest, the entry limit and the condition are
-- columns of the row.
${contentTableSql(
  'dungeons_defs',
  `id integer NOT NULL, name text NOT NULL, map integer NOT NULL, min_level integer NOT NULL,
   max_level integer NOT NULL, party_required boolean NOT NULL, min_party integer NOT NULL,
   max_party integer NOT NULL, entry_if jsonb, time_limit_s integer NOT NULL,
   entry_limit jsonb NOT NULL, grace_s integer NOT NULL, linger_s integer NOT NULL,
   boss integer NOT NULL, exit_map integer NOT NULL, exit_x double precision NOT NULL,
   exit_y double precision NOT NULL, rewards jsonb NOT NULL`,
  'id',
)}
-- One row per run (a copy of a dungeon map made for a party or one player). The copy itself
-- lives in memory; a run still open when the server stopped is closed as lost at the next start.
CREATE TABLE dungeons_runs (
  id bigserial PRIMARY KEY,
  dungeon_id integer NOT NULL,
  group_key text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  outcome text
);

-- One row per character in a run: the entry limits count these. \`cleared\` is set for the
-- members of a run that was cleared.
CREATE TABLE dungeons_entries (
  run_id bigint NOT NULL REFERENCES dungeons_runs (id) ON DELETE CASCADE,
  character_id bigint NOT NULL,
  dungeon_id integer NOT NULL,
  entered_at timestamptz NOT NULL DEFAULT now(),
  cleared boolean NOT NULL DEFAULT false,
  PRIMARY KEY (run_id, character_id)
);
CREATE INDEX dungeons_entries_character_idx ON dungeons_entries (character_id, dungeon_id, entered_at);

-- The chest: one row per character and run, written in the same transaction as the reward, so
-- a clear that is seen twice (a boss and an event, two processes) pays once.
CREATE TABLE dungeons_rewards (
  run_id bigint NOT NULL REFERENCES dungeons_runs (id) ON DELETE CASCADE,
  character_id bigint NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, character_id)
);
`,
  },
];
