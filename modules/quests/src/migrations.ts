import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = ['quests_defs', 'character_quests'];

export const migrations: Migration[] = [
  {
    id: '0001_quests',
    sql: `
-- Design 2.12.6: the quest rows are content; the lists are jsonb.
${contentTableSql(
  'quests_defs',
  `id integer NOT NULL, name text NOT NULL, summary text NOT NULL, level integer NOT NULL,
   heading text NOT NULL, giver integer, turn_in integer, prerequisites jsonb NOT NULL,
   start_items jsonb NOT NULL, steps jsonb NOT NULL, quest_items jsonb NOT NULL,
   rewards jsonb NOT NULL, repeat text NOT NULL, abandonable boolean NOT NULL,
   party_share boolean NOT NULL`,
  'id',
)}

-- One row per character and quest. \`status\` is active, complete or failed; an active quest
-- whose steps are all done is ready to hand in (\`step\` has reached the last step). The
-- unique key and the guarded UPDATE that completes it make a quest finish once, however
-- many requests race. \`completions\` counts the times it was completed; \`completed_at\` is
-- the last, which the daily and weekly resets compare.
CREATE TABLE character_quests (
  character_id bigint NOT NULL,
  quest_id integer NOT NULL,
  status text NOT NULL,
  step integer NOT NULL DEFAULT 0,
  progress jsonb NOT NULL DEFAULT '[]',
  tracked boolean NOT NULL DEFAULT false,
  completions integer NOT NULL DEFAULT 0,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  PRIMARY KEY (character_id, quest_id)
);
`,
  },
];
