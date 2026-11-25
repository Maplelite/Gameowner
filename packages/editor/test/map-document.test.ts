import { describe, expect, it } from 'vitest';
import {
  BUILDING_TILES,
  encodeChunks,
  MapGrid,
  moveCircle,
  STARTER_TILES as T,
  unpackRoof,
} from '@mmorpg/shared';
import { starterTileset } from '@mmorpg/render-core';
import { MapDocument, type Building } from '../src/map/document.js';
import { buildingFor, paintAt, TOOLS, type ToolState } from '../src/map/tools.js';

const SIZE = { width: 20, height: 20, tileSize: 32 };
const blank = () => new MapDocument(1, SIZE, encodeChunks(new MapGrid(SIZE)));

describe('MapDocument (B4.4)', () => {
  it('paints with a brush, a rectangle and a flood fill', () => {
    const doc = blank();
    doc.paint('ground0', 5, 5, T.grass, 3);
    expect(doc.get('ground0', 4, 4)).toBe(T.grass);
    expect(doc.get('ground0', 6, 6)).toBe(T.grass);
    expect(doc.get('ground0', 7, 7)).toBe(0);
    doc.rect('ground0', 10, 10, 8, 12, T.path);
    expect(doc.get('ground0', 8, 12)).toBe(T.path);
    expect(doc.get('ground0', 11, 12)).toBe(0);
    // A ring of walls, then fill inside it: the outside stays empty.
    doc.rect('ground1', 0, 0, 4, 0, T.cliff);
    doc.rect('ground1', 0, 4, 4, 4, T.cliff);
    doc.rect('ground1', 0, 0, 0, 4, T.cliff);
    doc.rect('ground1', 4, 0, 4, 4, T.cliff);
    doc.fill('ground1', 2, 2, T.floor);
    expect(doc.get('ground1', 2, 2)).toBe(T.floor);
    expect(doc.get('ground1', 3, 3)).toBe(T.floor);
    expect(doc.get('ground1', 6, 6)).toBe(0);
  });

  it('autotiles a shore where water meets grass', () => {
    const doc = blank();
    doc.rect('ground0', 0, 0, 19, 19, T.grass);
    doc.autotile('ground0', 10, 10, { tile: T.water, border: T.sand, over: [T.grass] });
    expect(doc.get('ground0', 10, 10)).toBe(T.water);
    expect(doc.get('ground0', 11, 11)).toBe(T.sand);
    expect(doc.get('ground0', 9, 10)).toBe(T.sand);
    expect(doc.get('ground0', 12, 10)).toBe(T.grass);
    // Painting more water next to it keeps water, not sand, where they touch.
    doc.autotile('ground0', 11, 10, { tile: T.water, border: T.sand, over: [T.grass] });
    expect(doc.get('ground0', 10, 10)).toBe(T.water);
    expect(doc.get('ground0', 12, 10)).toBe(T.sand);
  });

  it('raises, lowers and sets height within 0 to 255, and marks ramps and collision', () => {
    const doc = blank();
    doc.height('raise', 3, 3, 16, 1);
    doc.height('raise', 3, 3, 250, 1);
    expect(doc.get('height', 3, 3)).toBe(255);
    doc.height('lower', 3, 3, 300, 1);
    expect(doc.get('height', 3, 3)).toBe(0);
    doc.height('set', 3, 3, 48, 3);
    expect(doc.grid.heightAt(2, 2)).toBe(48);
    doc.ramp(5, 5, true);
    expect(doc.grid.isRamp(5, 5)).toBe(true);
    doc.collision(4, 4, true);
    expect(doc.grid.solidCell(4, 4)).toBe(true);
    expect(doc.grid.solidAt(4 * 16 + 1, 4 * 16 + 1)).toBe(true);
  });

  it('undoes and redoes whole strokes', () => {
    const doc = blank();
    doc.begin();
    doc.paint('ground0', 1, 1, T.grass);
    doc.paint('ground0', 2, 1, T.grass);
    doc.paint('ground0', 1, 1, T.sand);
    doc.end();
    doc.paint('ground0', 5, 5, T.path);
    expect(doc.undo()).toBe(true);
    expect(doc.get('ground0', 5, 5)).toBe(0);
    expect(doc.get('ground0', 1, 1)).toBe(T.sand);
    doc.undo();
    expect([doc.get('ground0', 1, 1), doc.get('ground0', 2, 1)]).toEqual([0, 0]);
    expect(doc.canUndo).toBe(false);
    doc.redo();
    expect([doc.get('ground0', 1, 1), doc.get('ground0', 2, 1)]).toEqual([T.sand, T.grass]);
    doc.redo();
    expect(doc.get('ground0', 5, 5)).toBe(T.path);
    // A new edit drops the redo history.
    doc.undo();
    doc.paint('ground0', 9, 9, T.grass);
    expect(doc.canRedo).toBe(false);
  });

  it('copies every layer of a rectangle and pastes it elsewhere as one step', () => {
    const doc = blank();
    doc.paint('ground0', 1, 1, T.grass);
    doc.height('set', 2, 1, 32);
    doc.paint('region', 1, 2, 7);
    doc.collision(2, 2, true);
    const clip = doc.copy(1, 1, 2, 2);
    expect(clip).toMatchObject({ width: 2, height: 2 });
    doc.paste(clip, 10, 10);
    expect(doc.get('ground0', 10, 10)).toBe(T.grass);
    expect(doc.get('height', 11, 10)).toBe(32);
    expect(doc.get('region', 10, 11)).toBe(7);
    // Cell (2, 2) is the top-left cell of tile (1, 1): it lands at tile (10, 10).
    expect(doc.grid.solidCell(20, 20)).toBe(true);
    doc.undo();
    expect(doc.get('ground0', 10, 10)).toBe(0);
    expect(doc.grid.solidCell(20, 20)).toBe(false);
  });

  it('knows which chunks changed since load and save, and tells which tiles changed', () => {
    const doc = blank();
    expect(doc.changedChunks()).toEqual([]);
    const touched: string[] = [];
    doc.onChange((x, y) => touched.push(`${x},${y}`));
    doc.paint('ground0', 17, 3, T.grass);
    doc.collision(35, 7, true);
    expect(touched).toEqual(['17,3', '17,3']);
    const changed = doc.changedChunks();
    expect(changed.map((c) => `${c.layer}.${c.cx}.${c.cy}`).sort()).toEqual([
      'collision.1.0',
      'ground0.1.0',
    ]);
    doc.markSaved(changed);
    expect(doc.changedChunks()).toEqual([]);
    expect(doc.edits).toBe(0);
    // Undoing back to the saved state is a change again, against the save.
    doc.undo();
    expect(doc.changedChunks().map((c) => c.layer)).toEqual(['collision']);
  });
});

