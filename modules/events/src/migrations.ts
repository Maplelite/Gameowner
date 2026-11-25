import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = [
  'events_map_events',
  'events_pages',
  'events_common',
  'events_switch_defs',
  'events_variable_defs',
  'events_state_global',
  'events_state_player',
  'events_state_self',
];

export const migrations: Migration[] = [
  {
    id: '0001_events',
    sql: `
-- Design 2.11.6: placed events, their pages, common events and the switch and variable
-- definitions are content; command lists are JSONB checked against the commands' schemas.
${contentTableSql(
  'events_map_events',
  `id integer NOT NULL, name text NOT NULL, map integer NOT NULL,
   x double precision NOT NULL, y double precision NOT NULL, size double precision NOT NULL,
   self_scope text NOT NULL`,
  'id',
)}
${contentTableSql(
  'events_pages',
  `id integer NOT NULL, event integer NOT NULL, page integer NOT NULL, conditions jsonb NOT NULL,
   look text NOT NULL, solid boolean NOT NULL, priority text NOT NULL, trigger text NOT NULL,
   runs_for text NOT NULL, range double precision NOT NULL, commands jsonb NOT NULL`,
  'id',
)}
${contentTableSql('events_common', `id integer NOT NULL, name text NOT NULL, commands jsonb NOT NULL`, 'id')}
${contentTableSql('events_switch_defs', `id integer NOT NULL, name text NOT NULL, scope text NOT NULL`, 'id')}
${contentTableSql(
  'events_variable_defs',
  `id integer NOT NULL, name text NOT NULL, scope text NOT NULL, initial integer NOT NULL`,
  'id',
)}

-- Switches ('s', 0 or 1) and variables ('v') for the whole server.
CREATE TABLE events_state_global (
  kind char(1) NOT NULL,
  id integer NOT NULL,
  value integer NOT NULL,
  PRIMARY KEY (kind, id)
);

-- Each character's own switches and variables.
CREATE TABLE events_state_player (
  character_id bigint NOT NULL,
  kind char(1) NOT NULL,
  id integer NOT NULL,
  value integer NOT NULL,
  PRIMARY KEY (character_id, kind, id)
);

-- Self switches that are on: per character, or with character 0 for an event whose self
-- switches belong to everyone.
CREATE TABLE events_state_self (
  character_id bigint NOT NULL,
  event_id integer NOT NULL,
  letter char(1) NOT NULL,
  PRIMARY KEY (character_id, event_id, letter)
);
`,
  },
];
