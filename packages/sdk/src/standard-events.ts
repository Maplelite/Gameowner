import { defineEvent } from './events.js';
import type { EntityId } from './ecs.js';

/**
 * The shared event vocabulary (design review D8). Any module may emit or listen to these
 * without depending on the module that usually emits them: quests can count kills
 * without depending on combat, and shops can open on an NPC tap without depending on
 * npcs. Payloads are plain data: ids, numbers and strings.
 *
 * Events marked global cross processes once channels exist (design 2.26.1).
 * A module's own events, used only by modules that depend on it, stay in that module.
 */

export type DamageKind = 'physical' | 'magic' | 'true';

export interface EntityDamaged {
  spaceId: string;
  target: EntityId;
  source: EntityId | null;
  amount: number;
  kind: DamageKind;
  critical: boolean;
  element?: string;
  /**
   * The damage came from a hit of an attack (rolled: a swing, a skill, a projectile or a
   * zone), not from damage over time, a damage effect or a reflect (B5.4c). Skills' on-hit
   * triggers and counters fire on hits only.
   */
  hit?: boolean;
  /** The hit landed in its attack's tip ring (B5.11): far enough from the attacker for the bonus. */
  tip?: boolean;
  /** The attack was made by a trigger (a proc or a counter): it sets off no other trigger. */
  triggered?: boolean;
}

/**
 * A hit of an attack did nothing to its target (B5.4c): it missed (`dodged`, the target's
 * avoid) or the target blocked it. Counter skills fire on it.
 */
export interface EntityEvaded {
  spaceId: string;
  target: EntityId;
  source: EntityId;
  outcome: 'dodged' | 'blocked';
  /** The attack was made by a trigger (a proc or a counter): it sets off no other trigger. */
  triggered?: boolean;
}

export interface EntityKilled {
  spaceId: string;
  target: EntityId;
  /** The entity that dealt the final blow. */
  killer: EntityId | null;
  /** Damage dealt by each attacker, for loot ownership and EXP shares. */
  contributors: { entity: EntityId; damage: number }[];
  /** Character id when the target is a player. */
  characterId?: number;
  /** Monster definition id when the target is a monster. */
  mobId?: number;
}

export interface CharacterRef {
  characterId: number;
  /** The character's entity while it is in a space. */
  entity?: EntityId;
}

