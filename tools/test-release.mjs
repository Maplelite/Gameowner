#!/usr/bin/env node
// pnpm test:release: every check a release needs, in order, and a one-screen summary (T1).
//
//   typecheck, lint and format:check together (they do not share anything), then the unit
//   tests (3 workers), the production builds, the slow server app tests, then every e2e file
//   (one at a time by default, on those builds).
//
// Each part's full output goes to tests/.tmp/release/<part>.log; the screen shows the summary
// and the last lines of any part that failed. A part that fails does not stop the others.
//
// Settings (environment): TEST_WORKERS (unit workers, default 3), E2E_WORKERS (default 1),
// TEST_E2E_LOCK (a lock file, default `.e2e.lock` beside the checkout when it exists: the e2e part runs under `flock` on it, taken once for the whole
// part, so runs of other checkouts on the same machine do not overlap with it),
// TEST_RELEASE_ONLY (comma list of parts, to run some of them).
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const logs = resolve(root, 'tests/.tmp/release');
mkdirSync(logs, { recursive: true });

import { PARTS, spawnOf } from './test-release-parts.mjs';

// --tests (pnpm test): the test parts only, none of the checks.
const only = process.argv.includes('--tests')
  ? ['unit', 'build', 'slow', 'e2e']
  : process.env.TEST_RELEASE_ONLY?.split(',').filter(Boolean);
// The build part runs in this run: the e2e files then do not build again.
const built = !only || only.includes('build');

function run(part) {
  const [command, args] = spawnOf(part);
  const log = resolve(logs, `${part.name.replace(':', '-')}.log`);
  writeFileSync(log, '');
  const started = performance.now();
  return new Promise((done) => {
    const child = spawn(command, args, {
      cwd: root,
      env: built ? { ...process.env, TEST_RELEASE_BUILT: '1' } : process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const take = (d) => {
      out += d;
      writeFileSync(log, out);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('error', (e) => take(String(e)));
    child.on('close', (code) =>
      done({
        part,
        code,
        seconds: (performance.now() - started) / 1000,
        log,
        tests: countsIn(out),
      }),
    );
  });
}

const colour = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

/** The test counts vitest printed ("3492 passed (3495)", one per half), for the summary. */
const countsIn = (text) =>
  [...text.matchAll(/^\s*Tests\s+(.*)$/gm)].map((m) => m[1].replace(colour, '').trim());

const fmt = (s) =>
  s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${s.toFixed(0)} s`;

const began = performance.now();
const results = [];
const show = (r) =>
  process.stdout.write(`  ${r.part.name}: ${r.code === 0 ? 'pass' : 'FAIL'} ${fmt(r.seconds)}\n`);
const chosen = PARTS.filter((p) => !only || only.includes(p.name));
const together = chosen.filter((p) => p.together);
if (together.length > 0) {
  process.stdout.write(`running ${together.map((p) => p.name).join(', ')} together ...\n`);
  for (const r of await Promise.all(together.map(run))) {
    results.push(r);
    show(r);
  }
}
for (const part of chosen.filter((p) => !p.together)) {
  process.stdout.write(`running ${part.name} ...\n`);
  const r = await run(part);
  results.push(r);
  show(r);
}

const total = (performance.now() - began) / 1000;
const lines = [
  '',
  'Release check',
  '-------------',
  ...results.map(
    (r) =>
      `${r.part.name.padEnd(14)}${(r.code === 0 ? 'pass' : 'FAIL').padEnd(6)}${fmt(r.seconds).padEnd(12)}${(r.tests ?? []).join(' + ')}`,
  ),
  `${'total (wall)'.padEnd(20)}${fmt(total)}`,
  ...(chosen.some((p) => p.name === 'e2e')
    ? [
        PARTS.find((p) => p.name === 'e2e').lock
          ? `e2e ran under the machine-wide lock ${PARTS.find((p) => p.name === 'e2e').lock}`
          : 'e2e ran with NO machine-wide lock (set TEST_E2E_LOCK when other checkouts run e2e too)',
      ]
    : []),
  results.every((r) => r.code === 0) ? 'ALL PASS' : 'FAILED: see the logs in tests/.tmp/release/',
];
console.log(lines.join('\n'));
for (const r of results.filter((x) => x.code !== 0)) {
  const tail = readFileSync(r.log, 'utf8').trimEnd().split('\n').slice(-15).join('\n');
  console.log(`\n--- ${r.part.name} (last lines of ${r.log}) ---\n${tail}`);
}
process.exit(results.every((r) => r.code === 0) ? 0 : 1);
