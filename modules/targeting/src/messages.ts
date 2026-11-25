import { c, defineMessage } from '@mmorpg/sdk';

/**
 * Selects a target by its entity id (design 8.2: a tap or a click on a monster or a player;
 * owner, combat-targeting-input: a party icon too). 0 is a tap on empty ground, which clears
 * the target while `tapGroundClears` is set (the default). The server checks it is there, on the same
 * map, alive, not hidden and in range, and answers with `targeting.target`.
 */
export const selectTarget = defineMessage('targeting.select', c.object({ entity: c.u32 }), {
  direction: 'client',
  rateLimit: { perSecond: 10, burst: 20 },
});

/** Clears the target (the clear-target key or button, design 8.2). */
export const clearTarget = defineMessage('targeting.clear', c.empty, {
  direction: 'client',
  rateLimit: { perSecond: 5, burst: 10 },
});

/**
 * The cycle key (design 8.2): the next enemy nearby, nearest first, or the one before with
 * `back`. The server picks it from where things are on the server.
 */
export const cycleTarget = defineMessage('targeting.cycle', c.object({ back: c.bool }), {
  direction: 'client',
  rateLimit: { perSecond: 10, burst: 20 },
});

/**
 * The player's target now, whenever it changes, and the answer to each request: the entity
 * (0: none), its relation (0 none, 1 enemy, 2 friendly, 3 neutral), the ring's colour
 * (0xrrggbb, from the settings) and size, whether the character is hitting it, and what the
 * target panel shows (B5.9) and whether the game shows that panel at all (`panel`, the
 * `targetPanel` setting, off by default). `messageKey` is empty, or a string key saying why a request was
 * refused (`targeting.error.*`) or the target was lost (`targeting.lost.*`).
 */
export const targetMessage = defineMessage(
  'targeting.target',
  c.object({
    target: c.u32,
    relation: c.u8,
    color: c.u32,
    radius: c.u16,
    attacking: c.bool,
    level: c.u16,
    hp: c.u32,
    maxHp: c.u32,
    panel: c.bool,
    messageKey: c.string,
  }),
  { direction: 'server' },
);

/** What `targeting.target` carries. */
export interface TargetView {
  target: number;
  relation: number;
  color: number;
  radius: number;
  attacking: boolean;
  level: number;
  hp: number;
  maxHp: number;
  /** Whether the HUD shows the target panel (the `targetPanel` setting). */
  panel: boolean;
  messageKey: string;
}

/** The relations `targeting.target` names, by their number on the wire. */
export const RELATIONS = ['none', 'enemy', 'friendly', 'neutral'] as const;
export type WireRelation = (typeof RELATIONS)[number];

/** What a player sees when a request is refused or a target lost (the HUD shows it, B5.9). */
export const TARGETING_STRINGS: Record<string, string> = {
  'targeting.error.far': 'That is too far away.',
  'targeting.error.not_found': 'There is nothing there to select.',
  'targeting.error.dead': 'That is already dead.',
  'targeting.error.none_near': 'There is nothing near to target.',
  'targeting.error.cannot': 'You cannot select a target now.',
  'targeting.error.no_ammo': 'You are out of ammo.',
  'targeting.lost.dead': 'Your target died.',
  'targeting.lost.left': 'Your target left.',
  'targeting.lost.gone': 'Your target is gone.',
  'targeting.lost.hidden': 'Your target vanished.',
  'targeting.lost.far': 'Your target is too far away.',
  'targeting.lost.relation': 'Your target changed sides.',
};
