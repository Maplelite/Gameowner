import {
  coreEvents,
  defineModule,
  standardEvents,
  z,
  type MessageDef,
  type ModuleContext,
} from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { NpcsApi } from '@mmorpg/module-npcs';
import { scrolls, slotTables, supports } from './content.js';
import {
  applyMessage,
  gearMessage,
  oddsMessage,
  previewMessage,
  refusedMessage,
  resultMessage,
  windowMessage,
} from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { EnhancementService } from './service.js';
import { settingsSchema, type EnhancementSettings } from './settings.js';
import { ENHANCEMENT_STRINGS } from './strings.js';
import { checkReferences } from './validate.js';

export { ERROR_STRINGS, EnhancementFailure, type EnhancementError } from './errors.js';
export { scrolls, slotTables, supports, SUPPORT_KINDS } from './content.js';
export type { ScrollDef, SlotTable, SupportDef, SupportKind } from './content.js';
export * from './messages.js';
export { oddsOf, slotsOf, byTier, type Odds } from './odds.js';
export { EnhancementService, type LogEntry } from './service.js';
export { settingsSchema as enhancementSettingsSchema } from './settings.js';
export { ENHANCEMENT_STRINGS } from './strings.js';

export type EnhancementApi = EnhancementService;

interface Runtime {
  service: EnhancementService;
  settings: EnhancementSettings;
  /** What start registered in other modules' registries, undone at stop. */
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new EnhancementService(ctx, () => created.settings),
      undo: [],
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/** The longest request id a client may send. */
const MAX_REQUEST = 64;

/**
 * enhancement (design 2.17): scroll upgrading. Scroll families, slots by gear kind and tier,
 * risk scrolls and support items are content; an attempt is one transaction that spends the
 * scroll, rolls on the server, changes the gear and writes the log. Scroll bonuses join the
 * gear's own stats as equip modifiers.
 */
export default defineModule<EnhancementApi>({
  manifest: {
    id: 'enhancement',
    version: '0.1.0',
    layer: 'gameplay',
    // characters: the bonuses are stat modifiers and the scroll's stat is a stat definition
    // (Review D61).
    requires: { items: '^0.1.0', inventory: '^0.1.0', characters: '^0.1.0' },
    // The scroll smith's role comes from npcs, asked only when it is on (Review D61, like D44).
    optional: { npcs: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.content.register(scrolls);
    ctx.content.register(slotTables);
    ctx.content.register(supports);
    ctx.strings.register(ENHANCEMENT_STRINGS);
    ctx.content.addValidator('enhancement.references', (v) => checkReferences(v));

    for (const m of [oddsMessage, resultMessage, refusedMessage, gearMessage, windowMessage]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    ctx.protocol.register(previewMessage);
    ctx.protocol.on(previewMessage, (conn, m) => {
      const id = conn.session.characterId;
      if (id === null) return;
      service.preview(id, m, true).catch((err: unknown) => {
        ctx.log.error('a scroll preview failed', { characterId: id, err: String(err) });
      });
    });
    ctx.protocol.register(applyMessage);
    ctx.protocol.on(applyMessage, (conn, m) => {
      const id = conn.session.characterId;
      if (id === null) return;
      if (m.request.length === 0 || m.request.length > MAX_REQUEST) {
        conn.reportViolation('enhancement.request-id');
        return;
      }
      service.apply(id, m.request, m, true).catch((err: unknown) => {
        if (!service.refuse(id, m.request, err)) {
          ctx.log.error('a scroll attempt failed', { characterId: id, err: String(err) });
        }
      });
    });

    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId }) => {
      void service.sendGearOf(characterId);
    });
    // A scroll smith (Review D61, like D44): the player chose the `enhancement` button of an NPC
    // that offers it, in range (npcs checked), and the scroll window opens. No event needed.
    ctx.events.on(standardEvents.npcInteracted, ({ characterId, role }) => {
      if (role === 'enhancement') service.window(characterId, true);
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.forget(characterId),
    );
    // Sent with emitAndWait: the sender keeps the character until these succeed.
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) =>
      service.purgeCharacter(characterId),
    );

    ctx.commands.register({
      name: 'enhancement.open',
      description: 'Opens the scroll window for a character in the world, as a scroll smith does',
      permission: 'gm.inventory',
      params: z.object({ character: z.number().int().positive() }),
      run: ({ character }) => {
        service.window(character, true);
        return `scroll window open for ${character}`;
      },
    });
    ctx.commands.register({
      name: 'enhancement.log',
      description: 'The scroll attempts on one gear instance, or a character’s latest',
      permission: 'gm.inventory',
      params: z.object({
        instance: z.number().int().positive().optional(),
        character: z.number().int().positive().optional(),
        limit: z.number().int().positive().max(1000).default(50),
      }),
      run: async ({ instance, character, limit }) => {
        if (instance === undefined && character === undefined)
          return 'give an instance or a character';
        const lines = await service.log(
          instance !== undefined ? { instance } : { character: character! },
          limit ?? 50,
        );
        if (lines.length === 0) return 'no attempts';
        return lines
          .map(
            (l) =>
              `${l.at.toISOString()} character ${l.character} #${l.instance} (item ${l.item}) ${l.scroll}: ${l.outcome}` +
              ` (success ${l.success}%, destroy ${l.destroy}%) level ${l.levelBefore}->${l.levelAfter}, slots ${l.slotsBefore}->${l.slotsAfter}`,
          )
          .join('\n');
      },
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const { service } = runtime;
    const load = async () => {
      const before = runtime.settings.menuButton;
      runtime.settings = await ctx.settings.get(settingsSchema);
      if (runtime.settings.menuButton !== before) service.settingsChanged();
    };
    await load();
    ctx.settings.watch(load);

    const inventory = ctx.modules.api<InventoryApi>('inventory')!;
    const chars = ctx.modules.api<CharactersApi>('characters')!;
    // The scroll smith's role (like storage keepers): walking away closes the window.
    const npcs = ctx.modules.api<NpcsApi>('npcs');
    if (npcs) {
      runtime.undo.push(
        npcs.roles.register({
          role: 'enhancement',
          module: 'enhancement',
          label: 'enhancement.role.enhancement',
          params: z.object({}).strict(),
          closed: (characterId) => service.window(characterId, false),
        }),
      );
    }
    runtime.undo.push(
      // Worn gear gets its scroll bonuses with its own stats.
      inventory.equipModifiers.register('enhancement', (id, instance) =>
        service.modifiers(id, instance),
      ),
      // The slots a never-scrolled piece of gear starts with, for its tooltip.
      inventory.upgradeSlots.register('enhancement', (def) => service.slotsFor(def)),
      // The bag has loaded by now, so the bonuses of what is worn go on before the character
      // is placed.
      chars.stats.onLoad((id) => service.load(id)),
      ctx.events.on(coreEvents.contentActivated, () => service.contentChanged()),
    );
  },

  stop(ctx) {
    for (const undo of runtimeOf(ctx).undo.splice(0)) undo();
  },
});
