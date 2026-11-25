import { describe, expect, it } from 'vitest';
import {
  blankRow,
  fillDown,
  fromAbove,
  gridOf,
  isDirty,
  matches,
  placeholderOf,
  setCell,
  sheetOf,
  type SheetView,
} from '../src/sheet/grid.js';

const view: SheetView = {
  id: 'bestiary.monster',
  key: 'id',
  schemaVersion: 1,
  leased: false,
  columns: [
    { path: 'id', spec: { kind: 'number', int: true }, json: false },
    { path: 'name', spec: { kind: 'string', default: '' }, json: false },
    { path: 'hp', spec: { kind: 'number', int: true, default: 10 }, json: false },
  ],
  rows: [
    { key: '1', revision: 3, status: 'same', cells: ['1', 'Slime', '20'] },
    { key: '2', revision: 1, status: 'added', cells: ['2', 'Bat', '30'] },
    { key: '3', revision: 2, status: 'changed', cells: ['3', 'Snail', '40'] },
  ],
  removed: [],
};

describe("the sheet grid's rows (B4.2b)", () => {
  it('sends only changed rows, with the revision each was read at', () => {
    let rows = gridOf(view);
    expect(rows.some(isDirty)).toBe(false);
    rows = setCell(rows, 'row-2', 2, '35');
    rows = [...rows, { ...blankRow(view.columns), cells: ['9', 'Rat', ''] }];
    expect(rows.filter(isDirty).map((r) => r.key)).toEqual(['2', null]);
    const sheet = sheetOf(view.columns, rows);
    expect(sheet.header).toEqual(['id', 'name', 'hp', '#key', '#revision']);
    expect(sheet.rows).toEqual([
      // The key the revision was read for: the server refuses the row if its key changed.
      { line: 2, cells: ['2', 'Bat', '35', '2', '1'] },
      // A new row has no revision: it must not be there yet.
      { line: 4, cells: ['9', 'Rat', '', '', ''] },
    ]);
    expect(sheet.ids).toEqual(['row-2', rows[3]!.id]);
    // Typing the old text back makes the row clean again.
    expect(isDirty(setCell(rows, 'row-2', 2, '30')[1]!)).toBe(false);
  });

  it('fills down to the rows shown below, and Ctrl+D copies the cell above', () => {
    const rows = gridOf(view);
    const ids = rows.map((r) => r.id);
    const filled = fillDown(rows, ids, 'row-1', 2, 0);
    expect(filled.map((r) => r.cells[2])).toEqual(['20', '20', '20']);
    // A search that hides row 2 keeps it as it was.
    const some = fillDown(rows, ['row-1', 'row-3'], 'row-1', 1, 0);
    expect(some.map((r) => r.cells[1])).toEqual(['Slime', 'Bat', 'Slime']);
    expect(fromAbove(rows, ids, 'row-3', 1, 0).map((r) => r.cells[1])).toEqual([
      'Slime',
      'Bat',
      'Bat',
    ]);
    expect(fromAbove(rows, ids, 'row-1', 1, 0)).toBe(rows);
  });

  it("never changes a saved row's key, so a save cannot land on another row", () => {
    const added = { ...blankRow(view.columns), cells: ['', 'Rat', ''] };
    const rows = [...gridOf(view), added];
    const ids = rows.map((r) => r.id);
    // Filling the key column down reaches only the row added in the grid.
    const filled = fillDown(rows, ids, 'row-1', 0, 0);
    expect(filled.map((r) => r.cells[0])).toEqual(['1', '2', '3', '1']);
    expect(filled.filter(isDirty).map((r) => r.id)).toEqual([added.id]);
    // Ctrl+D on a saved row's key does nothing; on the added row it copies the key above.
    expect(fromAbove(rows, ids, 'row-2', 0, 0)).toBe(rows);
    expect(fromAbove(rows, ids, added.id, 0, 0)[3]!.cells[0]).toBe('3');
  });

  it('searches every cell and shows what a blank cell means', () => {
    const rows = gridOf(view);
    expect(rows.filter((r) => matches(r, 'sn')).map((r) => r.key)).toEqual(['3']);
    expect(rows.filter((r) => matches(r, ' ')).length).toBe(3);
    expect(placeholderOf({ kind: 'number', int: true, default: 10 })).toBe('10');
    expect(placeholderOf({ kind: 'array', item: { kind: 'string' }, default: [] })).toBe('[]');
    expect(placeholderOf({ kind: 'number', int: false, nullable: true })).toBe('none');
  });
});
