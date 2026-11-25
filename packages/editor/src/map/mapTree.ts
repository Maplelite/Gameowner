import { editorApi, errorText } from '../api.js';

/** A map row as the list gives it; `parent` and `sort` are missing on maps saved before the tree. */
export interface MapSummary {
  key: string;
  row: {
    id: number;
    name: string;
    width: number;
    height: number;
    parent?: number | null;
    sort?: number;
    [k: string]: unknown;
  };
  revision: number;
  status: string;
}

export const parentOf = (m: MapSummary): number | null => m.row.parent ?? null;

/** The maps listed directly under `parent` (null: the top level), in their order. */
export function childrenOf(maps: MapSummary[], parent: number | null): MapSummary[] {
  return maps
    .filter((m) => parentOf(m) === parent)
    .sort((a, b) => (a.row.sort ?? 0) - (b.row.sort ?? 0) || a.row.id - b.row.id);
}

/** Every map under `id`, at any depth. */
export function descendantsOf(maps: MapSummary[], id: number): Set<number> {
  const found = new Set<number>();
  const walk = (p: number) => {
    for (const m of childrenOf(maps, p)) {
      if (found.has(m.row.id)) continue;
      found.add(m.row.id);
      walk(m.row.id);
    }
  };
  walk(id);
  return found;
}

export interface TreeRow {
  map: MapSummary;
  level: number;
  hasChildren: boolean;
  expanded: boolean;
  /** Place among its siblings, for the screen reader. */
  at: number;
  of: number;
}

/**
 * The rows to draw, top to bottom. A map under a collapsed map is left out. With a search,
 * only the maps that match and their ancestors show, all open, so a match is never hidden.
 */
export function visibleRows(
  maps: MapSummary[],
  collapsed: ReadonlySet<number>,
  query: string,
  nameOf: (m: MapSummary) => string,
): TreeRow[] {
  const q = query.trim().toLowerCase();
  const byId = new Map(maps.map((m) => [m.row.id, m]));
  let keep: Set<number> | null = null;
  if (q) {
    keep = new Set();
    for (const m of maps) {
      if (!String(m.row.id).includes(q) && !nameOf(m).toLowerCase().includes(q)) continue;
      for (let at: MapSummary | undefined = m; at && !keep.has(at.row.id);) {
        keep.add(at.row.id);
        const up = parentOf(at);
        at = up === null ? undefined : byId.get(up);
      }
    }
  }
  const out: TreeRow[] = [];
  const walk = (parent: number | null, level: number, seen: Set<number>) => {
    const all = childrenOf(maps, parent).filter((m) => !seen.has(m.row.id));
    const list = keep ? all.filter((m) => keep.has(m.row.id)) : all;
    list.forEach((m, i) => {
      const kids = childrenOf(maps, m.row.id).filter((k) => !keep || keep.has(k.row.id));
      const expanded = kids.length > 0 && (keep !== null || !collapsed.has(m.row.id));
      out.push({
        map: m,
        level,
        hasChildren: kids.length > 0,
        expanded,
        at: i + 1,
        of: list.length,
      });
      if (expanded) walk(m.row.id, level + 1, new Set(seen).add(m.row.id));
    });
  };
  walk(null, 1, new Set());
  // A map whose parent is missing, or in a loop (publish refuses both), cannot be reached
  // from the top: list it at the top so it is never lost.
  if (!keep) {
    const reached = new Set<number>();
    const reach = (p: number | null) => {
      for (const m of childrenOf(maps, p)) {
        if (reached.has(m.row.id)) continue;
        reached.add(m.row.id);
        reach(m.row.id);
      }
    };
    reach(null);
    for (const m of [...maps].sort((x, y) => x.row.id - y.row.id)) {
      if (!reached.has(m.row.id)) {
        out.push({ map: m, level: 1, hasChildren: false, expanded: false, at: 1, of: 1 });
      }
    }
  }
  return out;
}

export async function fetchMaps(): Promise<MapSummary[]> {
  const r = await editorApi.get<{ rows: MapSummary[] }>('/content/core-world.map');
  return r.rows;
}

