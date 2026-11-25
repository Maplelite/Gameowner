import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { importLpc, type Selection } from './import.js';

/**
 * `pnpm lpc:import` imports every item of the generator, in every colour, for every body
 * type (all.json). `--starter` imports the small hand-picked set of starter.json instead;
 * `--selection <file>` takes any other, and `--body-types male,female` narrows either.
 */
const root = resolve(import.meta.dirname, '../..');
const { values } = parseArgs({
  options: {
    source: {
      type: 'string',
      default: resolve(root, '../liberatedpixelcup/universal-lpc-spritesheet-character-generator'),
    },
    out: { type: 'string', default: resolve(root, 'packages/client-web/public/assets/lpc') },
    selection: { type: 'string' },
    starter: { type: 'boolean', default: false },
    all: { type: 'boolean', default: false },
    'body-types': { type: 'string' },
    threads: { type: 'string', default: String(Math.max(1, availableParallelism() - 1)) },
  },
});

const file =
  values.selection ?? resolve(import.meta.dirname, values.starter ? 'starter.json' : 'all.json');
const selection = JSON.parse(await readFile(file, 'utf8')) as Selection;
if (values.all) selection.items = 'all';
if (values['body-types']) selection.bodyTypes = values['body-types'].split(',');
const commit = execFileSync('git', ['-C', values.source, 'rev-parse', 'HEAD'], {
  encoding: 'utf8',
}).trim();

const started = Date.now();
const report = await importLpc({
  source: values.source,
  out: values.out,
  selection,
  commit,
  threads: Number(values.threads),
});
console.log(
  `imported ${report.parts} parts, ${report.sheets} sheets from ${commit} into ${values.out} in ${Math.round((Date.now() - started) / 1000)} s`,
);
for (const s of report.skipped) console.log(`skipped ${s}`);
