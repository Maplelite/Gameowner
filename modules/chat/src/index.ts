import {
  coreEvents,
  defineModule,
  standardEvents,
  type MessageDef,
  type ModuleContext,
} from '@mmorpg/sdk';
import type { MailApi } from '@mmorpg/module-mail';
import { registerBuiltIns, registerGmCommands } from './commands.js';
import { chatWords } from './content.js';
import {
  channelsMessage,
  historyMessage,
  lineMessage,
  refusedMessage,
  sayMessage,
} from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { ChatService, type ChatState } from './service.js';
import { settingsSchema, type ChatSettings } from './settings.js';
import { CHAT_STRINGS } from './strings.js';

export { MODERATE } from './commands.js';
export { chatWords, WORD_ACTIONS, WORD_MATCHES, type ChatWord } from './content.js';
export * from './messages.js';
export {
  BUILT_IN_CHANNELS,
  ChatRefusal,
  Channels,
  SlashCommands,
  type ChannelDef,
  type SlashCall,
  type SlashCommandDef,
  type Speaker,
  type Unregister,
} from './registries.js';
export { ChatService, type ChatState, type KeptLine, type Mute } from './service.js';
export { settingsSchema as chatSettingsSchema, type ChatSettings } from './settings.js';
export { CHAT_ERRORS, CHAT_STRINGS, type ChatError } from './strings.js';
export { cleanLine, letters, WordFilter } from './text.js';

export type ChatApi = ChatService;

interface Runtime {
  service: ChatService;
  settings: ChatSettings;
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const runtime: Runtime = {
      settings: settingsSchema.parse({}),
      service: undefined as unknown as ChatService,
    };
    runtime.service = new ChatService(ctx, () => runtime.settings);
    runtimes.set(ctx, (r = runtime));
  }
  return r;
};

/** What start registered in mail, undone at stop. */
const undo = new WeakMap<ModuleContext, () => void>();

/** Logs a failure and goes on: chat never stops the game. */
const quietly = (ctx: ModuleContext, what: string, p: Promise<unknown>) =>
  void p.catch((err: unknown) => ctx.log.warn(`chat: ${what} failed`, { err: String(err) }));

/**
 * chat (design 2.14.2, B7.3): the only module that carries messages. Map, world and
 * whisper channels, system notices, a channel per group kind of characters' groups (party,
 * guild, faction: Review D4, so chat needs none of those modules), channels and slash
 * commands other modules register, rate limits and flood checks, the word filter (content),
 * GM mutes with an audit, and recent history for players who join. It requires characters
 * only: a game of the foundation modules and chat is a chat-room game (design 2.9.5).
 */
export default defineModule<ChatApi, ChatState>({
  manifest: {
    id: 'chat',
    version: '0.1.0',
    layer: 'social',
    // Hot reload (design 2.26.5): other modules' channels and commands, who is in the
    // world, history and the lines kept for reports are handed over.
    stateVersion: 1,
    // Whispers need one writer once channels exist (design 2.26.1).
    sharedState: true,
    requires: { characters: '^0.1.0' },
    // Mail asks the word filter about a player's subject and text (Review D48).
    optional: {
      // A worn chat ring colours the speaker's bubbles (B6.13).
      inventory: '^0.1.0',
      'hot-time': '^0.1.0',
      mail: '^0.1.0',
      pvp: '^0.1.0',
      'season-pass': '^0.1.0',
      titles: '^0.1.0',
    },
    tables: TABLES,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.content.register(chatWords);
    ctx.strings.register(CHAT_STRINGS);
    for (const m of [lineMessage, historyMessage, channelsMessage, refusedMessage, sayMessage]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    registerBuiltIns(ctx, service);
    registerGmCommands(ctx, service);

    ctx.protocol.on(sayMessage, (conn, m) => quietly(ctx, 'a line', service.say(conn, m)));

    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId, connectionId }) =>
      quietly(ctx, 'entering', service.entered(characterId, connectionId)),
    );
    ctx.events.on(standardEvents.mapChanged, ({ characterId, fromSpaceId, toSpaceId }) => {
      // Entering the world sends the map's lines with the world's (entered).
      if (fromSpaceId !== null) service.arrived(characterId, toSpaceId);
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    ctx.events.on(standardEvents.characterRenamed, ({ characterId, name }) =>
      service.renamed(characterId, name),
    );
    // A group came or went: the chat box shows its channel, or no longer does.
    for (const event of [
      standardEvents.partyJoined,
      standardEvents.partyLeft,
      standardEvents.guildJoined,
      standardEvents.guildLeft,
      standardEvents.factionChanged,
    ]) {
      ctx.events.on(event as typeof standardEvents.partyJoined, ({ characterId }) =>
        service.refresh(characterId),
      );
    }
    ctx.events.on(coreEvents.spaceDestroyed, ({ spaceId }) => service.spaceClosed(spaceId));
    // A purged character's whispers and mute go with it (design 2.26.7).
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) =>
      service.purgeCharacter(characterId),
    );
    ctx.events.on(standardEvents.accountPurged, ({ accountId }) => service.purgeAccount(accountId));
  },

  api: (ctx) => runtimeOf(ctx).service,

  serialize: (ctx) => runtimeOf(ctx).service.serialize(),
  restore: (ctx, state) => runtimeOf(ctx).service.takeOver(state),

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    ctx.settings.watch(load);
    // Ended mutes and whispers past the retention limit go every hour.
    ctx.jobs.every('sweep', 3_600_000, () => runtime.service.sweep());
    // Player mail goes through the word filter too (B6.4): blocked text is refused.
    const undos: (() => void)[] = [];
    const mail = ctx.modules.api<MailApi>('mail');
    if (mail) {
      undos.push(
        mail.addTextCheck('chat.filter', (text) => {
          const result = runtime.service.filter().apply(text);
          return result.blocked ? null : result.text;
        }),
      );
    }
    // pvp's word for one player (a kill, honor, the warning on entering PvP land) as a
    // system line; pvp (gameplay) names no social module, so chat reads it.
    const pvp = ctx.modules.api<{
      onNotice(
        fn: (id: number, key: string, params: Record<string, string | number>) => void,
      ): () => void;
    }>('pvp');
    if (pvp) {
      undos.push(pvp.onNotice((id, key, params) => runtime.service.notice([id], key, params)));
    }
    // A title earned or lost (C5), a line to that player.
    // A pass level reached (owner, 18 November), a line to that player.
    const pass = ctx.modules.api<{
      onNotice(
        fn: (id: number, key: string, params: Record<string, string | number>) => void,
      ): () => void;
    }>('season-pass');
    if (pass) {
      undos.push(pass.onNotice((id, key, params) => runtime.service.notice([id], key, params)));
    }
    const titles = ctx.modules.api<{
      onNotice(
        fn: (id: number, key: string, params: Record<string, string | number>) => void,
      ): () => void;
    }>('titles');
    if (titles) {
      undos.push(titles.onNotice((id, key, params) => runtime.service.notice([id], key, params)));
    }
    // hot time's start and end (owner, 18 November) as a line to everyone; hot-time (gameplay)
    // names no social module, so chat reads it.
    const hot = ctx.modules.api<{
      onAnnounce(fn: (key: string, params: Record<string, string | number>) => void): () => void;
    }>('hot-time');
    if (hot) {
      undos.push(hot.onAnnounce((key, params) => runtime.service.notice('all', key, params)));
    }
    undo.set(ctx, () => {
      for (const u of undos.splice(0)) u();
    });
  },

  stop(ctx) {
    undo.get(ctx)?.();
    undo.delete(ctx);
  },
});
