import {
  circleBlocked,
  decodeChunks,
  type ConditionRegistry,
  type MapGrid,
  type ValidationContext,
} from '@mmorpg/sdk';
import { mapChunks, maps } from '@mmorpg/module-core-world';
import { commonEvents, mapEvents } from '@mmorpg/module-events';
import { npcDefs, placements, type PlacementRow } from './content.js';
import type { Roles } from './roles.js';

/**
 * Publish checks (design 2.12.7): every placement names an NPC and a map that exist and
 * stands on the map, its condition is known, every role is one a module offers with good
 * parameters (a role of a module that is off is a warning: it is skipped), and an NPC with
 * nothing to say and nothing to offer is pointed out.
 */
export function checkReferences(
  v: ValidationContext,
  roles: Roles,
  conditions: ConditionRegistry,
  events: boolean,
): void {
  const defs = new Map(v.rows(npcDefs).map((d) => [d.id, d]));
  for (const d of defs.values()) {
    const key = String(d.id);
    if (d.talk && !d.greeting && d.roles.length === 0) {
      v.warning(
        'it has no greeting and no roles: speaking to it shows an empty box',
        key,
        npcDefs.id,
      );
    }
    if (!d.talk && (d.greeting || d.roles.length > 0)) {
      v.warning(
        'it does not talk (talk is off), so its greeting and roles are never used: turn talk on or clear them',
        key,
        npcDefs.id,
      );
    }
    for (const r of d.roles) {
      const offered = roles.get(r.role);
      if (!offered) {
        v.warning(`roles: no module that is on offers ${r.role}; it is skipped`, key, npcDefs.id);
        continue;
      }
      const parsed = offered.params?.safeParse(r.params);
      if (parsed && !parsed.success) {
        const issue = parsed.error.issues[0];
        const where = issue?.path.length ? `${issue.path.join('.')}: ` : '';
        v.error(`roles: ${r.role}: ${where}${issue?.message ?? 'bad parameters'}`, key, npcDefs.id);
      }
    }
  }
  const mapRows = new Map(v.rows(maps).map((m) => [m.id, m]));
  const grids = new Map<number, MapGrid | null>();
  /** A map's walls and edges, decoded once and only for a map with a path on it. */
  const gridOf = (id: number): MapGrid | null => {
    if (grids.has(id)) return grids.get(id)!;
    const m = mapRows.get(id);
    let grid: MapGrid | null = null;
    if (m) {
      try {
        grid = decodeChunks(
          { width: m.width, height: m.height, tileSize: m.tile_size },
          v
            .rows(mapChunks)
            .filter((c) => c.map === id)
            .map((c) => ({ layer: c.layer as never, cx: c.cx, cy: c.cy, data: c.data })),
        );
      } catch {
        // A map that does not decode is reported by core-world.
      }
    }
    grids.set(id, grid);
    return grid;
  };
  for (const p of v.rows(placements)) {
    const key = String(p.id);
    if (!defs.has(p.npc)) v.error(`npc ${p.npc} does not exist`, key, placements.id);
    const map = mapRows.get(p.map);
    if (!map) v.error(`map ${p.map} does not exist`, key, placements.id);
    else if (p.x >= map.width * map.tile_size || p.y >= map.height * map.tile_size) {
      v.error('the spot is outside the map', key, placements.id);
    }
    if (p.movement === 'path') checkPath(v, p, defs.get(p.npc)?.radius ?? 12, gridOf(p.map));
    if (p.show_if !== null) {
      for (const issue of conditions.validate(p.show_if)) {
        v.error(`show_if: ${issue.message}`, key, placements.id);
      }
    }
    if (p.event === null && p.common_event === null) continue;
    if (p.event !== null && p.common_event !== null) {
      v.error('name an event or a common event, not both', key, placements.id);
    }
    // The event it runs (B6.8): on events' content, read only while events is on.
    if (!events) {
      v.warning('events is off: the NPC says its greeting instead', key, placements.id);
      continue;
    }
    if (p.event !== null) {
      const e = v.rows(mapEvents).find((r) => r.id === p.event);
      if (!e) v.error(`event ${p.event} does not exist`, key, placements.id);
      else if (e.map !== p.map) v.error(`event ${p.event} is on another map`, key, placements.id);
    }
    if (p.common_event !== null && !v.rows(commonEvents).some((r) => r.id === p.common_event)) {
      v.error(`common event ${p.common_event} does not exist`, key, placements.id);
    }
  }
}

/** A path has points, and every point is on the map where the NPC's body fits. */
function checkPath(
  v: ValidationContext,
  p: PlacementRow,
  radius: number,
  grid: MapGrid | null,
): void {
  const key = String(p.id);
  if (p.path.length === 0) {
    v.error('movement is path but the path has no points', key, placements.id);
    return;
  }
  p.path.forEach((point, i) => {
    const name = `path point ${i + 1} (${Math.round(point.x)}, ${Math.round(point.y)})`;
    if (!grid) return;
    if (point.x >= grid.pixelWidth || point.y >= grid.pixelHeight) {
      v.error(`${name} is outside the map`, key, placements.id);
    } else if (circleBlocked(grid, point.x, point.y, radius)) {
      v.error(`${name} is blocked: the NPC cannot stand there`, key, placements.id);
    }
  });
}
