import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

/**
 * Which NPC an entity is, as one player sees it (B6.6): the `npcs.npc` id, its name (a
 * string key), look (its `sprite` text: `sheet:<name>` or paper-doll layers), size, the
 * range to speak to it, the marker over its head for this player (an index into
 * `MARKERS`), whether this player sees it at all (the placement's `show_if`) and the
 * animation it plays while it stands, and its HP when it fights or is escorted. Sent the
 * first time the entity comes into view, and again when the marker or `shown` changes.
 */
export const npcInfo = defineMessage(
  'npcs.info',
  c.object({
    entity: c.u32,
    npc: c.u32,
    name: c.string,
    look: c.string,
    radius: c.f32,
    range: c.f32,
    marker: c.u8,
    shown: c.bool,
    /** The animation it plays while it stands (`IDLE_ANIMATIONS`). */
    idle: c.string,
    /** A guard's or an escort's HP and maximum as combat has them now; 0 and 0 for any other NPC. */
    hp: c.u32,
    maxHp: c.u32,
    /** False for an animal: it is not clickable and opens no dialogue. */
    talk: c.bool,
  }),
  { direction: 'server' },
);

export type NpcInfo = CodecType<typeof npcInfo.codec>;

/** One role button under the greeting: the role and its label's string key. */
const button = c.object({ role: c.string, label: c.string });

export type RoleButton = CodecType<typeof button>;

/**
 * The NPC answers a player who spoke to it: who it is (its name and look, for the
 * dialogue box's portrait), its greeting (a string key) and its role buttons.
 */
export const dialogueMessage = defineMessage(
  'npcs.dialogue',
  c.object({
    entity: c.u32,
    npc: c.u32,
    name: c.string,
    look: c.string,
    text: c.string,
    buttons: c.array(button),
  }),
  { direction: 'server' },
);

export type DialogueView = CodecType<typeof dialogueMessage.codec>;

/**
 * The NPC says a line over its head (its `say` lines, one after another, or a line something
 * made it say): every player who sees it draws the balloon for `ms`, as MapleStory does
 * (owner, reference v83). `text` is a string key, translated by the client.
 */
export const npcSay = defineMessage(
  'npcs.say',
  c.object({ entity: c.u32, text: c.string, ms: c.u32 }),
  { direction: 'server' },
);

export type NpcSayView = CodecType<typeof npcSay.codec>;

/** The server ended the conversation: the player walked away, changed maps or the NPC went. */
export const closedMessage = defineMessage('npcs.closed', c.object({ entity: c.u32 }), {
  direction: 'server',
});

/** A talk or a role was refused, with the string key that says why. */
export const refusedMessage = defineMessage(
  'npcs.refused',
  c.object({ entity: c.u32, messageKey: c.string }),
  { direction: 'server' },
);

/** The player speaks to an NPC (a click, a tap or the context key). */
export const talkMessage = defineMessage('npcs.talk', c.object({ entity: c.u32 }), {
  direction: 'client',
  rateLimit: { perSecond: 4, burst: 4 },
});

/** The player chose a role button of the NPC it is speaking to. */
export const roleMessage = defineMessage('npcs.role', c.object({ entity: c.u32, role: c.string }), {
  direction: 'client',
  rateLimit: { perSecond: 4, burst: 4 },
});

/** The player closed the dialogue box. */
export const closeMessage = defineMessage('npcs.close', c.object({ entity: c.u32 }), {
  direction: 'client',
  rateLimit: { perSecond: 4, burst: 8 },
});
