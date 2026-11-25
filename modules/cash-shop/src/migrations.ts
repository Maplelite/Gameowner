import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = [
  'cash_shop_entries',
  'cash_shop_boxes',
  'cash_shop_stylers',
  'cash_shop_wallets',
  'cash_shop_ledger',
  'cash_shop_locker',
  'cash_shop_rolls',
  'cash_shop_codes',
  'cash_shop_code_uses',
  'cash_shop_code_tries',
  'cash_shop_wish',
];

export const migrations: Migration[] = [
  {
    id: '0001_cash_shop',
    sql: `
${contentTableSql(
  'cash_shop_entries',
  `id integer NOT NULL, tab text NOT NULL, item integer NOT NULL, quantity integer NOT NULL,
   items jsonb NOT NULL, name text NOT NULL, price integer NOT NULL, sale_price integer NOT NULL,
   sale_from text NOT NULL, sale_to text NOT NULL, limit_day integer NOT NULL,
   limit_week integer NOT NULL, limit_ever integer NOT NULL, badges jsonb NOT NULL,
   giftable boolean NOT NULL, starts text NOT NULL, ends text NOT NULL, sort integer NOT NULL`,
  'id',
)}
${contentTableSql(
  'cash_shop_boxes',
  `item integer NOT NULL, open_on_buy boolean NOT NULL, prizes jsonb NOT NULL`,
  'item',
)}
${contentTableSql(
  'cash_shop_stylers',
  `item integer NOT NULL, kind text NOT NULL, category text NOT NULL, looks jsonb NOT NULL`,
  'item',
)}

-- B7.11c: one wallet per account. Paid and bonus balances apart; paid can go below zero after a
-- refund, and the shop is locked until it is back. \`monthly_limit\`: the player's own cap.
CREATE TABLE cash_shop_wallets (
  account_id bigint PRIMARY KEY,
  paid bigint NOT NULL DEFAULT 0,
  bonus bigint NOT NULL DEFAULT 0,
  locked boolean NOT NULL DEFAULT false,
  monthly_limit bigint,
  noticed boolean NOT NULL DEFAULT false
);

-- Every change, a new row, never edited. \`ref\` is an order number or a request id: once only.
-- \`entry_id\` and \`quantity\` count purchases against an entry's limits. After an account purge
-- the rows stay, without the account.
CREATE TABLE cash_shop_ledger (
  id bigserial PRIMARY KEY,
  account_id bigint,
  character_id bigint,
  kind text NOT NULL,
  paid bigint NOT NULL DEFAULT 0,
  bonus bigint NOT NULL DEFAULT 0,
  entry_id integer,
  quantity integer NOT NULL DEFAULT 0,
  ref text UNIQUE,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cash_ledger_account ON cash_shop_ledger (account_id, created_at DESC);

-- The cash locker: what the account bought or was gifted, shared by its characters.
CREATE TABLE cash_shop_locker (
  id bigserial PRIMARY KEY,
  account_id bigint NOT NULL,
  stack jsonb NOT NULL,
  source text NOT NULL,
  gift_from text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cash_locker_account ON cash_shop_locker (account_id, id);

-- Every box and styler roll, for the monthly check against the stated odds.
CREATE TABLE cash_shop_rolls (
  id bigserial PRIMARY KEY,
  account_id bigint,
  character_id bigint,
  source integer NOT NULL,
  prize text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Coupon codes (B7.11i): a reward of bonus currency and items, uses in all, once per account.
CREATE TABLE cash_shop_codes (
  code text PRIMARY KEY,
  batch text NOT NULL,
  bonus bigint NOT NULL DEFAULT 0,
  items jsonb NOT NULL DEFAULT '[]',
  uses_left integer NOT NULL,
  ends_at timestamptz
);
CREATE TABLE cash_shop_code_uses (
  code text NOT NULL,
  account_id bigint NOT NULL,
  used_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (code, account_id)
);
CREATE TABLE cash_shop_code_tries (
  account_id bigint NOT NULL,
  tried_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cash_code_tries_account ON cash_shop_code_tries (account_id, tried_at);

CREATE TABLE cash_shop_wish (
  account_id bigint NOT NULL,
  entry_id integer NOT NULL,
  PRIMARY KEY (account_id, entry_id)
);
`,
  },
];
