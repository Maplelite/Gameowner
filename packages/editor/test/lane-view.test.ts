import { describe, expect, it } from 'vitest';
import { LevelDocument } from '../src/map/level.js';
import { tileSource } from '../src/map/lane-art.js';
import {
  distanceToSegment,
  fitLane,
  footholdAt,
  LaneBrush,
  laneToScreen,
  ropeAt,
  screenToLane,
  type LaneTool,
} from '../src/map/lane-view.js';

const level = () => new LevelDocument(2048, 1536);
const view = { x: 0, z: 1536, zoom: 1 };

/** A drag from one lane point to another, as the canvas feeds it. */
function drag(l: LevelDocument, tool: LaneTool, from: [number, number], to: [number, number]) {
  const brush = new LaneBrush(l, tool);
  brush.down({ x: from[0], z: from[1] });
  brush.move({ x: to[0], z: to[1] });
  brush.up({ x: to[0], z: to[1] });
}

describe('the lane’s view', () => {
  it('puts z up the screen, and reads a screen point back to the lane', () => {
    // z 320 is 1216 px down from the top of a lane 1536 tall.
    expect(laneToScreen(view, { x: 160, z: 320 })).toEqual({ sx: 160, sy: 1216 });
    const back = screenToLane(view, 160, 1216);
    expect(back.x).toBeCloseTo(160);
    expect(back.z).toBeCloseTo(320);
    // Zoomed and panned, the same point comes back.
    const moved = { x: 300, z: 1200, zoom: 2.5 };
    const screen = laneToScreen(moved, { x: 640, z: 480 });
    const again = screenToLane(moved, screen.sx, screen.sy);
    expect(again.x).toBeCloseTo(640);
    expect(again.z).toBeCloseTo(480);
  });

  it('fits the whole lane inside the canvas when it is fitted', () => {
    const fitted = fitLane(2048, 1536, 800, 600);
    const corners = [
      laneToScreen(fitted, { x: 0, z: 0 }),
      laneToScreen(fitted, { x: 2048, z: 1536 }),
    ];
    for (const c of corners) {
      expect(c.sx).toBeGreaterThanOrEqual(0);
      expect(c.sx).toBeLessThanOrEqual(800);
      expect(c.sy).toBeGreaterThanOrEqual(0);
      expect(c.sy).toBeLessThanOrEqual(600);
    }
  });

  it('finds the foothold or the climb under a point, and nothing far from them', () => {
    const l = level();
    const floor = l.addFoothold({ x: 0, z: 320 }, { x: 700, z: 320 })!;
    const rope = l.addRope(400, 320, 600)!;
    expect(footholdAt(l.map.footholds, { x: 350, z: 322 })?.id).toBe(floor);
    expect(footholdAt(l.map.footholds, { x: 350, z: 400 })).toBeNull();
    expect(ropeAt(l.map.ropes, { x: 405, z: 500 })?.id).toBe(rope);
    expect(ropeAt(l.map.ropes, { x: 500, z: 500 })).toBeNull();
    expect(distanceToSegment({ x: 100, z: 100 }, { x: 0, z: 0 }, { x: 0, z: 200 })).toBe(100);
  });
});

