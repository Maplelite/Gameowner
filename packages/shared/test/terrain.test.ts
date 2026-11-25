import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  applyTerrainChanges,
  brushCells,
  CORNER_BL,
  CORNER_BR,
  CORNER_TL,
  CORNER_TR,
  cornersOfCells,
  missingCorners,
  paintTerrain,
  paintTerrainBrush,
  readTiledTerrains,
  terrainFromBlock,
  terrainInSet,
  tileCellOf,
  tileRef,
  tileSetOf,
  type Terrain,
  type TerrainChange,
} from '../src/index.js';

const pack = (file: string) =>
  readFileSync(new URL(`../../../assets/lpc-packs/${file}`, import.meta.url), 'utf8');

// Two terrains in one 6 x 6 sheet: A is the block at the left, B the block to its right.
const sheet = { columns: 6, rows: 6 };
const A = terrainFromBlock('A', sheet, 0, 0)!;
const B = terrainFromBlock('B', sheet, 3, 0)!;
const terrains = [A, B];

/** A layer, its corner sets as a picture: `.` empty, `A`/`B` fill, otherwise the set as 1 to e. */
class Layer {
  readonly tiles: Uint16Array;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.tiles = new Uint16Array(width * height);
  }
  apply(changes: TerrainChange[]): TerrainChange[] {
    applyTerrainChanges(this, changes);
    return changes;
  }
  /** The corner set a cell shows, with its terrain's letter. */
  at(x: number, y: number): { terrain: string; corners: number } | null {
    const id = this.tiles[y * this.width + x]!;
    if (id === 0) return null;
    for (const t of terrains) {
      if (t.fill.includes(id)) return { terrain: t.name, corners: 15 };
      const tile = t.tiles.find((v) => v.id === id);
      if (tile) return { terrain: t.name, corners: tile.corners };
    }
    throw new Error(`tile ${id} is in no terrain`);
  }
  picture(): string[] {
    const rows: string[] = [];
    for (let y = 0; y < this.height; y++) {
      let row = '';
      for (let x = 0; x < this.width; x++) {
        const c = this.at(x, y);
        row += c ? (c.corners === 15 ? c.terrain : c.corners.toString(16)) : '.';
        row += ' ';
      }
      rows.push(row.trimEnd());
    }
    return rows;
  }
}

const paint = (l: Layer, t: number, x: number, y: number, size = 1) =>
  l.apply(paintTerrainBrush(l, terrains, t, x, y, size));
const erase = (l: Layer, t: number, x: number, y: number, size = 1) =>
  l.apply(paintTerrainBrush(l, terrains, t, x, y, size, true));

const TL = CORNER_TL;
const TR = CORNER_TR;
const BL = CORNER_BL;
const BR = CORNER_BR;

describe('the 3 x 6 LPC block', () => {
  it('has every one of the 14 edge and corner sets but the two diagonals, and 4 fills', () => {
    expect(A.fill).toHaveLength(4);
    expect(A.tiles).toHaveLength(12);
    expect(missingCorners(A).sort((a, b) => a - b)).toEqual([TR | BL, TL | BR]);
  });

  it('puts the terrain where the sheet draws it, counting cells from 1', () => {
    // Row 4 of the block: top right corner, top two corners, top left corner.
    expect(A.tiles.find((t) => t.id === 4 * 6 + 1)).toEqual({ id: 25, corners: TR });
    expect(A.tiles.find((t) => t.id === 4 * 6 + 2)).toEqual({ id: 26, corners: TL | TR });
    expect(B.tiles.find((t) => t.id === 4 * 6 + 3 + 3)).toEqual({ id: 30, corners: TL });
  });

  it('does not fit past the sheet', () => {
    expect(terrainFromBlock('x', sheet, 4, 0)).toBeNull();
    expect(terrainFromBlock('x', sheet, 0, 1)).toBeNull();
  });
});

