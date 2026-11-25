import type { ComponentType, EntityId, Interest, Point, Space } from '@mmorpg/sdk';
import type { Ownership } from './owner.js';
import type { CoreSpaces } from './spaces.js';

interface Tracked {
  component: ComponentType<unknown>;
  read: (value: unknown) => Point;
}

interface SpaceIndex {
  tick: number;
  cells: Map<string, EntityId[]>;
  positions: Map<EntityId, Point>;
}

/**
 * Generic spatial hash over any entity with a tracked position component (design 2.6:
 * 16x16-tile cells, 3-cell radius). Indexes are rebuilt lazily once per tick.
 */
export class CoreInterest {
  private readonly tracked: Tracked[] = [];
  private readonly indexes = new Map<string, SpaceIndex>();

  constructor(
    readonly cellSize: number,
    readonly radiusCells: number,
    private readonly spaces: CoreSpaces,
    private readonly currentTick: () => number,
    private readonly viewOf: (connectionId: string) => { spaceId: string; entity: EntityId } | null,
    private readonly ownership: Ownership,
  ) {
    spaces.onDestroy.push((s) => this.indexes.delete(s.id));
  }

  forOwner(owner: string): Interest {
    return {
      trackPositions: (component, read) => {
        const entry: Tracked = {
          component: component as ComponentType<unknown>,
          read: read as (v: unknown) => Point,
        };
        this.tracked.push(entry);
        this.ownership.add(owner, () => {
          const i = this.tracked.indexOf(entry);
          if (i >= 0) this.tracked.splice(i, 1);
          this.indexes.clear();
        });
      },
      visibleTo: (id) => this.visibleTo(id),
      near: (spaceId, point, radius) => this.near(spaceId, point, radius),
    };
  }

  private key(cx: number, cy: number): string {
    return `${cx},${cy}`;
  }

  private index(space: Space): SpaceIndex {
    const tick = this.currentTick();
    const cached = this.indexes.get(space.id);
    if (cached && cached.tick === tick) return cached;
    const cells = new Map<string, EntityId[]>();
    const positions = new Map<EntityId, Point>();
    for (const t of this.tracked) {
      for (const e of space.world.query(t.component)) {
        if (positions.has(e)) continue;
        const p = t.read(space.world.get(e, t.component));
        positions.set(e, p);
        const k = this.key(Math.floor(p.x / this.cellSize), Math.floor(p.y / this.cellSize));
        const list = cells.get(k);
        if (list) list.push(e);
        else cells.set(k, [e]);
      }
    }
    const index = { tick, cells, positions };
    this.indexes.set(space.id, index);
    return index;
  }

  positionOf(spaceId: string, entity: EntityId): Point | undefined {
    const space = this.spaces.get(spaceId);
    return space ? this.index(space).positions.get(entity) : undefined;
  }

  /** Entities in cells within `radiusCells` of the point's cell. */
  inCells(spaceId: string, point: Point, radiusCells: number): EntityId[] {
    const space = this.spaces.get(spaceId);
    if (!space) return [];
    const { cells } = this.index(space);
    const cx = Math.floor(point.x / this.cellSize);
    const cy = Math.floor(point.y / this.cellSize);
    const out: EntityId[] = [];
    for (let dx = -radiusCells; dx <= radiusCells; dx++) {
      for (let dy = -radiusCells; dy <= radiusCells; dy++) {
        const list = cells.get(this.key(cx + dx, cy + dy));
        if (list) out.push(...list);
      }
    }
    return out;
  }

  near(spaceId: string, point: Point, radius: number): EntityId[] {
    const space = this.spaces.get(spaceId);
    if (!space) return [];
    const { positions } = this.index(space);
    const r2 = radius * radius;
    return this.inCells(spaceId, point, Math.ceil(radius / this.cellSize)).filter((e) => {
      const p = positions.get(e)!;
      return (p.x - point.x) ** 2 + (p.y - point.y) ** 2 <= r2;
    });
  }

  visibleTo(connectionId: string): EntityId[] {
    const view = this.viewOf(connectionId);
    if (!view) return [];
    const p = this.positionOf(view.spaceId, view.entity);
    if (!p) return [];
    return this.inCells(view.spaceId, p, this.radiusCells);
  }
}