/**
 * Runs `work` holding the edit locks of these maps (a map's rows save only under its lock).
 * If another person holds one, nothing runs and the server's message is thrown. A lock this
 * session already used for the open map is kept, because the open map editor renews it.
 */
export async function withLeases<T>(
  ids: number[],
  keep: number | null,
  work: () => Promise<T>,
): Promise<T> {
  const taken: number[] = [];
  try {
    for (const id of new Set(ids)) {
      try {
        await editorApi.post('/leases', { resource: `map:${id}` });
      } catch (err) {
        throw new Error(`Map ${id}: ${errorText(err)}`);
      }
      taken.push(id);
    }
    return await work();
  } finally {
    for (const id of taken) {
      if (id === keep) continue;
      await editorApi.del(`/leases/${encodeURIComponent(`map:${id}`)}`).catch(() => {});
    }
  }
}

async function saveRow(m: MapSummary, change: Record<string, unknown>) {
  await editorApi.put(`/content/core-world.map/${m.row.id}`, {
    row: { ...m.row, ...change },
    revision: m.revision,
  });
}

/** Moves a map one place up or down among the maps with the same parent. */
export async function moveStep(id: number, step: -1 | 1, keep: number | null): Promise<void> {
  const maps = await fetchMaps();
  const me = maps.find((m) => m.row.id === id);
  if (!me) throw new Error('That map is not there any more.');
  const sibs = childrenOf(maps, parentOf(me));
  const from = sibs.findIndex((m) => m.row.id === id);
  const to = from + step;
  if (to < 0 || to >= sibs.length) return;
  const order = [...sibs];
  order.splice(to, 0, order.splice(from, 1)[0]!);
  const changed = order.filter((m, i) => (m.row.sort ?? 0) !== i);
  await withLeases(
    changed.map((m) => m.row.id),
    keep,
    async () => {
      for (const m of changed) await saveRow(m, { sort: order.indexOf(m) });
    },
  );
}

/** Puts a map inside another (null: the top level), at the end of its children. */
export async function moveInside(
  id: number,
  parent: number | null,
  keep: number | null,
): Promise<void> {
  const maps = await fetchMaps();
  const me = maps.find((m) => m.row.id === id);
  if (!me) throw new Error('That map is not there any more.');
  if (parent === id || (parent !== null && descendantsOf(maps, id).has(parent))) {
    throw new Error('A map cannot go inside itself or inside one of its own maps.');
  }
  if (parentOf(me) === parent) return;
  const last = childrenOf(maps, parent).reduce((n, m) => Math.max(n, (m.row.sort ?? 0) + 1), 0);
  await withLeases([id], keep, () => saveRow(me, { parent, sort: last }));
}

const MAP_ROWS = [
  'core-world.map-chunk',
  'core-world.region',
  'core-world.portal',
  'core-world.object',
  'core-world.loading-tip',
] as const;

/**
 * Deletes a map with its layers (chunks), regions, portals, objects and loading tips. Its
 * child maps move up one level, into the deleted map's own parent. Nothing is changed if
 * the map, or a child, is being edited by someone else.
 */
export async function deleteMap(id: number, keep: number | null): Promise<void> {
  const maps = await fetchMaps();
  const me = maps.find((m) => m.row.id === id);
  if (!me) throw new Error('That map is not there any more.');
  const kids = childrenOf(maps, id);
  await withLeases([id, ...kids.map((k) => k.row.id)], keep, async () => {
    const found = await Promise.all(
      MAP_ROWS.map((type) =>
        editorApi
          .get<{ rows: { key: string; revision: number }[] }>(`/content/${type}?map=${id}`)
          .then((r) => r.rows.map((row) => ({ type, ...row }))),
      ),
    );
    for (const [i, k] of kids.entries()) {
      await saveRow(k, { parent: parentOf(me), sort: (me.row.sort ?? 0) + i });
    }
    for (const row of found.flat()) {
      await editorApi.del(
        `/content/${row.type}/${encodeURIComponent(row.key)}?revision=${row.revision}`,
      );
    }
    await editorApi.del(`/content/core-world.map/${id}?revision=${me.revision}`);
  });
}