describe('painting corners', () => {
  it('a single painted corner shows its corner in the four cells around it', () => {
    const l = new Layer(4, 4);
    l.apply(paintTerrain(l, terrains, { terrain: 0, corners: [[2, 2]] }));
    expect(l.picture()).toEqual(['. . . .', '. 8 4 .', '. 2 1 .', '. . . .']);
  });

  it('a 1 x 1 patch is one fill with edges and corners around it', () => {
    const l = new Layer(5, 5);
    paint(l, 0, 2, 2);
    expect(l.picture()).toEqual(['. . . . .', '. 8 c 4 .', '. a A 5 .', '. 2 3 1 .', '. . . . .']);
  });

  it('a 3 x 3 patch is fill inside and a ring of edges and corners', () => {
    const l = new Layer(7, 7);
    paint(l, 0, 3, 3, 3);
    expect(l.picture()).toEqual([
      '. . . . . . .',
      '. 8 c c c 4 .',
      '. a A A A 5 .',
      '. a A A A 5 .',
      '. a A A A 5 .',
      '. 2 3 3 3 1 .',
      '. . . . . . .',
    ]);
  });

  it('a diagonal pair of cells meets at one corner, with three-corner tiles beside it', () => {
    const l = new Layer(5, 5);
    paint(l, 0, 1, 1);
    paint(l, 0, 2, 2);
    expect(l.picture()).toEqual(['8 c 4 . .', 'a A d 4 .', '2 b A 5 .', '. 2 3 1 .', '. . . . .']);
  });

  it('an L shape gets an inner corner where the arms meet', () => {
    const l = new Layer(6, 6);
    for (const [x, y] of [
      [1, 1],
      [1, 2],
      [1, 3],
      [2, 3],
      [3, 3],
    ] as const)
      paint(l, 0, x, y);
    expect(l.picture()).toEqual([
      '8 c 4 . . .',
      'a A 5 . . .',
      'a A d c 4 .',
      'a A A A 5 .',
      '2 3 3 3 1 .',
      '. . . . . .',
    ]);
  });

  it('a diagonal pair of corners uses the stated fallback: one of the two corners', () => {
    const l = new Layer(3, 3);
    l.apply(
      paintTerrain(l, terrains, {
        terrain: 0,
        corners: [
          [1, 1],
          [2, 2],
        ],
      }),
    );
    // Cell (1, 1) holds its top left and bottom right corners; the block has no such tile.
    expect(l.at(1, 1)).toEqual({ terrain: 'A', corners: TL });
  });

  it('a terrain that has the diagonal tile uses it', () => {
    const diag: Terrain = {
      name: 'D',
      fill: [1],
      tiles: [
        { id: 2, corners: TL | BR },
        { id: 3, corners: TL },
        { id: 4, corners: BR },
      ],
    };
    const changes = paintTerrain({ width: 3, height: 3, tiles: new Uint16Array(9) }, [diag], {
      terrain: 0,
      corners: [
        [1, 1],
        [2, 2],
      ],
    });
    expect(changes.find((c) => c.x === 1 && c.y === 1)?.tile).toBe(2);
  });

  it('a corner off the map is ignored', () => {
    const l = new Layer(2, 2);
    const corners = [
      [-1, 0],
      [3, 3],
      [0, 9],
    ] as const;
    expect(paintTerrain(l, terrains, { terrain: 0, corners })).toEqual([]);
  });
});

describe('the map edge', () => {
  it('marks the corners on the edge and touches only cells that exist', () => {
    const l = new Layer(3, 3);
    paint(l, 0, 0, 0);
    expect(l.picture()).toEqual(['A 5 .', '3 1 .', '. . .']);
  });

  it('a brush cut by the edge paints the cells inside it', () => {
    const l = new Layer(3, 3);
    paint(l, 0, 2, 2, 3);
    expect(l.picture()).toEqual(['8 c c', 'a A A', 'a A A']);
  });

  it('a patch over the whole map is all fill', () => {
    const l = new Layer(3, 3);
    paint(l, 0, 1, 1, 3);
    expect(l.picture()).toEqual(['A A A', 'A A A', 'A A A']);
  });
});

