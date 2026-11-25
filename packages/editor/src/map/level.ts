import type { Foothold, PlatformerMap, Rope } from '@mmorpg/shared';

/**
 * The lane: a side-scrolling map's physics as the editor edits it — footholds (the ground a
 * body stands on, slopes, one-way plates and walls) and ropes. Tiles come later; this is what
 * the client's side view and the server's simulation both read.
 *
 * Points snap to half a tile (16 px) and stay inside the level, and every edit can be undone,
 * a whole drag at a time.
 */

/** The grid a lane point snaps to: half of a 32 px tile. */
export const LANE_SNAP = 16;

export interface LanePoint {
  x: number;
  z: number;
}

export type RopeKind = 'rope' | 'ladder';

interface Edit {
  kind: 'foothold' | 'rope';
  item: Foothold | Rope;
  /** Added by the edit (undone by removing it) or removed by it (undone by putting it back). */
  added: boolean;
}

const snap = (v: number) => Math.round(v / LANE_SNAP) * LANE_SNAP;
const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));

/** A level's lane, edited and undone as one document. */
export class LevelDocument {
  private footholds: Foothold[] = [];
  private ropes: Rope[] = [];
  private lastId = 0;
  private readonly undoStack: Edit[][] = [];
  private readonly redoStack: Edit[][] = [];
  /** The drag in progress: its edits undo together. */
  private stroke: Edit[] | null = null;
  private readonly listeners = new Set<() => void>();
  /** Edits since load or the last save. */
  edits = 0;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {}

  /** The lane as the client and the server read it. */
  get map(): PlatformerMap {
    return {
      width: this.width,
      height: this.height,
      footholds: [...this.footholds],
      ropes: [...this.ropes],
    };
  }

  get footholdCount(): number {
    return this.footholds.length;
  }

  get ropeCount(): number {
    return this.ropes.length;
  }

  /** The lane as one string, so an unchanged lane is not written again. */
  get signature(): string {
    return JSON.stringify(this.toJSON());
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Called after every change, undo and redo. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Starts a drag: everything until end() undoes in one step. */
  begin(): void {
    this.stroke = [];
  }

  end(): void {
    if (this.stroke && this.stroke.length > 0) {
      this.undoStack.push(this.stroke);
      this.redoStack.length = 0;
    }
    this.stroke = null;
  }

  /**
   * A foothold between two points, snapped and kept inside the level. A foothold with no
   * length (both ends on one point) is refused: it would support nothing.
   */
  addFoothold(a: LanePoint, b: LanePoint, oneWay = false): number | undefined {
    const p = this.point(a);
    const q = this.point(b);
    if (p.x === q.x && p.z === q.z) return undefined;
    // A floor runs left to right; a wall keeps the direction it was drawn in.
    const left = p.x <= q.x ? p : q;
    const right = p.x <= q.x ? q : p;
    const f: Foothold = {
      id: ++this.lastId,
      x1: left.x,
      z1: left.z,
      x2: right.x,
      z2: right.z,
      oneWay,
    };
    this.apply({ kind: 'foothold', item: f, added: true });
    return f.id;
  }

  /** A rope or ladder at x between two heights; one point again is refused. */
  addRope(x: number, z1: number, z2: number, kind: RopeKind = 'rope'): number | undefined {
    const low = this.point({ x, z: Math.min(z1, z2) });
    const high = this.point({ x, z: Math.max(z1, z2) });
    if (low.z === high.z) return undefined;
    const r: Rope = { id: ++this.lastId, x: low.x, z1: low.z, z2: high.z, kind };
    this.apply({ kind: 'rope', item: r, added: true });
    return r.id;
  }

  /**
   * Replaces the lane with one loaded from content (a map opened for editing): its footholds
   * and ropes as stored, a clean undo history and nothing unsaved.
   */
  load(data: { footholds?: readonly Foothold[]; ropes?: readonly Rope[] }): void {
    this.footholds = (data.footholds ?? []).map((f) => ({ ...f }));
    this.ropes = (data.ropes ?? []).map((r) => ({ ...r }));
    for (const f of this.footholds) this.lastId = Math.max(this.lastId, f.id);
    for (const r of this.ropes) this.lastId = Math.max(this.lastId, r.id);
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.stroke = null;
    this.edits = 0;
    this.emit();
  }

  /** Takes a foothold or a rope out by its id. */
  remove(id: number): boolean {
    const f = this.footholds.find((x) => x.id === id);
    if (f) {
      this.apply({ kind: 'foothold', item: f, added: false });
      return true;
    }
    const r = this.ropes.find((x) => x.id === id);
    if (r) {
      this.apply({ kind: 'rope', item: r, added: false });
      return true;
    }
    return false;
  }

  undo(): boolean {
    const edits = this.undoStack.pop();
    if (!edits) return false;
    for (let i = edits.length - 1; i >= 0; i--) this.revert(edits[i]!);
    this.redoStack.push(edits);
    this.edits++;
    this.emit();
    return true;
  }

  redo(): boolean {
    const edits = this.redoStack.pop();
    if (!edits) return false;
    for (const e of edits) this.apply(e, false);
    this.undoStack.push(edits);
    this.edits++;
    this.emit();
    return true;
  }

  toJSON(): { width: number; height: number; footholds: Foothold[]; ropes: Rope[] } {
    return {
      width: this.width,
      height: this.height,
      footholds: [...this.footholds],
      ropes: [...this.ropes],
    };
  }

  static fromJSON(data: {
    width: number;
    height: number;
    footholds?: readonly Foothold[];
    ropes?: readonly Rope[];
  }): LevelDocument {
    const level = new LevelDocument(data.width, data.height);
    for (const f of data.footholds ?? []) level.footholds.push({ ...f });
    for (const r of data.ropes ?? []) level.ropes.push({ ...r });
    for (const f of level.footholds) level.lastId = Math.max(level.lastId, f.id);
    for (const r of level.ropes) level.lastId = Math.max(level.lastId, r.id);
    return level;
  }

  private point(p: LanePoint): LanePoint {
    return {
      x: clamp(snap(p.x), this.width),
      z: clamp(snap(p.z), this.height),
    };
  }

  /** Applies one edit (unless `record` is false, as when redoing) and tells the listeners. */
  private apply(edit: Edit, record = true): void {
    if (edit.kind === 'foothold') {
      const f = edit.item as Foothold;
      if (edit.added) this.footholds.push(f);
      else this.footholds = this.footholds.filter((x) => x.id !== f.id);
    } else {
      const r = edit.item as Rope;
      if (edit.added) this.ropes.push(r);
      else this.ropes = this.ropes.filter((x) => x.id !== r.id);
    }
    if (record) {
      this.record(edit);
      this.emit();
    }
  }

  private revert(edit: Edit): void {
    if (edit.kind === 'foothold') {
      const f = edit.item as Foothold;
      if (edit.added) this.footholds = this.footholds.filter((x) => x.id !== f.id);
      else this.footholds.push(f);
    } else {
      const r = edit.item as Rope;
      if (edit.added) this.ropes = this.ropes.filter((x) => x.id !== r.id);
      else this.ropes.push(r);
    }
  }

  private record(edit: Edit): void {
    this.edits++;
    if (this.stroke) {
      this.stroke.push(edit);
      return;
    }
    this.undoStack.push([edit]);
    this.redoStack.length = 0;
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}
