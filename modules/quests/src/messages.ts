import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

/** The states a quest shows in the log and the NPC's offer. */
export const VIEW_STATES = ['available', 'active', 'ready', 'complete', 'failed'] as const;
export type ViewState = (typeof VIEW_STATES)[number];

/** The kinds of objective, in the order of content's OBJECTIVE_KINDS. */
export const KIND_NAMES = [
  'talk',
  'kill',
  'collect',
  'region',
  'use',
  'event',
  'escort',
  'buy',
  'sell',
] as const;

const param = c.object({ key: c.string, value: c.string });

const itemStack = c.object({ item: c.u32, quantity: c.u32 });

const objectiveView = c.object({
  /** Index in KIND_NAMES. */
  kind: c.u8,
  /** The line the quest wrote for it (a string key); empty: the client words it from the kind. */
  text: c.string,
  /** What it is about: an NPC, a monster or an item id, for the client to name. */
  target: c.u32,
  current: c.u32,
  count: c.u32,
});

const stepView = c.object({
  text: c.string,
  /** Done steps stay in the log; steps ahead are not sent. */
  done: c.bool,
  objectives: c.array(objectiveView),
});

const rewardView = c.object({
  exp: c.u32,
  gold: c.u32,
  items: c.array(itemStack),
  /** Items of which the player takes one when handing in. */
  choices: c.array(itemStack),
});

/** One quest as a player sees it: in the log, or in an NPC's offer. */
const questView = c.object({
  id: c.u32,
  name: c.string,
  summary: c.string,
  level: c.u16,
  heading: c.string,
  /** Index in VIEW_STATES. */
  state: c.u8,
  /** The quest repeats (daily, weekly or at once). */
  repeats: c.bool,
  abandonable: c.bool,
  tracked: c.bool,
  /** The NPCs (ids) that give it and take it in; 0: none. */
  giverNpc: c.u32,
  turnInNpc: c.u32,
  steps: c.array(stepView),
  rewards: rewardView,
});

export type QuestView = CodecType<typeof questView>;
export type StepView = CodecType<typeof stepView>;
export type ObjectiveView = CodecType<typeof objectiveView>;
export type RewardView = CodecType<typeof rewardView>;

/** What an item or an NPC is called, so the client needs no content for the log. */
const nameView = c.object({ id: c.u32, name: c.string });

/**
 * The quest log, sent as the character enters and after every change: every quest going,
 * handed in or failed (done ones without their steps), the names the objectives use, and
 * the tracker's choice. It is small: a character has at most `maxActive` quests going.
 */
export const logMessage = defineMessage(
  'quests.log',
  c.object({
    quests: c.array(questView),
    /** Quests the character could take now, each with the NPC that gives it (the log's list). */
    available: c.array(questView),
    /** Quest ids on the tracker, in the order the player pinned them. */
    tracked: c.array(c.u32),
    npcNames: c.array(nameView),
    mobNames: c.array(nameView),
    itemNames: c.array(nameView),
  }),
  { direction: 'server' },
);
export type QuestLog = CodecType<typeof logMessage.codec>;

/**
 * An NPC's quests for one player (the `quests` role's button): what it offers, what is going
 * and what can be handed in. `entity` is the NPC the player speaks to.
 */
export const offerMessage = defineMessage(
  'quests.offer',
  c.object({
    entity: c.u32,
    npc: c.u32,
    npcName: c.string,
    /** True when the player just opened it; a refresh after the player closed it is dropped. */
    fresh: c.bool,
    quests: c.array(questView),
    npcNames: c.array(nameView),
    mobNames: c.array(nameView),
    itemNames: c.array(nameView),
  }),
  { direction: 'server' },
);
export type QuestOffer = CodecType<typeof offerMessage.codec>;

/** The offer window closes (the player walked away, or the NPC went). */
export const offerClosedMessage = defineMessage(
  'quests.offer-closed',
  c.object({ entity: c.u32 }),
  { direction: 'server' },
);

/** What happened to a quest, for the toast: index in NOTICE_KINDS. */
export const NOTICE_KINDS = ['started', 'advanced', 'completed', 'failed', 'abandoned'] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

export const noticeMessage = defineMessage(
  'quests.notice',
  c.object({ kind: c.u8, quest: c.u32, name: c.string }),
  { direction: 'server' },
);

/** A request the server refused, with a string key (`quests.error.*`) and its parameters. */
export const refusedMessage = defineMessage(
  'quests.refused',
  c.object({ messageKey: c.string, params: c.array(param) }),
  { direction: 'server' },
);

/**
 * Where the arrow points (B8.19): a spot on a map for a quest, or `show` false for no arrow.
 * `label` is a string key or plain text for what is there (an NPC's name).
 */
export const pointerMessage = defineMessage(
  'quests.pointer',
  c.object({
    show: c.bool,
    quest: c.u32,
    map: c.u32,
    x: c.f32,
    y: c.f32,
    label: c.string,
    // Its look, from the quest settings (owner, 7 November).
    color: c.string,
    shape: c.string,
    size: c.u8,
    opacity: c.f32,
    distance: c.u16,
    pulse: c.bool,
    outline: c.bool,
  }),
  { direction: 'server' },
);
export type Pointer = CodecType<typeof pointerMessage.codec>;

const OPS = { direction: 'client' as const, rateLimit: { perSecond: 6, burst: 10 } };

/** Takes an offered quest from the NPC the player speaks to. */
export const acceptMessage = defineMessage(
  'quests.accept',
  c.object({ entity: c.u32, quest: c.u32 }),
  OPS,
);

/** Hands in a quest that is ready, to the NPC the player speaks to; `choice` picks a reward item. */
export const turnInMessage = defineMessage(
  'quests.turn-in',
  c.object({ entity: c.u32, quest: c.u32, choice: c.u8 }),
  OPS,
);

export const abandonMessage = defineMessage('quests.abandon', c.object({ quest: c.u32 }), OPS);

/** Pins a quest to the tracker or takes it off. */
export const trackMessage = defineMessage(
  'quests.track',
  c.object({ quest: c.u32, on: c.bool }),
  OPS,
);

/** The player closed the offer window. */
export const closeMessage = defineMessage('quests.close', c.object({ entity: c.u32 }), OPS);

/** Asks for the log again (the window opened after a reconnect). */
export const openMessage = defineMessage('quests.open', c.empty, {
  direction: 'client',
  rateLimit: { perSecond: 2, burst: 4 },
});
