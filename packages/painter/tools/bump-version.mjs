// Gives the app a new version (in version.json): opened copies see it, show "Updating…",
// drop their old offline files and load the new ones. Run before publishing a change:
//   node tools/bump-version.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('../version.json', import.meta.url));
const today = new Date().toISOString().slice(0, 10).replace(/-/g, '.');
let n = 1;
try {
  const [day, num] = JSON.parse(readFileSync(file, 'utf8')).version.split('-');
  if (day === today) n = Number(num) + 1;
} catch { /* first version */ }
const version = `${today}-${n}`;
writeFileSync(file, `${JSON.stringify({ version })}\n`);
console.log(version);
