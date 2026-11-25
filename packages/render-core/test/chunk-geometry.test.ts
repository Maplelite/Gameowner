import { describe, expect, it } from 'vitest';
import { BUILDING_TILES, MapGrid, planRoof, surfaceZ, type RoofPlan } from '@mmorpg/shared';
import {
  buildCliffs,
  buildRoofs,
  buildTileLayer,
  cornerHeight,
  OVERHEAD_LIFT,
  ROOF_OVERHANG,
  starterTileset,
  tilesetFromData,
  tileUv,
  type Tileset,
} from '../src/index.js';

const tileset: Tileset = {
  columns: 8,
  rows: 8,
  cellPx: 32,
  wallTile: 9,
  walls: { 3: 12 },
  animated: { 5: { frames: 4, frameMs: 250 } },
};
/** Half a texel in a 256-pixel atlas. */
const half = 0.5 / 256;

function grid() {
  return new MapGrid({ width: 20, height: 20, tileSize: 32 });
}

/** Vertex i of a geometry as [x, y, z]. */
const vertex = (positions: number[], i: number) => positions.slice(i * 3, i * 3 + 3);

describe('tileset', () => {
  it('maps tile ids to atlas cells, first row at the top, inset by half a texel', () => {
    const near = (actual: object, expected: Record<string, number>) => {
      for (const [k, v] of Object.entries(expected))
        expect((actual as Record<string, number>)[k]).toBeCloseTo(v, 12);
    };
    near(tileUv(tileset, 1), { u0: half, u1: 0.125 - half, v0: 0.875 + half, v1: 1 - half });
    near(tileUv(tileset, 10), {
      u0: 0.125 + half,
      u1: 0.25 - half,
      v0: 0.75 + half,
      v1: 0.875 - half,
    });
    expect(() => tileUv(tileset, 65)).toThrow(/outside the atlas/);
  });
});

describe('tile layer geometry', () => {
  it('emits one quad per non-empty tile in the chunk, at the tile height', () => {
    const g = grid();
    g.setTile('ground0', 2, 3, 1);
    g.setTile('ground0', 17, 3, 1); // next chunk
    g.setHeight(2, 3, 40);
    const geo = buildTileLayer(g, tileset, 'ground0', 0, 0);
    expect(geo.positions).toHaveLength(4 * 3);
    expect(geo.indices).toEqual([0, 1, 2, 0, 2, 3]);
    expect(vertex(geo.positions, 0)).toEqual([64, -128, 40]);
    expect(vertex(geo.positions, 2)).toEqual([96, -96, 40]);
  });

  it('marks animated tiles for the shader', () => {
    const g = grid();
    g.setTile('ground0', 0, 0, 5);
    g.setTile('ground0', 1, 0, 1);
    const geo = buildTileLayer(g, tileset, 'ground0', 0, 0);
    expect(geo.anim.slice(0, 2)).toEqual([4, 250]);
    expect(geo.anim.slice(8, 10)).toEqual([1, 0]);
  });

  it('lifts the overhead layer above the ground it covers', () => {
    const g = grid();
    g.setTile('overhead', 4, 4, 2);
    g.setHeight(4, 4, 16);
    const geo = buildTileLayer(g, tileset, 'overhead', 0, 0);
    expect(vertex(geo.positions, 0)[2]).toBe(16 + OVERHEAD_LIFT);
  });
});

