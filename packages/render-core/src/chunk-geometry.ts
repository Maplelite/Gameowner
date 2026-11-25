import {
  CHUNK_TILES,
  cornerHeight,
  GABLE_EAST_WEST,
  GABLE_NORTH_SOUTH,
  roofCornerZ,
  roofGable,
  type MapGrid,
  type TileLayerName,
} from '@mmorpg/shared';
import { tileUv, wallTileFor, type Tileset, type UvRect } from './tileset.js';

/**
 * Plain arrays for one chunk mesh, built without Three.js so it can be tested and run
 * in a worker. World coordinates follow space.ts: x right, y = -map y, z = height.
 */
export interface ChunkGeometry {
  positions: number[];
  uvs: number[];
  /** Per vertex: animation frame count (1 = static) and milliseconds per frame. */
  anim: number[];
  /** Per vertex: the face normal, for sun shading and shadows (B2.17). */
  normals: number[];
  /** Per vertex: how strongly the tile glows (its tileset's emissive flag). */
  glow: number[];
  indices: number[];
}

/** Overhead tiles (roofs, canopy) float this far above the ground they cover. */
export const OVERHEAD_LIFT = 64;

/** How far a sloped roof's eaves reach past the walls, in pixels (B2.18). */
export const ROOF_OVERHANG = 3;

function empty(): ChunkGeometry {
  return { positions: [], uvs: [], anim: [], normals: [], glow: [], indices: [] };
}

