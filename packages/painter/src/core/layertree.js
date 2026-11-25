// Layer groups. Layers are kept as Aseprite keeps them: one flat list from the bottom up,
// each with a childLevel; a group comes right before (below) its children, which follow it
// with childLevel + 1. These helpers read and change that list as a tree.

// Index after the last descendant of layer i (i + 1 for a plain layer).
export function subtreeEnd(layers, i) {
  const lvl = layers[i].childLevel || 0;
  let j = i + 1;
  while (j < layers.length && (layers[j].childLevel || 0) > lvl) j++;
  return j;
}

// Index of the group that holds layer i, or -1 at the top level.
export function parentIndex(layers, i) {
  const lvl = layers[i].childLevel || 0;
  for (let j = i - 1; j >= 0; j--) if ((layers[j].childLevel || 0) < lvl) return j;
  return -1;
}

// Indices of the direct children of group g (-1: the top level), bottom first.
export function childIndices(layers, g) {
  const out = [];
  const start = g < 0 ? 0 : g + 1, end = g < 0 ? layers.length : subtreeEnd(layers, g);
  const lvl = g < 0 ? 0 : (layers[g].childLevel || 0) + 1;
  for (let i = start; i < end; i = subtreeEnd(layers, i)) if ((layers[i].childLevel || 0) === lvl) out.push(i);
  return out;
}

export const isAncestor = (layers, a, b) => { // is layer a a group holding layer b (at any depth)?
  for (let p = parentIndex(layers, b); p >= 0; p = parentIndex(layers, p)) if (p === a) return true;
  return false;
};

// Rows for the timeline, top to bottom: { index, depth }. Children of folded groups are left out.
export function displayRows(layers) {
  const rows = [];
  const walk = (g, depth) => {
    const kids = childIndices(layers, g);
    for (let k = kids.length - 1; k >= 0; k--) {
      const i = kids[k];
      rows.push({ index: i, depth });
      if (layers[i].type === 'group' && !layers[i].collapsed) walk(i, depth + 1);
    }
  };
  walk(-1, 0);
  return rows;
}

/**
 * Move layer `id` (with its children, if a group) into group `parentId` (null: the top
 * level), at position `pos` among that group's children (0 = bottom). Returns the new
 * list; refuses (returns null) to put a group inside itself.
 */
export function moveLayer(layers, id, parentId, pos) {
  const i = layers.findIndex((l) => l.id === id);
  if (i < 0) return null;
  const end = subtreeEnd(layers, i);
  if (parentId != null) {
    const p = layers.findIndex((l) => l.id === parentId);
    if (p < 0 || layers[p].type !== 'group' || (p >= i && p < end)) return null;
  }
  const block = layers.slice(i, end);
  const rest = layers.slice(0, i).concat(layers.slice(end));
  const p = parentId == null ? -1 : rest.findIndex((l) => l.id === parentId);
  const kids = childIndices(rest, p);
  const at = Math.max(0, Math.min(pos, kids.length));
  const insertAt = at < kids.length ? kids[at] : p < 0 ? rest.length : subtreeEnd(rest, p);
  const level = p < 0 ? 0 : (rest[p].childLevel || 0) + 1;
  const shift = level - (block[0].childLevel || 0);
  const moved = block.map((l) => ({ ...l, childLevel: (l.childLevel || 0) + shift }));
  return rest.slice(0, insertAt).concat(moved, rest.slice(insertAt));
}

// Where layer i sits: { parentId, pos } (pos among its siblings, 0 = bottom).
export function placeOf(layers, i) {
  const p = parentIndex(layers, i);
  return { parentId: p < 0 ? null : layers[p].id, pos: childIndices(layers, p).indexOf(i) };
}
