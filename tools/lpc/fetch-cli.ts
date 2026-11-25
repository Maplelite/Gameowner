import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fetchPack, packProblems } from './packs.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    into: { type: 'string', default: resolve(import.meta.dirname, '../../assets/lpc-packs') },
  },
});
if (positionals.length === 0) {
  console.error('usage: pnpm lpc:fetch <opengameart page url>... [--into <dir>]');
  process.exit(1);
}
for (const url of positionals) {
  const { dir, pack } = await fetchPack(url, values.into);
  console.log(`${pack.title}: ${pack.files.length} files in ${dir}`);
  const problems = packProblems(pack);
  if (problems.length > 0) console.log(`  fix pack.json before use: ${problems.join(', ')}`);
  if (pack.attribution)
    console.log(`  check the attribution notice for co-authors: ${pack.attribution}`);
}
