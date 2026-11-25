import {
  groundBetween,
  ropeNear,
  supportAt,
  wallBetween,
  type PlatformerMap,
  type Rope,
} from './foothold.js';

/**
 * Platformer movement (design 3.2, side view): the whole of a body's motion in one
 * deterministic step, shared by the server's simulation and the client's prediction so both
 * land on the same pixel.
 *
 * A body has a position (x across, z up), a velocity, and two pieces of state that change
 * how the rules read: the rope it is holding and the one-way foothold it is dropping
 * through. Everything else is derived, so a snapshot can be rebuilt from those five fields.
 *
 * The feel is MapleStory's, not a physics sandbox: fixed walk speed, a fixed jump arc, no
 * air control beyond holding a direction, and falling off every ledge you walk past.
 */

/** Tuning for a body's motion. Per game, in the movement module's settings. */
export interface PlatformerSettings {
  /** Downward pull, pixels per second squared. */
  gravity: number;
  /** Walking speed, pixels per second. */
  walkSpeed: number;
  /** Upward speed a jump starts with, pixels per second. */
  jumpSpeed: number;
  /** The fastest a body falls, pixels per second. */
  maxFall: number;
  /** Climbing speed on a rope or ladder, pixels per second. */
  climbSpeed: number;
  /** How near a rope's x a body must be to take hold of it, in pixels. */
  grabRange: number;
  /** Feet within this of a surface are standing on it, in pixels. */
  footEpsilon: number;
  /** A body drops through this far before it may land on the one-way foothold again. */
  dropClearance: number;
}

/**
 * Defaults chosen to feel like the reference: a 150 px/s walk, a jump that peaks about
 * 110 px up after 0.32 s, and a fall that reaches 900 px/s.
 */
export const PLATFORMER_DEFAULTS: PlatformerSettings = {
  gravity: 2200,
  walkSpeed: 150,
  jumpSpeed: 700,
  maxFall: 900,
  climbSpeed: 90,
  grabRange: 12,
  footEpsilon: 0.5,
  dropClearance: 2,
};

/** A body's simulated state: everything movement owns. */
export interface PlatformerBody {
  x: number;
  z: number;
  vx: number;
  vz: number;
  /** Standing on a surface (so a jump is allowed this frame). */
  grounded: boolean;
  /** The rope being climbed, or null. */
  rope: number | null;
  /** The one-way foothold being dropped through, or null. */
  dropped: number | null;
}

/** One frame of intent. `moveX` is -1, 0 or 1 (or a fraction, which is cut to that range). */
export interface PlatformerInput {
  moveX: number;
  up: boolean;
  down: boolean;
  jump: boolean;
}

export function newBody(x: number, z: number): PlatformerBody {
  return { x, z, vx: 0, vz: 0, grounded: false, rope: null, dropped: null };
}

/** A body standing still, held up by whatever is under it (spawns, warps, tests). */
export function bodyAt(map: PlatformerMap, x: number, z: number): PlatformerBody {
  const support = supportAt(map, x, z);
  const body = newBody(x, z);
  if (support) {
    body.z = support.z;
    body.grounded = true;
  }
  return body;
}

/** The rope a body holds, if it still holds one (a map change can take it away). */
function heldRope(map: PlatformerMap, body: PlatformerBody): Rope | null {
  if (body.rope === null) return null;
  return map.ropes.find((r) => r.id === body.rope) ?? null;
}

/**
 * The longest slice of time one integration may cover, in milliseconds. Gravity integrates
 * once per slice, so a slice that is too long loses arc height: at the server's 50 ms tick a
 * jump peaked 15 px lower than the 111 px it promises, and the client's 16 ms frames would
 * have computed a different arc again. Every caller gets the same answer at any frame size.
 */
const MAX_STEP_MS = 8;

/**
 * One frame of a body's motion: `dtMs` of intent, resolved against the map.
 *
 * The time is cut into slices of at most `MAX_STEP_MS` and each is integrated on its own, so
 * a 50 ms server tick, a 16 ms client frame and a catch-up of 250 ms all follow the same arc
 * (within a fraction of a pixel). The order of the rules is what makes the reference's
 * tricks work: a jump on a rope lets go, holding up or down near a rope takes hold, a jump is
 * spent only when standing, a one-way foothold is passed going up and caught coming down,
 * and down with jump drops through it.
 */
export function stepPlatformer(
  map: PlatformerMap,
  body: PlatformerBody,
  input: PlatformerInput,
  dtMs: number,
  settings: PlatformerSettings = PLATFORMER_DEFAULTS,
): PlatformerBody {
  let out = body;
  let left = Math.max(0, Math.min(dtMs, 250));
  while (left > 0) {
    const slice = Math.min(MAX_STEP_MS, left);
    out = stepOnce(map, out, input, slice, settings);
    left -= slice;
  }
  return out;
}