describe('tile flags (B4.5)', () => {
  it('makes cells solid, sets height and ramps from the painted tile, and undoes with it', () => {
    const doc = blank();
    doc.flags = new Map([
      [7, { solid: true }],
      [8, { height: 48, ramp: true }],
    ]);
    doc.paint('ground0', 2, 2, 7);
    expect([doc.grid.solidCell(4, 4), doc.grid.solidCell(5, 5)]).toEqual([true, true]);
    // A decoration over a solid ground tile keeps it solid; plain ground clears it.
    doc.paint('ground1', 2, 2, 1);
    expect(doc.grid.solidCell(4, 4)).toBe(true);
    doc.paint('ground0', 2, 2, 1);
    expect(doc.grid.solidCell(4, 4)).toBe(false);
    doc.paint('ground0', 6, 6, 8);
    expect([doc.grid.heightAt(6, 6), doc.grid.isRamp(6, 6)]).toEqual([48, true]);
    doc.undo();
    expect([doc.grid.heightAt(6, 6), doc.grid.isRamp(6, 6)]).toEqual([0, false]);
    // Overhead tiles never block.
    doc.paint('overhead', 9, 9, 7);
    expect(doc.grid.solidCell(18, 18)).toBe(false);
    // Plain tiles leave hand-painted collision alone.
    doc.collision(0, 0, true);
    doc.paint('ground0', 0, 0, 1);
    expect(doc.grid.solidCell(0, 0)).toBe(true);
  });
});

