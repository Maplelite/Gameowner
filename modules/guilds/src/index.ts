import {
  coreEvents,
  defineModule,
  standardEvents,
  z,
  type MessageDef,
  type ModuleContext,
} from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { NpcsApi } from '@mmorpg/module-npcs';
import type { ChatApi } from '@mmorpg/module-chat';
import type { PlayersApi } from '@mmorpg/module-players';
import { registerCommands } from './commands.js';
import {
  answerMessage,
  applyMessage,
  centerCloseMessage,
  centerMessage,
  acceptMessage,
  createMessage,
  declineMessage,
  disbandMessage,
  inviteGoneMessage,
  invitedMessage,
  inviteMessage,
  kickMessage,
  leaveMessage,
  noticeMessage,
  stateMessage,
  rankMessage,
  masterMessage,
  setNoticeMessage,
  ranksMessage,
  buySlotsMessage,
  setSymbolMessage,
  symbolGetMessage,
  symbolMessage,
  learnSkillMessage,
} from './messages.js';
import { guildSkills } from './content.js';
import { migrations, TABLES } from './migrations.js';
import { GuildService, type GuildsState } from './service.js';
import { settingsSchema, type GuildSettings } from './settings.js';
import { GUILD_STRINGS } from './strings.js';

export { ERROR_STRINGS, GUILD_ERRORS, GuildFailure, type GuildError } from './errors.js';
export * from './messages.js';
export {
  GuildService,
  JOINER,
  MASTER,
  readSymbol,
  SYMBOL_BYTES,
  symbolHash,
  type GuildInfo,
  type GuildsState,
  type MemberInfo,
} from './service.js';
export { settingsSchema as guildSettingsSchema, type GuildSettings } from './settings.js';
export { GUILD_STRINGS } from './strings.js';
export * from './rights.js';
export { guildSkills, skillCost, type GuildSkillDef } from './content.js';

export type GuildsApi = GuildService;

