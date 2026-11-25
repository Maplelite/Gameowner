import {
  bigint,
  bigserial,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

// Drizzle mirror of the kernel tables in core-migrations.ts, used for typed queries.
// The committed SQL migrations are the source of truth.

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const coreModuleVersions = pgTable('core_module_versions', {
  moduleId: text('module_id').primaryKey(),
  version: text('version').notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const coreContentVersions = pgTable('core_content_versions', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  gameId: integer('game_id').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  author: text('author').notNull(),
  note: text('note').notNull().default(''),
});

export const coreContentVersionSchemas = pgTable(
  'core_content_version_schemas',
  {
    versionId: bigint('version_id', { mode: 'number' }).notNull(),
    contentType: text('content_type').notNull(),
    moduleId: text('module_id').notNull(),
    schemaVersion: integer('schema_version').notNull(),
  },
  (t) => [primaryKey({ columns: [t.versionId, t.contentType] })],
);

export const coreContentState = pgTable('core_content_state', {
  gameId: integer('game_id').primaryKey(),
  activeVersionId: bigint('active_version_id', { mode: 'number' }).notNull(),
});

export const coreModuleSettings = pgTable(
  'core_module_settings',
  {
    gameId: integer('game_id').notNull(),
    moduleId: text('module_id').notNull(),
    settings: jsonb('settings').notNull().$type<Record<string, unknown>>(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    revision: integer('revision').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.moduleId] })],
);

export const coreResetClockState = pgTable(
  'core_reset_clock_state',
  {
    gameId: integer('game_id').notNull(),
    kind: text('kind').notNull().$type<'daily' | 'weekly'>(),
    lastBoundary: ts('last_boundary').notNull(),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.kind] })],
);

export const characterSessions = pgTable('character_sessions', {
  characterId: bigint('character_id', { mode: 'number' }).primaryKey(),
  worldId: integer('world_id').notNull(),
  channelId: integer('channel_id').notNull(),
  processId: text('process_id').notNull(),
  heartbeat: ts('heartbeat').notNull().defaultNow(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const i18nStrings = pgTable(
  'i18n_strings',
  {
    gameId: integer('game_id').notNull().default(1),
    key: text('key').notNull(),
    locale: text('locale').notNull(),
    text: text('text').notNull(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.key, t.locale] })],
);

export const coreAuditLog = pgTable('core_audit_log', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  gameId: integer('game_id').notNull(),
  at: ts('at').notNull().defaultNow(),
  actor: text('actor').notNull(),
  action: text('action').notNull(),
  target: text('target'),
  data: jsonb('data').$type<Record<string, unknown>>(),
});