describe('ramps and walls', () => {
  /** Low ground at x <= 4, a ramp column at x = 5, a plateau of 32 at x >= 6. */
  function rampGrid() {
    const g = grid();
    for (let y = 0; y < 20; y++) {
      g.setHeight(5, y, 16);
      g.setRamp(5, y, true);
      for (let x = 6; x < 20; x++) g.setHeight(x, y, 32);
    }
    return g;
  }

  it('slopes a ramp from the low ground to the plateau with no step at either edge', () => {
    const g = rampGrid();
    expect(cornerHeight(g, 5, 10, 5, 10)).toBe(0);
    expect(cornerHeight(g, 5, 10, 6, 10)).toBe(32);
    expect(cornerHeight(g, 6, 10, 6, 10)).toBe(32);
    // No walls between the ramp and either side.
    const walls = buildCliffs(g, tileset, 0, 0);
    const xs = new Set<number>();
    for (let i = 0; i < walls.positions.length / 3; i++) xs.add(vertex(walls.positions, i)[0]!);
    expect(xs.has(5 * 32)).toBe(false);
    expect(xs.has(6 * 32)).toBe(false);
  });

  it('builds a face for every step down to the south, east and west, however small', () => {
    const g = grid();
    g.setHeight(10, 10, 32); // a pillar one tile high: three faces
    g.setHeight(11, 14, 6); // a small step: still three faces, so no gap shows
    const geo = buildCliffs(g, tileset, 0, 0);
    expect(geo.positions.length / 12).toBe(6);
    const southWall = [0, 1, 2, 3].map((i) => vertex(geo.positions, i));
    expect(southWall).toEqual([
      [320, -352, 0],
      [352, -352, 0],
      [352, -352, 32],
      [320, -352, 32],
    ]);
  });

  it('repeats the wall texture once per tile of height instead of stretching it', () => {
    const g = grid();
    g.setHeight(10, 10, 80); // 2.5 tiles high
    const geo = buildCliffs(g, tileset, 0, 0);
    // Three faces of three bands each: 32 + 32 + 16 units.
    expect(geo.positions.length / 12).toBe(9);
    const zs = [0, 1, 2].map((band) => vertex(geo.positions, band * 4)[2]);
    expect(zs).toEqual([48, 16, 0]);
    // The cropped bottom band shows only the top half of the wall texture.
    const uv = tileUv(tileset, 9);
    expect(geo.uvs[2 * 8 + 1]).toBeCloseTo(uv.v1 - 0.5 * (uv.v1 - uv.v0), 9);
  });

  it('picks the wall texture from the tile on top', () => {
    const g = grid();
    g.setHeight(2, 2, 32);
    g.setTile('ground0', 2, 2, 3);
    const geo = buildCliffs(g, tileset, 0, 0);
    const uv = tileUv(tileset, 12);
    expect(geo.uvs[0]).toBeCloseTo(uv.u0, 9);
  });

  it('animates walls whose tile is animated, for waterfalls', () => {
    const g = grid();
    g.setHeight(2, 2, 32);
    g.setTile('ground0', 2, 2, 4);
    const falls: Tileset = { ...tileset, walls: { 4: 5 } };
    expect(buildCliffs(g, falls, 0, 0).anim.slice(0, 2)).toEqual([4, 250]);
    expect(buildCliffs(g, tileset, 0, 0).anim.slice(0, 2)).toEqual([1, 0]);
  });

  it('slopes stairs several tiles long without steps', () => {
    const g = grid();
    // Ground 16, stairs at x = 3..5 rising 32, 48, 64, a plateau of 80 from x = 6.
    for (let y = 0; y < 20; y++) {
      for (let x = 0; x < 20; x++) g.setHeight(x, y, x < 3 ? 16 : x < 6 ? 32 + (x - 3) * 16 : 80);
      for (let x = 3; x < 6; x++) g.setRamp(x, y, true);
    }
    expect(cornerHeight(g, 3, 10, 3, 10)).toBe(16);
    expect(cornerHeight(g, 3, 10, 4, 10)).toBe(cornerHeight(g, 4, 10, 4, 10));
    expect(cornerHeight(g, 4, 10, 5, 10)).toBe(cornerHeight(g, 5, 10, 5, 10));
    expect(cornerHeight(g, 5, 10, 6, 10)).toBe(80);
  });

  it('builds no faces toward higher ground or on flat ground', () => {
    const g = grid();
    expect(buildCliffs(g, tileset, 0, 0).positions).toEqual([]);
    for (let x = 0; x < 20; x++) for (let y = 0; y < 20; y++) g.setHeight(x, y, 20);
    expect(buildCliffs(g, tileset, 0, 0).positions).toEqual([]);
  });
});