describe('erasing', () => {
  it('erasing the middle of a patch leaves a hole with inner corners around it', () => {
    const l = new Layer(7, 7);
    paint(l, 0, 3, 3, 3);
    erase(l, 0, 3, 3);
    expect(l.picture()).toEqual([
      '. . . . . . .',
      '. 8 c c c 4 .',
      '. a 7 3 b 5 .',
      '. a 5 . a 5 .',
      '. a d c e 5 .',
      '. 2 3 3 3 1 .',
      '. . . . . . .',
    ]);
  });

  it('erasing the edge of a patch re-picks the cells that were beside it', () => {
    const l = new Layer(5, 5);
    paint(l, 0, 2, 2, 3);
    erase(l, 0, 1, 1);
    expect(l.at(1, 1)).toBeNull();
    // Cell (2, 2) lost its top left corner: it is now an inner corner tile.
    expect(l.at(2, 2)).toEqual({ terrain: 'A', corners: TR | BL | BR });
  });

  it('erasing all of a patch leaves an empty layer', () => {
    const l = new Layer(5, 5);
    paint(l, 0, 2, 2);
    erase(l, 0, 2, 2, 3);
    expect([...l.tiles].every((t) => t === 0)).toBe(true);
  });

  it('leaves another terrain and plain tiles alone', () => {
    const l = new Layer(5, 5);
    paint(l, 1, 2, 2);
    const before = [...l.tiles];
    erase(l, 0, 2, 2, 3);
    expect([...l.tiles]).toEqual(before);
    l.tiles[0] = 999; // a plain tile in no terrain
    erase(l, 0, 0, 0);
    expect(l.tiles[0]).toBe(999);
  });
});

describe('painting over and next to another terrain', () => {
  it('terrains on different layers do not touch each other', () => {
    const ground = new Layer(5, 5);
    const over = new Layer(5, 5);
    paint(ground, 0, 2, 2, 5);
    const before = [...ground.tiles];
    paint(over, 1, 2, 2, 3);
    expect([...ground.tiles]).toEqual(before);
    // B lies over A's fill with its own ring, as the layer above is drawn over the one below.
    expect(over.picture()).toEqual([
      '8 c c c 4',
      'a B B B 5',
      'a B B B 5',
      'a B B B 5',
      '2 3 3 3 1',
    ]);
  });

  it('on one layer a corner holds one terrain: painting takes it from the other', () => {
    const l = new Layer(6, 3);
    paint(l, 0, 1, 1, 3); // A in the three left cells of every row
    paint(l, 1, 3, 1); // B in the middle row, next to it
    expect(l.at(3, 1)).toEqual({ terrain: 'B', corners: 15 });
    // A's right column lost the corners B took.
    expect(l.at(2, 0)).toEqual({ terrain: 'A', corners: TL | TR | BL });
    // Cell (2, 1) holds two corners of each: a tie goes to the terrain being painted.
    expect(l.at(2, 1)).toEqual({ terrain: 'B', corners: TR | BR });
    expect(l.at(2, 2)).toEqual({ terrain: 'A', corners: TL | BL | BR });
    expect(l.at(0, 1)).toEqual({ terrain: 'A', corners: 15 });
  });

  it('a cell two terrains meet in shows the one with more corners', () => {
    const l = new Layer(4, 1);
    const a = [
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 1],
      [2, 0],
    ] as const;
    const b = [
      [2, 1],
      [3, 0],
      [3, 1],
    ] as const;
    l.apply(paintTerrain(l, terrains, { terrain: 0, corners: a }));
    l.apply(paintTerrain(l, terrains, { terrain: 1, corners: b }));
    // Cell 2 holds A's top left and B's other three corners.
    expect(l.at(2, 0)).toEqual({ terrain: 'B', corners: TR | BL | BR });
  });
});

