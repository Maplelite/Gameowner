import { c, defineMessage } from '@mmorpg/sdk';

const command = c.object({
  seq: c.u32,
  /** Horizontal intent: -1 west, 0 still, 1 east (a longer vector is cut to 1). */
  moveX: c.f32,
  /**
   * North/south intent, for the P2D mode still switched on for old maps. The platformer
   * ignores it: gravity owns the vertical there.
   */
  moveY: c.f32,
  /** Milliseconds this frame lasted on the client. */
  dtMs: c.u8,
  /** 0 up, 1 left, 2 down, 3 right (the platformer only uses left and right). */
  facing: c.u8,
  actions: c.u16,
  /** A jump pressed this frame (platformer). */
  jump: c.u8,
  /** Holding up or down: climbing a rope or ladder, and dropping through a plate. */
  up: c.u8,
  down: c.u8,
});

/**
 * Client input (design 2.6): the last snapshot tick the client holds (the server bases its
 * deltas on it), and every command the server has not acked yet, one per client frame.
 * Repeating unacked commands survives lost frames; the server skips ones it applied.
 */
export const moveInput = defineMessage(
  'movement.input',
  c.object({ ack: c.u32, commands: c.array(command) }),
  { direction: 'client', rateLimit: { perSecond: 30, burst: 40 } },
);

/** One entity in a snapshot; positions quantized to 1/8 pixel. */
const entityState = c.object({
  id: c.u32,
  x: c.position,
  y: c.position,
  z: c.position,
  facing: c.u8,
});

/**
 * What a client sees, each tick (design 2.6): entities that changed since `base`, a
 * snapshot the client acked (0: everything), and entities gone since then. `ack` is the
 * last input applied for the client's own entity, `you`, for reconciliation.
 */
export const moveSnapshot = defineMessage(
  'movement.snapshot',
  c.object({
    tick: c.u32,
    base: c.u32,
    ack: c.u32,
    you: c.u32,
    /** The client's speed, for prediction. */
    speed: c.f32,
    /** Changes when the server teleports the client: drop the prediction. */
    teleports: c.u8,
    /** The server's own body, so a replay of a jump starts from the same velocity. */
    vz: c.f32,
    /** 1 standing on a foothold. */
    grounded: c.u8,
    /** The rope being climbed, or 255 for none. */
    rope: c.u8,
    entities: c.array(entityState),
    removed: c.array(c.u32),
  }),
  { direction: 'server' },
);

export type MoveCommand = {
  seq: number;
  moveX: number;
  moveY: number;
  dtMs: number;
  facing: number;
  actions: number;
  /** A jump pressed this frame (platformer). */
  jump: number;
  /** Holding up or down (ropes, ladders, dropping through a plate). */
  up: number;
  down: number;
};

export type EntityState = { id: number; x: number; y: number; z: number; facing: number };
export type MoveSnapshot = {
  tick: number;
  base: number;
  ack: number;
  you: number;
  speed: number;
  teleports: number;
  /** The client's vertical speed on the server, for prediction. */
  vz: number;
  /** 1 when the client stands on a foothold. */
  grounded: number;
  /** The rope the client climbs, or 255. */
  rope: number;
  entities: EntityState[];
  removed: number[];
};