export const standardEvents = {
  // accounts
  /**
   * A player signed in (B3.1b): from which address, and which device (a hash of the
   * browser's device cookie, as `Session.deviceId`). security lists shared devices and
   * networks from it without depending on accounts.
   */
  accountSignedIn: defineEvent<{
    accountId: number;
    remoteAddress: string;
    deviceId: string | null;
  }>('account.signed-in'),
  /**
   * The player asked to delete the account (B3.2b, design 2.26.7). It is signed out
   * everywhere and cannot play; signing in again before `purgeAfter` (ISO time) can keep it.
   */
  accountDeletionRequested: defineEvent<{ accountId: number; purgeAfter: string }>(
    'account.deletion-requested',
  ),
  /**
   * Everything of an account that is connected must be closed (W0s2): a password reset, a deletion
   * request, a device no longer trusted, an account claimed. Emitted by a hub, which holds no game
   * connections, so that the game closes them; `deviceIds` limits it to those devices.
   */
  accountDisconnect: defineEvent<{
    accountId: number;
    reason: string;
    messageKey: string;
    deviceIds?: string[];
  }>('account.disconnect'),
  accountDeletionCancelled: defineEvent<{ accountId: number }>('account.deletion-cancelled'),
  /**
   * The account confirmed its email (B3.1c): by the mailed link, or by signing in with a
   * provider that vouches for it. Until then it cannot trade, send mail, use the auction
   * house or the cash shop, or reset its password.
   */
  accountEmailConfirmed: defineEvent<{ accountId: number }>('account.email-confirmed'),
  /**
   * The recovery window passed and the account is gone for good. Every module drops what it
   * keeps for the account: characters purges its characters (each with `character.purged`),
   * security its logins and flags.
   */
  accountPurged: defineEvent<{ accountId: number }>('account.purged'),

  // combat
  entityDamaged: defineEvent<EntityDamaged>('entity.damaged'),
  entityHealed: defineEvent<{
    spaceId: string;
    target: EntityId;
    source: EntityId | null;
    amount: number;
  }>('entity.healed'),
  entityKilled: defineEvent<EntityKilled>('entity.killed'),
  entityEvaded: defineEvent<EntityEvaded>('entity.evaded'),
  entityRevived: defineEvent<CharacterRef & { spaceId: string }>('entity.revived'),

  // characters and classes
  /** inventory grants `startingItems` (design 5.2.5) and wears those marked `equip` (B9.0). */
  characterCreated: defineEvent<
    CharacterRef & {
      accountId: number;
      startingItems: { item: string; quantity: number; equip?: boolean }[];
    }
  >('character.created'),
  /** Soft delete: the row stays for the recovery window. */
  characterDeleted: defineEvent<CharacterRef & { accountId: number }>('character.deleted'),
  characterRestored: defineEvent<CharacterRef & { accountId: number }>('character.restored'),
  /** The row is gone for good; every module removes its own character_* rows. */
  characterPurged: defineEvent<CharacterRef & { accountId: number }>('character.purged'),
  /**
   * A client entered the world with a character. `resumed`: it took over the character
   * where it still stood after a disconnect (combat logout), so no left-world came between.
   */
  characterEnteredWorld: defineEvent<CharacterRef & { connectionId: string; resumed?: boolean }>(
    'character.entered-world',
  ),
  characterLeftWorld: defineEvent<CharacterRef & { reason: string }>('character.left-world'),
  characterLeveled: defineEvent<CharacterRef & { level: number; previousLevel: number }>(
    'character.leveled',
  ),
  /** A rename (B3.3b): modules that show or keep the name update it. */
  characterRenamed: defineEvent<
    CharacterRef & { accountId: number; name: string; previousName: string }
  >('character.renamed'),
  /** The creation choices changed (the salon, B3.3b): paperdoll builds the look again. */
  characterAppearanceChanged: defineEvent<CharacterRef & { accountId: number }>(
    'character.appearance-changed',
  ),
  /**
   * Every AP the character spent came back (a reset scroll, B3.3b) and its base stats went
   * down by what it bought. Gear that asks for stats checks them again.
   */
  characterStatsReset: defineEvent<CharacterRef & { ap: number }>('character.stats-reset'),
  /**
   * A character's stat modifiers changed (B5.4c): a buff, a passive skill, gear. sessions
   * keeps the character's walking speed in step with its move speed.
   */
  characterStatsChanged: defineEvent<CharacterRef>('character.stats-changed'),
  classAdvanced: defineEvent<CharacterRef & { jobId: number; tier: number }>('class.advanced'),

  // movement and world
  regionEntered: defineEvent<CharacterRef & { spaceId: string; regionId: string }>(
    'region.entered',
  ),
  regionExited: defineEvent<CharacterRef & { spaceId: string; regionId: string }>('region.exited'),
  /** A character arrived in a map space (entered the world, a portal, a warp). */
  mapChanged: defineEvent<
    CharacterRef & { fromSpaceId: string | null; toSpaceId: string; mapId: number }
  >('map.changed'),

  // items
  itemObtained: defineEvent<CharacterRef & { itemId: number; quantity: number; reason: string }>(
    'item.obtained',
  ),
  itemEquipped: defineEvent<CharacterRef & { itemId: number; instanceId: number; slot: string }>(
    'item.equipped',
  ),
  itemUnequipped: defineEvent<CharacterRef & { itemId: number; instanceId: number; slot: string }>(
    'item.unequipped',
  ),
  itemUsed: defineEvent<CharacterRef & { itemId: number; instanceId: number | null }>('item.used'),
  /** A player bought from or sold to a shop (after the sale is done): quests count it. */
  shopTraded: defineEvent<
    CharacterRef & { kind: 'buy' | 'sell'; itemId: number; quantity: number; shopId: number }
  >('shop.traded'),
  itemCrafted: defineEvent<CharacterRef & { itemId: number; quantity: number; recipeId: number }>(
    'item.crafted',
  ),

  // npcs and quests
  /**
   * A player spoke to an NPC, or chose one of its role buttons (B6.6, Review D7). On a talk
   * `role` is unset and `roles` lists every role the NPC offers now (quests count a talk);
   * on a choice `role` names the role picked, `roles` is just it and `params` are its
   * parameters from the NPC definition, for example { shop: '12' }. Role shortcuts (storage,
   * shop, crafting, auction) open their window on the choice, so npcs depends on none of
   * them. `entity` is the player's.
   */
  npcInteracted: defineEvent<
    CharacterRef & {
      spaceId: string;
      npcId: number;
      placementId: string;
      roles: string[];
      /** The role button the player chose; unset when the player only spoke to the NPC. */
      role?: string;
      /** Role parameters from the NPC definition, for example { shop: '12' }. */
      params: Record<string, string>;
    }
  >('npc.interacted'),
  questStarted: defineEvent<CharacterRef & { questId: number }>('quest.started'),
  questCompleted: defineEvent<CharacterRef & { questId: number }>('quest.completed'),
  /** A quest failed (B7.1: an event or the quest's own rule). It can be taken again. */
  questFailed: defineEvent<CharacterRef & { questId: number }>('quest.failed'),
  /** A quest moved to its next step (`step` is the new one, counted from 1). */
  questAdvanced: defineEvent<CharacterRef & { questId: number; step: number }>('quest.advanced'),
  /**
   * An escort reached its goal alive (B7.1b). `key` is the one the asking module gave when it
   * started the escort (quests: `<quest>:<step>:<objective>`).
   */
  escortArrived: defineEvent<CharacterRef & { npcId: number; key: string; spaceId: string }>(
    'escort.arrived',
  ),
  /** An escort died or was left behind (B7.1b). It is gone; the module that asked decides what follows. */
  escortFailed: defineEvent<
    CharacterRef & { npcId: number; key: string; reason: 'died' | 'left_behind' }
  >('escort.failed'),
  /**
   * A switch or a variable of the events module changed (B7.1b): for one character, or for
   * everyone when `characterId` is unset. npcs works out again which NPCs a player sees,
   * since a placement can show only while a switch is on.
   */
  eventValueChanged: defineEvent<{ characterId?: number }>('events.value-changed'),

  // skills
  skillCastStarted: defineEvent<{
    caster: EntityId;
    skillId: number;
    level: number;
    spaceId: string;
  }>('skill.cast.started'),
  skillCastEnded: defineEvent<{
    caster: EntityId;
    skillId: number;
    cancelled: boolean;
    spaceId: string;
  }>('skill.cast.ended'),
  skillLearned: defineEvent<CharacterRef & { skillId: number; level: number }>('skill.learned'),
  /**
   * Every skill point the character spent came back to its tier (a reset scroll, B3.3b),
   * and the skills it bought went down by those levels. Passives and buffs of skills no
   * longer learned end.
   */
  skillPointsReset: defineEvent<CharacterRef & { points: number; skills: number[] }>(
    'skill.points-reset',
  ),
  /**
   * A roll to raise a skill's master level, the cap points stop at (a mastery book or a
   * quest, B5.4d): `raised` when it passed and the cap is now `to`, else it stays `from`.
   * A refused try (the skill level too low, the cap already there) is not a roll.
   */
  skillMasterRolled: defineEvent<
    CharacterRef & { skillId: number; from: number; to: number; raised: boolean }
  >('skill.master-rolled'),

  // social (global)
  partyJoined: defineEvent<CharacterRef & { partyId: number }>('party.joined', { global: true }),
  partyLeft: defineEvent<
    CharacterRef & { partyId: number; reason: 'left' | 'kicked' | 'disbanded' }
  >('party.left', { global: true }),
  /** The lead passed to another member (the leader left, was away too long, or handed it on). */
  partyLeaderChanged: defineEvent<{
    partyId: number;
    leaderCharacterId: number;
    previousCharacterId: number;
  }>('party.leader-changed', { global: true }),
  /** The party ended; its members each got `party.left` with the reason `disbanded` first. */
  partyDisbanded: defineEvent<{ partyId: number; members: number[] }>('party.disbanded', {
    global: true,
  }),
  /**
   * New mail is waiting for a character (B6.4): the opt-in push notifications of B8.21 and
   * the mailbox badge listen. `sender` is who it is from; `attachments` says it carries gold
   * or items.
   */
  mailReceived: defineEvent<
    CharacterRef & { mailId: number; sender: 'player' | 'system'; attachments: boolean }
  >('mail.received', { global: true }),
  guildJoined: defineEvent<CharacterRef & { guildId: number }>('guild.joined', { global: true }),
  guildLeft: defineEvent<CharacterRef & { guildId: number }>('guild.left', { global: true }),
  factionChanged: defineEvent<
    CharacterRef & { factionId: number | null; previousFactionId: number | null }
  >('faction.changed', { global: true }),
};

export type StandardEventName = (typeof standardEvents)[keyof typeof standardEvents]['name'];