function quad(
  g: ChunkGeometry,
  corners: [number, number, number][],
  uv: { u0: number; v0: number; u1: number; v1: number },
  anim: { frames: number; frameMs: number },
  glow: number,
): void {
  const base = g.positions.length / 3;
  // corners: bottom-left, bottom-right, top-right, top-left (counter-clockwise from the camera)
  for (const c of corners) g.positions.push(...c);
  g.uvs.push(uv.u0, uv.v0, uv.u1, uv.v0, uv.u1, uv.v1, uv.u0, uv.v1);
  // One normal per quad, from its slope: flat ground faces straight up.
  const [p0, p1, , p3] = corners as [number, number, number][];
  const ax = p1![0] - p0![0];
  const az = p1![2] - p0![2];
  const by = p3![1] - p0![1];
  const bz = p3![2] - p0![2];
  const nx = -az * by;
  const ny = -ax * bz;
  const nz = ax * by;
  const len = Math.hypot(nx, ny, nz) || 1;
  for (let i = 0; i < 4; i++) {
    g.anim.push(anim.frames, anim.frameMs);
    // + 0 turns -0 into 0.
    g.normals.push(nx / len + 0, ny / len + 0, nz / len);
    g.glow.push(glow);
  }
  g.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/** Corner heights come from the shared P2D rules, so the server agrees with the mesh. */
export { cornerHeight };

const STATIC = { frames: 1, frameMs: 0 };

/**
 * Ground or overhead quads for one chunk of one tile layer. Overhead tiles under a roof
 * (roof data, B2.18) are sloped roofs: buildRoofs draws them, not this.
 */
export function buildTileLayer(
  grid: MapGrid,
  tileset: Tileset,
  layer: TileLayerName,
  cx: number,
  cy: number,
): ChunkGeometry {
  const g = empty();
  const ts = grid.size.tileSize;
  const lift = layer === 'overhead' ? OVERHEAD_LIFT : 0;
  for (let ty = cy * CHUNK_TILES; ty < Math.min((cy + 1) * CHUNK_TILES, grid.size.height); ty++) {
    for (let tx = cx * CHUNK_TILES; tx < Math.min((cx + 1) * CHUNK_TILES, grid.size.width); tx++) {
      const id = grid.tile(layer, tx, ty);
      if (id === 0 || (layer === 'overhead' && grid.roofAt(tx, ty) !== 0)) continue;
      const x0 = tx * ts;
      const x1 = x0 + ts;
      const yTop = -ty * ts;
      const yBottom = yTop - ts;
      const z = (cx2: number, cy2: number) =>
        (layer === 'overhead' ? grid.heightAt(tx, ty) : cornerHeight(grid, tx, ty, cx2, cy2)) +
        lift;
      quad(
        g,
        [
          [x0, yBottom, z(tx, ty + 1)],
          [x1, yBottom, z(tx + 1, ty + 1)],
          [x1, yTop, z(tx + 1, ty)],
          [x0, yTop, z(tx, ty)],
        ],
        tileUv(tileset, id),
        tileset.animated[id] ?? STATIC,
        tileset.emissive?.[id] ?? 0,
      );
    }
  }
  return g;
}

/**
 * The sloped roofs of one chunk (B2.18): every tile with roof data and a roof tile on the
 * overhead layer, with the gable walls under the ends of its ridges. A mesh of its own per
 * chunk, drawn solid with the ground's material: the flat overhead layer's fade never
 * touches it, and roofs cost one draw per chunk however many buildings stand there.
 */
export function buildRoofs(grid: MapGrid, tileset: Tileset, cx: number, cy: number): ChunkGeometry {
  const g = empty();
  for (let ty = cy * CHUNK_TILES; ty < Math.min((cy + 1) * CHUNK_TILES, grid.size.height); ty++) {
    for (let tx = cx * CHUNK_TILES; tx < Math.min((cx + 1) * CHUNK_TILES, grid.size.width); tx++) {
      const id = grid.tile('overhead', tx, ty);
      if (id !== 0 && grid.roofAt(tx, ty) !== 0) roof(g, grid, tileset, tx, ty, id);
    }
  }
  return g;
}

/**
 * Walls (design 3.1, 3.2): a vertical face along every south, east and west tile edge
 * where the ground on this side is higher than the neighbour's, from the neighbour's
 * corner heights up to this tile's, so no step leaves a gap, ramps included. North faces
 * look away from the camera and are never seen. Whether a step blocks movement (more
 * than CLIFF_STEP) is movement's concern, not the renderer's. A tile's wall layer (a door,
 * a window, B2.18) stands in its south face, the one the camera looks at; its east and west
 * faces stay plain, so a window on a corner never wraps round it.
 */
export function buildCliffs(
  grid: MapGrid,
  tileset: Tileset,
  cx: number,
  cy: number,
): ChunkGeometry {
  const g = empty();
  const ts = grid.size.tileSize;
  const edges = [
    // [neighbour dx, dy, first corner, second corner], corners in tile-corner coordinates,
    // ordered left to right as seen from outside the wall. The face looks toward the
    // neighbour: world y is map y flipped.
    { dx: 0, dy: 1, a: [0, 1], b: [1, 1], normal: [0, -1, 0] },
    { dx: 1, dy: 0, a: [1, 1], b: [1, 0], normal: [1, 0, 0] },
    { dx: -1, dy: 0, a: [0, 0], b: [0, 1], normal: [-1, 0, 0] },
  ] as const;
  for (let ty = cy * CHUNK_TILES; ty < Math.min((cy + 1) * CHUNK_TILES, grid.size.height); ty++) {
    for (let tx = cx * CHUNK_TILES; tx < Math.min((cx + 1) * CHUNK_TILES, grid.size.width); tx++) {
      const wallId = wallTileFor(tileset, grid.tile('ground0', tx, ty));
      const uv = tileUv(tileset, wallId);
      // Animated wall tiles make waterfalls (as in the reference shots).
      const anim = tileset.animated[wallId] ?? STATIC;
      const glow = tileset.emissive?.[wallId] ?? 0;
      // A door or a window at the foot of this tile's south wall (the wall layer, B2.18).
      const foot = grid.wallAt(tx, ty);
      if (grid.roofAt(tx, ty) !== 0) floorUnder(g, grid, tileset, tx, ty);
      for (const e of edges) {
        const nx = tx + e.dx;
        const ny = ty + e.dy;
        if (!grid.inBounds(nx, ny)) continue;
        const [ax, ay] = [tx + e.a[0], ty + e.a[1]];
        const [bx, by] = [tx + e.b[0], ty + e.b[1]];
        const topA = cornerHeight(grid, tx, ty, ax, ay);
        const topB = cornerHeight(grid, tx, ty, bx, by);
        const lowA = Math.min(topA, cornerHeight(grid, nx, ny, ax, ay));
        const lowB = Math.min(topB, cornerHeight(grid, nx, ny, bx, by));
        if (topA - lowA < 0.001 && topB - lowB < 0.001) continue;
        if (foot !== 0 && e.dy === 1) {
          stackedWall(
            g,
            ts,
            tileset,
            foot,
            wallId,
            e.normal,
            [ax * ts, -ay * ts],
            [bx * ts, -by * ts],
            [lowA, lowB, topA, topB],
          );
          continue;
        }
        wall(
          g,
          ts,
          uv,
          anim,
          glow,
          e.normal,
          [ax * ts, -ay * ts],
          [bx * ts, -by * ts],
          [lowA, lowB, topA, topB],
        );
      }
    }
  }
  return g;
}

type Anim = { frames: number; frameMs: number };

/**
 * One wall face, cut into bands one tile high from the top down so the wall texture
 * repeats instead of stretching. The top band lines up with the top of the texture.
 */
function wall(
  g: ChunkGeometry,
  ts: number,
  uv: { u0: number; v0: number; u1: number; v1: number },
  anim: { frames: number; frameMs: number },
  glow: number,
  normal: readonly [number, number, number],
  a: [number, number],
  b: [number, number],
  [lowA, lowB, topA, topB]: [number, number, number, number],
): void {
  const tall = Math.max(topA - lowA, topB - lowB);
  const bands = Math.max(1, Math.ceil(tall / ts - 0.001));
  for (let i = 0; i < bands; i++) {
    const hiA = topA - i * ts;
    const hiB = topB - i * ts;
    const loA = Math.max(lowA, hiA - ts);
    const loB = Math.max(lowB, hiB - ts);
    if (hiA - loA < 0.001 && hiB - loB < 0.001) continue;
    // A partial bottom band shows the top part of the texture, cropped.
    const vA = uv.v1 - ((hiA - loA) / ts) * (uv.v1 - uv.v0);
    const vB = uv.v1 - ((hiB - loB) / ts) * (uv.v1 - uv.v0);
    const base = g.positions.length / 3;
    g.positions.push(a[0], a[1], loA, b[0], b[1], loB, b[0], b[1], hiB, a[0], a[1], hiA);
    g.uvs.push(uv.u0, vA, uv.u1, vB, uv.u1, uv.v1, uv.u0, uv.v1);
    for (let k = 0; k < 4; k++) {
      g.anim.push(anim.frames, anim.frameMs);
      g.normals.push(...normal);
      g.glow.push(glow);
    }
    g.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

/**
 * The street under a raised building (B2.18): hidden under the house, it shows only while the
 * house is cut away around a player behind it, so the player is seen on ground, not on the
 * void. It is the ground in front of the house (the first tile south without a roof).
 */
function floorUnder(
  g: ChunkGeometry,
  grid: MapGrid,
  tileset: Tileset,
  tx: number,
  ty: number,
): void {
  let y = ty + 1;
  while (grid.inBounds(tx, y) && grid.roofAt(tx, y) !== 0) y++;
  if (!grid.inBounds(tx, y)) return;
  const z = grid.heightAt(tx, y);
  const id = grid.tile('ground0', tx, y);
  if (id === 0 || grid.heightAt(tx, ty) <= z) return;
  const ts = grid.size.tileSize;
  const x0 = tx * ts;
  const yTop = -ty * ts;
  quad(
    g,
    [
      [x0, yTop - ts, z],
      [x0 + ts, yTop - ts, z],
      [x0 + ts, yTop, z],
      [x0, yTop, z],
    ],
    tileUv(tileset, id),
    tileset.animated[id] ?? STATIC,
    0,
  );
}

/** Pushes one face's vertex data: anim, normal and glow per vertex. */
function attributes(
  g: ChunkGeometry,
  count: number,
  anim: { frames: number; frameMs: number },
  normal: readonly number[],
  glow: number,
): void {
  for (let k = 0; k < count; k++) {
    g.anim.push(anim.frames, anim.frameMs);
    g.normals.push(normal[0]!, normal[1]!, normal[2]!);
    g.glow.push(glow);
  }
}

/**
 * A wall face with a chosen tile at its foot (the map's wall layer, B2.18): a door, a
 * window. Bands one tile high are cut from the bottom up for the foot tile and each tile the
 * tileset stacks above it (a door's upper half), each texture on its band's floor so a door
 * meets the ground. The plain wall above them is cut from the top down like any wall, so its
 * courses line up with the plain wall beside it.
 */
function stackedWall(
  g: ChunkGeometry,
  ts: number,
  tileset: Tileset,
  foot: number,
  plain: number,
  normal: readonly [number, number, number],
  a: [number, number],
  b: [number, number],
  [lowA, lowB, topA, topB]: [number, number, number, number],
): void {
  const base = Math.min(lowA, lowB);
  let floor = base;
  // A stack that loops in a content tileset stops at the wall's top.
  for (let id = foot; id !== 0 && floor < Math.max(topA, topB) - 0.001; floor += ts) {
    const loA = Math.max(lowA, floor);
    const loB = Math.max(lowB, floor);
    const hiA = Math.max(loA, Math.min(topA, floor + ts));
    const hiB = Math.max(loB, Math.min(topB, floor + ts));
    if (hiA - loA > 0.001 || hiB - loB > 0.001) {
      const uv = tileUv(tileset, id);
      const band = floor;
      const v = (z: number) => uv.v0 + ((z - band) / ts) * (uv.v1 - uv.v0);
      const at = g.positions.length / 3;
      g.positions.push(a[0], a[1], loA, b[0], b[1], loB, b[0], b[1], hiB, a[0], a[1], hiA);
      g.uvs.push(uv.u0, v(loA), uv.u1, v(loB), uv.u1, v(hiB), uv.u0, v(hiA));
      attributes(g, 4, tileset.animated[id] ?? STATIC, normal, tileset.emissive?.[id] ?? 0);
      g.indices.push(at, at + 1, at + 2, at, at + 2, at + 3);
    }
    id = tileset.above?.[id] ?? 0;
  }
  if (floor >= Math.max(topA, topB) - 0.001) return;
  wall(
    g,
    ts,
    tileUv(tileset, plain),
    tileset.animated[plain] ?? STATIC,
    tileset.emissive?.[plain] ?? 0,
    normal,
    a,
    b,
    [Math.min(topA, Math.max(lowA, floor)), Math.min(topB, Math.max(lowB, floor)), topA, topB],
  );
}

/**
 * A wall face cut into level bands one tile high, their seams at `phase` plus whole tiles
 * and each texture on its band's floor, so the courses of a gable end stay level under a
 * sloped top and carry on those of the wall below its eave (B2.18).
 */
function levelWall(
  g: ChunkGeometry,
  ts: number,
  uv: UvRect,
  anim: Anim,
  glow: number,
  normal: readonly number[],
  a: [number, number],
  b: [number, number],
  [lowA, lowB, topA, topB]: [number, number, number, number],
  phase: number,
): void {
  // The face in (t along it from a to b, height), counter-clockwise as seen from outside.
  const face = [0, lowA, 1, lowB, 1, topB, 0, topA];
  const first = Math.floor((Math.min(lowA, lowB) - phase) / ts + 0.001);
  const last = Math.ceil((Math.max(topA, topB) - phase) / ts - 0.001);
  for (let k = first; k < last; k++) {
    const z0 = phase + k * ts;
    const poly = clipHeight(clipHeight(face, z0, true), z0 + ts, false);
    if (poly.length < 6 || area(poly) < 0.01) continue;
    const at = g.positions.length / 3;
    for (let i = 0; i < poly.length; i += 2) {
      const t = poly[i]!;
      const z = poly[i + 1]!;
      g.positions.push(a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), z);
      g.uvs.push(uv.u0 + t * (uv.u1 - uv.u0), uv.v0 + ((z - z0) / ts) * (uv.v1 - uv.v0));
    }
    const n = poly.length / 2;
    attributes(g, n, anim, normal, glow);
    for (let i = 1; i < n - 1; i++) g.indices.push(at, at + i, at + i + 1);
  }
}

/** The part of a polygon ((t, z) pairs) above, or below, a height. */
function clipHeight(poly: number[], z: number, above: boolean): number[] {
  const out: number[] = [];
  const n = poly.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [t1, z1, t2, z2] = [poly[i * 2]!, poly[i * 2 + 1]!, poly[j * 2]!, poly[j * 2 + 1]!];
    const in1 = above ? z1 >= z : z1 <= z;
    const in2 = above ? z2 >= z : z2 <= z;
    if (in1) out.push(t1, z1);
    if (in1 !== in2) out.push(t1 + ((z - z1) / (z2 - z1)) * (t2 - t1), z);
  }
  return out;
}

/** A polygon's area in (t, height) units: t runs 0 to 1 across the face. */
function area(poly: number[]): number {
  let sum = 0;
  const n = poly.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    sum += poly[i * 2]! * poly[j * 2 + 1]! - poly[j * 2]! * poly[i * 2 + 1]!;
  }
  return Math.abs(sum) / 2;
}

