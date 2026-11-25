import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

/** What an attempt did, in this order. */
export const OUTCOMES = [
  'success',
  'fail',
  'destroyed',
  'restored',
  'restore-failed',
  'reset',
] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** Where an item is for a request: a bag slot, or an equipment slot (its key as tab, slot 0). */
export const WHERE = ['bag', 'worn'] as const;

const spot = c.object({ where: c.u8, tab: c.string, slot: c.u16 });
export type SpotView = CodecType<typeof spot>;

const param = c.object({ key: c.string, value: c.string });

const askedFields = {
  /** The scroll, or the helper used alone (restore, reset). */
  main: spot,
  /** The gear. */
  target: spot,
  /** Helpers used with a scroll (protect, luck, safeguard), from the bag. */
  supports: c.array(spot),
};
const asked = c.object(askedFields);
export type Asked = CodecType<typeof asked>;

const OPS = { direction: 'client' as const, rateLimit: { perSecond: 8, burst: 12 } };

/** Asks what a scroll would do to a piece of gear, without using anything. */
export const previewMessage = defineMessage('enhancement.preview', asked, OPS);

/** Uses it. The request id makes a repeated request apply once. */
export const applyMessage = defineMessage(
  'enhancement.apply',
  c.object({ request: c.string, ...askedFields }),
  OPS,
);

/**
 * The scroll window opens and closes by the server: a scroll smith (an NPC with the
 * `enhancement` role) opened it, or the player walked away from the smith.
 */
export const windowMessage = defineMessage('enhancement.window', c.object({ open: c.bool }), {
  direction: 'server',
});

export const KINDS = ['scroll', 'restore', 'reset'] as const;

/**
 * The server's answer to a preview: the odds for this one scroll on this one piece of gear
 * (the player never gets the tables), or why it cannot be done. Percent values are 0 to 100.
 */
const oddsPayload = c.object({
  ok: c.bool,
  /** When not ok: a string key (`enhancement.error.*`) and its parameters. */
  messageKey: c.string,
  params: c.array(param),
  /** Index in KINDS. */
  kind: c.u8,
  /** The gear, and the scroll item. */
  target: c.f64,
  scrollItem: c.u32,
  stat: c.string,
  gain: c.f64,
  success: c.f64,
  fail: c.f64,
  destroy: c.f64,
  /** The chance of ending with the gear destroyed. */
  lose: c.f64,
  /** Whether a failure uses up a slot. */
  usesSlot: c.bool,
  level: c.u16,
  slots: c.i32,
  /** The slots the gear started with (the most a restore can give back). */
  original: c.i32,
  maxLevel: c.u16,
});
export const oddsMessage = defineMessage('enhancement.odds', oddsPayload, { direction: 'server' });

/** What an attempt did. Sent to the player who made it (and again for a repeated request). */
const resultPayload = c.object({
  request: c.string,
  /** Index in OUTCOMES. */
  outcome: c.u8,
  instance: c.f64,
  /** The gear's item and the scroll's. */
  item: c.u32,
  scrollItem: c.u32,
  stat: c.string,
  gain: c.f64,
  success: c.f64,
  destroy: c.f64,
  levelBefore: c.u16,
  levelAfter: c.u16,
  slotsBefore: c.i32,
  slotsAfter: c.i32,
});
export const resultMessage = defineMessage('enhancement.result', resultPayload, {
  direction: 'server',
});

export type ResultView = CodecType<typeof resultPayload>;
export type OddsView = CodecType<typeof oddsPayload>;

/** A request the server refused: its id, a string key (`enhancement.error.*`) and parameters. */
export const refusedMessage = defineMessage(
  'enhancement.refused',
  c.object({ request: c.string, messageKey: c.string, params: c.array(param) }),
  { direction: 'server' },
);

/**
 * What scrolls added to the gear a character holds, for tooltips: per gear instance, its level
 * (the scrolls that worked) and the stat bonuses they gave. Sent when the character enters
 * and after every attempt.
 */
/** What an item is to the scroll window, in this order: it picks the lists in the window. */
export const ROLES = ['scroll', 'helper', 'restore', 'reset'] as const;
export type Role = (typeof ROLES)[number];

const gearPayload = c.object({
  /** The `menuButton` setting: the client shows a Scrolls button and the N key opens the window. */
  menuButton: c.bool,
  /** Which items are scrolls and helpers: so the window lists only those. No odds. */
  roles: c.array(c.object({ item: c.u32, role: c.u8 })),
  items: c.array(
    c.object({
      instance: c.f64,
      level: c.u16,
      bonuses: c.array(c.object({ stat: c.string, value: c.f32 })),
    }),
  ),
});
export const gearMessage = defineMessage('enhancement.gear', gearPayload, { direction: 'server' });

export type GearView = CodecType<typeof gearPayload>['items'][number];
