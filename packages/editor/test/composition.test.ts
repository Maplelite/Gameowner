import { describe, expect, it } from 'vitest';
import {
  blockCount,
  commit,
  emptyComposition,
  erase,
  fromSaved,
  move,
  place,
  redo,
  resize,
  startHistory,
  toSaved,
  undo,
} from '../src/objects/composition.js';

const A = { source: 'a'.repeat(64), bx: 3, by: 1 };
const B = { source: 'b'.repeat(64), bx: 0, by: 0 };

describe('object composition', () => {
  it('places blocks of different sources in cells and replaces them', () => {
    let c = emptyComposition(2, 2);
    c = place(c, 0, 0, A);
    c = place(c, 1, 1, B);
    expect(c.cells).toEqual([A, null, null, B]);
    expect(blockCount(c)).toBe(2);
    c = place(c, 0, 0, B);
    expect(c.cells[0]).toEqual(B);
    expect(place(c, 2, 0, A)).toBe(c);
  });

  it('erases a block', () => {
    const c = erase(place(emptyComposition(2, 2), 1, 0, A), 1, 0);
    expect(blockCount(c)).toBe(0);
  });

  it('moves a block and replaces what is in the target', () => {
    let c = place(place(emptyComposition(2, 2), 0, 0, A), 1, 1, B);
    c = move(c, { x: 0, y: 0 }, { x: 1, y: 1 });
    expect(c.cells).toEqual([null, null, null, A]);
    expect(move(c, { x: 0, y: 0 }, { x: 1, y: 0 })).toBe(c);
  });

  it('keeps blocks that fit when the size changes', () => {
    const c = place(place(emptyComposition(2, 2), 0, 0, A), 1, 1, B);
    expect(resize(c, 3, 1).cells).toEqual([A, null, null]);
    expect(resize(c, 2, 3).cells[3]).toEqual(B);
  });

  it('saves and loads cells', () => {
    const c = place(place(emptyComposition(2, 2), 0, 1, A), 1, 1, B);
    const saved = toSaved(c);
    expect(saved.cells).toEqual([
      { x: 0, y: 1, ...A },
      { x: 1, y: 1, ...B },
    ]);
    expect(fromSaved(saved)).toEqual(c);
  });

  it('undoes and redoes', () => {
    let h = startHistory(emptyComposition(2, 2));
    h = commit(h, place(h.present, 0, 0, A));
    h = commit(h, move(h.present, { x: 0, y: 0 }, { x: 1, y: 0 }));
    h = commit(h, erase(h.present, 1, 0));
    expect(blockCount(h.present)).toBe(0);
    h = undo(h);
    expect(h.present.cells[1]).toEqual(A);
    h = undo(undo(h));
    expect(blockCount(h.present)).toBe(0);
    expect(undo(h)).toBe(h);
    h = redo(redo(h));
    expect(h.present.cells[1]).toEqual(A);
    h = commit(h, place(h.present, 0, 1, B));
    expect(redo(h)).toBe(h);
  });
});
