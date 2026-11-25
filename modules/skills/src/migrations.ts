import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = [
  'skills_defs',
  'character_skill_points',
  'character_skills',
  'character_hotbar',
  'character_skill_spent',
  'character_skill_master_log',
];

export const migrations: Migration[] = [
  {
    id: '0001_skills',
    sql: `
-- Design 9.2 and 5.2.4: skills are content; points per job tier and learned levels are
-- the character's, owned by skills.
${contentTableSql(
  'skills_defs',
  `id integer NOT NULL, name text NOT NULL, description text NOT NULL, icon text NOT NULL,
   job integer NOT NULL, category text NOT NULL, tags jsonb NOT NULL, max_level integer NOT NULL,
   master_level integer NOT NULL, sp_per_level integer NOT NULL, required_level integer NOT NULL,
   prerequisites jsonb NOT NULL, book boolean NOT NULL, levels jsonb NOT NULL`,
  'id',
)}
CREATE TABLE character_skill_points (
  character_id bigint NOT NULL,
  tier integer NOT NULL,
  points integer NOT NULL CHECK (points >= 0),
  PRIMARY KEY (character_id, tier)
);
CREATE TABLE character_skills (
  character_id bigint NOT NULL,
  skill_id integer NOT NULL,
  level integer NOT NULL,
  PRIMARY KEY (character_id, skill_id)
);
`,
  },
  {
    id: '0002_cast',
    sql: `
-- B5.4b, design 9.2: cast, cost, timing, targeting, damage, spawn, effect and toggle data.
-- Nullable: schema version 1 rows have none, and the content type's migration fills them.
ALTER TABLE skills_defs
  ADD COLUMN casting jsonb,
  ADD COLUMN cost jsonb,
  ADD COLUMN timing jsonb,
  ADD COLUMN targeting jsonb,
  ADD COLUMN damage jsonb,
  ADD COLUMN spawn jsonb,
  ADD COLUMN effects jsonb,
  ADD COLUMN toggle jsonb;
-- Design 9.10: the hotbar, a skill or an item in each slot.
CREATE TABLE character_hotbar (
  character_id bigint NOT NULL,
  slot integer NOT NULL CHECK (slot >= 0),
  kind text NOT NULL CHECK (kind IN ('skill', 'item')),
  ref integer NOT NULL,
  PRIMARY KEY (character_id, slot)
);
`,
  },
  {
    id: '0003_presentation',
    sql: `
-- Design 9.2: what clients play (effect sprites, sounds, shake, hit-stop, damage style).
ALTER TABLE skills_defs ADD COLUMN presentation jsonb;
`,
  },
  {
    id: '0004_spent',
    sql: `
-- B3.3b: the levels each skill bought with points, and the points paid, by the tier that
-- paid them, so an SP reset gives back exactly that to the same tier. Levels from a book
-- cost nothing and are not here: book_levels counts them, and points may fill the normal
-- maximum plus those. A reset lowers character_skills.level and never deletes the row, so
-- what B5.4d keeps per skill (the cap a mastery book raised) stays. Levels learned before
-- this have no ledger: a reset keeps them, and they open no master levels.
ALTER TABLE character_skills ADD COLUMN book_levels integer NOT NULL DEFAULT 0
  CHECK (book_levels >= 0);
CREATE TABLE character_skill_spent (
  character_id bigint NOT NULL,
  skill_id integer NOT NULL,
  tier integer NOT NULL,
  levels integer NOT NULL CHECK (levels >= 0),
  points integer NOT NULL CHECK (points >= 0),
  PRIMARY KEY (character_id, skill_id, tier)
);
`,
  },
  {
    id: '0005_master_levels',
    sql: `
-- B5.4d, Review D33: master levels the classic MapleStory way. skills_defs.master_level is
-- now the starting cap, and NULL means no cap below max_level; schema version 3 rows are
-- read through the content type's migration and never rewritten.
ALTER TABLE skills_defs ALTER COLUMN master_level DROP NOT NULL;
-- Each character's cap per skill, once a mastery book or a quest raised it (or an SP reset
-- kept the level held as the cap). NULL: the content's starting cap, plus book_levels from
-- before B5.4d, so rows from then keep what points could fill. An SP reset never lowers it
-- (books are not refunded).
ALTER TABLE character_skills ADD COLUMN master_level integer CHECK (master_level >= 0);
-- Every roll to raise a master level, raised or not (a refused try is not a roll).
CREATE TABLE character_skill_master_log (
  id bigserial PRIMARY KEY,
  character_id bigint NOT NULL,
  skill_id integer NOT NULL,
  level integer NOT NULL,
  from_master integer NOT NULL,
  to_master integer NOT NULL,
  success_percent double precision NOT NULL,
  required_level integer NOT NULL,
  roll double precision NOT NULL,
  raised boolean NOT NULL,
  source text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX character_skill_master_log_character_idx
  ON character_skill_master_log (character_id, created_at);
`,
  },
  {
    id: '0006_kinds',
    sql: `
-- B5.4c, design 9.1 and 9.4: skill kinds (passive modifiers, triggers, dashes and teleports,
-- chains, charged and channelled skills, transformations). Nullable: schema version 4 rows
-- have none, and the content type's migration fills them.
ALTER TABLE skills_defs
  ADD COLUMN passive jsonb,
  ADD COLUMN trigger jsonb,
  ADD COLUMN movement jsonb,
  ADD COLUMN chain jsonb,
  ADD COLUMN charge jsonb,
  ADD COLUMN channel jsonb,
  ADD COLUMN transform jsonb;
`,
  },
  {
    id: '0007_class_kit',
    sql: `
-- B5.11, design 9.1: a chain of forms (the next skill and its window). The tip ring, charge
-- stages, weapon animations and bar costs live inside the groups that already exist.
-- Nullable: schema version 5 rows have none, and the content type's migration fills it.
ALTER TABLE skills_defs ADD COLUMN follow jsonb;
`,
  },
  {
    id: '0008_healer_kit',
    sql: `
-- B5.13: Heal power and Tick power stats, and the revive share. Nullable: schema version 6
-- rows have none, and the content type's migration fills them.
ALTER TABLE skills_defs ADD COLUMN power jsonb, ADD COLUMN revive jsonb;
`,
  },
  {
    id: '0009_lend_only',
    sql: `
-- B5.4e: a skill only a trial lends. Nullable: schema version 7 rows have none, and the
-- content type's migration fills it.
ALTER TABLE skills_defs ADD COLUMN lend_only boolean;
`,
  },
  {
    id: '0010_learned',
    sql: `
-- B5.4f: a skill learned from the start. Nullable: schema version 8 rows have none, and the
-- content type's migration fills it.
ALTER TABLE skills_defs ADD COLUMN learned boolean;
`,
  },
];