describe('buildings (B2.18)', () => {
  const B = BUILDING_TILES;
  const house: Building = {
    x0: 6,
    y0: 4,
    x1: 4,
    y1: 2,
    shape: 'hip',
    ridge: 'x',
    eave: 112,
    pitch: 32,
    height: 32,
    slopeTile: B.redRoof,
    eaveTile: B.slateEave,
    topTile: B.roofCap,
    wallTile: B.brick,
  };

  it('builds a solid house with a hip roof in one undo step', () => {
    const doc = blank();
    doc.rect('ground0', 0, 0, 19, 19, T.grass);
    doc.height('set', 0, 0, 16, 40);
    doc.roof(house);
    // Walls: raised to the eave, topped with brick, blocking every cell.
    expect(doc.grid.heightAt(5, 3)).toBe(112);
    expect(doc.get('ground0', 4, 2)).toBe(B.brick);
    for (let cy = 4; cy < 10; cy++)
      for (let cx = 8; cx < 14; cx++) expect(doc.grid.solidCell(cx, cy)).toBe(true);
    expect(doc.grid.solidCell(7, 4)).toBe(false);
    // The roof: eave tiles around a flat cap, the shape on the roof layer.
    expect(doc.get('overhead', 4, 3)).toBe(B.slateEave);
    expect(doc.get('overhead', 5, 3)).toBe(B.roofCap);
    expect(unpackRoof(doc.get('roof', 5, 3))).toEqual({ eave: 112, rise: 32, gable: 0 });
    expect(doc.get('roof', 3, 3)).toBe(0);
    doc.undo();
    expect(doc.get('roof', 5, 3)).toBe(0);
    expect(doc.grid.heightAt(5, 3)).toBe(16);
    expect(doc.get('ground0', 4, 2)).toBe(T.grass);
    expect(doc.grid.solidCell(8, 4)).toBe(false);
    doc.redo();
    expect(doc.get('overhead', 5, 3)).toBe(B.roofCap);
  });

  it('puts a roof on its own over open ground, and takes it off again', () => {
    const doc = blank();
    doc.roof({ ...house, wallTile: 0, eave: 80, shape: 'gable', ridge: 'y' });
    expect(doc.grid.heightAt(5, 3)).toBe(0);
    expect(doc.grid.solidCell(10, 6)).toBe(false);
    expect(unpackRoof(doc.get('roof', 5, 3))).toMatchObject({ eave: 80, gable: 2 });
    doc.clearRoof(0, 0, 19, 19);
    expect(doc.get('roof', 5, 3)).toBe(0);
    expect(doc.get('overhead', 5, 3)).toBe(0);
  });

  it('paints doors and windows on the wall layer, and saves the wall and roof layers', () => {
    const doc = blank();
    doc.roof(house);
    doc.paint('wall', 5, 4, B.door);
    doc.paint('wall', 4, 4, B.flowerWindow);
    expect(doc.grid.wallAt(5, 4)).toBe(B.door);
    const changed = doc.changedChunks().map((c) => c.layer);
    expect(changed).toEqual(expect.arrayContaining(['wall', 'roof', 'overhead', 'height']));
    doc.markSaved(doc.changedChunks());
    const copy = new MapDocument(1, SIZE, encodeChunks(doc.grid));
    expect(copy.grid.wallAt(4, 4)).toBe(B.flowerWindow);
    expect(copy.grid.roof).toEqual(doc.grid.roof);
  });

  it('clears ramps, decorations and upper tiles under a solid house, and keeps them under a porch', () => {
    const doc = blank();
    doc.height('set', 0, 0, 16, 40);
    // A slope where the house goes, flowers and an upper tile on it.
    doc.ramp(4, 4, true);
    doc.ramp(5, 2, true);
    doc.paint('ground1', 5, 3, T.flowers);
    doc.paint('ground2', 6, 4, T.flowers);
    doc.roof(house);
    for (const [x, y] of [
      [4, 4],
      [5, 2],
    ] as const)
      expect(doc.grid.isRamp(x, y)).toBe(false);
    expect(doc.get('ground1', 5, 3)).toBe(0);
    expect(doc.get('ground2', 6, 4)).toBe(0);
    doc.undo();
    expect(doc.grid.isRamp(4, 4)).toBe(true);
    expect(doc.get('ground1', 5, 3)).toBe(T.flowers);
    // A roof over open ground leaves the ground as it is.
    doc.roof({ ...house, wallTile: 0 });
    expect(doc.grid.isRamp(4, 4)).toBe(true);
    expect(doc.get('ground1', 5, 3)).toBe(T.flowers);
  });

  it('blocks walkers at its walls by collision alone, with or without p2d cliffs', () => {
    const doc = blank();
    doc.roof(house);
    // From the street north of the house (tiles 4..6 x 2..4), straight south into it.
    for (const cliffs of [false, true]) {
      const end = moveCircle(doc.grid, { x: 5.5 * 32, y: 32 }, 0, 120, { radius: 8, cliffs });
      expect(end.blocked).toBe(true);
      expect(end.y).toBeLessThanOrEqual(2 * 32 - 8);
    }
  });

  it('cuts a footprint dragged past the map at its edge', () => {
    const doc = blank();
    // A hip from x 17 to 22 on a 20-wide map: planned over 17..19 only.
    doc.roof({ ...house, x0: 17, y0: 2, x1: 22, y1: 4, height: 64 });
    const fit = blank();
    fit.roof({ ...house, x0: 17, y0: 2, x1: 19, y1: 4, height: 64 });
    expect(doc.grid.roof).toEqual(fit.grid.roof);
    expect(doc.grid.tiles.overhead).toEqual(fit.grid.tiles.overhead);
    // The edge tile is an eave, not a flat top in cap art.
    expect(doc.get('overhead', 19, 3)).toBe(B.slateEave);
    // A footprint wholly off the map builds nothing.
    const off = blank();
    off.roof({ ...house, x0: 25, y0: 2, x1: 28, y1: 4 });
    expect(off.edits).toBe(0);
  });

  it('has nothing to save for layers a map saved before them has no rows for', () => {
    const old = encodeChunks(new MapGrid(SIZE)).filter(
      (c) => c.layer !== 'wall' && c.layer !== 'roof',
    );
    const doc = new MapDocument(1, SIZE, old);
    expect(doc.changedChunks()).toEqual([]);
    doc.paint('wall', 1, 1, 30);
    expect(doc.changedChunks().map((c) => c.layer)).toEqual(['wall']);
    doc.undo();
    expect(doc.changedChunks()).toEqual([]);
  });
});