/** A roof corner: where it is drawn, and where it sits on the tile (0 west or south, 1 east or north). */
interface RoofCorner {
  p: [number, number, number];
  fx: number;
  fn: number;
}

/**
 * One tile of a sloped roof (B2.18): its corners from the shared roof rules, folded into two
 * triangles along the hip, ridge or valley that crosses it, each with its own normal (so the
 * sun shades each slope); eaves reach past the walls and dip a little; gable walls close the
 * ends of a ridge. The roof tile's art runs up each slope, its bottom edge along the eave, so
 * shingles lie along the eaves on every side.
 */
function roof(
  g: ChunkGeometry,
  grid: MapGrid,
  tileset: Tileset,
  tx: number,
  ty: number,
  id: number,
): void {
  const ts = grid.size.tileSize;
  const packed = grid.roofAt(tx, ty);
  const eave = packed & 0xff;
  const gable = roofGable(packed);
  const z = {
    nw: roofCornerZ(grid, tx, ty, tx, ty),
    ne: roofCornerZ(grid, tx, ty, tx + 1, ty),
    sw: roofCornerZ(grid, tx, ty, tx, ty + 1),
    se: roofCornerZ(grid, tx, ty, tx + 1, ty + 1),
  };
  // Sides with no roof beyond them: eaves, or the gable ends of a ridge.
  const open = {
    n: grid.roofAt(tx, ty - 1) === 0,
    s: grid.roofAt(tx, ty + 1) === 0,
    w: grid.roofAt(tx - 1, ty) === 0,
    e: grid.roofAt(tx + 1, ty) === 0,
  };
  const eaveSide = (side: 'n' | 's' | 'w' | 'e') =>
    open[side] &&
    (gable === GABLE_EAST_WEST
      ? side === 'n' || side === 's'
      : gable === GABLE_NORTH_SOUTH
        ? side === 'w' || side === 'e'
        : true);
  const slope = (Math.max(z.nw, z.ne, z.sw, z.se) - Math.min(z.nw, z.ne, z.sw, z.se)) / ts;
  const ov = ROOF_OVERHANG;
  const xW = tx * ts;
  const yN = -ty * ts;
  const corner = (fx: number, fn: number, h: number, ns: 'n' | 's', we: 'w' | 'e'): RoofCorner => {
    // An eave corner dips along the slope as it reaches out; a gable end only reaches.
    const dips = h <= eave + 0.001 && (eaveSide(ns) || eaveSide(we));
    return {
      p: [
        xW + fx * ts + (open[we] ? (fx ? ov : -ov) : 0),
        yN - (1 - fn) * ts + (open[ns] ? (fn ? ov : -ov) : 0),
        h - (dips ? ov * slope : 0),
      ],
      fx,
      fn,
    };
  };
  const nw = corner(0, 1, z.nw, 'n', 'w');
  const ne = corner(1, 1, z.ne, 'n', 'e');
  const sw = corner(0, 0, z.sw, 's', 'w');
  const se = corner(1, 0, z.se, 's', 'e');
  const uv = tileUv(tileset, id);
  const anim = tileset.animated[id] ?? STATIC;
  const glow = tileset.emissive?.[id] ?? 0;
  // Fold along the diagonal through the corner that differs from the other three (a hip or
  // a valley), else along the higher diagonal (a ridge). A flat or planar tile is one quad.
  const heights = [z.nw, z.ne, z.se, z.sw];
  const odd = heights.findIndex((h, i) => {
    const rest = heights.filter((_, j) => j !== i);
    return rest.every((r) => Math.abs(r - rest[0]!) < 0.001) && Math.abs(h - rest[0]!) > 0.001;
  });
  const planar = Math.abs(z.nw + z.se - z.ne - z.sw) < 0.001;
  const alongNwSe = planar ? false : odd >= 0 ? odd === 0 || odd === 2 : z.nw + z.se > z.ne + z.sw;
  if (planar) {
    roofFace(g, [sw, se, ne, nw], uv, anim, glow);
  } else if (alongNwSe) {
    roofFace(g, [sw, se, nw], uv, anim, glow);
    roofFace(g, [se, ne, nw], uv, anim, glow);
  } else {
    roofFace(g, [sw, se, ne], uv, anim, glow);
    roofFace(g, [sw, ne, nw], uv, anim, glow);
  }
  // Gable walls under the ends of a ridge: on a building its plain wall; over open ground (a
  // porch, a stall) the roof tile's own wall face, so a porch's gable is never rock.
  const ground = grid.tile('ground0', tx, ty);
  const wallId =
    grid.heightAt(tx, ty) >= eave
      ? wallTileFor(tileset, ground)
      : (tileset.walls?.[id] ?? wallTileFor(tileset, ground));
  const wallUv = tileUv(tileset, wallId);
  const wallAnim = tileset.animated[wallId] ?? STATIC;
  const wallGlow = tileset.emissive?.[wallId] ?? 0;
  for (const [side, a, b, za, zb, normal] of [
    ['s', [0, 1], [1, 1], z.sw, z.se, [0, -1, 0]],
    ['e', [1, 1], [1, 0], z.se, z.ne, [1, 0, 0]],
    ['w', [0, 0], [0, 1], z.nw, z.sw, [-1, 0, 0]],
    ['n', [1, 0], [0, 0], z.ne, z.nw, [0, 1, 0]],
  ] as const) {
    if (!open[side] || eaveSide(side) || (za <= eave + 0.001 && zb <= eave + 0.001)) continue;
    // Level courses from the eave up, carrying on the wall below.
    levelWall(
      g,
      ts,
      wallUv,
      wallAnim,
      wallGlow,
      normal,
      [(tx + a[0]) * ts, -(ty + a[1]) * ts],
      [(tx + b[0]) * ts, -(ty + b[1]) * ts],
      [eave, eave, za, zb],
      eave,
    );
  }
}

