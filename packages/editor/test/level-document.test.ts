import { describe, expect, it, vi } from 'vitest';
import { LevelDocument } from '../src/map/level.js';

const level = () => new LevelDocument(1200, 700);

describe('the editor lane', () => {
  it('snaps footholds to half a tile and keeps them inside the level', () => {
    const l = level();
    const id = l.addFoothold({ x: 3, z: 301 }, { x: 497, z: 300 })!;
    const f = l.map.footholds.find((x) => x.id === id)!;
    expect([f.x1, f.z1, f.x2, f.z2]).toEqual([0, 304, 496, 304]);
    // Off the level: pulled back to its edges.
    l.addFoothold({ x: -100, z: -50 }, { x: 3000, z: 5000 });
    const last = l.map.footholds.at(-1)!;
    expect(last.x1).toBe(0);
    expect(last.x2).toBe(1200);
    expect(last.z2).toBe(700);
  });

  it('refuses a foothold with no length, and a rope with no height', () => {
    const l = level();
    expect(l.addFoothold({ x: 100, z: 200 }, { x: 103, z: 205 })).toBeUndefined();
    expect(l.addRope(100, 300, 305)).toBeUndefined();
    expect(l.footholdCount + l.ropeCount).toBe(0);
  });

  it('gives footholds and ropes ids that never collide, and removes by id', () => {
    const l = level();
    const f = l.addFoothold({ x: 0, z: 300 }, { x: 100, z: 300 })!;
    const r = l.addRope(200, 300, 400)!;
    const f2 = l.addFoothold({ x: 300, z: 300 }, { x: 400, z: 320 })!;
    expect(new Set([f, r, f2]).size).toBe(3);
    expect(l.remove(r)).toBe(true);
    expect(l.ropeCount).toBe(0);
    expect(l.footholdCount).toBe(2);
    expect(l.remove(r)).toBe(false);
  });

  it('keeps a wall vertical as drawn, and a floor running left to right', () => {
    const l = level();
    const w = l.addFoothold({ x: 608, z: 496 }, { x: 608, z: 304 })!;
    const wall = l.map.footholds.find((x) => x.id === w)!;
    expect([wall.x1, wall.z1, wall.x2, wall.z2]).toEqual([608, 496, 608, 304]);
    // Drawn right to left, a floor still runs left to right.
    const f = l.addFoothold({ x: 320, z: 288 }, { x: 96, z: 288 })!;
    const floor = l.map.footholds.find((x) => x.id === f)!;
    expect([floor.x1, floor.z1, floor.x2, floor.z2]).toEqual([96, 288, 320, 288]);
  });

  it('undoes and redoes every edit, a whole drag at a time', () => {
    const l = level();
    l.addFoothold({ x: 0, z: 300 }, { x: 100, z: 300 });
    // A drag of three footholds undoes as one.
    l.begin();
    for (let i = 0; i < 3; i++) l.addFoothold({ x: i * 100, z: 400 }, { x: i * 100 + 64, z: 400 });
    l.end();
    expect(l.footholdCount).toBe(4);
    expect(l.undo()).toBe(true);
    expect(l.footholdCount).toBe(1);
    expect(l.undo()).toBe(true);
    expect(l.footholdCount).toBe(0);
    expect(l.undo()).toBe(false);
    expect(l.redo()).toBe(true);
    expect(l.footholdCount).toBe(1);
    expect(l.redo()).toBe(true);
    expect(l.footholdCount).toBe(4);
    expect(l.redo()).toBe(false);
  });

  it('tells its listeners after every change, and counts the edits', () => {
    const l = level();
    const heard = vi.fn();
    const off = l.onChange(heard);
    l.addFoothold({ x: 0, z: 300 }, { x: 100, z: 300 });
    l.undo();
    expect(heard).toHaveBeenCalledTimes(2);
    expect(l.edits).toBe(2);
    off();
    l.redo();
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('opens a saved lane as it was, with nothing to undo and nothing unsaved', () => {
    const l = level();
    l.addFoothold({ x: 0, z: 300 }, { x: 100, z: 300 });
    l.load({
      footholds: [{ id: 7, x1: 0, z1: 320, x2: 640, z2: 320, oneWay: false }],
      ropes: [{ id: 9, x: 300, z1: 320, z2: 480, kind: 'rope' }],
    });
    expect(l.footholdCount).toBe(1);
    expect(l.ropeCount).toBe(1);
    expect(l.canUndo).toBe(false);
    expect(l.edits).toBe(0);
    // Ids carry on after the highest one loaded.
    expect(l.addFoothold({ x: 0, z: 400 }, { x: 100, z: 400 })! > 9).toBe(true);
    l.load({});
    expect(l.footholdCount + l.ropeCount).toBe(0);
  });

  it('tells an unchanged lane from a changed one by its signature', () => {
    const l = level();
    const before = l.signature;
    l.addFoothold({ x: 0, z: 300 }, { x: 100, z: 300 });
    expect(l.signature).not.toBe(before);
    const saved = l.signature;
    l.undo();
    expect(l.signature).toBe(before);
    l.redo();
    expect(l.signature).toBe(saved);
  });

  it('saves and loads the whole lane, ids and all', () => {
    const l = level();
    const f = l.addFoothold({ x: 0, z: 300 }, { x: 200, z: 320 }, true)!;
    const r = l.addRope(100, 300, 500, 'ladder')!;
    const back = LevelDocument.fromJSON(JSON.parse(JSON.stringify(l.toJSON())));
    expect(back.map).toEqual(l.map);
    // A new edit after loading never reuses an id.
    const next = back.addFoothold({ x: 400, z: 300 }, { x: 500, z: 300 })!;
    expect(Math.max(f, r) < next).toBe(true);
  });
});
