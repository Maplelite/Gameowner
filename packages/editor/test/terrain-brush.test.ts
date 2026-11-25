import { describe, expect, it } from 'vitest';
import {
  encodeChunks,
  MapGrid,
  paintTerrainBrush,
  terrainFromBlock,
  terrainInSet,
  tileRef,
  type Terrain,
} from '@mmorpg/shared';
import { paintTerrainBrush as sdkBrush } from '@mmorpg/sdk';
import { starterTileset, tilesetFromData } from '@mmorpg/render-core';
import { MapDocument } from '../src/map/document.js';
import { paintAt, TOOLS, TOOL_LOOKS, type ToolState } from '../src/map/tools.js';

const SIZE = { width: 12, height: 12, tileSize: 32 };
const blank = () => new MapDocument(1, SIZE, encodeChunks(new MapGrid(SIZE)));

// Sand (block at the left) and water (block to its right) in one 6 x 6 sheet.
const sheet = { columns: 6, rows: 6 };
const sand = terrainFromBlock('Sand', sheet, 0, 0)!;
const water = terrainFromBlock('Water', sheet, 3, 0)!;
const terrains: Terrain[] = [sand, water];

const layerOf = (doc: MapDocument, layer: 'ground0' | 'ground1' | 'ground2') =>
  ({ width: SIZE.width, height: SIZE.height, tiles: doc.grid.tiles[layer] }) as const;

describe('the terrain brush in the map document (E14)', () => {
  it('paints a patch with edges as one undo step, and redo puts it back', () => {
    const doc = blank();
    doc.terrain('ground1', terrains, 0, 5, 5, 3);
    const painted = [...doc.grid.tiles.ground1];
    expect(painted.filter((t) => sand.fill.includes(t))).toHaveLength(9);
    // Edges and corners around the 3 x 3 fill: a ring of 16 cells.
    expect(painted.filter((t) => t !== 0)).toHaveLength(25);
    expect(doc.canUndo).toBe(true);
    doc.undo();
    expect([...doc.grid.tiles.ground1].every((t) => t === 0)).toBe(true);
    expect(doc.canUndo).toBe(false);
    doc.redo();
    expect([...doc.grid.tiles.ground1]).toEqual(painted);
  });

  it('a whole drag is one step, and erasing takes the terrain away again', () => {
    const doc = blank();
    doc.begin();
    for (let x = 2; x <= 8; x++) doc.terrain('ground1', terrains, 0, x, 4, 1);
    doc.end();
    doc.undo();
    expect(doc.canUndo).toBe(false);
    doc.redo();
    doc.terrain('ground1', terrains, 0, 5, 4, 7, true);
    expect([...doc.grid.tiles.ground1].every((t) => t === 0)).toBe(true);
    // The erase undoes as one step too, bringing the whole row back.
    doc.undo();
    expect([...doc.grid.tiles.ground1].filter((t) => sand.fill.includes(t))).toHaveLength(7);
  });

  it('paints on the layer it is given and leaves the others alone', () => {
    const doc = blank();
    doc.terrain('ground0', terrains, 0, 5, 5, 5);
    const ground = [...doc.grid.tiles.ground0];
    doc.terrain('ground1', terrains, 1, 5, 5, 3);
    expect([...doc.grid.tiles.ground0]).toEqual(ground);
    expect(doc.grid.tiles.ground1.some((t) => water.fill.includes(t))).toBe(true);
    expect(doc.grid.tiles.ground2.every((t) => t === 0)).toBe(true);
  });

  it('painting on Ground over plain tiles leaves no hole', () => {
    const doc = blank();
    doc.begin();
    for (let y = 0; y < SIZE.height; y++)
      for (let x = 0; x < SIZE.width; x++) doc.paint('ground0', x, y, 200, 1);
    doc.end();
    doc.terrain('ground0', terrains, 0, 5, 5, 1);
    expect([...doc.grid.tiles.ground0].every((t) => t !== 0)).toBe(true);
    expect(sand.fill).toContain(doc.get('ground0', 5, 5));
  });

  it('applies the flags of the tiles it paints, like any painted tile', () => {
    const doc = blank();
    doc.flags = new Map(sand.fill.map((id) => [id, { solid: true }]));
    doc.terrain('ground1', terrains, 0, 5, 5, 1);
    expect(doc.grid.solidCell(10, 10)).toBe(true);
    doc.undo();
    expect(doc.grid.solidCell(10, 10)).toBe(false);
  });

  it('paints the same cells as the SDK helper a module uses', () => {
    const doc = blank();
    const via = new Uint16Array(SIZE.width * SIZE.height);
    const strokes: [number, number, number, boolean][] = [
      [4, 4, 3, false],
      [7, 5, 2, false],
      [4, 4, 1, true],
      [0, 0, 5, false],
    ];
    for (const [x, y, size, erase] of strokes) {
      doc.terrain('ground1', terrains, 0, x, y, size, erase);
      const changes = sdkBrush(
        { width: SIZE.width, height: SIZE.height, tiles: via },
        terrains,
        0,
        x,
        y,
        size,
        erase,
      );
      for (const c of changes) via[c.y * SIZE.width + c.x] = c.tile;
      expect(via).toEqual(doc.grid.tiles.ground1);
    }
    // And it is the function the editor calls.
    expect(sdkBrush).toBe(paintTerrainBrush);
  });

  it('reads the terrains of a stored tileset, and a merged atlas gives each its own ids', () => {
    const base = { columns: 6, rows: 6, cell_px: 32, wall_tile: 0, tiles: [] };
    const one = tilesetFromData({ ...base, terrains: [sand] });
    expect(one.terrains).toEqual([sand]);
    expect(tilesetFromData(base).terrains).toEqual([]);
    // In a map's second tileset the same terrain has map-form ids, so tiles never clash.
    const second = terrainInSet(water, 1);
    expect(second.fill.every((id) => id > tileRef(1, 0))).toBe(true);
  });
});