describe('server and client agree on the ground (B3.6)', () => {
  it('puts every point of a ramp at the height the terrain mesh draws it', () => {
    // Stairs of three ramps climbing east from 16 to 80, a ramp corner and an edge ramp.
    const g = grid();
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) g.setHeight(x, y, x >= 10 ? 80 : 16);
    for (let y = 4; y < 7; y++) {
      for (let x = 7; x < 10; x++) {
        g.setHeight(x, y, 32 + (x - 7) * 16);
        g.setRamp(x, y, true);
      }
    }
    g.setRamp(10, 12, true);
    g.setHeight(10, 12, 48);
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) g.setTile('ground0', x, y, 1);
    const mesh = buildTileLayer(g, tileset, 'ground0', 0, 0);
    // Barycentric interpolation over the mesh's own triangles, independent of surfaceZ.
    const meshZ = (x: number, y: number): number | undefined => {
      const p = mesh.positions;
      for (let i = 0; i < mesh.indices.length; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => vertex(p, mesh.indices[i + k]!)) as number[][];
        const [wx, wy] = [x, -y];
        const d = (b![1]! - c![1]!) * (a![0]! - c![0]!) + (c![0]! - b![0]!) * (a![1]! - c![1]!);
        const l1 = ((b![1]! - c![1]!) * (wx - c![0]!) + (c![0]! - b![0]!) * (wy - c![1]!)) / d;
        const l2 = ((c![1]! - a![1]!) * (wx - c![0]!) + (a![0]! - c![0]!) * (wy - c![1]!)) / d;
        const l3 = 1 - l1 - l2;
        if (l1 >= -1e-9 && l2 >= -1e-9 && l3 >= -1e-9)
          return l1 * a![2]! + l2 * b![2]! + l3 * c![2]!;
      }
      return undefined;
    };
    let checked = 0;
    // Steps that never land on a tile edge, where a cliff has two heights.
    for (let x = 6 * 32 + 3; x < 12 * 32; x += 7) {
      for (let y = 3 * 32 + 1; y < 14 * 32; y += 6) {
        const z = meshZ(x, y);
        expect(z, `${x},${y}`).toBeDefined();
        expect(surfaceZ(g, x, y), `${x},${y}`).toBeCloseTo(z!, 6);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1500);
  });
});