interface Runtime {
  service: GuildService;
  settings: GuildSettings;
  /** What start registered in other modules' registries, undone at stop. */
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new GuildService(ctx, () => created.settings),
      undo: [],
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/**
 * guilds (design 2.14.5, 16; B7.7, its first block): players found a guild (a level and a
 * fee, a unique name checked like a character's), invite, join, leave, are removed by a
 * higher rank, and disband it with its name typed again. It gives characters the `guild`
 * group (chat's guild channel, combat's and targeting's aims), players the guild line on name
 * tags, chat its slash commands, and the window its state. Invites stay within a side
 * (factions) and pass friends' block list. chat, factions, players and classes are optional.
 */
export default defineModule<GuildsApi, GuildsState>({
  manifest: {
    id: 'guilds',
    version: '0.1.1',
    layer: 'social',
    requires: { characters: '^0.1.0' },
    optional: {
      chat: '^0.1.0',
      factions: '^0.1.0',
      players: '^0.1.0',
      classes: '^0.1.0',
      inventory: '^0.1.0',
      npcs: '^0.1.0',
    },
    tables: TABLES,
    // A hot reload hands over who is in the world, the invites and the names read.
    stateVersion: 1,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.content.register(guildSkills);
    ctx.settings.register(settingsSchema);
    ctx.strings.register(GUILD_STRINGS);
    for (const m of [
      stateMessage,
      invitedMessage,
      inviteGoneMessage,
      noticeMessage,
      symbolMessage,
      centerMessage,
    ]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    for (const m of [
      createMessage,
      inviteMessage,
      acceptMessage,
      declineMessage,
      leaveMessage,
      kickMessage,
      disbandMessage,
      rankMessage,
      masterMessage,
      setNoticeMessage,
      ranksMessage,
      buySlotsMessage,
      setSymbolMessage,
      symbolGetMessage,
      learnSkillMessage,
      applyMessage,
      answerMessage,
      centerCloseMessage,
    ]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }

    // Each action runs for the character of the connection; a refusal comes back as a notice.
    const act = <T>(def: MessageDef<T>, run: (me: number, m: T) => Promise<void>) =>
      ctx.protocol.on(def, (conn, m) => {
        const me = conn.session.characterId;
        if (me !== null) void service.handle(me, () => run(me, m));
      });
    act(createMessage, (me, m) => service.create(me, m.name));
    act(applyMessage, (me, m) => service.apply(me, m.guild, m.note));
    act(answerMessage, (me, m) => service.answer(me, m.character, m.accept));
    ctx.protocol.on(centerCloseMessage, (conn) => {
      const me = conn.session.characterId;
      if (me !== null) service.closeCenter(me);
    });
    // The Guild Center (owner, 18 November): an NPC with the guild_center role.
    ctx.events.on(standardEvents.npcInteracted, ({ characterId, role }) => {
      if (role === 'guild_center')
        void service.handle(characterId, () => service.openCenter(characterId));
    });
    act(inviteMessage, (me, m) => service.invite(me, m.name));
    act(acceptMessage, (me, m) => service.accept(me, m.id));
    act(declineMessage, (me, m) => service.decline(me, m.id));
    act(leaveMessage, (me) => service.leave(me));
    act(kickMessage, (me, m) => service.kick(me, m.character));
    act(disbandMessage, (me, m) => service.disband(me, m.name));
    act(rankMessage, (me, m) => service.setRank(me, m.character, m.rank));
    act(masterMessage, (me, m) => service.handOver(me, m.character));
    act(setNoticeMessage, (me, m) => service.setNotice(me, m.text));
    act(ranksMessage, (me, m) => service.setRanks(me, m.names, m.rights));
    act(buySlotsMessage, (me) => service.buySlots(me));
    act(learnSkillMessage, (me, m) => service.learnSkill(me, m.skill));
    act(setSymbolMessage, (me, m) => service.setSymbol(me, m.pixels));
    ctx.protocol.on(symbolGetMessage, (conn, m) => {
      if (conn.session.characterId === null) return;
      conn.send(symbolMessage, { hash: m.hash, pixels: service.symbolPixels(m.hash.slice(0, 32)) });
    });

    // Moderation (design 16.4): a GM takes a guild's symbol away or stops it changing.
    const gmGuild = (guild: number | undefined, name: string | undefined) =>
      guild ?? service.all().find((g) => g.name.toLowerCase() === name?.toLowerCase())?.id;
    ctx.commands.register({
      name: 'guilds.symbol-reset',
      description: "Takes a guild's symbol away (it may draw a new one at once)",
      contexts: ['console', 'gm'],
      permission: 'gm.guilds',
      params: z.object({
        guild: z.number().int().positive().optional(),
        name: z.string().max(64).optional(),
      }),
      run: async ({ guild, name }, caller) => {
        const id = gmGuild(guild, name);
        if (id === undefined) return 'no such guild';
        const by = caller.script?.characterId ?? null;
        return (await service.resetSymbol(id, by))
          ? `symbol of guild ${id} reset`
          : 'no such guild';
      },
    });
    ctx.commands.register({
      name: 'guilds.symbol-block',
      description: 'Stops a guild changing its symbol, or lets it again (blocked false)',
      contexts: ['console', 'gm'],
      permission: 'gm.guilds',
      params: z.object({
        guild: z.number().int().positive().optional(),
        name: z.string().max(64).optional(),
        blocked: z.boolean().default(true),
      }),
      run: async ({ guild, name, blocked }, caller) => {
        const id = gmGuild(guild, name);
        if (id === undefined) return 'no such guild';
        const by = caller.script?.characterId ?? null;
        return (await service.blockSymbol(id, blocked ?? true, by))
          ? `guild ${id} ${blocked ? 'blocked from' : 'may again be'} changing its symbol`
          : 'no such guild';
      },
    });

    const quietly = (what: string, p: Promise<unknown>): void => {
      p.catch((err: unknown) => ctx.log.warn(`guilds: ${what} failed`, { err: String(err) }));
    };
    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId }) =>
      quietly('entering', service.entered(characterId)),
    );
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    ctx.events.on(standardEvents.characterLeveled, ({ characterId, level, previousLevel }) => {
      service.leveled(characterId, level);
      if (level > previousLevel) quietly('guild points', service.earn(characterId, 'level'));
    });
    // New content: the skills' values may have changed.
    ctx.events.on(coreEvents.contentActivated, () => service.reapplySkills());
    ctx.events.on(standardEvents.questCompleted, ({ characterId }) =>
      quietly('guild points', service.earn(characterId, 'quest')),
    );
    ctx.events.on(standardEvents.characterRenamed, ({ characterId, name }) =>
      service.renamed(characterId, name),
    );
    // A guild follows its master's side (owner, 18 November): a side chosen or changed.
    ctx.events.on(standardEvents.factionChanged, ({ characterId }) => {
      quietly('a side change', service.sideChanged(characterId));
    });
    ctx.events.on(standardEvents.characterDeleted, ({ characterId }) =>
      quietly('a deleted member', service.deleted(characterId)),
    );
    // Returned, not quiet: characters' purge waits for it, and retries a purge that failed.
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) => service.purged(characterId));
  },

  api: (ctx) => runtimeOf(ctx).service,

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const { service } = runtime;
    let first = true;
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
      if (!first) service.settingsChanged();
      first = false;
    };
    await load();
    ctx.settings.watch(load);
    await service.load();

    const chars = ctx.modules.api<CharactersApi>('characters')!;
    runtime.undo.push(chars.groups.register('guild', { of: (id) => service.group(id) }));
    const players = ctx.modules.api<PlayersApi>('players');
    if (players) {
      runtime.undo.push(players.addFact('guild', (id) => service.fact(id)));
      runtime.undo.push(players.addFact('guildSymbol', (id) => service.symbolFact(id)));
    }
    const chat = ctx.modules.api<ChatApi>('chat');
    if (chat) runtime.undo.push(...registerCommands(chat, service));
    runtime.undo.push(ctx.jobs.every('guilds.refresh', 500, () => service.flush()));
    const npcs = ctx.modules.api<NpcsApi>('npcs');
    if (npcs) {
      runtime.undo.push(
        npcs.roles.register({
          role: 'guild_center',
          module: 'guilds',
          label: 'guilds.role.center',
          params: z.object({}).strict(),
          closed: (characterId) => service.closeCenter(characterId),
        }),
      );
    }
    // A master away too long hands the guild on (b77d): looked at every hour, and at start.
    runtime.undo.push(ctx.jobs.every('guilds.away', 3_600_000, () => service.checkAway()));
    service
      .checkAway()
      .catch((err: unknown) => ctx.log.warn('guilds: the away check failed', { err: String(err) }));
  },

  stop(ctx) {
    const runtime = runtimeOf(ctx);
    for (const undo of runtime.undo.splice(0)) undo();
  },

  serialize: (ctx) => runtimeOf(ctx).service.serialize(),
  restore: (ctx, state) => runtimeOf(ctx).service.takeOver(state),
});
