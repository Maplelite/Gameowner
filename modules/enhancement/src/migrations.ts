import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = [
  'enhancement_scroll_defs',
  'enhancement_item_slots',
  'enhancement_support_defs',
  'enhancement_applied',
  'enhancement_log',
];

export const migrations: Migration[] = [
  {
    id: '0001_enhancement',
    sql: `
-- Design 2.17. Scroll families, slot tables and support items are content.
${contentTableSql(
  'enhancement_scroll_defs',
  `key text NOT NULL, family text NOT NULL, item integer NOT NULL, stat text NOT NULL,
   fits jsonb NOT NULL, success double precision NOT NULL, success_step double precision NOT NULL,
   on_fail text NOT NULL, destroy double precision NOT NULL, destroy_step double precision NOT NULL,
   gains jsonb NOT NULL, max_level integer NOT NULL`,
  'key',
)}
${contentTableSql(
  'enhancement_item_slots',
  `key text NOT NULL, name text NOT NULL, equip_types jsonb NOT NULL, by_tier jsonb NOT NULL`,
  'key',
)}
${contentTableSql(
  'enhancement_support_defs',
  `key text NOT NULL, item integer NOT NULL, kind text NOT NULL, amount double precision NOT NULL,
   scrolls jsonb NOT NULL`,
  'key',
)}

-- What scrolls added to one item instance (design 2.17.1): one row per stat, the sum of the
-- gains. The item's own rolled stats stay in inventory; these join them as equip modifiers.
CREATE TABLE enhancement_applied (
  instance_id bigint NOT NULL,
  stat text NOT NULL,
  bonus double precision NOT NULL,
  PRIMARY KEY (instance_id, stat)
);

-- Every attempt (design 2.17.4): who, which item and scroll, the odds it was rolled on, the
-- outcome and the item before and after. One row per attempt, written in its transaction.
-- \`request\` makes a repeated request apply once.
CREATE TABLE enhancement_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  character_id bigint NOT NULL,
  request text NOT NULL,
  instance_id bigint NOT NULL,
  item_id integer NOT NULL,
  scroll_item integer NOT NULL,
  scroll_key text NOT NULL,
  supports jsonb NOT NULL DEFAULT '[]',
  success double precision NOT NULL,
  destroy double precision NOT NULL,
  gain double precision NOT NULL,
  outcome text NOT NULL,
  level_before integer NOT NULL,
  level_after integer NOT NULL,
  slots_before integer NOT NULL,
  slots_after integer NOT NULL,
  bonus_before jsonb NOT NULL DEFAULT '{}',
  bonus_after jsonb NOT NULL DEFAULT '{}',
  UNIQUE (character_id, request)
);
CREATE INDEX enhancement_log_instance ON enhancement_log (instance_id, id);
CREATE INDEX enhancement_log_character ON enhancement_log (character_id, id);
`,
  },
];
