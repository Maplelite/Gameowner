import {
  coreEvents,
  DEFAULT_SPRITE_DEF,
  defineModule,
  PAPERDOLL_LAYERS,
  standardEvents,
  type ModuleContext,
  z,
} from '@mmorpg/sdk';
import { creationOptions } from '@mmorpg/module-characters';
import { codeOfLook, looks as lookDefs, spriteDefs } from './content.js';
import { checkCreationParts } from './creation.js';
import { checkLookReferences } from './references.js';
import { Looks } from './looks.js';
import { lookMessage, type LookLayer } from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { SAMPLE_OPTIONS, SAMPLE_STRINGS } from './sample.js';

export { codeOfLook, looks, spriteDefs, withLaterLayers, withMonsterLayers } from './content.js';
export type { LookRow, SpriteDefRow } from './content.js';
export { checkCreationParts } from './creation.js';
export { creationLook, Looks, LookSources } from './looks.js';
export type { LookPatch, LookSource, Unregister } from './looks.js';
export { decodeLook, encodeLook, lookMessage } from './messages.js';
export type { LookData, LookLayer, LookPart } from './messages.js';
export { LookClient } from './client.js';
export { SAMPLE_OPTIONS } from './sample.js';

/**
 * What other modules use: register a look source (inventory, items) and refresh a
 * character's look when what the source shows changes.
 */
export type PaperdollApi = Pick<Looks, 'sources' | 'refresh' | 'look' | 'build'>;

const runtimes = new WeakMap<ModuleContext, Looks>();
const looksOf = (ctx: ModuleContext): Looks => {
  let l = runtimes.get(ctx);
  if (!l) runtimes.set(ctx, (l = new Looks(ctx)));
  return l;
};

const describe = (look: object) =>
  Object.entries(look)
    .map(([layer, p]) => `${layer}=${p.part}${p.palette ? `:${p.palette}` : ''}`)
    .join(' ') || 'nothing';

/**
 * paperdoll (design 4): sprite definitions as content, so frame sizes, animations and draw
 * orders are edited, not coded; looks built from the creation choices and the look-source
 * registry; and look sync, so every client draws each character it sees as it is dressed.
 */
export default defineModule<PaperdollApi>({
  manifest: {
    id: 'paperdoll',
    version: '0.1.0',
    layer: 'foundation',
    requires: { characters: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    ctx.db.registerMigrations(migrations);
    ctx.content.register(spriteDefs);
    ctx.content.register(lookDefs);
    // Monster parts at player creation only when the game turns them on (B2.20).
    ctx.content.addValidator('paperdoll.creation-parts', checkCreationParts);
    // An NPC or monster naming a saved look that is not there (B4.6b).
    ctx.content.addValidator('paperdoll.look-references', checkLookReferences);
    ctx.protocol.register(lookMessage);
    ctx.strings.register(SAMPLE_STRINGS);
    const looks = looksOf(ctx);

    // Clients draw characters with the published definition.
    ctx.http.route({
      method: 'GET',
      path: '/sprites/:key',
      handler: (req) => {
        const row = ctx.content.snapshot().get(spriteDefs, req.params.key!);
        return row ? { status: 200, body: row } : { status: 404, body: { error: 'not_found' } };
      },
    });

    // Saved looks (B4.6b): each key with the typed code it stands for. A client resolves an
    // NPC's or monster's `look:<key>` with this, so it draws exactly what the code would. It
    // answers for the published content, and with `?drafts=1` to staff who may test play
    // (a test play runs on the drafts); `version` says which content the looks are of.
    ctx.http.route({
      method: 'GET',
      path: '/looks',
      handler: async (req) => {
        const staff = req.session !== null && ctx.permissions.can(req.session.roles, 'editor.play');
        const snapshot =
          req.query.drafts === '1' && staff
            ? (await ctx.content.draftSnapshot()).snapshot
            : ctx.content.snapshot();
        const out: Record<string, string> = {};
        for (const [key, row] of snapshot.all(lookDefs)) out[key] = codeOfLook(row);
        return { status: 200, body: { version: snapshot.versionId, looks: out } };
      },
    });

    // Which entity is which character comes from the world's own events.
    const fail = (characterId: number) => (err: unknown) =>
      ctx.log.error('building a look failed', { characterId, err: String(err) });
    ctx.events.on(standardEvents.mapChanged, ({ characterId, entity }) => {
      if (entity !== undefined) void looks.placed(characterId, entity).catch(fail(characterId));
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) => looks.left(characterId));
    // The salon changed a creation choice (B3.3b): everyone nearby sees it within a tick.
    ctx.events.on(standardEvents.characterAppearanceChanged, ({ characterId }) => {
      void looks.refresh(characterId).catch(fail(characterId));
    });
    ctx.events.on(coreEvents.contentActivated, () => {
      void looks
        .refreshAll()
        .catch((err: unknown) => ctx.log.error('refreshing looks failed', { err: String(err) }));
    });
    ctx.events.on(coreEvents.connectionClosed, ({ connectionId }) => looks.forget(connectionId));
    // After movement's snapshot (order 0), so a look arrives with the first sight of it.
    ctx.scheduler.addSystem({
      name: 'paperdoll.looks',
      phase: 'replicate',
      order: 10,
      run: () => looks.replicate(),
    });

    ctx.commands.register({
      name: 'paperdoll.look',
      description: 'Show the look of a character in the world, layer by layer',
      permission: 'characters.edit',
      params: z.object({ id: z.number().int() }),
      run: ({ id }) => {
        const look = looks.look(id);
        if (!look) throw new Error(`character ${id} is not in the world`);
        return describe(look);
      },
    });
    ctx.commands.register({
      name: 'paperdoll.dress',
      description:
        'Put a part on a layer of a character in the world until it leaves; an empty part empties the layer and no part undoes it',
      permission: 'characters.edit',
      params: z.object({
        id: z.number().int(),
        layer: z.enum(PAPERDOLL_LAYERS),
        part: z.string().optional(),
        palette: z.string().optional(),
      }),
      run: async ({ id, layer, part, palette }) => {
        const worn =
          part === undefined
            ? undefined
            : part === ''
              ? null
              : { part, ...(palette ? { palette } : {}) };
        const look = await looks.dress(id, layer as LookLayer, worn);
        if (!look) throw new Error(`character ${id} is not in the world`);
        return describe(look);
      },
    });
  },

  api: (ctx) => looksOf(ctx),

  /**
   * A new game gets the default sprite definition, the LPC Universal layout, and the
   * sample creation choices for the LPC art when it has none.
   */
  async seed(ctx) {
    const author = { author: 'seed' };
    if ((await ctx.content.drafts(spriteDefs)).length === 0) {
      await ctx.content.saveDraft(spriteDefs, spriteDefs.schema.parse(DEFAULT_SPRITE_DEF), author);
    }
    // Another module (the opening) may have written options of its own first: the sample's
    // look choices go in unless the game has body options already.
    if (!(await ctx.content.drafts(creationOptions)).some((d) => d.row.category === 'body')) {
      for (const [i, o] of SAMPLE_OPTIONS.entries()) {
        const { label: _, ...look } = o;
        await ctx.content.saveDraft(
          creationOptions,
          creationOptions.schema.parse({
            ...look,
            label: `paperdoll.creation.${o.key}`,
            sort_order: i,
          }),
          author,
        );
      }
    }
  },
});
