import type { Migration } from '@mmorpg/sdk';

export const TABLES = ['auction_listings', 'auction_sales', 'auction_slots'];

export const migrations: Migration[] = [
  {
    id: '0001_auction',
    sql: `
-- B7.10: one listing. The stack left the seller's bag into escrow here (\`stack\`, as mail keeps
-- its attachments) and goes out by mail: to the buyer, or back to the seller at expiry or cancel.
-- \`status\`: active, sold, expired, cancelled. \`price\` is the buyout for the whole stack.
CREATE TABLE auction_listings (
  id bigserial PRIMARY KEY,
  character_id bigint NOT NULL,
  item_id integer NOT NULL,
  quantity integer NOT NULL,
  stack jsonb NOT NULL,
  price bigint NOT NULL,
  fee bigint NOT NULL,
  status text NOT NULL DEFAULT 'active',
  buyer_id bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz NOT NULL,
  closed_at timestamptz
);
CREATE INDEX auction_listings_active ON auction_listings (item_id, price) WHERE status = 'active';
CREATE INDEX auction_listings_seller ON auction_listings (character_id, status);
CREATE INDEX auction_listings_ends ON auction_listings (ends_at) WHERE status = 'active';

-- The price history: one row a sale, the price of one unit.
CREATE TABLE auction_sales (
  id bigserial PRIMARY KEY,
  item_id integer NOT NULL,
  quantity integer NOT NULL,
  unit_price bigint NOT NULL,
  sold_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auction_sales_item ON auction_sales (item_id, sold_at DESC);

-- Listing places added by expansion items, by character.
CREATE TABLE auction_slots (
  character_id bigint PRIMARY KEY,
  extra integer NOT NULL DEFAULT 0
);
`,
  },
];
