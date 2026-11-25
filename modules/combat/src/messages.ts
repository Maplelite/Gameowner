import { c, defineMessage } from '@mmorpg/sdk';

/**
 * A basic attack (design 2.10.2 point 6) facing a direction (0 up, 1 left, 2 down, 3
 * right). `tick` is the snapshot tick the client was showing; the server rewinds targets to
 * it for lag compensation, at most movement's history.
 */
export const basicAttack = defineMessage('combat.attack', c.object({ tick: c.u32, facing: c.u8 }), {
  direction: 'client',
  rateLimit: { perSecond: 10, burst: 15 },
});

/**
 * A hit, a miss or a block, to every client on the map: damage numbers and the target's HP
 * bar (owner: normal, critical or miss, plus block; each hit of a multi-hit attack is its
 * own message, so its numbers stack). `amount` is the HP it took; `absorbed` what shields
 * and a mana shield took instead. `reflected` marks damage a target sent back to its
 * attacker; `hit` is false for damage that is not a hit (damage over time, a damage
 * effect), which has its own number style (design 9.2).
 */
export const hitMessage = defineMessage(
  'combat.hit',
  c.object({
    source: c.u32,
    target: c.u32,
    amount: c.u32,
    critical: c.bool,
    missed: c.bool,
    hp: c.u32,
    maxHp: c.u32,
    blocked: c.bool,
    reflected: c.bool,
    absorbed: c.u32,
    hit: c.bool,
  }),
  { direction: 'server' },
);

/**
 * HP healed, to every client on the map (B5.9): the heal's number (heals never crit) and the
 * target's HP bar. Regeneration and a level-up's refill send none.
 */
export const healedMessage = defineMessage(
  'combat.healed',
  c.object({ source: c.u32, target: c.u32, amount: c.u32, hp: c.u32, maxHp: c.u32 }),
  { direction: 'server' },
);

/**
 * A hit reaction (B5.1c), to every client on the map: the target stands at (x, y) after any
 * push, flinches for `flinchMs` (the hurt animation) and cannot be hit for `blinkMs` (drawn
 * blinking, B5.9b). A revive sends one with only `blinkMs`. Positions still come from
 * movement's snapshots; these are for the look.
 */
export const reactionMessage = defineMessage(
  'combat.reaction',
  c.object({ target: c.u32, x: c.f32, y: c.f32, flinchMs: c.u32, blinkMs: c.u32 }),
  { direction: 'server' },
);

/** An entity died: clients play the death and stop targeting it. */
export const diedMessage = defineMessage(
  'combat.died',
  c.object({ target: c.u32, killer: c.u32 }),
  { direction: 'server' },
);

/**
 * An entity came back to life (B5.9b): a revive or a wake-up, to every client on its map and
 * its own. Clients stand the body up again; until then it lies dead, even while it moves.
 */
export const revivedMessage = defineMessage('combat.revived', c.object({ target: c.u32 }), {
  direction: 'server',
});

/**
 * The player's own HP: on entering the world, and whenever it or its maximum changes
 * (regeneration, heals, shields, damage, a buff). `dead` until it wakes up (B5.9).
 */
export const healthMessage = defineMessage(
  'combat.health',
  c.object({ hp: c.u32, maxHp: c.u32, shield: c.u32, dead: c.bool }),
  { direction: 'server' },
);

/**
 * A projectile set off or changed course (a bounce, homing): clients fly it straight from
 * here at this angle (radians) and speed until told again.
 */
export const projectileMessage = defineMessage(
  'combat.projectile',
  c.object({
    id: c.u32,
    owner: c.u32,
    x: c.f32,
    y: c.f32,
    angle: c.f32,
    speed: c.f32,
    radius: c.f32,
  }),
  { direction: 'server' },
);

/** A projectile ended: hit its last target, a wall, its range or its lifetime. */
export const projectileEndMessage = defineMessage(
  'combat.projectile-end',
  c.object({ id: c.u32, x: c.f32, y: c.f32, exploded: c.bool }),
  { direction: 'server' },
);

/**
 * A basic attack went off (B5.9b), to every client on the map: the attacker plays its
 * weapon type's `animation` (empty: the client's own choice) facing `facing` (radians),
 * so everyone sees other players' and monsters' swings. A refused attack sends nothing.
 */
export const swingMessage = defineMessage(
  'combat.swing',
  c.object({ attacker: c.u32, facing: c.f32, animation: c.string }),
  { direction: 'server' },
);

/**
 * The shapes a telegraph's `shape` names, by index (B5.9b: clients decode it with this
 * list).
 */
export const TELEGRAPH_SHAPES = ['circle', 'arc', 'rectangle', 'line', 'ring'] as const;

/**
 * A ground zone's telegraph (design 9.5): where it will hit and when. `shape`: 0 circle
 * (a = radius), 1 arc (a = radius, b = degrees), 2 rectangle and 3 line (a = length,
 * b = width), 4 ring (a = inner, b = outer); a box shows as a rectangle from its back edge,
 * and a union as a circle of its reach.
 */
export const telegraphMessage = defineMessage(
  'combat.telegraph',
  c.object({
    id: c.u32,
    x: c.f32,
    y: c.f32,
    facing: c.f32,
    shape: c.u8,
    a: c.f32,
    b: c.f32,
    delayMs: c.u32,
    durationMs: c.u32,
  }),
  { direction: 'server' },
);

/**
 * A basic attack the server did not make because the weapon's ammo is gone (owner, 8
 * November: the bow with no arrows must say so, not do nothing). `ammo` is the ammo type of
 * the weapon; the client names it ("No arrows.") from what it knows of the bag. Sent at most
 * about once a second to a client that keeps pressing.
 */
export const outOfAmmoMessage = defineMessage('combat.out-of-ammo', c.object({ ammo: c.string }), {
  direction: 'server',
});

/**
 * A basic attack refused for want of a target (B5.5b, targeting's `requireTarget`): the
 * client says why (`reason` 0 no target, 1 too far; "No target", "Too far"), at most about once a second to a client that
 * keeps pressing. The swing is not made, so there is nothing else to show.
 */
export const attackRefusedMessage = defineMessage(
  'combat.attack-refused',
  c.object({ reason: c.u8 }),
  { direction: 'server' },
);

/** The words damage numbers show (B5.9): a miss and a block have no number. */
export const NUMBER_STRINGS: Record<string, string> = {
  'combat.number.miss': 'MISS',
  'combat.number.block': 'BLOCK',
  // {ammo} is the ammo's name in lower case ("arrows"), or "ammo" when the bag does not say.
  'combat.error.no_ammo': 'No {ammo}.',
  'combat.ammo.generic': 'ammo',
  'combat.error.no_target': 'No target. Select an enemy or move closer.',
  'combat.error.too_far': 'Too far away.',
};
