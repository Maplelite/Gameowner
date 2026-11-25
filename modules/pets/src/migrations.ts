import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = ['pets_owned', 'pets_species', 'pets_eggs'];

export const migrations: Migration[] = [
  {
    id: '0001_pets',
    sql: `
-- B7.9 (owner, 9 November): pet species and eggs are content; owned pets are per character.
${contentTableSql(
  'pets_species',
  `id integer NOT NULL, name text NOT NULL, description text NOT NULL, summon integer NOT NULL,
   icon text NOT NULL, stats jsonb NOT NULL, skills jsonb NOT NULL`,
  'id',
)}
${contentTableSql('pets_eggs', `item integer NOT NULL, hatches jsonb NOT NULL`, 'item')}
CREATE TABLE pets_owned (
  id serial PRIMARY KEY,
  character_id integer NOT NULL,
  species integer NOT NULL,
  rarity text NOT NULL,
  name text NOT NULL DEFAULT '',
  -- The species' skill indexes this pet has.
  skills jsonb NOT NULL DEFAULT '[]'::jsonb,
  slots_used integer NOT NULL DEFAULT 0,
  free_slots integer NOT NULL DEFAULT 0,
  -- What its upgrades added, by stat: { "str": 2 }.
  bonus jsonb NOT NULL DEFAULT '{}'::jsonb,
  summoned boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pets_owned_character ON pets_owned (character_id);
`,
  },
];
