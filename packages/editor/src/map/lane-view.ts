import type { Foothold, Rope } from '@mmorpg/shared';
import { LANE_SNAP, type LanePoint, type LevelDocument } from './level.js';

/**
 * The lane's own view, and the pointer that draws on it: a side view of the level — x across,
 * z up — with the same snapping the lane document uses, so what a drag draws is what the
 * client will stand a body on. The maths here is plain numbers (no canvas), so the drawing
 * rules are tested without a browser.
 */

/** The part of the lane shown: its bottom-left corner in map pixels, and screen pixels per map pixel. */
export interface LaneView {
  x: number;
  z: number;
  zoom: number;
}

export type LaneTool = 'floor' | 'plate' | 'wall' | 'rope' | 'ladder' | 'erase';

export const LANE_TOOLS: { id: LaneTool; label: string; hint: string }[] = [
  { id: 'floor', label: 'Floor', hint: 'Drag a floor: the ground a body walks on' },
  {
    id: 'plate',
    label: 'Plate',
    hint: 'Drag a one-way plate: jumped up through from below, landed on from above',
  },
  { id: 'wall', label: 'Wall', hint: 'Drag a wall: it stops a walk, and ends a drop' },
  { id: 'rope', label: 'Rope', hint: 'Drag from the ground up to the top of a rope' },
  { id: 'ladder', label: 'Ladder', hint: 'Drag from the ground up to the top of a ladder' },
  { id: 'erase', label: 'Erase', hint: 'Click a foothold or a rope to take it out' },
];

/** A rope is grabbed within this many map pixels of it; a foothold within this many. */
const HIT = 12;

/** Screen pixels for a lane point: z up, so screen y grows downwards. */
export function laneToScreen(view: LaneView, p: LanePoint): { sx: number; sy: number } {
  return { sx: (p.x - view.x) * view.zoom, sy: (view.z - p.z) * view.zoom };
}

/** The lane point under a screen point. */
export function screenToLane(view: LaneView, sx: number, sy: number): LanePoint {
  return { x: view.x + sx / view.zoom, z: view.z - sy / view.zoom };
}

/** The view that shows the whole lane in a canvas, with a margin of one tile. */
export function fitLane(
  width: number,
  height: number,
  canvasWidth: number,
  canvasHeight: number,
  margin = 32,
): LaneView {
  const zoom = Math.min(
    Math.max(1, canvasWidth - margin * 2) / Math.max(1, width),
    Math.max(1, canvasHeight - margin * 2) / Math.max(1, height),
  );
  return {
    x: -(canvasWidth / zoom - width) / 2,
    z: height + (canvasHeight / zoom - height) / 2,
    zoom,
  };
}

/** How far a point is from a segment, in map pixels. */
export function distanceToSegment(p: LanePoint, a: LanePoint, b: LanePoint): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len = dx * dx + dz * dz;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / len));
  return Math.hypot(p.x - (a.x + t * dx), p.z - (a.z + t * dz));
}

/** The foothold under a lane point, if any. */
export function footholdAt(
  footholds: readonly Foothold[],
  p: LanePoint,
  radius = HIT,
): Foothold | null {
  let best: Foothold | null = null;
  let bestDistance = radius;
  for (const f of footholds) {
    const d = distanceToSegment(p, { x: f.x1, z: f.z1 }, { x: f.x2, z: f.z2 });
    if (d <= bestDistance) {
      best = f;
      bestDistance = d;
    }
  }
  return best;
}

/** The rope or ladder under a lane point, if any. */
export function ropeAt(ropes: readonly Rope[], p: LanePoint, radius = HIT): Rope | null {
  let best: Rope | null = null;
  let bestDistance = radius;
  for (const r of ropes) {
    if (p.z < r.z1 - radius || p.z > r.z2 + radius) continue;
    const d = Math.abs(p.x - r.x);
    if (d <= bestDistance) {
      best = r;
      bestDistance = d;
    }
  }
  return best;
}

/**
 * One drag with one tool, writing into the lane document when it is released: a press and a
 * release are the two ends of the foothold (or the climb), so a drag across the map is one
 * piece of ground, not a hundred. A whole drag is one undo step, and a drag that goes nowhere
 * adds nothing.
 */
export class LaneBrush {
  /** Where the drag started (snapped) and where the pointer is now. */
  private start: LanePoint | null = null;
  private last: LanePoint | null = null;
  private drawing = false;

  constructor(
    private readonly level: LevelDocument,
    private readonly tool: LaneTool,
  ) {}

  /** The lane document this brush writes into. */
  get document(): LevelDocument {
    return this.level;
  }

  /** The tool this brush draws with. */
  get toolName(): LaneTool {
    return this.tool;
  }

  /** The line the pointer would draw right now, for showing it under the drag. */
  get rubber(): { from: LanePoint; to: LanePoint } | null {
    if (!this.drawing || !this.start || !this.last || this.tool === 'erase') return null;
    if (this.last.x === this.start.x && this.last.z === this.start.z) return null;
    return { from: this.start, to: this.last };
  }

  down(at: LanePoint): void {
    if (this.tool === 'erase') {
      this.erase(at);
      return;
    }
    this.start = this.snap(at);
    this.last = this.start;
    this.drawing = true;
    this.level.begin();
  }

  move(at: LanePoint): void {
    if (!this.drawing) return;
    this.last = this.snap(at);
  }

  up(at: LanePoint): void {
    if (!this.drawing) return;
    const end = this.snap(at);
    this.drawing = false;
    const start = this.start ?? end;
    this.start = null;
    this.last = null;
    if (this.tool === 'rope' || this.tool === 'ladder') {
      if (start.x !== end.x) return;
      this.level.addRope(start.x, start.z, end.z, this.tool);
    } else if (!(start.x === end.x && start.z === end.z)) {
      this.level.addFoothold(start, end, this.tool === 'plate');
    }
    this.level.end();
  }

  /** A press that never moved: one foothold a tile long (or a climb a body's height). */
  tap(at: LanePoint): void {
    if (this.tool === 'erase') {
      this.erase(at);
      return;
    }
    const p = this.snap(at);
    this.level.begin();
    if (this.tool === 'rope' || this.tool === 'ladder') {
      this.level.addRope(p.x, p.z, p.z + 64, this.tool);
    } else {
      this.level.addFoothold(p, { x: p.x + LANE_SNAP * 2, z: p.z }, this.tool === 'plate');
    }
    this.level.end();
  }

  private erase(at: LanePoint): void {
    const foothold = footholdAt(this.level.map.footholds, at);
    if (foothold) {
      this.level.remove(foothold.id);
      return;
    }
    const rope = ropeAt(this.level.map.ropes, at);
    if (rope) this.level.remove(rope.id);
  }

  private snap(p: LanePoint): LanePoint {
    return {
      x: Math.max(0, Math.min(this.level.width, Math.round(p.x / LANE_SNAP) * LANE_SNAP)),
      z: Math.max(0, Math.min(this.level.height, Math.round(p.z / LANE_SNAP) * LANE_SNAP)),
    };
  }
}
