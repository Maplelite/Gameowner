import { type CharacterLayer, type Direction, type Look } from '@mmorpg/render-core';
import { crossesCliff, surfaceZ, type MapGrid } from '@mmorpg/shared';

/**
 * Points around a walker's feet (pixels) that must be free ground: a little to each side,
 * and further behind (north), where the top of its sprite leans.
 */
const ROOM = [
  [0, 0],
  [-14, 0],
  [14, 0],
  [0, -36],
  [-14, -36],
  [14, -36],
] as const;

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
  target: { x: number; y: number };
  wait: number;
  swingIn: number;
}

/** Time between one walker's attacks, ms: now and then, or back to back while fighting. */
const SWING_EVERY = { min: 4000, more: 6000 };
const FIGHT_EVERY = { min: 600, more: 1000 };

/** 100 characters wandering the demo field: the M2 acceptance scene. */
export class DemoCrowd {
  private readonly walkers: Walker[] = [];
  private readonly random = rng(42);
  private outfit = 0;
  /** Everyone attacks every second or so (`?fight`, B2.19): weapons nearly always out. */
  private fighting = false;
  /** Reused for every step and every target tried, so walking allocates nothing. */
  private readonly candidate = { x: 0, y: 0 };
  private readonly step: {
    x: number;
    y: number;
    z: number;
    direction: Direction;
    animation: string;
  } = { x: 0, y: 0, z: 0, direction: 'down', animation: 'walk' };

  constructor(
    private readonly layer: CharacterLayer,
    private readonly map: MapGrid,
    private readonly looks: DemoLooks,
    count = 100,
  ) {
    for (let i = 0; i < count; i++) {
      const at = this.randomPoint({ x: 0, y: 0 });
      const look = i % 24;
      const id = layer.add({
        look: looks.look(look),
        ...at,
        z: surfaceZ(map, at.x, at.y),
        direction: 'down',
        animation: 'walk',
      });
      this.walkers.push({
        id,
        look,
        target: this.nextTarget(at, { x: 0, y: 0 }),
        wait: this.random() * 2000,
        swingIn: 2000 + this.random() * 6000,
      });
    }
  }

  /**
   * Free ground with room around it: a walker never stands pressed against a wall, hedge
   * or fountain, where its sprite (leaning back with the camera) would sink into it.
   */
  private walkable(x: number, y: number): boolean {
    const ts = this.map.size.tileSize;
    if (!this.map.inBounds(Math.floor(x / ts), Math.floor(y / ts))) return false;
    for (let i = 0; i < ROOM.length; i++)
      if (this.map.solidAt(x + ROOM[i]![0], y + ROOM[i]![1])) return false;
    return true;
  }

  /** A random walkable point, written into `out` (walkers pick targets all the time). */
  private randomPoint(out: { x: number; y: number }): { x: number; y: number } {
    for (;;) {
      out.x = 64 + this.random() * (this.map.pixelWidth - 128);
      out.y = 96 + this.random() * (this.map.pixelHeight - 160);
      if (this.walkable(out.x, out.y)) return out;
    }
  }

  /**
   * A random point reachable in a straight line, or where it stands when none is found,
   * written into `out`.
   */
  private nextTarget(
    from: { x: number; y: number },
    out: { x: number; y: number },
  ): { x: number; y: number } {
    const p = this.candidate;
    for (let i = 0; i < 8; i++) {
      this.randomPoint(p);
      if (this.clearPath(from, p)) {
        out.x = p.x;
        out.y = p.y;
        return out;
      }
    }
    out.x = from.x;
    out.y = from.y;
    return out;
  }

  /** A straight walk with no wall and no cliff: the stairs lead onto the plateau. */
  private clearPath(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
    if (crossesCliff(this.map, a, b)) return false;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const steps = Math.ceil(Math.sqrt(dx * dx + dy * dy) / 8);
    for (let i = 1; i <= steps; i++) {
      if (!this.walkable(a.x + (dx * i) / steps, a.y + (dy * i) / steps)) return false;
    }
    return true;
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
      const dx = w.target.x - c.x;
      const dy = w.target.y - c.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < speed) {
        // The next target, chosen with a clear path once rather than checked every frame.
        this.nextTarget(c, w.target);
        w.wait = this.random() * 1500;
        continue;
      }
      const step = this.step;
      step.direction =
        Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
      step.x = c.x + (dx / dist) * speed;
      step.y = c.y + (dy / dist) * speed;
      step.z = surfaceZ(this.map, step.x, step.y);
      step.animation = gait;
      this.layer.set(w.id, step);
    }
  }
}