describe('buildings (B2.18)', () => {
  const EAVE = 112;
  /** A house on ground 16: a block raised to the eave, a roof planned over it. */
  function house(plan: Partial<RoofPlan> = {}, x0 = 2, y0 = 2, x1 = 4, y1 = 4) {
    const g = grid();
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) g.setHeight(x, y, 16);
    planRoof(
      { x0, y0, x1, y1, shape: 'hip', ridge: 'x', eave: EAVE, pitch: 32, height: 32, ...plan },
      (tx, ty, packed) => {
        g.setHeight(tx, ty, EAVE);
        g.setRoof(tx, ty, packed);
        g.setTile('overhead', tx, ty, 10);
      },
    );
    return g;
  }
  /** Each triangle's normal, from a geometry's indices. */
  const faces = (geo: { normals: number[]; indices: number[]; positions: number[] }) => {
    const out: { n: number[]; v: number[][] }[] = [];
    for (let i = 0; i < geo.indices.length; i += 3) {
      const [a, b, c] = geo.indices.slice(i, i + 3) as [number, number, number];
      out.push({
        n: geo.normals.slice(a * 3, a * 3 + 3),
        v: [vertex(geo.positions, a), vertex(geo.positions, b), vertex(geo.positions, c)],
      });
    }
    return out;
  };

  it('builds a hip roof in its own mesh: four slopes and a flat cap, each lit by its own normal', () => {
    const g = house();
    const geo = buildRoofs(g, tileset, 0, 0);
    // The overhead layer's flat tiles leave the roof tiles to the roof mesh.
    expect(buildTileLayer(g, tileset, 'overhead', 0, 0).indices).toEqual([]);
    const fs = faces(geo);
    const facing = (test: (n: number[]) => boolean) => fs.filter((f) => test(f.n)).length;
    // Four corner tiles fold into two triangles; four sides and the cap are quads.
    expect(fs).toHaveLength(4 * 2 + 4 * 2 + 2);
    expect(facing(([, y, z]) => y! < -0.5 && z! > 0.5)).toBe(2 + 2); // south slope
    expect(facing(([x, , z]) => x! > 0.5 && z! > 0.5)).toBe(2 + 2); // east slope
    expect(facing(([x, , z]) => x! < -0.5 && z! > 0.5)).toBe(2 + 2);
    expect(facing(([, y, z]) => y! > 0.5 && z! > 0.5)).toBe(2 + 2);
    expect(facing(([x, y, z]) => x === 0 && y === 0 && z === 1)).toBe(2);
    // The slopes rise 32 over a tile: 45 degrees.
    const south = fs.find((f) => f.n[1]! < -0.5)!;
    expect(south.n[2]).toBeCloseTo(Math.SQRT1_2, 2);
    // Every roof point is between the eave (less the overhang's dip) and the cap.
    const zs = fs.flatMap((f) => f.v.map((p) => p[2]!));
    expect(Math.max(...zs)).toBe(EAVE + 32);
    expect(Math.min(...zs)).toBeCloseTo(EAVE - ROOF_OVERHANG, 5);
  });

  it('reaches past the walls at the eaves', () => {
    const geo = buildRoofs(house(), tileset, 0, 0);
    const xs = [];
    for (let i = 0; i < geo.positions.length; i += 3) xs.push(geo.positions[i]!);
    expect(Math.min(...xs)).toBe(2 * 32 - ROOF_OVERHANG);
    expect(Math.max(...xs)).toBe(5 * 32 + ROOF_OVERHANG);
  });

  it('turns the roof art up each slope, so shingles run along every eave', () => {
    const geo = buildRoofs(house(), tileset, 0, 0);
    const uv = tileUv(tileset, 10);
    const fs = faces(geo);
    // Per face, the vertex highest on the slope takes the top of the texture (v1).
    for (let i = 0; i < geo.indices.length; i += 3) {
      const f = fs[i / 3]!;
      if (f.n[2] === 1) continue;
      const idx = geo.indices.slice(i, i + 3);
      const top = idx.reduce((a, b) =>
        geo.positions[b * 3 + 2]! > geo.positions[a * 3 + 2]! ? b : a,
      );
      expect(geo.uvs[top * 2 + 1]).toBeCloseTo(uv.v1, 6);
    }
  });

  it('closes the ends of a gable with walls and keeps the ridge high to the end', () => {
    const g = house({ shape: 'gable', ridge: 'x', height: 64 }, 2, 2, 7, 5);
    const geo = buildRoofs(g, tileset, 0, 0);
    const fs = faces(geo);
    // Gable walls face east and west from the eave up to the ridge; no hips.
    const ends = fs.filter((f) => f.n[2] === 0);
    expect(ends.length).toBeGreaterThan(0);
    expect(ends.every((f) => Math.abs(f.n[0]!) === 1)).toBe(true);
    expect(Math.max(...ends.flatMap((f) => f.v.map((p) => p[2]!)))).toBe(EAVE + 64);
    expect(fs.filter((f) => Math.abs(f.n[0]!) > 0.1 && f.n[2]! > 0)).toHaveLength(0);
  });

  it('keeps the flat overhead roof and the ground as they were', () => {
    const g = house();
    const plain = house();
    plain.roof.fill(0);
    expect(buildTileLayer(g, tileset, 'ground0', 0, 0)).toEqual(
      buildTileLayer(plain, tileset, 'ground0', 0, 0),
    );
    expect(buildCliffs(g, tileset, 0, 0)).toEqual(buildCliffs(plain, tileset, 0, 0));
  });

  it('stacks a door from the foot of a wall: its tile, the tile above it, then the plain wall', () => {
    const stacked: Tileset = { ...tileset, above: { 20: 21 }, emissive: { 21: 0.8 } };
    const g = house();
    g.setWall(3, 4, 20);
    const geo = buildCliffs(g, stacked, 0, 0);
    // The south face of tile 3,4 runs from x 96 to 128 at y = -160.
    const bands: { lo: number; v: number; u: number; glow: number }[] = [];
    for (let q = 0; q < geo.positions.length / 12; q++) {
      const p0 = vertex(geo.positions, q * 4);
      const p1 = vertex(geo.positions, q * 4 + 1);
      if (p0[0] === 96 && p1[0] === 128 && p0[1] === -160)
        bands.push({
          lo: p0[2]!,
          u: geo.uvs[q * 8]!,
          v: geo.uvs[q * 8 + 1]!,
          glow: geo.glow[q * 4]!,
        });
    }
    bands.sort((a, b) => a.lo - b.lo);
    expect(bands.map((b) => b.lo)).toEqual([16, 48, 80]);
    expect(bands[0]).toMatchObject({ u: tileUv(stacked, 20).u0, v: tileUv(stacked, 20).v0 });
    expect(bands[1]!.u).toBeCloseTo(tileUv(stacked, 21).u0, 9);
    expect(bands[2]!.u).toBeCloseTo(tileUv(stacked, 9).u0, 9);
    // A lit window's top glows with the tileset's emissive flag (B2.17).
    expect(bands.map((b) => b.glow)).toEqual([0, 0.8, 0]);
  });
});

