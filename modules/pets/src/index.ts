import {
  defineModule,
  standardEvents,
  z,
  type Connection,
  type MessageDef,
  type ModuleContext,
  type Transaction,
} from '@mmorpg/sdk';
import { eggs, species } from './content.js';
import {
  dismissMessage,
  listMessage,
  noticeMessage,
  openMessage,
  renameMessage,
  summonMessage,
  turnInMessage,
  upgradeMessage,
} from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { PetFailure, PetsService } from './service.js';
import { settingsSchema, type PetsSettings } from './settings.js';
import { PETS_STRINGS } from './strings.js';

export * from './content.js';
export * from './messages.js';
export { PetFailure, PetsService, petSource, type Pet, type UpgradeResult } from './service.js';
export {
  RARITIES,
  settingsSchema as petsSettingsSchema,
  type PetsSettings,
  type Rarity,
} from './settings.js';
export { PETS_STRINGS } from './strings.js';

export type PetsApi = PetsService;

interface Runtime {
  service: PetsService;
  settings: PetsSettings;
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new PetsService(ctx, () => created.settings),
      undo: [],
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

const paramsOf = (p: Record<string, string | number>) =>
  Object.entries(p).map(([key, value]) => ({ key, value: String(value) }));

/** pets (B7.9): eggs, a following pet, its stats, skills, loot, upgrades and turn-in. */
export default defineModule<PetsApi>({
  manifest: {
    id: 'pets',
    version: '0.1.0',
    layer: 'social',
    requires: {
      characters: '^0.1.0',
      inventory: '^0.1.0',
      combat: '^0.1.0',
      summons: '^0.1.0',
    },
    optional: {
      loot: '^0.1.0',
      'status-effects': '^0.1.0',
      targeting: '^0.1.0',
      'core-world': '^0.1.0',
    },
    tables: TABLES,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.strings.register(PETS_STRINGS);
    ctx.content.register(species);
    ctx.content.register(eggs);
    for (const m of [
      listMessage,
      noticeMessage,
      openMessage,
      summonMessage,
      dismissMessage,
      renameMessage,
      upgradeMessage,
      turnInMessage,
    ]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }

    const notice = (conn: Connection | undefined, key: string, refused: boolean, p = {}) =>
      conn?.send(noticeMessage, { messageKey: key, refused, params: paramsOf(p) });
    const connOf = (characterId: number): Connection | undefined =>
      ctx.connections.list().find((c) => c.session.characterId === characterId && c.view !== null);
    const sendList = async (characterId: number) => {
      const conn = connOf(characterId);
      if (!conn) return;
      const st = runtimeOf(ctx).settings;
      const pets = await service.list(characterId);
      const snap = ctx.content.snapshot();
      conn.send(listMessage, {
        upgradeCost: st.upgradeCost,
        successPercent: st.successPercent,
        pets: pets.map((p) => ({
          id: p.id,
          species: p.species,
          rarity: p.rarity,
          name: p.name || (snap.get(species, p.species)?.name ?? ''),
          skills: p.skills.map((i) => snap.get(species, p.species)?.skills[i]?.name ?? ''),
          slots: service.slotsOf(p),
          slotsUsed: p.slotsUsed,
          stats: Object.entries(service.statsOf(p)).map(([stat, value]) => ({ stat, value })),
          out: service.out(characterId)?.id === p.id,
        })),
      });
    };
    const handle = (conn: Connection, run: (me: number) => Promise<unknown>) => {
      const me = conn.session.characterId;
      if (me === null) return;
      void run(me)
        .then(() => sendList(me))
        .catch((err: unknown) => {
          if (err instanceof PetFailure) notice(conn, `pets.error.${err.code}`, true, err.params);
          else {
            ctx.log.error('pets: a request failed', { err: String(err) });
            notice(conn, 'pets.error.failed', true);
          }
        });
    };
    ctx.protocol.on(openMessage, (conn) => handle(conn, async () => undefined));
    ctx.protocol.on(summonMessage, (conn, m) => handle(conn, (me) => service.summon(me, m.pet)));
    ctx.protocol.on(dismissMessage, (conn) => handle(conn, (me) => service.dismiss(me)));
    ctx.protocol.on(renameMessage, (conn, m) =>
      handle(conn, (me) => service.rename(me, m.pet, m.name)),
    );
    ctx.protocol.on(upgradeMessage, (conn, m) =>
      handle(conn, async (me) => {
        const r = await service.upgrade(me, m.pet, m.size as 1 | 2 | 3, m);
        const key = r.ok
          ? r.freeSlot
            ? 'pets.notice.upgraded_free'
            : 'pets.notice.upgraded'
          : r.slotKept
            ? 'pets.notice.failed_kept'
            : 'pets.notice.failed';
        notice(conn, key, false, { amount: r.amount, stat: r.stat });
      }),
    );
    ctx.protocol.on(turnInMessage, (conn, m) =>
      handle(conn, async (me) => {
        const count = await service.turnIn(me, m.pet);
        notice(conn, 'pets.notice.turned_in', false, { count });
      }),
    );

    ctx.effects.registerEffect({
      type: 'pets.hatch',
      description: 'Hatches an egg: a pet by the egg’s chances (pets.egg of this item)',
      params: z.object({}),
      apply: async (e) => {
        const id = e.data?.characterId;
        const item = e.data?.item;
        if (typeof id !== 'number' || typeof item !== 'number') {
          throw new Error('an egg needs data.characterId and data.item');
        }
        try {
          const pet = await service.hatch(id, item, e.data?.tx as Transaction | undefined);
          notice(connOf(id), 'pets.notice.hatched', false, { rarity: pet.rarity });
        } catch (err) {
          if (!(err instanceof PetFailure)) throw err;
          const fail = new Error(err.code) as Error & { code: string; params: object };
          fail.code = `pets.error.${err.code}`;
          fail.params = err.params;
          throw fail;
        }
      },
    });
    ctx.effects.registerEffect({
      type: 'pets.open',
      description: 'Opens the pet window',
      params: z.object({}),
      apply: async (e) => {
        const id = e.data?.characterId;
        if (typeof id === 'number') await sendList(id);
      },
    });

    ctx.commands.register({
      name: 'pets.give',
      description: 'Hatch an egg for a character without the item',
      contexts: ['console', 'gm', 'script'],
      permission: 'gm.pets',
      params: z.object({
        character: z.number().int().positive(),
        egg: z.number().int().positive(),
      }),
      run: async (p) => {
        const pet = await service.hatch(p.character, p.egg);
        return `pet ${pet.id}: species ${pet.species}, ${pet.rarity}`;
      },
    });

    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId }) => {
      void service.entered(characterId).catch(() => undefined);
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) => {
      void service.purged(characterId);
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    ctx.settings.watch(load);
    let busy = false;
    let last = 0;
    ctx.scheduler.addSystem({
      name: 'pets.beat',
      phase: 'simulate',
      order: 14,
      run: () => {
        const now = Date.now();
        if (busy || now - last < 250) return;
        busy = true;
        last = now;
        void runtime.service.beat().finally(() => {
          busy = false;
        });
      },
    });
  },

  stop(ctx) {
    for (const undo of runtimeOf(ctx).undo.splice(0)) undo();
  },
});