describe('drawing on the lane', () => {
  it('draws a floor as one foothold from press to release, snapped to half a tile', () => {
    const l = level();
    drag(l, 'floor', [3, 302], [200, 303]);
    expect(l.footholdCount).toBe(1);
    const f = l.map.footholds[0]!;
    // Both ends land on the 16 px grid, and the drag runs left to right.
    expect([f.x1, f.z1, f.x2, f.z2]).toEqual([0, 304, 208, 304]);
    expect(f.oneWay).toBe(false);

    // A drag across the map is one piece of ground however many times the pointer moves.
    const l2 = level();
    const brush = new LaneBrush(l2, 'floor');
    brush.down({ x: 0, z: 320 });
    for (const x of [100, 200, 300, 400]) brush.move({ x, z: 320 });
    brush.up({ x: 400, z: 320 });
    expect(l2.footholdCount).toBe(1);
    expect(l2.map.footholds[0]).toMatchObject({ x1: 0, x2: 400 });
  });

  it('draws a one-way plate, a wall and a climb with their own tools', () => {
    const l = level();
    drag(l, 'plate', [600, 520], [800, 520]);
    expect(l.map.footholds[0]!.oneWay).toBe(true);

    drag(l, 'wall', [1240, 352], [1244, 448]);
    const wall = l.map.footholds[1]!;
    // A wall keeps the way it was drawn, so its top is the higher end.
    expect([wall.x1, wall.z1, wall.x2, wall.z2]).toEqual([1248, 352, 1248, 448]);

    drag(l, 'rope', [980, 352], [980, 520]);
    expect(l.map.ropes[0]).toMatchObject({ x: 976, z1: 352, z2: 528, kind: 'rope' });
    drag(l, 'ladder', [1700, 160], [1700, 900]);
    expect(l.map.ropes[1]).toMatchObject({ x: 1696, z1: 160, z2: 896, kind: 'ladder' });
  });

  it('keeps a whole drag as one undo step, and lets it be redone', () => {
    const l = level();
    const brush = new LaneBrush(l, 'floor');
    brush.down({ x: 0, z: 320 });
    brush.move({ x: 300, z: 320 });
    brush.move({ x: 600, z: 320 });
    brush.up({ x: 600, z: 320 });
    expect(l.footholdCount).toBe(1);
    expect(l.map.footholds[0]).toMatchObject({ x1: 0, x2: 608 });
    const one = l.undo();
    expect(one).toBe(true);
    expect(l.footholdCount).toBe(0);
    l.redo();
    expect(l.footholdCount).toBe(1);
  });

  it('draws a tile-long foothold on a tap, and a rope a body can climb', () => {
    const l = level();
    new LaneBrush(l, 'floor').tap({ x: 103, z: 302 });
    expect(l.map.footholds[0]).toMatchObject({ x1: 96, z1: 304, x2: 128, z2: 304 });
    new LaneBrush(l, 'rope').tap({ x: 500, z: 300 });
    expect(l.map.ropes[0]).toMatchObject({ x: 496, z1: 304, z2: 368 });
  });

  it('erases the foothold or the climb under the pointer, and nothing else', () => {
    const l = level();
    l.addFoothold({ x: 0, z: 320 }, { x: 700, z: 320 });
    l.addRope(980, 352, 520);
    const erase = new LaneBrush(l, 'erase');
    const before = l.edits;
    erase.tap({ x: 300, z: 320 });
    expect(l.footholdCount).toBe(0);
    expect(l.ropeCount).toBe(1);
    erase.tap({ x: 980, z: 450 });
    expect(l.ropeCount).toBe(0);
    // Nothing under the pointer: nothing is removed.
    erase.tap({ x: 1500, z: 1200 });
    expect(l.edits).toBe(before + 2);
  });

  it('shows the segment a drag would draw, and refuses one that goes nowhere', () => {
    const l = level();
    const brush = new LaneBrush(l, 'floor');
    expect(brush.rubber).toBeNull();
    brush.down({ x: 100, z: 320 });
    expect(brush.rubber).toBeNull();
    brush.move({ x: 300, z: 320 });
    expect(brush.rubber).toEqual({ from: { x: 96, z: 320 }, to: { x: 304, z: 320 } });
    brush.up({ x: 300, z: 320 });
    expect(brush.rubber).toBeNull();
    expect(l.footholdCount).toBe(1);
  });

  it('cuts a tile sheet cell by cell for the lane view, row by row', () => {
    const sheet = { columns: 8, rows: 20 };
    expect(tileSource(sheet, 1, 32)).toEqual({ sx: 0, sy: 0, size: 32 });
    expect(tileSource(sheet, 8, 32)).toEqual({ sx: 224, sy: 0, size: 32 });
    expect(tileSource(sheet, 9, 32)).toEqual({ sx: 0, sy: 32, size: 32 });
    expect(tileSource(sheet, 160, 32)).toEqual({ sx: 224, sy: 608, size: 32 });
    // Out of the sheet, it stays inside it.
    expect(tileSource(sheet, 0, 32)).toEqual({ sx: 0, sy: 0, size: 32 });
    expect(tileSource(sheet, 999, 32)).toEqual({ sx: 224, sy: 608, size: 32 });
  });
});
