// The website's own release (owner, 16 November: the website and the game update apart): the
// files of packages/site in kichicreator-site.zip, laid out as kichicreator-site/site/..., and
// SHA256SUMS.txt beside it, in dist/site/. The server app unpacks the `site` folder into the
// website's own folder (packages/agent/src/site-versions.ts).
//
//   node tools/site/build.mjs --version site-2026.11.17
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { zipSync } from 'fflate';

const root = resolve(import.meta.dirname, '../..');
const at = process.argv.indexOf('--version');
const version = at > 0 ? process.argv[at + 1] : '';
if (!/^site-[A-Za-z0-9._-]+$/.test(version ?? '')) {
  console.error('Give the version as --version site-YYYY.MM.DD');
  process.exit(1);
}
const site = join(root, 'packages/site');
const out = join(root, 'dist/site');
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

async function walk(dir) {
  const files = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) files.push(...(await walk(p)));
    // Only what the website serves: not its README or tests.
    else if (!/\.(md|test\.[jt]s)$/.test(e.name)) files.push(p);
  }
  return files;
}

const entries = {};
for (const file of await walk(site)) {
  const name = relative(site, file).split('\\').join('/');
  entries[`kichicreator-site/site/${name}`] = new Uint8Array(await readFile(file));
}
entries['kichicreator-site/site/version.txt'] = new TextEncoder().encode(`${version}\n`);
for (const needed of ['index.html', 'site.js', 'site.css']) {
  if (!entries[`kichicreator-site/site/${needed}`])
    throw new Error(`packages/site has no ${needed}`);
}
const zip = zipSync(entries, { level: 9 });
await writeFile(join(out, 'kichicreator-site.zip'), zip);
const sum = createHash('sha256').update(zip).digest('hex');
await writeFile(join(out, 'SHA256SUMS.txt'), `${sum}  kichicreator-site.zip\n`);
console.log(`${version}: ${Object.keys(entries).length} files, ${zip.length} bytes, sha256 ${sum}`);