/**
 * A flat piece of roof (three or four corners, counter-clockwise from above) with its own
 * normal; the tile's art is turned so its top points up the slope.
 */
function roofFace(
  g: ChunkGeometry,
  corners: RoofCorner[],
  uv: UvRect,
  anim: Anim,
  glow: number,
): void {
  const [a, b, c] = corners as [RoofCorner, RoofCorner, RoofCorner];
  const ux = b.p[0] - a.p[0];
  const uy = b.p[1] - a.p[1];
  const uz = b.p[2] - a.p[2];
  const vx = c.p[0] - a.p[0];
  const vy = c.p[1] - a.p[1];
  const vz = c.p[2] - a.p[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len;
  ny /= len;
  nz /= len;
  // Up the slope is against the normal's lean; snap it to the nearest side of the tile.
  const flat = Math.abs(nx) < 0.05 && Math.abs(ny) < 0.05;
  const map = (k: RoofCorner): [number, number] => {
    if (flat || (Math.abs(ny) >= Math.abs(nx) && ny < 0)) return [k.fx, k.fn];
    if (Math.abs(ny) >= Math.abs(nx)) return [1 - k.fx, 1 - k.fn];
    return nx < 0 ? [1 - k.fn, k.fx] : [k.fn, 1 - k.fx];
  };
  const at = g.positions.length / 3;
  for (const k of corners) {
    g.positions.push(...k.p);
    const [u, v] = map(k);
    g.uvs.push(uv.u0 + u * (uv.u1 - uv.u0), uv.v0 + v * (uv.v1 - uv.v0));
  }
  attributes(g, corners.length, anim, [nx + 0, ny + 0, nz], glow);
  g.indices.push(at, at + 1, at + 2);
  if (corners.length === 4) g.indices.push(at, at + 2, at + 3);
}