describe('the terrain tool', () => {
  const state = (tile: number, layer: ToolState['layer'] = 'ground1', size = 1): ToolState => ({
    tool: 'terrain',
    layer,
    tile,
    size,
    heightMode: 'raise',
    heightAmount: 16,
    rampOn: true,
    solid: true,
    region: 0,
    roof: {
      shape: 'hip',
      ridge: 'x',
      walls: 96,
      pitch: 32,
      height: 32,
      slopeTile: 1,
      eaveTile: 1,
      topTile: 1,
      wallTile: 1,
    },
  });
  const at = (tx: number, ty: number) => ({
    px: tx * 32,
    py: ty * 32,
    tx,
    ty,
    cx: tx * 2,
    cy: ty * 2,
  });
  const atlas = { ...starterTileset, terrains };

  it('has a key and a hint like the other tools, and the key is free', () => {
    const tool = TOOLS.find((t) => t.id === 'terrain')!;
    expect(tool).toMatchObject({ label: 'Terrain', key: 'x' });
    expect(tool.hint.length).toBeGreaterThan(10);
    expect(TOOL_LOOKS.terrain.tip.length).toBeGreaterThan(10);
    expect(new Set(TOOLS.map((t) => t.key)).size).toBe(TOOLS.length);
  });

  it('paints the terrain whose fill is the chosen tile, and Shift erases', () => {
    const doc = blank();
    const chosen = water.fill[0]!;
    expect(paintAt(doc, state(chosen), at(5, 5), 'down', atlas)).toBe(true);
    expect(water.fill).toContain(doc.get('ground1', 5, 5));
    expect(paintAt(doc, state(chosen), at(6, 5), 'move', atlas)).toBe(true);
    expect(water.fill).toContain(doc.get('ground1', 6, 5));
    paintAt(doc, state(chosen), at(5, 5), 'down', atlas, true);
    paintAt(doc, state(chosen), at(6, 5), 'down', atlas, true);
    expect([...doc.grid.tiles.ground1].every((t) => t === 0)).toBe(true);
  });

  it('paints the size the brush has, 1 to 5', () => {
    const doc = blank();
    paintAt(doc, state(sand.fill[0]!, 'ground0', 5), at(6, 6), 'down', atlas);
    expect([...layerOf(doc, 'ground0').tiles].filter((t) => sand.fill.includes(t))).toHaveLength(
      25,
    );
  });

  it('does nothing on the overhead and wall layers or for a tile that is no terrain', () => {
    const doc = blank();
    paintAt(doc, state(sand.fill[0]!, 'overhead'), at(5, 5), 'down', atlas);
    paintAt(doc, state(sand.fill[0]!, 'wall'), at(5, 5), 'down', atlas);
    paintAt(doc, state(99), at(5, 5), 'down', atlas);
    expect(doc.edits).toBe(0);
  });
});
