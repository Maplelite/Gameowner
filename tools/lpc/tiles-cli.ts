import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildTileset, type TileRecipe } from './tiles.js';

const root = resolve(import.meta.dirname, '../..');
const { values } = parseArgs({
  options: {
    recipe: { type: 'string', default: resolve(import.meta.dirname, 'demo-tiles.json') },
    packs: { type: 'string', default: resolve(root, 'assets/lpc-packs') },
    out: { type: 'string', default: resolve(root, 'packages/client-web/public/assets/lpc-tiles') },
  },
});
const recipe = JSON.parse(await readFile(values.recipe, 'utf8')) as TileRecipe;
const built = await buildTileset(recipe, values.packs, values.out);
console.log(
  `${built.name}: ${Object.keys(built.tiles).length} tiles from ${Object.keys(built.packs).length} packs into ${values.out}`,
);