describe('building walls (B2.18)', () => {
  const EAVE = 112;
  const stacked: Tileset = { ...tileset, above: { 20: 21 }, walls: { 10: 14 } };
  function house(plan: Partial<RoofPlan> = {}, x0 = 2, y0 = 2, x1 = 4, y1 = 4, eave = EAVE) {
    const g = grid();
    for (let y = 0; y < 20; y++)
      for (let x = 0; x < 20; x++) {
        g.setHeight(x, y, 16);
        g.setTile('ground0', x, y, 1);
      }
    planRoof(
      { x0, y0, x1, y1, shape: 'hip', ridge: 'x', eave, pitch: 32, height: 32, ...plan },
      (tx, ty, packed) => {
        g.setHeight(tx, ty, eave);
        g.setRoof(tx, ty, packed);
        g.setTile('overhead', tx, ty, 10);
      },
    );
    return g;
  }
  /** Each quad (4 vertices) of a geometry: corners and the uv of each. */
  const quads = (geo: { positions: number[]; uvs: number[] }) => {
    const out: { p: number[][]; uv: number[][] }[] = [];
    for (let q = 0; q < geo.positions.length / 12; q++)
      out.push({
        p: [0, 1, 2, 3].map((k) => vertex(geo.positions, q * 4 + k)),
        uv: [0, 1, 2, 3].map((k) => geo.uvs.slice((q * 4 + k) * 2, (q * 4 + k) * 2 + 2)),
      });
    return out;
  };
  const inTile = (u: number, id: number) => {
    const r = tileUv(stacked, id);
    return u >= r.u0 - 1e-9 && u <= r.u1 + 1e-9;
  };

  it('lays the courses of a gable end level, carrying on the wall below the eave', () => {
    const g = house({ shape: 'gable', ridge: 'x', height: 64 }, 2, 2, 7, 5);
    const geo = buildRoofs(g, tileset, 0, 0);
    const uv = tileUv(tileset, 9);
    let checked = 0;
    for (let i = 0; i < geo.indices.length; i += 3) {
      const idx = geo.indices.slice(i, i + 3);
      if (geo.normals[idx[0]! * 3 + 2] !== 0) continue; // roof faces
      const zs = idx.map((k) => geo.positions[k * 3 + 2]!);
      // One band a tile high, its floor at the eave plus whole tiles.
      const floor = EAVE + Math.floor((Math.min(...zs) - EAVE) / 32 + 1e-6) * 32;
      expect(Math.max(...zs)).toBeLessThanOrEqual(floor + 32 + 1e-6);
      // The texture sits on the band's floor: the same height, the same row of bricks.
      for (const k of idx) {
        const z = geo.positions[k * 3 + 2]!;
        expect(geo.uvs[k * 2 + 1]).toBeCloseTo(uv.v0 + ((z - floor) / 32) * (uv.v1 - uv.v0), 6);
      }
      checked++;
    }
    expect(checked).toBeGreaterThan(4);
    // Under the eave, the wall's top band ends on the texture's top: the gable carries on.
    const below = quads(buildCliffs(g, tileset, 0, 0)).filter(
      (q) => q.p[2]![2] === EAVE && q.p[0]![0] === q.p[1]![0],
    );
    expect(below.length).toBeGreaterThan(0);
    for (const q of below) expect(q.uv[2]![1]).toBeCloseTo(uv.v1, 9);
  });

  it('sets a door or a window in the south face only, so a corner window never wraps round', () => {
    const g = house();
    g.setWall(2, 4, 20);
    const qs = quads(buildCliffs(g, stacked, 0, 0));
    // The west face of the south-west corner tile, at x 64: plain wall all the way up.
    const west = qs.filter((q) => q.p.every((p) => p[0] === 64) && q.p[0]![1]! <= -128);
    expect(west.length).toBeGreaterThan(0);
    expect(west.every((q) => inTile(q.uv[0]![0]!, 9))).toBe(true);
    // Its south face, at y -160: the window, then its top.
    const south = qs.filter((q) => q.p.every((p) => p[1] === -160) && q.p[0]![0] === 64);
    expect(inTile(south.find((q) => q.p[0]![2] === 16)!.uv[0]![0]!, 20)).toBe(true);
    expect(inTile(south.find((q) => q.p[0]![2] === 48)!.uv[0]![0]!, 21)).toBe(true);
  });

  it('lines up the plain wall above a door with the plain wall beside it', () => {
    // Walls 80 high: not a whole number of tiles.
    const g = house({}, 2, 2, 4, 4, 96);
    g.setWall(3, 4, 20);
    const qs = quads(buildCliffs(g, stacked, 0, 0)).filter((q) => q.p.every((p) => p[1] === -160));
    /** The texture row at a height on the south face of a tile column. */
    const rowAt = (x: number, z: number) => {
      const q = qs.find((k) => k.p[0]![0] === x && k.p[0]![2]! <= z && k.p[3]![2]! >= z)!;
      const [lo, hi] = [q.p[0]![2]!, q.p[3]![2]!];
      return q.uv[0]![1]! + ((z - lo) / (hi - lo)) * (q.uv[3]![1]! - q.uv[0]![1]!);
    };
    for (const z of [82, 88, 95]) expect(rowAt(96, z)).toBeCloseTo(rowAt(64, z), 9);
  });

  it('draws a roof of an unknown shape (gable 3) as a hip', () => {
    const hip = house();
    const odd = house();
    odd.roof.forEach((v, i) => {
      if (v) odd.roof[i] = v | (3 << 14);
    });
    expect(buildRoofs(odd, tileset, 0, 0)).toEqual(buildRoofs(hip, tileset, 0, 0));
  });

  it("closes the gables of a roof over open ground with the roof tile's own wall face", () => {
    const g = grid();
    for (let y = 0; y < 20; y++)
      for (let x = 0; x < 20; x++) {
        g.setHeight(x, y, 16);
        g.setTile('ground0', x, y, 1);
      }
    planRoof(
      { x0: 2, y0: 2, x1: 5, y1: 3, shape: 'gable', ridge: 'x', eave: 80, pitch: 16, height: 16 },
      (tx, ty, packed) => {
        g.setRoof(tx, ty, packed);
        g.setTile('overhead', tx, ty, 10);
      },
    );
    const geo = buildRoofs(g, stacked, 0, 0);
    const ends = [];
    for (let k = 0; k < geo.positions.length / 3; k++)
      if (Math.abs(geo.normals[k * 3]!) === 1) ends.push(geo.uvs[k * 2]!);
    expect(ends.length).toBeGreaterThan(0);
    // Tile 10's wall face is 14; the grass's would be the rock face, 9.
    expect(ends.every((u) => inTile(u, 14))).toBe(true);
  });

  it('meets itself across a chunk edge', () => {
    // A hip over tiles 14..18: chunk 0 holds 14 and 15, chunk 1 the rest.
    const g = house({ height: 64 }, 14, 2, 18, 6);
    const seam = (cx: number) => {
      const geo = buildRoofs(g, tileset, cx, 0);
      const at = new Set<string>();
      for (let k = 0; k < geo.positions.length / 3; k++) {
        const [x, y, z] = vertex(geo.positions, k);
        if (x === 16 * 32) at.add(`${y},${z}`);
      }
      return [...at].sort();
    };
    expect(seam(0).length).toBeGreaterThan(3);
    expect(seam(0)).toEqual(seam(1));
  });
});

