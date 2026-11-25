import { test } from 'node:test';
import assert from 'node:assert/strict';
import { subtreeEnd, parentIndex, childIndices, displayRows, moveLayer, placeOf, isAncestor } from '../src/core/layertree.js';

// The example from the Aseprite file spec, bottom first:
//   Background (group) > Layer1 ; Foreground (group) > [My set1 (group) > Layer2], Layer3
const L = (name, lvl, group = false) => ({ id: name, name, childLevel: lvl, type: group ? 'group' : 'image' });
const spec = () => [L('Background', 0, true), L('Layer1', 1), L('Foreground', 0, true), L('My set1', 1, true), L('Layer2', 2), L('Layer3', 1)];
const names = (ls) => ls.map((l) => `${'-'.repeat(l.childLevel)}${l.name}`);

test('reads the tree', () => {
  const ls = spec();
  assert.equal(subtreeEnd(ls, 2), 6);
  assert.equal(subtreeEnd(ls, 3), 5);
  assert.equal(subtreeEnd(ls, 4), 5);
  assert.equal(parentIndex(ls, 4), 3);
  assert.equal(parentIndex(ls, 5), 2);
  assert.equal(parentIndex(ls, 2), -1);
  assert.deepEqual(childIndices(ls, -1), [0, 2]);
  assert.deepEqual(childIndices(ls, 2), [3, 5]);
  assert.ok(isAncestor(ls, 2, 4) && !isAncestor(ls, 0, 4));
  assert.deepEqual(placeOf(ls, 5), { parentId: 'Foreground', pos: 1 });
});

test('timeline rows: top first, groups above their children, folded groups hide them', () => {
  const ls = spec();
  assert.deepEqual(displayRows(ls).map((r) => `${r.depth}:${ls[r.index].name}`), ['0:Foreground', '1:Layer3', '1:My set1', '2:Layer2', '0:Background', '1:Layer1']);
  ls[2].collapsed = true;
  assert.deepEqual(displayRows(ls).map((r) => ls[r.index].name), ['Foreground', 'Background', 'Layer1']);
});

test('moving layers and groups keeps the tree valid', () => {
  // Layer3 to the top level, at the top.
  let ls = moveLayer(spec(), 'Layer3', null, 2);
  assert.deepEqual(names(ls), ['Background', '-Layer1', 'Foreground', '-My set1', '--Layer2', 'Layer3']);
  // Layer1 into My set1, at the bottom.
  ls = moveLayer(spec(), 'Layer1', 'My set1', 0);
  assert.deepEqual(names(ls), ['Background', 'Foreground', '-My set1', '--Layer1', '--Layer2', '-Layer3']);
  // A whole group moves with its children, and its levels follow.
  ls = moveLayer(spec(), 'My set1', null, 0);
  assert.deepEqual(names(ls), ['My set1', '-Layer2', 'Background', '-Layer1', 'Foreground', '-Layer3']);
  ls = moveLayer(spec(), 'Foreground', 'Background', 0);
  assert.deepEqual(names(ls), ['Background', '-Foreground', '--My set1', '---Layer2', '--Layer3', '-Layer1']);
  // Never into itself or its own child.
  assert.equal(moveLayer(spec(), 'Foreground', 'My set1', 0), null);
  assert.equal(moveLayer(spec(), 'Foreground', 'Foreground', 0), null);
  assert.equal(moveLayer(spec(), 'Layer2', 'Layer3', 0), null, 'only into groups');
});
