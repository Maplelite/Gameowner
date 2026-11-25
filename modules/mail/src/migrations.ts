import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = [
  'mail_templates',
  'mail_messages',
  'mail_attachments',
  'mail_log',
  'mail_requests',
];

export const migrations: Migration[] = [
  {
    id: '0001_mail',
    sql: `
-- Design 2.22: templates for system mail are content.
${contentTableSql(
  'mail_templates',
  `key text NOT NULL, sender text NOT NULL, subject text NOT NULL, body text NOT NULL,
   gold integer NOT NULL, items jsonb NOT NULL, expire_days integer NOT NULL,
   on_expire text NOT NULL`,
  'key',
)}

-- One mail in one mailbox. \`character_id\` is the one who holds it. \`sender_id\` is the
-- player who sent it (null for system mail, and after that player is purged). Text of system
-- mail is a string key when \`localized\`. \`claimed_at\` is the one-time flag that makes a
-- claim apply once. \`queued\` mail waits for room in a full mailbox and is not shown.
CREATE TABLE mail_messages (
  id bigserial PRIMARY KEY,
  character_id bigint NOT NULL,
  kind text NOT NULL,
  sender_id bigint,
  sender text NOT NULL DEFAULT '',
  localized boolean NOT NULL DEFAULT false,
  subject text NOT NULL,
  body text NOT NULL DEFAULT '',
  params jsonb NOT NULL DEFAULT '{}',
  gold bigint NOT NULL DEFAULT 0,
  return_to bigint,
  returned boolean NOT NULL DEFAULT false,
  queued boolean NOT NULL DEFAULT false,
  notified boolean NOT NULL DEFAULT false,
  lifetime_days integer NOT NULL DEFAULT 30,
  request text,
  source text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  read_at timestamptz,
  claimed_at timestamptz
);
CREATE INDEX mail_messages_box ON mail_messages (character_id, id);
CREATE UNIQUE INDEX mail_messages_request ON mail_messages (character_id, request)
  WHERE request IS NOT NULL;
CREATE INDEX mail_messages_expiry ON mail_messages (expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX mail_messages_unannounced ON mail_messages (id) WHERE NOT notified AND NOT queued;
CREATE INDEX mail_messages_queued ON mail_messages (character_id, id) WHERE queued;

-- The items of a mail: each one a stack as inventory gave it (\`instanceId\`, rolled stats),
-- or just an item and a quantity, rolled when it is taken.
CREATE TABLE mail_attachments (
  id bigserial PRIMARY KEY,
  message_id bigint NOT NULL REFERENCES mail_messages (id) ON DELETE CASCADE,
  position integer NOT NULL,
  stack jsonb NOT NULL
);
CREATE INDEX mail_attachments_message ON mail_attachments (message_id, position);

-- What happened to a mail, for support: no text, only gold and items.
CREATE TABLE mail_log (
  id bigserial PRIMARY KEY,
  message_id bigint NOT NULL,
  character_id bigint NOT NULL,
  sender_id bigint,
  event text NOT NULL,
  gold bigint NOT NULL DEFAULT 0,
  items jsonb NOT NULL DEFAULT '[]',
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mail_log_character ON mail_log (character_id, id);

-- Request ids: the same id from the same character applies once.
CREATE TABLE mail_requests (
  character_id bigint NOT NULL,
  request text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (character_id, request)
);
`,
  },
  {
    id: '0002_attachment_expiry',
    sql: `
-- B6.3b: the expiry sweep finds attachments whose item has run out without reading them all.
CREATE INDEX mail_attachments_expiry ON mail_attachments (((stack->>'expiresAt')::numeric))
  WHERE (stack->>'expiresAt') IS NOT NULL;
`,
  },
];
