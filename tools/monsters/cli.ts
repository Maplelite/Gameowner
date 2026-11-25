import { join, resolve } from 'node:path';
import { buildMonsters } from './run.js';
import { ASSETS, sheetSpecs, VARIANTS } from './specs.js';

const root = resolve(import.meta.dirname, '../..');
const r = buildMonsters({
  assets: ASSETS,
  out: join(root, 'packages/client-web/public/assets/lpc-monsters'),
  sheets: sheetSpecs(),
  variants: VARIANTS,
  recipes: join(root, 'game/monsters'),
});
console.log(`${r.sheets} sheets, ${r.images} images`);
