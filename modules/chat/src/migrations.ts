import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = ['chat_words', 'chat_mutes', 'chat_whisper_log'];

export const migrations: Migration[] = [
  {
    id: '0001_chat',
    sql: `
-- B7.3: the word filter is content (the editor edits the list).
${contentTableSql('chat_words', `word text NOT NULL, action text NOT NULL, match text NOT NULL`, 'word')}

-- GM mutes (design 2.14.2): one per account, so another character of the account is muted
-- too. A mute that ended stays until the hourly sweep.
CREATE TABLE chat_mutes (
  account_id bigint PRIMARY KEY,
  character_id bigint NOT NULL,
  until timestamptz NOT NULL,
  reason text NOT NULL DEFAULT '',
  muted_by text NOT NULL,
  muted_at timestamptz NOT NULL DEFAULT now()
);

-- Whispers (design 2.14.5), kept for a GM to read a report against (B7.4b), then
-- deleted after the retention limit (design 2.26.7, 30 days by default).
CREATE TABLE chat_whisper_log (
  id bigserial PRIMARY KEY,
  character_id bigint NOT NULL,
  target_id bigint NOT NULL,
  text text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_whisper_log_at_idx ON chat_whisper_log (at);
CREATE INDEX chat_whisper_log_character_idx ON chat_whisper_log (character_id);
CREATE INDEX chat_whisper_log_target_idx ON chat_whisper_log (target_id);
`,
  },
];
