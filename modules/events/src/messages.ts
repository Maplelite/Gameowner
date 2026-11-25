import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

const rect = c.object({ x: c.f32, y: c.f32, w: c.f32, h: c.f32 });

/**
 * The art of an object look (`object:<set>/<object>`), so the client draws it without
 * downloading the whole object set: the set's image and size, and where the object is in it.
 */
const art = c.object({
  /** `<set>/<object>`, the same for the same art. */
  key: c.string,
  url: c.string,
  width: c.u32,
  height: c.u32,
  sprite: rect,
  foot: c.object({ x: c.f32, y: c.f32 }),
  shadow: c.optional(rect),
});

export type ObjectArt = CodecType<typeof art>;

/**
 * Which event an entity is, as one player sees it (B6.8): the `events.event` id, its name (a
 * string key, for the context button), its square, and its active page for this player: the
 * page number (0 for none: nothing to draw or use), its look (`object:<set>/<object>` with
 * its `art`, a sprite in an NPC's format, or empty), whether it blocks this player, its
 * priority (0 below, 1 same, 2 above characters), its trigger (an index into `TRIGGERS`;
 * `none` for a page with nothing to run) and how far outside its square the action key
 * reaches. Sent the first time the entity comes into view and again whenever any of it
 * changes for this player (a chest opened, a key picked up).
 */
export const eventInfo = defineMessage(
  'events.info',
  c.object({
    entity: c.u32,
    event: c.u32,
    name: c.string,
    size: c.f32,
    page: c.u8,
    look: c.string,
    art: c.optional(art),
    solid: c.bool,
    priority: c.u8,
    trigger: c.u8,
    range: c.f32,
  }),
  { direction: 'server' },
);

export type EventInfo = CodecType<typeof eventInfo.codec>;

/** Using an event was refused, or its run failed: the string key, and the server's words. */
export const refusedMessage = defineMessage(
  'events.refused',
  c.object({ entity: c.u32, messageKey: c.string, text: c.string }),
  { direction: 'server' },
);

/** The player uses an event (the action key, a click or a tap). */
export const actMessage = defineMessage('events.act', c.object({ entity: c.u32 }), {
  direction: 'client',
  rateLimit: { perSecond: 4, burst: 4 },
});

/**
 * The player's answer to the run waiting for it (B6.9's messages and choices: the page read,
 * the choice picked). A run waits for one with a command that returns `prompt`.
 */
export const answerMessage = defineMessage(
  'events.answer',
  c.object({ run: c.u32, answer: c.i32 }),
  { direction: 'client', rateLimit: { perSecond: 8, burst: 8 } },
);

/** The kinds of `events.dialog`, as the numbers sent. */
/** `narration`: text pages shown large over the whole screen, with no box (a scene's words). */
export const DIALOG_KINDS = ['text', 'choices', 'number', 'narration'] as const;
export type DialogKind = (typeof DIALOG_KINDS)[number];

/**
 * What an event run shows its player (B6.9): pages of text, a question with choices, or a
 * number to enter. `entity` is the speaker (an NPC or the event itself, 0 for none) and
 * `name` replaces its own name when set. Text is a string key or plain text; `values` fills
 * its `{name}` places, worked out by the server (the player's name, a variable). The
 * player answers with `events.answer`: 0 for text read, the choice's number, the number
 * entered; -1 for the box closed (a choice with a cancel branch takes that branch). `cancel`
 * is that branch's choice number, or -1 for none.
 */
export const dialogMessage = defineMessage(
  'events.dialog',
  c.object({
    run: c.u32,
    kind: c.u8,
    entity: c.u32,
    name: c.string,
    pages: c.array(c.string),
    choices: c.array(c.string),
    cancel: c.i32,
    digits: c.u8,
    initial: c.i32,
    values: c.array(c.object({ name: c.string, value: c.string })),
  }),
  { direction: 'server' },
);

export type EventDialog = CodecType<typeof dialogMessage.codec>;

/** The screen effects a run can show its player, by number (`events.screen`). */
export const SCREEN_EFFECTS = [
  'fade-out',
  'fade-in',
  'flash',
  'tint',
  'shake',
  'clear',
  'weather',
] as const;
/**
 * The weather a `weather` screen effect shows over a scene (its message carries the name in
 * `color` and the opacity in `strength`); `map` gives back the map's own weather.
 */
export const SCENE_WEATHER = ['map', 'none', 'rain', 'snow', 'fog', 'leaves'] as const;
export type ScreenEffect = (typeof SCREEN_EFFECTS)[number];

/**
 * A screen effect for the run's player (owner, 19 November: the opening scene fades to white):
 * fade the screen to a colour or back from it, flash it, tint it, shake it, or clear a tint, over
 * `ms`; `strength` is how strong a tint or a shake is, 0 to 100.
 */
export const screenMessage = defineMessage(
  'events.screen',
  c.object({ effect: c.u8, color: c.string, ms: c.u32, strength: c.u8 }),
  { direction: 'server' },
);
export type ScreenMessage = CodecType<typeof screenMessage.codec>;

/** A run ended: its dialogue box closes. */
export const dialogCloseMessage = defineMessage('events.dialog-close', c.object({ run: c.u32 }), {
  direction: 'server',
});
