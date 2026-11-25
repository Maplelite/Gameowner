import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = ['travel_routes', 'travel_trips'];

export const migrations: Migration[] = [
  {
    id: '0001_travel',
    sql: `
-- Owner, 19 November: routes between places, and the trips players are on (a trip outlasts a
-- sign-out: the player is on the deck, and arrives when it is due).
${contentTableSql(
  'travel_routes',
  `id integer NOT NULL, name text NOT NULL, kind text NOT NULL, fee integer NOT NULL,
  min_level integer NOT NULL, deck_map integer, seconds integer NOT NULL, to_map integer NOT NULL,
  to_x real NOT NULL, to_y real NOT NULL`,
  'id',
)}
CREATE TABLE travel_trips (
  character_id integer PRIMARY KEY,
  route integer NOT NULL,
  arrive_at timestamptz NOT NULL
);
`,
  },
];
