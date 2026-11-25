import type { MessageDef } from '@mmorpg/sdk';
import {
  clearTarget,
  cycleTarget,
  RELATIONS,
  selectTarget,
  targetMessage,
  type TargetView,
  type WireRelation,
} from './messages.js';

/**
 * The browser half of targeting: its messages, a small client that keeps the target the
 * server says, and tap picking. No server code, so client-web can bundle it.
 */
export {
  clearTarget,
  cycleTarget,
  RELATIONS,
  selectTarget,
  TARGETING_STRINGS,
  targetMessage,
  type TargetView,
  type WireRelation,
} from './messages.js';

/** The part of client-core's GameClient this needs. */
export interface TargetNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

/** The target as the server last said it, with its relation by name. */
export interface TargetState extends Omit<TargetView, 'relation'> {
  relation: WireRelation;
}

const NONE: TargetState = {
  target: 0,
  relation: 'none',
  color: 0,
  radius: 0,
  attacking: false,
  level: 0,
  hp: 0,
  maxHp: 0,
  panel: false,
  messageKey: '',
};

/**
 * The player's target on this client (design 8.2). It only asks: the server chooses,
 * checks and clears (`targeting.target`), and this keeps what it said.
 */
export class TargetClient {
  private state: TargetState = NONE;
  private heard = 0;
  private readonly listeners = new Set<(state: TargetState) => void>();

  constructor(private readonly net: TargetNet) {
    net.on(targetMessage, (m) => {
      this.heard++;
      this.state = { ...m, relation: RELATIONS[m.relation] ?? 'none' };
      for (const fn of [...this.listeners]) fn(this.state);
    });
  }

  /** The target now (target 0 when none). */
  get current(): Readonly<TargetState> {
    return this.state;
  }

  /** How many `targeting.target` messages came: every request is answered with one. */
  get received(): number {
    return this.heard;
  }

  /** A tap on an entity, or on empty ground (0). */
  select(entity: number): void {
    this.net.send(selectTarget, { entity });
    this.net.flush();
  }

  clear(): void {
    this.net.send(clearTarget, undefined);
    this.net.flush();
  }

  /** The next enemy nearby, or the one before with `back`. */
  cycle(back = false): void {
    this.net.send(cycleTarget, { back });
    this.net.flush();
  }

  /** Calls `fn` on every message from the server. Gives the function that stops it. */
  onChange(fn: (state: TargetState) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
}

export interface PickOptions {
  /** How far from a body a tap still picks it, in map pixels (design 8.2: generous). */
  radius?: number;
  /**
   * How far north of its feet a standing body's middle lands on the ground plane, as the
   * tilted camera sees it: a tap on a sprite's chest is a ground point behind its feet.
   */
  lift?: number;
  /** An entity a tap never picks (the player's own, when it should not). */
  skip?: number;
}

/**
 * The entity a tap picks (design 8.2: a ray onto the ground plane with a generous pick
 * radius): of the entities drawn at `entities`, the one whose body is nearest the ground
 * point the tap hit, within `radius`; 0 when none (empty ground).
 */
export function pickTarget(
  point: { x: number; y: number },
  entities: ReadonlyMap<number, { x: number; y: number }>,
  options: PickOptions = {},
): number {
  const radius = options.radius ?? 28;
  const lift = options.lift ?? 16;
  let best = 0;
  let bestDistance = Infinity;
  for (const [entity, at] of entities) {
    if (entity === options.skip) continue;
    const d = Math.hypot(point.x - at.x, point.y - (at.y - lift));
    if (d <= radius && d < bestDistance) {
      best = entity;
      bestDistance = d;
    }
  }
  return best;
}
