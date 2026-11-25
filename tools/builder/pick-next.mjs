#!/usr/bin/env node
// The owner's builder works through a queue (owner, 13 November: "Have the builder work
// continuously"). docs/admin/builder-queue.json lists worker blocks in order; each builder run
// (.github/workflows/worker-builder.yml) takes the first one that is ready, and when it has pushed
// a block it starts the next run, so the builder goes on by itself until nothing is ready.
//
// A block is ready unless the builder already did its part and the admin has not answered:
//  - its branch worker/<id> ends with a commit of the builder: built, waiting for the admin's review;
//  - the builder tried it (the run's artifact) and pushed nothing since: waiting for the admin.
// The admin answers by changing the queue: removing a merged block, or giving an entry a new
// `since` (and a `task`), which makes the builder take it again (a fix round, a retry).
//
//   node tools/builder/pick-next.mjs --repo owner/name          (the next block in the queue)
//   node tools/builder/pick-next.mjs --given drop1 [--task ...]  (a block named by the owner)
// It writes block, task, model, budget and turns to $GITHUB_OUTPUT; block is empty when none is ready.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULTS, MAX_BUDGET, MODELS } from './run-block.mjs';

export const QUEUE_FILE = 'docs/admin/builder-queue.json';
/** The git name the workflow gives the builder's commits. */
export const BUILDER_NAME = 'KichiCreator builder';
const ID = /^[a-z0-9][a-z0-9.-]*$/;

/** The queue's entries, each with its run settings (a plain id takes the defaults). */
export function entries(queue) {
  return (queue?.queue ?? []).map((e) => {
    const o = typeof e === 'string' ? { block: e } : (e ?? {});
    return {
      block: String(o.block ?? ''),
      task: typeof o.task === 'string' ? o.task : '',
      model: o.model ?? DEFAULTS.model,
      budget: o.budget ?? DEFAULTS.budget,
      turns: o.turns ?? DEFAULTS.turns,
      since: typeof o.since === 'string' ? o.since : '',
    };
  });
}

/** Why an entry's own settings cannot run, or null. */
export function badSettings(e) {
  if (!ID.test(e.block)) return 'its id is not a block id';
  if (!MODELS.includes(e.model)) return `the model ${e.model} is not one the builder runs`;
  if (!(typeof e.budget === 'number' && e.budget > 0 && e.budget <= MAX_BUDGET))
    return `the budget must be more than 0 and at most ${MAX_BUDGET}`;
  if (!(Number.isInteger(e.turns) && e.turns > 0 && e.turns <= 1000))
    return 'turns must be 1 to 1000';
  return null;
}

const time = (iso) => (iso ? Date.parse(iso) || 0 : 0);

/**
 * The next block to build. `blocks` is docs/admin/worker-blocks.json's list; `branches` the last
 * commit of each worker/<id> ({ author, date }); `attempts` the time of each block's newest
 * builder artifact (every run leaves one, pushed or not).
 */
export function pick({ queue, blocks, branches = {}, attempts = {} }) {
  if (!queue || queue.paused) return { block: null, reason: 'The queue is paused.', skipped: [] };
  const skipped = [];
  for (const e of entries(queue)) {
    const bad = badSettings(e);
    if (bad) {
      skipped.push(`${e.block || '(no id)'}: ${bad}`);
      continue;
    }
    if (!blocks[e.block]) {
      skipped.push(`${e.block}: not in docs/admin/worker-blocks.json`);
      continue;
    }
    const since = time(e.since);
    const branch = branches[e.block];
    if (branch && branch.author === BUILDER_NAME && time(branch.date) > since) {
      skipped.push(`${e.block}: built, waiting for the admin's review`);
      continue;
    }
    const tried = time(attempts[e.block]);
    if (tried > since && (!branch || tried > time(branch.date))) {
      skipped.push(`${e.block}: tried without a pushed result, waiting for the admin`);
      continue;
    }
    const { block, task, model, budget, turns } = e;
    return { block, task, model, budget, turns, skipped };
  }
  return { block: null, reason: 'Nothing in the queue is ready.', skipped };
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, '');
    out[key] = argv[i + 1] ?? '';
    i++;
  }
  return out;
}

/** The last commit (author, date) of each fetched refs/remotes/origin/worker/<id>. */
function workerBranches(cwd) {
  const text = execFileSync(
    'git',
    [
      'for-each-ref',
      '--format=%(refname)%09%(authorname)%09%(committerdate:iso-strict)',
      'refs/remotes/origin/worker/',
    ],
    { cwd, encoding: 'utf8' },
  );
  const out = {};
  for (const line of text.split('\n').filter(Boolean)) {
    const [ref, author, date] = line.split('\t');
    out[ref.replace('refs/remotes/origin/worker/', '')] = { author, date };
  }
  return out;
}

/** When the builder last tried each block: its newest artifact (GitHub keeps them 14 days). */
function lastAttempts(repo, ids) {
  const out = {};
  for (const id of ids) {
    if (!ID.test(id)) continue;
    const at = execFileSync(
      'gh',
      [
        'api',
        `repos/${repo}/actions/artifacts?name=worker-builder-${id}&per_page=1`,
        '--jq',
        '.artifacts[0].created_at // ""',
      ],
      { encoding: 'utf8' },
    ).trim();
    if (at) out[id] = at;
  }
  return out;
}

function write(result) {
  const lines = [
    `block=${result.block ?? ''}`,
    `model=${result.model ?? ''}`,
    `budget=${result.budget ?? ''}`,
    `turns=${result.turns ?? ''}`,
  ];
  // The task is free text: a delimiter it cannot contain.
  const end = `END_${randomBytes(8).toString('hex')}`;
  lines.push(`task<<${end}`, result.task ?? '', end);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines.join('\n') + '\n');
  const said = [
    result.block
      ? `Building **${result.block}** (${result.model}, at most $${result.budget}).`
      : result.reason,
    ...(result.skipped ?? []).map((s) => `- skipped ${s}`),
  ].join('\n');
  console.log(said);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, said + '\n');
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const cwd = process.cwd();
  const blocks =
    JSON.parse(readFileSync(join(cwd, 'docs/admin/worker-blocks.json'), 'utf8')).blocks ?? {};
  if (args.given) {
    const e = entries({
      queue: [
        {
          block: args.given,
          task: args.task ?? '',
          model: args.model || DEFAULTS.model,
          budget: Number(args.budget || DEFAULTS.budget),
          turns: Number(args.turns || DEFAULTS.turns),
        },
      ],
    })[0];
    const bad =
      badSettings(e) ?? (blocks[e.block] ? null : 'it is not in docs/admin/worker-blocks.json');
    if (bad) {
      console.error(`Cannot build ${args.given}: ${bad}.`);
      process.exit(1);
    }
    write({ ...e, skipped: [] });
    return;
  }
  const queue = JSON.parse(readFileSync(join(cwd, QUEUE_FILE), 'utf8'));
  const ids = entries(queue).map((e) => e.block);
  write(
    pick({
      queue,
      blocks,
      branches: workerBranches(cwd),
      attempts: args.repo ? lastAttempts(args.repo, ids) : {},
    }),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
