import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = [
  'shops_defs',
  'shops_entries',
  'shops_stock',
  'shops_player',
  'shops_buyback',
  'shops_requests',
];

export const migrations: Migration[] = [
  {
    id: '0001_shops',
    sql: `
-- Design 2.12.3: shops and their entries are content.
${contentTableSql(
  'shops_defs',
  `id integer NOT NULL, name text NOT NULL, conditions jsonb, locked_text text NOT NULL,
   buys boolean NOT NULL, sell_percent integer, buyback_size integer NOT NULL,
   hide_locked boolean NOT NULL`,
  'id',
)}
${contentTableSql(
  'shops_entries',
  `id integer NOT NULL, shop integer NOT NULL, item integer NOT NULL, bundle integer NOT NULL,
   grade text NOT NULL, price integer NOT NULL, currency text NOT NULL,
   currency_item integer NOT NULL, stock_kind text NOT NULL, stock_limit integer NOT NULL,
   restock text NOT NULL, restock_minutes integer NOT NULL, conditions jsonb,
   locked_text text NOT NULL, sort integer NOT NULL`,
  'id',
)}

-- Stock shared by everyone: what is left, and when it refills in full (null: it is full).
CREATE TABLE shops_stock (
  entry_id integer PRIMARY KEY,
  remaining integer NOT NULL,
  refill_at timestamptz
);

-- Stock for each player: what the character bought, until the daily reset.
CREATE TABLE shops_player (
  character_id bigint NOT NULL,
  entry_id integer NOT NULL,
  bought integer NOT NULL,
  reset_at timestamptz NOT NULL,
  PRIMARY KEY (character_id, entry_id)
);

-- What a player sold, kept for buying back until logout or until it expires. The stack is
-- the item as it was (grade, rolled stats, binding), so it comes back whole.
CREATE TABLE shops_buyback (
  id bigserial PRIMARY KEY,
  character_id bigint NOT NULL,
  shop_id integer NOT NULL,
  item_id integer NOT NULL,
  quantity integer NOT NULL,
  price bigint NOT NULL,
  stack jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX shops_buyback_character ON shops_buyback (character_id, id);

-- Request ids: the same id from the same character applies once, so a double click or a
-- resend cannot buy twice.
CREATE TABLE shops_requests (
  character_id bigint NOT NULL,
  request text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (character_id, request)
);
`,
  },
];
