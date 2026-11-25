import { defineModule, standardEvents, z, type MessageDef, type ModuleContext } from '@mmorpg/sdk';
import { maps } from '@mmorpg/module-core-world';
import { askProfile, profileMessage, rosterMessage, shareGear, styleMessage } from './messages.js';
import { PlayerService } from './service.js';
import { settingsSchema, type PlayerSettings } from './settings.js';
import { PLAYER_STRINGS } from './strings.js';

export * from './messages.js';
export {
  PlayerService,
  type BadgeProvider,
  type FactProvider,
  type ProfileCheck,
  type TagStyle,
  type TagStyleProvider,
} from './service.js';
export { settingsSchema as playerSettingsSchema, type PlayerSettings } from './settings.js';
export { PLAYER_STRINGS } from './strings.js';

export type PlayersApi = PlayerService;

interface Runtime {
  service: PlayerService;
  settings: PlayerSettings;
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: undefined as unknown as PlayerService,
      undo: [],
    };
    created.service = new PlayerService(ctx, () => created.settings);
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/**
 * players (B7.6b): who is on the player's map, for name tags and the player menu, and a
 * profile on request. Other modules add facts to a player (a party, a guild) and ways to be
 * allowed to look at a profile (friends) through the api. It keeps nothing in the database.
 */
export default defineModule<PlayersApi>({
  manifest: {
    id: 'players',
    version: '0.1.0',
    layer: 'social',
    requires: { characters: '^0.1.0', 'core-world': '^0.1.0' },
    optional: {
      classes: '^0.1.0',
      inventory: '^0.1.0',
      paperdoll: '^0.1.0',
      pvp: '^0.1.0',
      titles: '^0.1.0',
    },
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    // The creator hub's players list (W0s1): the server asks as the console, never a player.
    ctx.commands.register({
      name: 'players.online',
      description: 'The players in the world now: name, level, map and since when, as JSON.',
      contexts: ['console'],
      params: z.object({}),
      run: () =>
        JSON.stringify(
          service.online().map((p) => {
            const key = ctx.content.snapshot().get(maps, p.mapId)?.name;
            return {
              name: p.name,
              level: p.level,
              map: key ? ctx.strings.t(key) : `Map ${p.mapId}`,
              since: new Date(p.since).toISOString(),
            };
          }),
        ),
    });
    ctx.settings.register(settingsSchema, { restart: ['factsMs'] });
    ctx.strings.register(PLAYER_STRINGS);
    for (const m of [rosterMessage, styleMessage, profileMessage, askProfile, shareGear]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    ctx.protocol.on(askProfile, (conn, m) => {
      const me = conn.session.characterId;
      if (me !== null) service.profile(me, m.character);
    });
    ctx.protocol.on(shareGear, (conn, m) => {
      const me = conn.session.characterId;
      if (me !== null) service.setShareGear(me, m.on);
    });
    ctx.events.on(standardEvents.mapChanged, ({ characterId, entity, toSpaceId, mapId }) => {
      if (entity !== undefined) service.arrived(characterId, entity, toSpaceId, mapId);
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    ctx.events.on(standardEvents.characterLeveled, ({ characterId, level }) =>
      service.levelled(characterId, level),
    );
    ctx.events.on(standardEvents.characterRenamed, ({ characterId, name }) =>
      service.renamed(characterId, name),
    );
  },

  api: (ctx) => runtimeOf(ctx).service,

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    ctx.settings.watch(async () => {
      await load();
      runtime.service.settingsChanged();
    });
    runtime.undo.push(
      ctx.jobs.every('players.facts', runtime.settings.factsMs, () => runtime.service.refresh()),
    );
    // A worn label ring frames and colours the name tag (B6.13), read from inventory.
    const inventory = ctx.modules.api<{
      ringOf(id: number, kind: 'label' | 'chat'): { color: string; frame: string } | undefined;
    }>('inventory');
    if (inventory) {
      runtime.undo.push(
        runtime.service.addTagStyle('inventory.label-ring', (id) => inventory.ringOf(id, 'label')),
      );
      const changed = ({ slot }: { slot: string }) => {
        if (slot.endsWith('ring')) runtime.service.refresh();
      };
      ctx.events.on(standardEvents.itemEquipped, changed);
      ctx.events.on(standardEvents.itemUnequipped, changed);
    }
    // A name's PvP colour (pink or red; white says nothing), read from pvp and sent as soon as
    // it changes (the owner's rules of 16 November).
    const pvp = ctx.modules.api<{
      colourOf(characterId: number): string;
      onChange(fn: () => void): () => void;
      badgeOf?(characterId: number): string | undefined;
    }>('pvp');
    if (pvp) {
      runtime.undo.push(
        runtime.service.addFact('pk', (id) => {
          const c = pvp.colourOf(id);
          return c === 'white' ? undefined : c;
        }),
        pvp.onChange(() => runtime.service.refresh()),
        // The honor rank badge beside the name (B8.1b), `honor.<rank id>`.
        runtime.service.addBadge('pvp.honor', (id) => pvp.badgeOf?.(id)),
      );
    }
    // The title a player shows under its name (C5), read from titles (a lower layer).
    const titles = ctx.modules.api<{
      fact(characterId: number): string | undefined;
      colorFact(characterId: number): string | undefined;
      onChange(fn: () => void): () => void;
    }>('titles');
    if (titles) {
      runtime.undo.push(
        runtime.service.addFact('title', (id) => titles.fact(id)),
        runtime.service.addFact('titleColor', (id) => titles.colorFact(id)),
        titles.onChange(() => runtime.service.refresh()),
      );
    }
  },

  stop(ctx) {
    const runtime = runtimeOf(ctx);
    for (const undo of runtime.undo.splice(0)) undo();
  },
});
