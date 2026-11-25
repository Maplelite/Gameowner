import { c, defineMessage } from '@mmorpg/sdk';

const command = c.object({
  seq: c.u32,
  moveX: c.f32,
  moveY: c.f32,
  /** Milliseconds this frame lasted on the client. */
  dtMs: c.u8,
  /** 0 up, 1 left, 2 down, 3 right. */
  facing: c.u8,
  actions: c.u16,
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
};

export type EntityState = { id: number; x: number; y: number; z: number; facing: number };
export type MoveSnapshot = {
  tick: number;
  base: number;
  ack: number;
  you: number;
  speed: number;
  teleports: number;
  entities: EntityState[];
  removed: number[];
};