describe('building tiles in tilesets (B2.18)', () => {
  const tile = (id: number, extra: object = {}) => ({
    id,
    name: '',
    wall: null,
    frames: 1,
    frame_ms: 250,
    autotile_border: null,
    autotile_over: [],
    ...extra,
  });

  it('reads the wall stacks of a content tileset, and draws a door with its top from them', () => {
    const t = tilesetFromData({
      columns: 4,
      rows: 4,
      cell_px: 32,
      wall_tile: 9,
      // A door (5) with its top (6); a tileset saved before buildings has no `above`.
      tiles: [tile(5, { above: 6 }), tile(6, { above: null, emissive: 0.5 }), tile(7)],
    });
    expect(t.above).toEqual({ 5: 6 });
    const g = grid();
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) g.setHeight(x, y, 16);
    g.setHeight(3, 3, 112);
    g.setWall(3, 3, 5);
    const geo = buildCliffs(g, t, 0, 0);
    // The south face: the door, its top (glowing with its flag), then the plain wall.
    const south: { lo: number; u: number; glow: number }[] = [];
    for (let q = 0; q < geo.positions.length / 12; q++) {
      const p0 = vertex(geo.positions, q * 4);
      if (p0[1] === -128 && vertex(geo.positions, q * 4 + 1)[1] === -128)
        south.push({ lo: p0[2]!, u: geo.uvs[q * 8]!, glow: geo.glow[q * 4]! });
    }
    south.sort((a, b) => a.lo - b.lo);
    expect(south.map((b) => b.lo)).toEqual([16, 48, 80]);
    expect(south[0]!.u).toBeCloseTo(tileUv(t, 5).u0, 9);
    expect(south[1]!.u).toBeCloseTo(tileUv(t, 6).u0, 9);
    expect(south[2]!.u).toBeCloseTo(tileUv(t, 9).u0, 9);
    expect(south.map((b) => b.glow)).toEqual([0, 0.5, 0]);
  });

  it("stacks the starter tileset's doors and windows, and lights its lit windows", () => {
    const B = BUILDING_TILES;
    expect(starterTileset.above).toMatchObject({
      [B.door]: B.doorTop,
      [B.flowerWindow]: B.flowerWindowTop,
      [B.litWindow]: B.litWindowTop,
      [B.interiorWallFoot]: B.interiorWall,
      [B.interiorWall]: B.interiorWallTop,
    });
    expect(starterTileset.emissive?.[B.litWindow]).toBeGreaterThan(0);
    expect(starterTileset.emissive?.[B.litWindowTop]).toBeGreaterThan(0);
    // Walls in brick, stone and timber; roofs over open ground close their gables in timber.
    for (const w of [B.brick, B.creamStone, B.timber]) expect(starterTileset.walls?.[w]).toBe(w);
    expect(starterTileset.walls?.[B.redRoof]).toBe(B.timber);
    expect(starterTileset.used).toBe(B.interiorWallTop);
  });
});

