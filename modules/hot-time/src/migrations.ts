import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = ['hot_time_slots'];

export const migrations: Migration[] = [
  {
    id: '0001_hot_time',
    sql: `
-- Owner, 18 November: the weekly hot time calendar. Content.
${contentTableSql(
  'hot_time_slots',
  `id integer NOT NULL, day smallint NOT NULL, start smallint NOT NULL,
  minutes smallint NOT NULL, exp smallint NOT NULL, drops smallint NOT NULL,
  craft smallint NOT NULL, gold smallint NOT NULL`,
  'id',
)}
`,
  },
];
