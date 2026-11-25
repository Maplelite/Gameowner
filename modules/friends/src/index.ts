import { defineModule, standardEvents, z, type MessageDef, type ModuleContext } from '@mmorpg/sdk';
import type { PlayersApi } from '@mmorpg/module-players';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { ChatApi } from '@mmorpg/module-chat';
import { registerCommands } from './commands.js';
import {
  acceptMessage,
  blockMessage,
  cancelMessage,
  groupMessage,
  noteMessage,
  noticeMessage,
  presenceMessage,
  refuseMessage,
  removeMessage,
  requestMessage,
  stateMessage,
  unblockMessage,
} from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { FriendService, type FriendsState } from './service.js';
import { settingsSchema, type FriendSettings } from './settings.js';
import { FRIEND_STRINGS } from './strings.js';

export { ERROR_STRINGS, FRIEND_ERRORS, FriendFailure, type FriendError } from './errors.js';
export * from './messages.js';
export { FriendService, type FriendInfo, type FriendsState } from './service.js';
export { settingsSchema as friendSettingsSchema } from './settings.js';
export type { FriendSettings } from './settings.js';
export { FRIEND_STRINGS } from './strings.js';

export type FriendsApi = FriendService;

interface Runtime {
  service: FriendService;
  settings: FriendSettings;
  /** What start registered in other modules' registries, undone at stop. */
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new FriendService(ctx, () => created.settings),
      undo: [],
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/**
 * friends (design 2.14.3): the friend list with groups and notes, requests, the block list
 * as the guard other modules ask (whisper, party invites, mail, trade and guild invites,
 * and chat's hiding), and online state and map told to friends only. chat is optional: it
 * only adds the slash commands; core-world is optional too (Review D63): it gives the map's name; players is optional (Review D77): it lets a friend look at a profile from another map. No module depends on friends.
 */
export default defineModule<FriendsApi, FriendsState>({
  manifest: {
    id: 'friends',
    version: '0.1.0',
    layer: 'social',
    requires: { characters: '^0.1.0' },
    optional: { chat: '^0.1.0', 'core-world': '^0.1.0', players: '^0.1.0' },
    tables: TABLES,
    // A hot reload hands over who is in the world and the names read.
    stateVersion: 1,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.strings.register(FRIEND_STRINGS);
    for (const m of [stateMessage, presenceMessage, noticeMessage]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    for (const m of [
      requestMessage,
      acceptMessage,
      refuseMessage,
      cancelMessage,
      removeMessage,
      groupMessage,
      noteMessage,
      blockMessage,
      unblockMessage,
    ]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }

    // The friend list expansion item (design 2.14.3): an item use in the editor lists this
    // effect. The write joins the use's transaction, and a list that cannot grow refuses, so
    // the item is kept.
    ctx.effects.registerEffect({
      type: 'friends.expand',
      description: 'The friend list grows by `places` (up to the limit in the friends settings)',
      params: z.object({ places: z.number().int().positive().max(500) }),
      apply: async (c, p) => {
        const id = c.data?.characterId;
        if (typeof id !== 'number') throw new Error('friends.expand needs data.characterId');
        await service.expand(id, p.places, c.transaction);
      },
    });

    // Each action runs for the character of the connection; a refusal comes back as a notice.
    const act = <T>(def: MessageDef<T>, run: (me: number, m: T) => Promise<void>) =>
      ctx.protocol.on(def, (conn, m) => {
        const me = conn.session.characterId;
        if (me !== null) void service.handle(me, () => run(me, m));
      });
    act(requestMessage, (me, m) => service.request(me, m.name));
    act(acceptMessage, (me, m) => service.accept(me, m.id));
    act(refuseMessage, (me, m) => service.refuse(me, m.id));
    act(cancelMessage, (me, m) => service.cancel(me, m.id));
    act(removeMessage, (me, m) => service.remove(me, m.id));
    act(groupMessage, (me, m) => service.setGroup(me, m.id, m.group));
    act(noteMessage, (me, m) => service.setNote(me, m.id, m.note));
    act(blockMessage, (me, m) => service.block(me, m.name));
    act(unblockMessage, (me, m) => service.unblock(me, m.id));

    ctx.events.on(standardEvents.mapChanged, ({ characterId, entity, mapId }) => {
      if (entity !== undefined) service.arrived(characterId, mapId);
    });
    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId }) =>
      service.entered(characterId),
    );
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    ctx.events.on(standardEvents.characterLeveled, ({ characterId, level }) =>
      service.leveled(characterId, level),
    );
    ctx.events.on(standardEvents.characterRenamed, ({ characterId, name }) =>
      service.renamed(characterId, name),
    );
    ctx.events.on(standardEvents.characterDeleted, ({ characterId }) =>
      service.deleted(characterId),
    );
    ctx.events.on(standardEvents.characterRestored, ({ characterId }) =>
      service.restored(characterId),
    );
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) => service.purged(characterId));
  },

  api: (ctx) => runtimeOf(ctx).service,

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const { service } = runtime;
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    // A saved setting (the size of the list, the limits of a note) reaches the open windows.
    ctx.settings.watch(async () => {
      await load();
      service.refreshWindows();
    });
    await service.load();

    // The block list is the guard other modules ask (design 2.14.3).
    const chars = ctx.modules.api<CharactersApi>('characters')!;
    runtime.undo.push(
      chars.guards.register('friends', service.allows),
      // A friends channel for chat (design 16.1): a character's friends hear what it says.
      chars.groups.register('friends', { of: (id) => service.groupOf(id) }),
    );
    // A friend may look at a friend's profile from another map (B7.6b, Review D77).
    const players = ctx.modules.api<PlayersApi>('players');
    if (players) {
      runtime.undo.push(
        players.addProfileCheck('friends', (viewer, target) => service.areFriends(viewer, target)),
      );
    }
    const chat = ctx.modules.api<ChatApi>('chat');
    if (chat) runtime.undo.push(...registerCommands(chat, service));
    runtime.undo.push(
      ctx.jobs.every('friends.sweep', 60 * 60_000, async () => void (await service.sweep())),
    );
  },

  stop(ctx) {
    const runtime = runtimeOf(ctx);
    for (const undo of runtime.undo.splice(0)) undo();
  },

  serialize: (ctx) => runtimeOf(ctx).service.serialize(),
  restore: (ctx, state) => runtimeOf(ctx).service.takeOver(state),
});
