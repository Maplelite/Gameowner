import {
  contentTableSql,
  defineContentType,
  defineModule,
  z,
  type ModuleContext,
} from '@mmorpg/sdk';

/**
 * A small game with one content type, for the first-start tests (B9.0b): first-start.test.ts
 * and killed-seed.ts, the start it kills part way, use the same module and migration.
 */

export const towns = defineContentType({
  id: 'atlas.town',
  table: 'atlas_towns',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({ id: z.number().int(), name: z.string().min(1) }),
  // A town named "broken" never publishes: a seed with a bug.
  validate: (rows, ctx) => {
    for (const r of rows) if (r.name === 'broken') ctx.error('a broken town', String(r.id));
  },
});

/** The atlas module, with the seed a test gives it. */
export function atlasModule(seed: (ctx: ModuleContext) => Promise<void>) {
  return defineModule({
    manifest: { id: 'atlas', version: '1.0.0', layer: 'gameplay', tables: ['atlas_towns'] },
    register(ctx) {
      ctx.db.registerMigrations([
        {
          id: '0001_towns',
          sql: contentTableSql('atlas_towns', 'id integer NOT NULL, name text NOT NULL', 'id'),
        },
      ]);
      ctx.content.register(towns);
    },
    seed,
  });
}
