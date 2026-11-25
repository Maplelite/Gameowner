import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = [
  'season_pass_seasons',
  'season_pass_rewards',
  'season_pass_quests',
  'season_pass_progress',
  'season_pass_claims',
];

export const migrations: Migration[] = [
  {
    id: '0001_season_pass',
    sql: `
-- Owner, 18 November: the free seasonal pass. Content, then each character's progress.
${contentTableSql(
  'season_pass_seasons',
  `id integer NOT NULL, name text NOT NULL, starts text NOT NULL, days integer NOT NULL,
  levels integer NOT NULL, level_exp integer NOT NULL, points integer NOT NULL`,
  'id',
)}
${contentTableSql(
  'season_pass_rewards',
  `id integer NOT NULL, season integer NOT NULL, item integer NOT NULL, quantity integer NOT NULL,
  cost integer NOT NULL, times integer NOT NULL`,
  'id',
)}
${contentTableSql(
  'season_pass_quests',
  'quest integer NOT NULL, season integer NOT NULL, exp integer NOT NULL',
  'quest',
)}
CREATE TABLE season_pass_progress (
  character_id integer NOT NULL,
  season_id integer NOT NULL,
  exp integer NOT NULL DEFAULT 0,
  spent integer NOT NULL DEFAULT 0,
  -- Pass EXP from play (monsters, crafting) today, capped each UTC day.
  play_day date,
  play_exp integer NOT NULL DEFAULT 0,
  PRIMARY KEY (character_id, season_id)
);
CREATE TABLE season_pass_claims (
  character_id integer NOT NULL,
  season_id integer NOT NULL,
  reward_id integer NOT NULL,
  count integer NOT NULL DEFAULT 0,
  PRIMARY KEY (character_id, season_id, reward_id)
);
`,
  },
  {
    id: '0002_reward_bound',
    sql: `
-- Owner, 20 November: what a player earns is bound to the character ("earned items can not" be
-- sold or traded); a reward row can say otherwise.
ALTER TABLE season_pass_rewards ADD COLUMN bound boolean NOT NULL DEFAULT true;
`,
  },
];
