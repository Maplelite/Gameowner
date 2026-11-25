import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = [
  'inventory_tab_defs',
  'inventory_slot_defs',
  'inventory_bags',
  'inventory_items',
  'inventory_item_stats',
  'inventory_storage',
  'inventory_requests',
  'inventory_ledger',
  'inventory_level_gifts',
  'inventory_tokens',
  'inventory_token_ledger',
];

export const migrations: Migration[] = [
  {
    id: '0001_inventory',
    sql: `
-- Design 2.20. Tabs and equipment slots are content; everything else is player data.
${contentTableSql(
  'inventory_tab_defs',
  `key text NOT NULL, name text NOT NULL, sort_order integer NOT NULL,
   start_slots integer NOT NULL, expand_step integer NOT NULL, max_slots integer NOT NULL,
   kinds jsonb NOT NULL`,
  'key',
)}
${contentTableSql(
  'inventory_slot_defs',
  `key text NOT NULL, name text NOT NULL, sort_order integer NOT NULL, kind text NOT NULL,
   accepts jsonb NOT NULL, blocks jsonb NOT NULL`,
  'key',
)}

-- One row per character: the row every operation locks first (character id, then slot),
-- and the slots each tab gained from expansion items.
CREATE TABLE inventory_bags (
  character_id bigint PRIMARY KEY,
  extra jsonb NOT NULL DEFAULT '{}'
);

-- Item instances (design 2.20.2): a unique item is one row, a stack is one row with its
-- quantity. In a bag tab, worn in an equipment slot (tab is the slot), or in storage (the
-- character's, or the account's when storage is shared).
CREATE TABLE inventory_items (
  instance_id bigserial PRIMARY KEY,
  character_id bigint,
  account_id bigint,
  place text NOT NULL CHECK (place IN ('bag', 'worn', 'storage')),
  tab text NOT NULL,
  slot integer NOT NULL,
  item_id integer NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  grade text NOT NULL DEFAULT '',
  bound boolean NOT NULL DEFAULT false,
  -- Scroll slots left and scrolls applied (gear-upgrade-system; the rules are B6.5).
  upgrade_slots integer,
  upgrades integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((character_id IS NULL) <> (account_id IS NULL))
);
CREATE UNIQUE INDEX inventory_items_character_slot
  ON inventory_items (character_id, place, tab, slot) WHERE character_id IS NOT NULL;
CREATE UNIQUE INDEX inventory_items_account_slot
  ON inventory_items (account_id, place, tab, slot) WHERE account_id IS NOT NULL;
CREATE INDEX inventory_items_account ON inventory_items (account_id) WHERE account_id IS NOT NULL;

-- Each stat an item rolled once when it was made (design 12, stat variance), kept for good.
CREATE TABLE inventory_item_stats (
  instance_id bigint NOT NULL REFERENCES inventory_items (instance_id) ON DELETE CASCADE,
  stat text NOT NULL,
  value double precision NOT NULL,
  PRIMARY KEY (instance_id, stat)
);

-- Storage (design 2.20.1): its gold and the slots it gained, per account when storage is
-- shared (owner, storage-sharing) or per character.
CREATE TABLE inventory_storage (
  id bigserial PRIMARY KEY,
  character_id bigint,
  account_id bigint,
  extra_slots integer NOT NULL DEFAULT 0,
  gold bigint NOT NULL DEFAULT 0 CHECK (gold >= 0),
  CHECK ((character_id IS NULL) <> (account_id IS NULL))
);
CREATE UNIQUE INDEX inventory_storage_character
  ON inventory_storage (character_id) WHERE character_id IS NOT NULL;
CREATE UNIQUE INDEX inventory_storage_account
  ON inventory_storage (account_id) WHERE account_id IS NOT NULL;

-- Request ids already applied (design 2.20.2): a repeated one applies once. Written in the
-- same transaction as the change; old ones are cleared after a day.
CREATE TABLE inventory_requests (
  character_id bigint NOT NULL,
  request text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (character_id, request)
);
CREATE INDEX inventory_requests_at ON inventory_requests (at);

-- The item ledger (design 2.20.3): every change of owner or amount. Owners are
-- 'character:<id>', 'storage:account:<id>', 'storage:character:<id>', 'ground', 'made'
-- (dropped, crafted, given), 'gone' (used up) or another module's name.
CREATE TABLE inventory_ledger (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  tx uuid NOT NULL,
  instance_id bigint,
  item_id integer NOT NULL,
  quantity integer NOT NULL,
  from_owner text NOT NULL,
  to_owner text NOT NULL,
  reason text NOT NULL
);
CREATE INDEX inventory_ledger_instance ON inventory_ledger (instance_id)
  WHERE instance_id IS NOT NULL;
CREATE INDEX inventory_ledger_tx ON inventory_ledger (tx);
CREATE INDEX inventory_ledger_from ON inventory_ledger (from_owner);
CREATE INDEX inventory_ledger_to ON inventory_ledger (to_owner);
`,
  },
  {
    id: '0002_level_gifts',
    sql: `
-- Gift boxes at milestone levels (B6.3, owner level-up-rewards): one row per character and
-- level once the level is reached; given once its items are in the bag (a full bag waits).
CREATE TABLE inventory_level_gifts (
  character_id bigint NOT NULL,
  level integer NOT NULL,
  given boolean NOT NULL DEFAULT false,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (character_id, level)
);
CREATE INDEX inventory_level_gifts_waiting ON inventory_level_gifts (character_id)
  WHERE NOT given;
`,
  },
  {
    id: '0003_item_services',
    sql: `
-- B6.3b: when an item goes, and whether its binding is to the account.
ALTER TABLE inventory_items ADD COLUMN bound_account boolean NOT NULL DEFAULT false,
  ADD COLUMN expires_at timestamptz;
CREATE INDEX inventory_items_expiry ON inventory_items (expires_at)
  WHERE expires_at IS NOT NULL;

-- Tokens (items.token rows): a balance per character, and every change with what the cap
-- refused.
CREATE TABLE inventory_tokens (
  character_id bigint NOT NULL,
  token text NOT NULL,
  amount bigint NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (character_id, token)
);
CREATE TABLE inventory_token_ledger (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  character_id bigint NOT NULL,
  token text NOT NULL,
  change bigint NOT NULL,
  balance bigint NOT NULL,
  lost bigint NOT NULL DEFAULT 0,
  reason text NOT NULL,
  tx text
);
CREATE INDEX inventory_token_ledger_character ON inventory_token_ledger (character_id, id);
`,
  },
  {
    id: '0004_items_by_definition',
    sql: `
-- E22a: the editor counts the copies players hold of an item.
CREATE INDEX inventory_items_item ON inventory_items (item_id);
`,
  },
];