describe('what the brush chooses', () => {
  it('picks a fill variant by position, the same however the patch was painted', () => {
    const one = new Layer(9, 9);
    const two = new Layer(9, 9);
    paint(one, 0, 4, 4, 7);
    for (let y = 1; y <= 7; y++) for (let x = 1; x <= 7; x++) paint(two, 0, x, y, 1);
    expect([...two.tiles]).toEqual([...one.tiles]);
    const used = new Set([...one.tiles].filter((t) => A.fill.includes(t)));
    expect(used.size).toBeGreaterThan(1);
  });

  it('paints nothing new when it paints what is there', () => {
    const l = new Layer(7, 7);
    paint(l, 0, 3, 3, 3);
    expect(paint(l, 0, 3, 3, 3)).toEqual([]);
    expect(paint(l, 0, 3, 3, 1)).toEqual([]);
  });

  it('paints nothing new over two terrains that share cells', () => {
    const l = new Layer(6, 3);
    paint(l, 0, 1, 1, 3);
    paint(l, 1, 3, 1);
    const before = [...l.tiles];
    // Cell 2 holds two corners of each; A painting its own corners there moves nothing.
    expect(paint(l, 0, 1, 1, 1)).toEqual([]);
    expect([...l.tiles]).toEqual(before);
  });

  it('keepPlain never replaces a plain tile with a see-through edge, only with fill', () => {
    const l = new Layer(7, 7);
    l.tiles.fill(200); // plain ground, in no terrain
    const changes = l.apply(
      paintTerrain(l, terrains, {
        terrain: 0,
        corners: cornersOfCells([[3, 3]]),
        keepPlain: true,
      }),
    );
    expect(changes).toEqual([{ x: 3, y: 3, tile: expect.any(Number) }]);
    expect(A.fill).toContain(l.tiles[3 * 7 + 3]);
    expect([...l.tiles].filter((t) => t === 0)).toHaveLength(0);
    // Without it, the ring takes edge tiles.
    const m = new Layer(7, 7);
    m.tiles.fill(200);
    expect(paint(m, 0, 3, 3).length).toBe(9);
  });

  it('keeps a fill variant a person chose by hand', () => {
    const l = new Layer(5, 5);
    paint(l, 0, 2, 2, 3);
    const other = A.fill.find((id) => id !== l.tiles[2 * 5 + 2])!;
    l.tiles[2 * 5 + 2] = other;
    paint(l, 0, 2, 2, 1);
    expect(l.tiles[2 * 5 + 2]).toBe(other);
  });

  it('knows the brush cells like the map editor', () => {
    expect(brushCells(5, 5, 1)).toEqual([[5, 5]]);
    expect(brushCells(5, 5, 2)).toEqual([
      [5, 5],
      [6, 5],
      [5, 6],
      [6, 6],
    ]);
    expect(brushCells(5, 5, 3)).toHaveLength(9);
    expect(
      cornersOfCells([
        [0, 0],
        [1, 0],
      ]),
    ).toHaveLength(6);
  });

  it('does nothing for a terrain that does not exist', () => {
    const l = new Layer(3, 3);
    expect(paintTerrain(l, terrains, { terrain: 7, corners: [[1, 1]] })).toEqual([]);
  });

  it('works on the map-form ids of a second tileset', () => {
    const tiles = new Uint16Array(25);
    const changes = paintTerrainBrush(
      { width: 5, height: 5, tiles },
      [terrainInSet(A, 1)],
      0,
      2,
      2,
    );
    expect(changes).toHaveLength(9);
    expect(changes.every((c) => tileSetOf(c.tile) === 1 && tileCellOf(c.tile) > 0)).toBe(true);
    expect(changes.every((c) => tileRef(1, tileCellOf(c.tile)) === c.tile)).toBe(true);
  });
});