describe('the street under a house (B2.18)', () => {
  it('lays the ground in front of a raised house under it, for the cut-away to show', () => {
    const g = grid();
    for (let y = 0; y < 20; y++)
      for (let x = 0; x < 20; x++) {
        g.setHeight(x, y, 16);
        g.setTile('ground0', x, y, 3);
      }
    planRoof(
      { x0: 2, y0: 2, x1: 4, y1: 4, shape: 'hip', ridge: 'x', eave: 112, pitch: 32, height: 32 },
      (tx, ty, packed) => {
        g.setHeight(tx, ty, 112);
        g.setTile('ground0', tx, ty, 28);
        g.setRoof(tx, ty, packed);
      },
    );
    const geo = buildCliffs(g, tileset, 0, 0);
    const floors: number[][] = [];
    for (let q = 0; q < geo.positions.length / 12; q++) {
      const quadZs = [0, 1, 2, 3].map((k) => vertex(geo.positions, q * 4 + k)[2]!);
      if (geo.normals[q * 12 + 2] === 1) floors.push(quadZs);
    }
    // One flat quad at street height under each of the nine tiles, in the street's tile.
    expect(floors).toHaveLength(9);
    expect(floors.every((zs) => zs.every((z) => z === 16))).toBe(true);
    const uv = tileUv(tileset, 3);
    expect(geo.uvs).toContain(uv.u0);
  });
});
