import { defineModule, standardEvents, type MessageDef, type ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { ChatApi } from '@mmorpg/module-chat';
import type { FactionsApi } from '@mmorpg/module-factions';
import type { LootApi } from '@mmorpg/module-loot';
import type { PlayersApi } from '@mmorpg/module-players';
import { registerCommands } from './commands.js';
import {
  acceptMessage,
  declineMessage,
  disbandMessage,
  inviteGoneMessage,
  invitedMessage,
  inviteMessage,
  kickMessage,
  leadMessage,
  leaveMessage,
  lootRuleMessage,
  noticeMessage,
  stateMessage,
} from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { PartyService, type PartiesState } from './service.js';
import { settingsSchema, type PartySettings } from './settings.js';
import { PARTY_STRINGS } from './strings.js';

export { ERROR_STRINGS, PARTY_ERRORS, PartyFailure, type PartyError } from './errors.js';
export * from './messages.js';
export {
  PartyService,
  type InviteCheck,
  type Member,
  type PartiesState,
  type Party,
  type PartyInfo,
} from './service.js';
export { LOOT_RULES, settingsSchema as partySettingsSchema } from './settings.js';
export type { LootRule, PartySettings } from './settings.js';
export { PARTY_STRINGS } from './strings.js';

export type PartiesApi = PartyService;

interface Runtime {
  service: PartyService;
  settings: PartySettings;
  /** What start registered in other modules' registries, undone at stop. */
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new PartyService(ctx, () => created.settings),
      undo: [],
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/**
 * parties (design 2.14.4): persistent membership and leader, invites that expire, the group
 * provider of kind `party` (chat's party channel needs nothing more), EXP shared among
 * members on a map within a level range (characters' distributor), the loot rule and the
 * gold split (loot's registries), offline rules, and the state the party window shows. chat
 * and loot are optional: without them there are no slash commands and no loot rule. players
 * is optional: with it, other players' menus can tell who is in a party.
 */
export default defineModule<PartiesApi, PartiesState>({
  manifest: {
    id: 'parties',
    version: '0.1.0',
    layer: 'social',
    requires: { characters: '^0.1.0', 'core-world': '^0.1.0' },
    optional: { chat: '^0.1.0', factions: '^0.1.0', loot: '^0.1.0', players: '^0.1.0' },
    tables: TABLES,
    // A hot reload hands over who is in the world, the invites and the checks others added.
    stateVersion: 1,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema, { restart: ['refreshMs'] });
    ctx.strings.register(PARTY_STRINGS);
    for (const m of [stateMessage, invitedMessage, inviteGoneMessage, noticeMessage]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    for (const m of [
      inviteMessage,
      acceptMessage,
      declineMessage,
      leaveMessage,
      kickMessage,
      leadMessage,
      disbandMessage,
      lootRuleMessage,
    ]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }

    // Each action runs for the character of the connection; a refusal comes back as a notice.
    const act = <T>(def: MessageDef<T>, run: (me: number, m: T) => Promise<void>) =>
      ctx.protocol.on(def, (conn, m) => {
        const me = conn.session.characterId;
        if (me !== null) void service.handle(me, () => run(me, m));
      });
    act(inviteMessage, (me, m) => service.invite(me, m.name.trim()));
    act(acceptMessage, (me, m) => service.accept(me, m.id));
    act(declineMessage, (me, m) => service.decline(me, m.id));
    act(leaveMessage, (me) => service.leave(me));
    act(kickMessage, (me, m) => service.kick(me, m.character));
    act(leadMessage, (me, m) => service.passLead(me, m.character));
    act(disbandMessage, (me) => service.disband(me));
    act(lootRuleMessage, (me, m) => service.setLootRule(me, m.rule));

    ctx.events.on(standardEvents.mapChanged, ({ characterId, entity, toSpaceId, mapId }) =>
      service.arrived(characterId, entity, toSpaceId, mapId),
    );
    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId }) =>
      service.entered(characterId),
    );
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    ctx.events.on(standardEvents.characterRenamed, ({ characterId, name }) =>
      service.renamed(characterId, name),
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
    ctx.settings.watch(load);
    await service.load();

    const chars = ctx.modules.api<CharactersApi>('characters')!;
    runtime.undo.push(
      chars.groups.register('party', {
        of: (id) => {
          const party = service.partyOf(id);
          return party && { id: String(party.id), members: party.members };
        },
      }),
      chars.progress.distributors.register('parties', service.distribute),
    );
    // The loot rule and the gold split plug into loot when it is on.
    const loot = ctx.modules.api<LootApi>('loot');
    if (loot) {
      runtime.undo.push(
        loot.ownership.register('parties', service.owners),
        loot.goldShares.register('parties', service.goldShare),
      );
    }
    const chat = ctx.modules.api<ChatApi>('chat');
    if (chat) runtime.undo.push(...registerCommands(chat, service));
    // Parties stay within a side, except in shared land (owner, faction-separation).
    const factions = ctx.modules.api<FactionsApi>('factions');
    if (factions) {
      runtime.undo.push(
        service.addInviteCheck('factions', (from, to) =>
          factions.allows(from, to, 'party.invite') ? undefined : 'wrong_faction',
        ),
      );
    }

    // Other players' menus need to know who is in a party (B7.6b).
    const players = ctx.modules.api<PlayersApi>('players');
    if (players) {
      runtime.undo.push(
        players.addFact('party', (id) => {
          const party = service.partyOf(id);
          return party ? String(party.id) : undefined;
        }),
      );
    }

    runtime.undo.push(
      ctx.jobs.every('parties.refresh', runtime.settings.refreshMs, () => service.flush()),
      ctx.jobs.every('parties.sweep', 60_000, () => service.sweep()),
    );
  },

  stop(ctx) {
    const runtime = runtimeOf(ctx);
    for (const undo of runtime.undo.splice(0)) undo();
  },

  serialize: (ctx) => runtimeOf(ctx).service.serialize(),
  restore: (ctx, state) => runtimeOf(ctx).service.takeOver(state),
});
