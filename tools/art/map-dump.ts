/**
 * Writes one island map's tiles and objects as JSON (tools/art/site_art.py renders it for the
 * website's art). Run: pnpm exec tsx tools/art/map-dump.ts tidewick out.json (or an island map's file name)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tileCellOf, tileSetOf, type TileLayerName } from '@mmorpg/sdk';
import { readIsleObjects, readIsleTiles } from '../../modules/opening/src/isle/art.js';

const root = resolve(import.meta.dirname, '../..');
const [which, out] = process.argv.slice(2);
if (!which || !out) throw new Error('usage: map-dump.ts <map file name> <out.json>');
// Tidewick (the title map behind the game's menus) is built by the town's own plan.
const mod: Record<string, unknown> =
  which === 'tidewick'
    ? {
        build: async () => {
          const { townMap } = await import('../../modules/opening/src/tidewick/town.js');
          return townMap;
        },
      }
    : ((await import(resolve(root, `modules/opening/src/isle/maps/${which}.ts`))) as Record<
        string,
        unknown
      >);
const tiles = await readIsleTiles();
const { atlas } = await readIsleObjects();
const demo = JSON.parse(
  readFileSync(
    resolve(root, 'packages/client-web/public/assets/lpc-objects/demo-objects.json'),
    'utf8',
  ),
) as { objects: Record<string, { sprite: object; foot: object }> };
const atlases = { 'isle-objects': atlas.objects, 'opening-objects': demo.objects };
const found = Object.values(mod).find((v) => typeof v === 'function') as () => unknown;
const build = (which === 'tidewick' ? await (found as () => Promise<unknown>)() : found) as (
  t: unknown,
  a: unknown,
) => {
  grid: {
    size: { width: number; height: number };
    tile(l: TileLayerName, x: number, y: number): number;
  };
  objects: [string, string, number, number][];
};
const m = build(tiles.terrains, atlases);
const g = m.grid;
const layers: Record<string, number[][]> = {};
for (const l of ['ground0', 'ground1', 'ground2'] as const) {
  layers[l] = Array.from({ length: g.size.height }, (_, y) =>
    Array.from({ length: g.size.width }, (_, x) => {
      const id = g.tile(l, x, y);
      return id === 0 ? 0 : tileSetOf(id) === 1 ? tileCellOf(id) : -tileCellOf(id);
    }),
  );
}
const sets = atlases as Record<string, Record<string, { sprite: object; foot: object }>>;
const objs = m.objects.map(([set, id, x, y]) => ({
  set,
  id,
  x,
  y,
  sprite: sets[set]![id]!.sprite,
  foot: sets[set]![id]!.foot,
}));
writeFileSync(out, JSON.stringify({ w: g.size.width, h: g.size.height, layers, objs }));
console.log(which, g.size.width, 'x', g.size.height, objs.length, 'objects');