describe('roof and wall tools (B2.18)', () => {
  const state = (tool: ToolState['tool'], tile = 0): ToolState => ({
    tool,
    layer: 'ground0',
    tile,
    size: 1,
    heightMode: 'raise',
    heightAmount: 16,
    rampOn: true,
    solid: true,
    region: 0,
    roof: {
      shape: 'gable',
      ridge: 'y',
      walls: 96,
      pitch: 32,
      height: 64,
      slopeTile: 24,
      eaveTile: 24,
      topTile: 43,
      wallTile: 28,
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

  it('paints a door at the foot of a wall while dragging, with keys for both tools', () => {
    const doc = blank();
    expect(paintAt(doc, state('wall', 30), at(3, 4), 'down', starterTileset)).toBe(true);
    expect(paintAt(doc, state('wall', 30), at(4, 4), 'move', starterTileset)).toBe(true);
    expect([doc.grid.wallAt(3, 4), doc.grid.wallAt(4, 4)]).toEqual([30, 30]);
    // The roof tool acts on release, in the editor, from the dragged footprint.
    expect(paintAt(doc, state('roof'), at(3, 4), 'down', starterTileset)).toBe(false);
    expect(TOOLS.find((t) => t.id === 'roof')?.key).toBe('u');
    expect(TOOLS.find((t) => t.id === 'wall')?.key).toBe('w');
    expect(new Set(TOOLS.map((t) => t.key)).size).toBe(TOOLS.length);
  });

  it('stands the eave on walls of the chosen height above the ground', () => {
    const b = buildingFor(state('roof').roof, { x0: 2, y0: 2, x1: 5, y1: 6 }, 16);
    expect(b).toMatchObject({ eave: 112, shape: 'gable', ridge: 'y', x0: 2, y1: 6, wallTile: 28 });
    expect(buildingFor({ ...state('roof').roof, walls: 300 }, b, 16).eave).toBe(255);
  });
});

describe('the Build tool (owner, 19 November: walls, cliffs, slopes, arches)', () => {
  const cellsOf = (doc: MapDocument, x: number, y: number) => {
    const k = doc.grid.cellsPerTile;
    const out: number[] = [];
    for (let cy = y * k; cy < (y + 1) * k; cy++)
      for (let cx = x * k; cx < (x + 1) * k; cx++) out.push(doc.get('collision', cx, cy));
    return out;
  };

  it('raises a cliff over a rectangle as one undo step, and lowers a pit', () => {
    const doc = blank();
    doc.cliff(2, 2, 5, 4, 32);
    expect(doc.get('height', 2, 2)).toBe(32);
    expect(doc.get('height', 5, 4)).toBe(32);
    expect(doc.get('height', 6, 4)).toBe(0);
    doc.undo();
    expect(doc.get('height', 3, 3)).toBe(0);
    doc.cliff(8, 8, 8, 8, 40);
    doc.cliff(8, 8, 8, 8, -16);
    expect(doc.get('height', 8, 8)).toBe(24);
  });

  it('runs a slope straight from the low ground up the cliff, walkable', () => {
    const doc = blank();
    doc.cliff(0, 0, 19, 5, 32);
    // From (4, 9) up to (4, 5), dragged a little sideways: it stays straight down the column.
    doc.slope(4, 9, 5, 5, 2);
    expect(doc.get('height', 4, 9)).toBe(0);
    expect(doc.get('height', 4, 5)).toBe(32);
    expect(doc.get('height', 4, 7)).toBe(16);
    expect(doc.get('ramp', 4, 7)).toBe(1);
    // Two wide: the column beside it too.
    expect(doc.get('ramp', 3, 7) + doc.get('ramp', 5, 7)).toBe(1);
    expect(doc.get('ramp', 6, 7)).toBe(0);
  });

  it('draws a straight wall that blocks movement, corners joining on their own', () => {
    const doc = blank();
    doc.wallLine(2, 10, 9, 11, 48); // a little off the row: still straight along row 10
    doc.wallLine(9, 10, 9, 15, 48); // and down from its end: a corner
    expect(doc.get('height', 2, 10)).toBe(48);
    expect(doc.get('height', 9, 11)).toBe(0 + 48);
    expect(doc.get('height', 5, 11)).toBe(0);
    expect(cellsOf(doc, 5, 10).every((c) => c === 1)).toBe(true);
    expect(cellsOf(doc, 9, 14).every((c) => c === 1)).toBe(true);
  });

  it('opens an arch through a wall: down to the ground, open, with a roof to walk under', () => {
    const doc = blank();
    doc.wallLine(2, 10, 9, 10, 48);
    const roof = buildingFor(
      {
        shape: 'gable',
        ridge: 'y',
        walls: 48,
        pitch: 32,
        height: 64,
        slopeTile: 24,
        eaveTile: 24,
        topTile: 43,
        wallTile: 0,
      },
      { x0: 5, y0: 10, x1: 5, y1: 10 },
      0,
    );
    doc.arch(5, 10, roof);
    expect(doc.get('height', 5, 10)).toBe(0);
    expect(cellsOf(doc, 5, 10).every((c) => c === 0)).toBe(true);
    expect(doc.get('overhead', 5, 10)).not.toBe(0);
    // The wall either side stays.
    expect(doc.get('height', 4, 10)).toBe(48);
    // Without a roof it is a plain doorway.
    doc.arch(7, 10);
    expect(doc.get('height', 7, 10)).toBe(0);
    expect(doc.get('overhead', 7, 10)).toBe(0);
  });
});

describe('Scatter (owner, 19 November)', () => {
  it('spreads points over an area, one per cell, never piled up', async () => {
    const { scatterPoints } = await import('../src/map/tools.js');
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const pts = scatterPoints({ x0: 64, y0: 64, x1: 320, y1: 192 }, 64, random);
    expect(pts).toHaveLength(8); // 4 across, 2 down
    for (const p of pts) {
      expect(p.x).toBeGreaterThanOrEqual(64);
      expect(p.x).toBeLessThanOrEqual(320);
      expect(p.y).toBeGreaterThanOrEqual(64);
      expect(p.y).toBeLessThanOrEqual(192);
    }
    // No two closer than the middle parts of neighbouring cells allow.
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++)
        expect(Math.hypot(pts[i]!.x - pts[j]!.x, pts[i]!.y - pts[j]!.y)).toBeGreaterThan(25);
    // Dragged from the other corner: the same area.
    expect(scatterPoints({ x0: 320, y0: 192, x1: 64, y1: 64 }, 64, () => 0.5)).toHaveLength(8);
  });
});

describe('Stamp (owner, 19 November)', () => {
  it('turns and mirrors a copied rectangle, collision included, and stamps it', async () => {
    const { rotateClip, mirrorClip } = await import('../src/map/document.js');
    const doc = blank();
    // An L of path: three across the top row, one down the left.
    doc.rect('ground0', 2, 2, 4, 2, T.path);
    doc.paint('ground0', 2, 3, T.path);
    doc.collision(4 * doc.grid.cellsPerTile, 2 * doc.grid.cellsPerTile, true);
    const clip = doc.copy(2, 2, 4, 3); // 3 wide, 2 high
    const k = doc.grid.cellsPerTile;
    const turned = rotateClip(clip, k);
    expect([turned.width, turned.height]).toEqual([2, 3]);
    doc.paste(turned, 10, 10);
    // The top row became the right column; the left foot became the top-left.
    expect(doc.get('ground0', 11, 10)).toBe(T.path);
    expect(doc.get('ground0', 11, 12)).toBe(T.path);
    expect(doc.get('ground0', 10, 10)).toBe(T.path);
    expect(doc.get('ground0', 10, 12)).toBe(0);
    // The solid cell at the row's right end is now at the column's bottom.
    expect(doc.get('collision', 11 * k + k - 1, 12 * k)).toBe(1);
    const mirrored = mirrorClip(clip, k);
    doc.paste(mirrored, 14, 4);
    expect(doc.get('ground0', 16, 5)).toBe(T.path);
    expect(doc.get('ground0', 14, 5)).toBe(0);
    expect(doc.get('collision', 14 * k + 1, 4 * k)).toBe(1);
    // Four turns come back to the start.
    let back = clip;
    for (let i = 0; i < 4; i++) back = rotateClip(back, k);
    expect(back).toEqual(clip);
  });
});

describe('moving a region', () => {
  it('moves every tile of the region by the step, clears where it was, and drops what leaves the map', () => {
    const doc = blank();
    doc.rect('region', 2, 2, 3, 3, 7);
    doc.paint('region', 9, 9, 5);
    doc.moveRegion(7, 2, 1);
    expect(doc.get('region', 2, 2)).toBe(0);
    expect(doc.get('region', 4, 3)).toBe(7);
    expect(doc.get('region', 5, 4)).toBe(7);
    // Another region stays where it is.
    expect(doc.get('region', 9, 9)).toBe(5);
    // Off the map's edge is dropped.
    doc.moveRegion(5, 1000, 0);
    expect(doc.get('region', 9, 9)).toBe(0);
  });

  it('is dragged with the Move region tool: the press picks it, the drag takes it along', () => {
    const doc = blank();
    doc.paint('region', 4, 4, 3);
    const s = { tool: 'regionMove' } as unknown as ToolState;
    const at = (tx: number, ty: number) => ({ tx, ty, cx: tx * 4, cy: ty * 4, x: 0, y: 0 });
    paintAt(doc, s, at(4, 4) as never, 'down', starterTileset);
    paintAt(doc, s, at(6, 5) as never, 'move', starterTileset);
    expect(doc.get('region', 4, 4)).toBe(0);
    expect(doc.get('region', 6, 5)).toBe(3);
  });
});
