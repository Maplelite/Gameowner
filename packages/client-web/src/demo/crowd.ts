import { type CharacterLayer, type Direction, type Look } from '@mmorpg/render-core';
import { floorAt, surfaceClosest, type PlatformerMap } from '@mmorpg/shared';

/** The depth a demo walker stands at: the middle of the 64 px lane. */
const LANE_MID = 32;
/** The highest step a walker takes in its stride: a crowd never climbs a wall. */
const STEP_UP = 48;

/** Deterministic random numbers, so the demo and its tests look the same every run. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

/** The looks a demo crowd wears, and the animation each look attacks with. */
export interface DemoLooks {
  look(n: number, outfit?: number): Look;
  attack(n: number, outfit?: number): string;
}

interface Walker {
  id: number;
  look: number;
  targetX: number;
  /** The height it stands at: the foothold under it, tracked as it walks. */
  z: number;
  wait: number;
  swingIn: number;
}

/** Time between one walker's attacks, ms: now and then, or back to back while fighting. */
const SWING_EVERY = { min: 4000, more: 6000 };
const FIGHT_EVERY = { min: 600, more: 1000 };

/**
 * 100 characters walking the demo lane: the M2 acceptance scene. They walk along x on the
 * level's footholds, each on the one it stands on, so a walker under a ledge stays on the
 * ground instead of being drawn up on the ledge.
 */
export class DemoCrowd {
  private readonly walkers: Walker[] = [];
  private readonly random = rng(42);
  private outfit = 0;
  /** Everyone attacks every second or so (`?fight`, B2.19): weapons nearly always out. */
  private fighting = false;
  /** Reused for every step, so walking allocates nothing. */
  private readonly step: {
    x: number;
    y: number;
    z: number;
    direction: Direction;
    animation: string;
  } = { x: 0, y: LANE_MID, z: 0, direction: 'right', animation: 'walk' };

  constructor(
    private readonly layer: CharacterLayer,
    private readonly level: PlatformerMap,
    private readonly looks: DemoLooks,
    count = 100,
  ) {
    for (let i = 0; i < count; i++) {
      const x = this.randomX();
      const z = floorAt(level, x) ?? 0;
      const look = i % 24;
      const id = layer.add({
        look: looks.look(look),
        x,
        y: LANE_MID,
        z,
        direction: 'right',
        animation: 'walk',
      });
      this.walkers.push({
        id,
        look,
        targetX: this.nextTarget(x, z),
        z,
        wait: this.random() * 2000,
        swingIn: 2000 + this.random() * 6000,
      });
    }
  }

  /** A random x along the lane, clear of its ends. */
  private randomX(): number {
    return 64 + this.random() * Math.max(1, this.level.width - 128);
  }

  /** Where a walker at (x, z) ends up if it walks to toX: its new height, or null. */
  private groundOn(x: number, z: number, toX: number): number | null {
    const steps = Math.max(Math.ceil(Math.abs(toX - x) / 16), 1);
    let at = z;
    for (let i = 1; i <= steps; i++) {
      const surface = surfaceClosest(this.level, x + ((toX - x) * i) / steps, at);
      // No foothold under it, or a step it would have to jump: it cannot walk there.
      if (surface === null || Math.abs(surface - at) > STEP_UP) return null;
      at = surface;
    }
    return at;
  }

  /** A target along the lane it can walk to in one go, or where it stands if none is found. */
  private nextTarget(fromX: number, fromZ: number): number {
    for (let i = 0; i < 8; i++) {
      const x = this.randomX();
      if (this.groundOn(fromX, fromZ, x) !== null) return x;
    }
    return fromX;
  }

  /** The equipment-swap button: every character changes outfit at once. */
  swapEquipment(): void {
    this.outfit++;
    for (const w of this.walkers) {
      this.layer.set(w.id, { look: this.looks.look(w.look, this.outfit) });
    }
  }

  /** Starts or stops the fight: everyone attacks back to back, or now and then. */
  fight(on: boolean): void {
    this.fighting = on;
    const every = on ? FIGHT_EVERY : SWING_EVERY;
    // An attack due later than the new pace comes sooner (a stopped walker stays stopped).
    for (const w of this.walkers)
      if (Number.isFinite(w.swingIn) && w.swingIn > every.min + every.more)
        w.swingIn = this.random() * every.more;
  }

  update(dtMs: number): void {
    const every = this.fighting ? FIGHT_EVERY : SWING_EVERY;
    for (const w of this.walkers) {
      const c = this.layer.get(w.id)!;
      // One look in eight runs (B2.14); the rest walk.
      const gait = w.look % 8 === 3 ? 'run' : 'walk';
      const speed = (gait === 'run' ? 0.13 : 0.06) * dtMs;
      w.swingIn -= dtMs;
      if (w.swingIn <= 0) {
        const attack = this.looks.attack(w.look, this.outfit);
        if (c.animation !== attack) {
          this.layer.set(w.id, { animation: attack });
          w.wait = 480;
          w.swingIn = every.min + this.random() * every.more;
          continue;
        }
      }
      if (w.wait > 0) {
        w.wait -= dtMs;
        if (w.wait <= 0 && c.animation !== gait) this.layer.set(w.id, { animation: gait });
        else if (c.animation === gait) this.layer.set(w.id, { animation: 'idle' });
        continue;
      }
      const dx = w.targetX - c.x;
      if (Math.abs(dx) < speed) {
        // The next target, chosen with a clear path once rather than checked every frame.
        w.targetX = this.nextTarget(c.x, w.z);
        w.wait = this.random() * 1500;
        continue;
      }
      const nextX = c.x + Math.sign(dx) * speed;
      const z = surfaceClosest(this.level, nextX, w.z);
      // Off the end of its ground: it turns to somewhere it can walk to.
      if (z === null || Math.abs(z - w.z) > STEP_UP) {
        w.targetX = this.nextTarget(c.x, w.z);
        w.wait = this.random() * 1500;
        continue;
      }
      const step = this.step;
      step.direction = dx > 0 ? 'right' : 'left';
      step.x = nextX;
      // Gravity holds a walker on the foothold it is on: its height follows that one.
      step.z = z;
      step.animation = gait;
      w.z = z;
      this.layer.set(w.id, step);
    }
  }
}
