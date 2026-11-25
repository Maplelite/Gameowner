import { contentTableSql, type Migration } from '@mmorpg/sdk';

export const TABLES = ['audio_defs', 'audio_playlists'];

export const migrations: Migration[] = [
  {
    id: '0001_audio',
    sql: `
-- Design 2.25. Content only; players' volumes are client settings.
${contentTableSql(
  'audio_defs',
  `id text NOT NULL, asset text NOT NULL, kind text NOT NULL, category text, loop boolean NOT NULL,
   volume double precision NOT NULL, pitch_min double precision NOT NULL,
   pitch_max double precision NOT NULL, memory text NOT NULL, tags jsonb NOT NULL`,
  'id',
)}
${contentTableSql(
  'audio_playlists',
  `key text NOT NULL, name text NOT NULL, map integer, region integer, priority integer NOT NULL,
   condition jsonb, tracks jsonb NOT NULL, shuffle boolean NOT NULL, crossfade_ms integer NOT NULL`,
  'key',
)}
`,
  },
];
