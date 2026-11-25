import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildObjects, type ObjectRecipe } from './objects.js';

const root = resolve(import.meta.dirname, '../..');
const { values } = parseArgs({
  options: {
    recipe: { type: 'string', default: resolve(import.meta.dirname, 'demo-objects.json') },
    packs: { type: 'string', default: resolve(root, 'assets/lpc-packs') },
    out: {
      type: 'string',
      default: resolve(root, 'packages/client-web/public/assets/lpc-objects'),
    },
  },
});
const recipe = JSON.parse(await readFile(values.recipe, 'utf8')) as ObjectRecipe;
const atlas = await buildObjects(recipe, values.packs, values.out);
console.log(
  `${atlas.name}: ${Object.keys(atlas.objects).length} objects from ${Object.keys(atlas.packs).length} packs, ${atlas.width}x${atlas.height}, into ${values.out}`,
);
