import { CLIFF_STEP, type MapGrid } from './map.js';
import { isBuilding } from './roof.js';

/**
 * P2D height rules (design 3.2), shared by the server (movement, cliffs) and the client
 * (terrain meshes, sprite heights), so both agree on where the ground is.
 *
 * Coordinates: map pixels, x east, y south. The 3D world puts the ground on the XY plane
 * with Z up: world X = map x, world Y = -map y, world Z = height in pixel units.
 */

export interface MapPoint {
  x: number;
  y: number;
}

/** A map point in world coordinates (the renderer's frame). */
export function mapToWorld(x: number, y: number, z = 0): [number, number, number] {
  return [x, -y, z];
}

export function worldToMap(wx: number, wy: number): MapPoint {
  return { x: wx, y: -wy };
}

/** The tile under a map point. */
export function tileOf(grid: MapGrid, x: number, y: number): { tx: number; ty: number } {
  const ts = grid.size.tileSize;
  return { tx: Math.floor(x / ts), ty: Math.floor(y / ts) };
}

/**
 * Height at a tile corner. Flat tiles are flat at their own height. A ramp tile's corner
 * takes the mean height of the non-ramp tiles touching that corner, so a ramp meets the
 * low ground on one side and the high ground on the other. A corner touched only by ramps
 * takes the mean of those ramps, so ramps several tiles long (stairs) slope without steps.
 * A building (B2.18: a roofed tile raised to its eave) never counts: its walls stand on the
 * ground, so a ramp beside a house, or a ramp flag left under one, is not pulled up to the
 * eave.
 */
export function cornerHeight(
  grid: MapGrid,
  tx: number,
  ty: number,
  cornerX: number,
  cornerY: number,
): number {
  if (!grid.isRamp(tx, ty) || isBuilding(grid, tx, ty)) return grid.heightAt(tx, ty);
  let flatSum = 0;
  let flat = 0;
  let rampSum = 0;
  let ramps = 0;
  for (const [dx, dy] of [
    [cornerX - 1, cornerY - 1],
    [cornerX, cornerY - 1],
    [cornerX - 1, cornerY],
    [cornerX, cornerY],
  ] as const) {
    if (!grid.inBounds(dx, dy) || isBuilding(grid, dx, dy)) continue;
    if (grid.isRamp(dx, dy)) {
      rampSum += grid.heightAt(dx, dy);
      ramps++;
    } else {
      flatSum += grid.heightAt(dx, dy);
      flat++;
    }
  }
  if (flat) return flatSum / flat;
  return ramps ? rampSum / ramps : grid.heightAt(tx, ty);
}

/**
 * The ground's height at a map point, exactly as the terrain mesh draws it: flat tiles at
 * their height; a ramp tile as two triangles split from its south-west to its north-east
 * corner, the same split the client's mesh uses. Outside the map: 0.
 */
export function surfaceZ(grid: MapGrid, x: number, y: number): number {
  const ts = grid.size.tileSize;
  const tx = Math.floor(x / ts);
  const ty = Math.floor(y / ts);
  if (!grid.inBounds(tx, ty)) return 0;
  if (!grid.isRamp(tx, ty)) return grid.heightAt(tx, ty);
  const u = x / ts - tx; // 0 west, 1 east
  const v = y / ts - ty; // 0 north, 1 south
  const sw = cornerHeight(grid, tx, ty, tx, ty + 1);
  const ne = cornerHeight(grid, tx, ty, tx + 1, ty);
  if (u + v >= 1) {
    const se = cornerHeight(grid, tx, ty, tx + 1, ty + 1);
    return sw + (se - sw) * u + (se - ne) * (v - 1);
  }
  const nw = cornerHeight(grid, tx, ty, tx, ty);
  return nw + (ne - nw) * u + (sw - nw) * v;
}

/** Whether stepping between two ground heights climbs or drops a cliff (design 3.2). */
export function isCliffStep(fromZ: number, toZ: number): boolean {
  return Math.abs(toZ - fromZ) > CLIFF_STEP;
}

/**
 * Whether a straight move from `a` to `b` crosses a cliff: the ground jumps by more than
 * the cliff step between two samples at most `step` pixels apart. Ramps rise smoothly, so
 * they never block; their open sides do where they meet ground of another height.
 */
export function crossesCliff(grid: MapGrid, a: MapPoint, b: MapPoint, step = 4): boolean {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const n = Math.max(1, Math.ceil(length / step));
  let z = surfaceZ(grid, a.x, a.y);
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const next = surfaceZ(grid, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
    if (isCliffStep(z, next)) return true;
    z = next;
  }
  return false;
}

export interface P2dIssue {
  tx: number;
  ty: number;
  message: string;
}

/**
 * Checks a map's height data (core-world runs it at publish): every ramp must touch ground
 * that is not a ramp, or it leads nowhere, and should join two heights.
 */
export function checkHeights(grid: MapGrid): P2dIssue[] {
  const issues: P2dIssue[] = [];
  const { width, height } = grid.size;
  const seen = new Uint8Array(width * height);
  // Ramps form connected runs (stairs several tiles long); check each run once.
  for (let ty = 0; ty < height; ty++) {
    for (let tx = 0; tx < width; tx++) {
      if (!grid.isRamp(tx, ty) || seen[grid.index(tx, ty)]) continue;
      const run: [number, number][] = [];
      const queue: [number, number][] = [[tx, ty]];
      seen[grid.index(tx, ty)] = 1;
      const heights = new Set<number>();
      while (queue.length) {
        const [x, y] = queue.pop()!;
        run.push([x, y]);
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          const nx = x + dx;
          const ny = y + dy;
          if (!grid.inBounds(nx, ny)) continue;
          if (!grid.isRamp(nx, ny)) heights.add(grid.heightAt(nx, ny));
          else if (!seen[grid.index(nx, ny)]) {
            seen[grid.index(nx, ny)] = 1;
            queue.push([nx, ny]);
          }
        }
      }
      if (heights.size === 0) {
        issues.push({ tx, ty, message: 'a ramp touches no ground that is not a ramp' });
      } else if (heights.size === 1) {
        issues.push({
          tx,
          ty,
          message: 'a ramp joins ground of one height only; it slopes nowhere',
        });
      }
    }
  }
  return issues;
}
