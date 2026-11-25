import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = [
  'items_grades',
  'items_ammo_types',
  'items_defs',
  'items_use_defs',
  'items_sets',
  'items_collections',
  'items_collected',
  'items_account_collected',
  'items_wardrobe',
  'items_wardrobe_worn',
  'items_tokens',
];

export const migrations: Migration[] = [
  {
    id: '0001_items',
    sql: `
-- Design 12, 2.16, 2.20.4. Item instances and their rolled stats are inventory's (B6.2).
${contentTableSql(
  'items_grades',
  `key text NOT NULL, name text NOT NULL, color text NOT NULL, rank integer NOT NULL,
   drop_weight double precision NOT NULL, bonus_lines_min integer NOT NULL,
   bonus_lines_max integer NOT NULL, bonus_percent_min integer NOT NULL,
   bonus_percent_max integer NOT NULL`,
  'key',
)}
${contentTableSql(
  'items_ammo_types',
  `key text NOT NULL, name text NOT NULL, icon text NOT NULL, enabled boolean NOT NULL,
   rechargeable boolean NOT NULL, recharge_gold integer NOT NULL`,
  'key',
)}
${contentTableSql(
  'items_defs',
  `id integer NOT NULL, name text NOT NULL, description text NOT NULL, icon text NOT NULL,
   kind text NOT NULL, tab text NOT NULL, equip_type text NOT NULL, tier integer NOT NULL,
   grade text NOT NULL, level integer NOT NULL, jobs jsonb NOT NULL,
   stat_minimums jsonb NOT NULL, requirement jsonb, stats jsonb NOT NULL,
   weapon_type text NOT NULL, ammo_type text NOT NULL, ammo_attack double precision NOT NULL,
   max_stack integer NOT NULL, bound_on_pickup boolean NOT NULL, bound_on_equip boolean NOT NULL,
   tradable boolean NOT NULL, auctionable boolean NOT NULL, storage text NOT NULL,
   use text NOT NULL, look jsonb NOT NULL`,
  'id',
)}
${contentTableSql(
  'items_use_defs',
  `key text NOT NULL, conditions jsonb, cooldown_group text NOT NULL,
   cooldown_ms integer NOT NULL, consumed boolean NOT NULL, effects jsonb NOT NULL`,
  'key',
)}
${contentTableSql(
  'items_sets',
  `key text NOT NULL, name text NOT NULL, pieces jsonb NOT NULL, bonuses jsonb NOT NULL`,
  'key',
)}
${contentTableSql(
  'items_collections',
  `key text NOT NULL, name text NOT NULL, icon text NOT NULL, sort_order integer NOT NULL,
   items jsonb NOT NULL, bonuses jsonb NOT NULL`,
  'key',
)}

-- The collection list (design 12, 5.2.5): what each character, or each account when the
-- game says so, has handed in. Handed-in items are used up (owner, collection-uses-items).
CREATE TABLE items_collected (
  character_id bigint NOT NULL,
  category text NOT NULL,
  item_id integer NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (character_id, category, item_id)
);
CREATE TABLE items_account_collected (
  account_id bigint NOT NULL,
  category text NOT NULL,
  item_id integer NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, category, item_id)
);

-- The shared wardrobe: costumes handed in, which any character of the account wears as a
-- look, and which ones each character wears now.
CREATE TABLE items_wardrobe (
  account_id bigint NOT NULL,
  item_id integer NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, item_id)
);
CREATE TABLE items_wardrobe_worn (
  character_id bigint NOT NULL,
  item_id integer NOT NULL,
  PRIMARY KEY (character_id, item_id)
);
`,
  },
  {
    id: '0002_item_value',
    sql: `
-- B6.7: what an item is worth, and whether a shop buys it.
ALTER TABLE items_defs ADD COLUMN value integer NOT NULL DEFAULT 0,
  ADD COLUMN sellable text NOT NULL DEFAULT 'auto';
`,
  },
  {
    id: '0003_item_services',
    sql: `
-- B6.3b: expiring, one-of-a-kind and account-bound items.
ALTER TABLE items_defs ADD COLUMN bind_to text NOT NULL DEFAULT 'character',
  ADD COLUMN expires_after_s integer NOT NULL DEFAULT 0,
  ADD COLUMN expires_at text NOT NULL DEFAULT '',
  ADD COLUMN one_of_a_kind boolean NOT NULL DEFAULT false;
-- Tokens: currencies with caps.
${contentTableSql(
  'items_tokens',
  `key text NOT NULL, name text NOT NULL, description text NOT NULL, icon text NOT NULL,
   cap integer NOT NULL, source text NOT NULL, sort_order integer NOT NULL`,
  'key',
)}
`,
  },
  {
    id: '0004_item_ring',
    sql: `
-- B6.13: a label ring frames and colours the wearer's name tag, a chat ring their chat bubbles.
ALTER TABLE items_defs ADD COLUMN ring jsonb NOT NULL DEFAULT '{}'::jsonb;
`,
  },
];