/** One slice of a body's motion: the whole rule set, over at most `MAX_STEP_MS` of time. */
function stepOnce(
  map: PlatformerMap,
  body: PlatformerBody,
  input: PlatformerInput,
  dtMs: number,
  settings: PlatformerSettings,
): PlatformerBody {
  const dt = Math.max(0, dtMs) / 1000;
  const moveX = Math.max(-1, Math.min(1, Number.isFinite(input.moveX) ? input.moveX : 0));
  const next: PlatformerBody = { ...body };

  // A rope: climbing replaces walking, and a jump lets go of it.
  const rope = heldRope(map, next);
  if (rope) {
    if (input.jump) {
      next.rope = null;
      next.vz = settings.jumpSpeed;
      next.grounded = false;
    } else {
      const climb = (input.up ? 1 : 0) - (input.down ? 1 : 0);
      const low = Math.min(rope.z1, rope.z2);
      const high = Math.max(rope.z1, rope.z2);
      next.vx = 0;
      next.vz = 0;
      next.z = Math.max(low, Math.min(high, next.z + climb * settings.climbSpeed * dt));
      // Climbing off either end leaves the rope: the top is a place to stand, so the usual
      // support rule takes over on the next frame.
      const pastTop = climb > 0 && next.z >= high - 0.001;
      const pastBottom = climb < 0 && next.z <= low + 0.001;
      next.x = rope.x;
      next.grounded = false;
      if (pastTop || pastBottom) next.rope = null;
      return next;
    }
  } else {
    // Taking hold of a rope: up or down beside one.
    if (input.up || input.down) {
      const near = ropeNear(map, next.x, next.z, settings.grabRange);
      // The ends of a rope are where it is left, not taken again: up at the bottom climbs,
      // down at the bottom is standing on the floor, and the two the other way round too.
      const low = near ? Math.min(near.z1, near.z2) : 0;
      const high = near ? Math.max(near.z1, near.z2) : 0;
      const atAnEnd = (input.down && next.z <= low + 1) || (input.up && next.z >= high - 1);
      if (near && !atAnEnd) {
        next.rope = near.id;
        next.x = near.x;
        next.vx = 0;
        next.vz = 0;
        next.grounded = false;
        next.dropped = null;
        return next;
      }
    }

    // Walking: a wall stops the step (the body stays where it is, as on the reference).
    const step = moveX * settings.walkSpeed * dt;
    const targetX = next.x + step;
    if (step !== 0 && !wallBetween(map, next.x, targetX, next.z)) next.x = targetX;
    next.vx = step === 0 ? 0 : moveX * settings.walkSpeed;

    // Jumping off the ground, and dropping through a one-way foothold with down and jump.
    if (input.jump && next.grounded) {
      const support = supportAt(map, next.x, next.z, settings.footEpsilon);
      if (input.down && support?.foothold.oneWay) {
        next.dropped = support.foothold.id;
        next.grounded = false;
        next.vz = 0;
        next.z -= settings.dropClearance;
      } else {
        next.vz = settings.jumpSpeed;
        next.grounded = false;
      }
    }
  }

  // Gravity, then landing on whatever the feet came down through.
  const fromZ = next.z;
  next.vz = Math.max(-settings.maxFall, next.vz - settings.gravity * dt);
  next.z = fromZ + next.vz * dt;

  if (next.vz <= 0) {
    const ground = groundBetween(map, next.x, fromZ, next.z, next.dropped);
    if (ground) {
      next.z = ground.z;
      next.vz = 0;
      next.grounded = true;
      next.dropped = null;
    } else {
      next.grounded = false;
    }
  } else {
    next.grounded = false;
  }

  // Walking on the ground keeps the feet on it (a slope rises under them), and walking off
  // an edge starts the fall at once rather than a frame later.
  if (next.grounded) {
    const support = supportAt(map, next.x, next.z, settings.footEpsilon);
    if (!support) {
      next.grounded = false;
    } else {
      next.z = support.z;
    }
  }

  if (next.z < 0) {
    // Below the map's bottom there is nothing to land on: hold the body at zero.
    next.z = 0;
    next.vz = 0;
    next.grounded = supportAt(map, next.x, 0) !== null;
  }

  return next;
}

/**
 * How high a jump from `settings` reaches, in pixels, and how long it stays up: the two
 * numbers map design and tests care about (about 111 px and 0.64 s on the defaults).
 */
export function jumpArc(settings: PlatformerSettings = PLATFORMER_DEFAULTS): {
  height: number;
  airMs: number;
} {
  const height = (settings.jumpSpeed * settings.jumpSpeed) / (2 * settings.gravity);
  return { height, airMs: Math.round((2 * settings.jumpSpeed * 1000) / settings.gravity) };
}