describe('reading Tiled terrains', () => {
  const v7 = readTiledTerrains(pack('lpc-terrains/terrain-v7.tsx'));

  it('terrain-v7.tsx gives its 34 terrains', () => {
    expect(v7.terrains).toHaveLength(34);
    expect(v7.terrains[0]!.name).toBe('Dirt_Tan');
    expect(v7.terrains[10]!.name).toBe('Grass');
    expect(v7.terrains[15]!.name).toBe('Sand');
    expect(v7.terrains[21]!.name).toBe('Water');
    expect(v7.columns).toBe(32);
    expect(v7.tileCount).toBe(2048);
  });

  it('has the corners the file states', () => {
    const dirt = v7.terrains[0]!;
    // <tile id="1" terrain="0,0,0,"/> is cell 2: top left, top right, bottom left.
    expect(dirt.tiles).toContainEqual({ id: 2, corners: TL | TR | BL });
    // <tile id="2" terrain="0,0,,0"/>
    expect(dirt.tiles).toContainEqual({ id: 3, corners: TL | TR | BR });
    // <tile id="96" terrain=",0,,0"/>: the right two corners.
    expect(dirt.tiles).toContainEqual({ id: 97, corners: TR | BR });
    // <tile id="97" terrain="0,0,0,0"/> is a fill.
    expect(dirt.fill).toContain(98);
    expect(dirt.fill).toHaveLength(4);
    // The diagonals the file has.
    expect(
      dirt.tiles.filter((t) => t.corners === (TR | BL) || t.corners === (TL | BR)),
    ).toHaveLength(2);
  });

  it('accounts for every tile of the file: kept, or skipped for drawing two terrains', () => {
    const kept = v7.terrains.reduce((n, t) => n + t.fill.length + t.tiles.length, 0);
    expect(kept + v7.skipped).toBe(933);
    expect(v7.skipped).toBe(348);
  });

  it('every terrain has fill and almost every edge set', () => {
    for (const t of v7.terrains) expect(t.fill.length).toBeGreaterThan(0);
    expect(missingCorners(v7.terrains[0]!)).toEqual([]);
  });

  it('the 3 x 6 layout gives the same corners as the .tsx for a terrain both describe', () => {
    for (const [index, column, row] of [
      [0, 0, 0],
      [1, 3, 0],
      [10, 0, 7],
    ] as const) {
      const fromFile = v7.terrains[index]!;
      const block = terrainFromBlock(fromFile.name, { columns: 32, rows: 64 }, column, row)!;
      expect(block.tiles.length).toBe(12);
      for (const tile of block.tiles) expect(fromFile.tiles).toContainEqual(tile);
      for (const id of block.fill) expect(fromFile.fill).toContain(id);
    }
  });

  it('reads the newer wangset corner sets, one terrain per colour', () => {
    const summer = readTiledTerrains(
      pack('lpc-revised-4-seasons-tilesets/lpc-tileset-terrain-summer.tsx'),
    );
    const names = summer.terrains.map((t) => t.name);
    expect(names).toContain('Grass');
    expect(names).toContain('Shallow Water');
    // <wangtile tileid="0" wangid="0,0,0,1,0,0,0,0"/>: colour 1 (Grass), bottom right only.
    expect(summer.terrains[names.indexOf('Grass')]!.tiles).toContainEqual({ id: 1, corners: BR });
    expect(summer.skipped).toBeGreaterThan(0);
  });

  it('reads a small file by hand', () => {
    const r = readTiledTerrains(`<tileset columns="4" tilecount="8">
      <terraintypes><terrain name="Moss" tile="0"/><terrain name="Mud" tile="1"/></terraintypes>
      <tile id="0" terrain="0,0,0,0"/><tile id="1" terrain=",1,,1"><properties/></tile>
      <tile id="2" terrain="0,1,0,1"/></tileset>`);
    expect(r.terrains).toEqual([
      { name: 'Moss', fill: [1], tiles: [] },
      { name: 'Mud', fill: [], tiles: [{ id: 2, corners: TR | BR }] },
    ]);
    expect(r.skipped).toBe(1);
  });
});
