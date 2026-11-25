#!/usr/bin/env node
// The owner's builder (owner, 13 November: "I will set up a builder"). The Max plan's monthly API
// credit pays for the Claude Agent SDK run with an API key of the linked Console organization, not
// for Claude Code, so this runs one worker block (docs/worker.md) headless through the Agent SDK.
//
// It works in a checkout on the branch worker/<block> under the same guard as the partner: the
// project's settings load, so tools/content-guard.mjs holds it to its block's files and branch,
// and MMORPG_ROLE=content makes sure it is never taken for the admin. It commits and never pushes:
// the workflow (.github/workflows/worker-builder.yml) pushes worker/<block> after
// tools/check-branch.mjs, and the admin reviews and merges it as any worker branch.
//
//   node tools/builder/run-block.mjs --block drop1 [--task "steps 1 to 5"]
//        [--model claude-sonnet-5-5] [--budget 15] [--turns 250] [--report <file>]
//        [--sdk <folder with node_modules/@anthropic-ai/claude-agent-sdk>]
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  ADMIN_BRANCH,
  ADMIN_MARK,
  WORKER_BLOCKS_FILE,
  blockPaths,
  loadWorkerBlocks,
  workerId,
} from '../content-guard.mjs';

/** The models the builder may run on; the cheaper one by default (CLAUDE.md: spend as little as the work allows). */
export const MODELS = ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'];
export const DEFAULTS = { model: 'claude-sonnet-5-5', budget: 15, turns: 250 };
/** The most one run may spend, whatever is asked: the month's credit is $100. */
export const MAX_BUDGET = 40;

export class Refusal extends Error {}

export function parseArgs(argv) {
  const out = { ...DEFAULTS, task: '', report: '', sdk: '', block: '', review: true };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    const value = argv[i + 1];
    const take = () => {
      if (value === undefined || value.startsWith('--')) throw new Refusal(`${key} needs a value.`);
      i++;
      return value;
    };
    if (key === '--block') out.block = take();
    else if (key === '--task') out.task = take();
    else if (key === '--model') out.model = take();
    else if (key === '--budget') out.budget = Number(take());
    else if (key === '--turns') out.turns = Number(take());
    else if (key === '--report') out.report = take();
    else if (key === '--sdk') out.sdk = take();
    else if (key === '--review') {
      const v = take();
      if (v !== 'on' && v !== 'off') throw new Refusal('--review is on or off.');
      out.review = v === 'on';
    } else throw new Refusal(`Unknown option ${key}.`);
  }
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(out.block)) throw new Refusal('Name a block: --block <id>.');
  if (!MODELS.includes(out.model))
    throw new Refusal(`--model must be one of ${MODELS.join(', ')}.`);
  if (!(out.budget > 0 && out.budget <= MAX_BUDGET))
    throw new Refusal(`--budget must be more than 0 and at most ${MAX_BUDGET} (US dollars).`);
  if (!(Number.isInteger(out.turns) && out.turns > 0 && out.turns <= 1000))
    throw new Refusal('--turns must be a whole number from 1 to 1000.');
  return out;
}

const git = (args, cwd) => {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
};

/**
 * Everything checked before a cent is spent: the key is there, the checkout is not the admin's,
 * the block is one the admin listed, and the checkout is on that block's branch.
 */
export function preflight({ cwd, env, block }) {
  if (!env.ANTHROPIC_API_KEY)
    throw new Refusal(
      'ANTHROPIC_API_KEY is not set: the builder needs a key of the Console organization that ' +
        'receives the Max plan credit (docs/builder.md).',
    );
  const shared = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd);
  if (!shared) throw new Refusal(`${cwd} is not a git checkout.`);
  if (existsSync(join(shared, ADMIN_MARK)))
    throw new Refusal(
      'This checkout carries the admin mark: the builder runs only in a checkout of its own ' +
        "(the workflow makes one), never in the admin's.",
    );
  const blocks = loadWorkerBlocks(cwd);
  const paths = blockPaths(blocks, block);
  if (!paths)
    throw new Refusal(
      `Block ${block} is not in ${WORKER_BLOCKS_FILE} on ${ADMIN_BRANCH} (or lists no files).`,
    );
  const branch = git(['branch', '--show-current'], cwd);
  if (workerId(branch) !== block)
    throw new Refusal(`The checkout is on "${branch}"; it must be on worker/${block}.`);
  return { entry: blocks[block], paths, branch };
}

/** The instruction for one run. The rules themselves come from CLAUDE.md and docs/worker.md. */
export function prompt({ block, entry, task }) {
  return [
    `You are the worker for block ${block}, "${entry.title}", on the branch worker/${block} (docs/worker.md).`,
    `Read docs/worker.md and your brief ${entry.brief} first, then do ${task || 'the whole brief'}, exactly as written.`,
    '',
    "This run is unattended (the owner's builder, in a GitHub Actions job): nobody can answer a question.",
    '- Where the brief leaves a choice open, take the plainest choice that fits it and say so in your report.',
    '- When something blocks you, stop and say exactly what.',
    '- Change only the files your block lists; the guard refuses others.',
    `- Commit as you go, adding only your block's files by name (never git add -A or git add .): tests regenerate pictures under docs/art that must not be committed.`,
    '- End every commit message with the line "Built-by: KichiCreator builder" and nothing after it: no Co-Authored-By line and no model name.',
    '- Do not push: the workflow pushes your branch when you finish. You have no GitHub access.',
    '- Postgres is at postgres://postgres:postgres@localhost:5432/mmorpg_test and Chromium is installed.',
    '- Before you finish: pnpm typecheck, pnpm lint, pnpm format:check and the tests your brief names.',
    '',
    'End with a short report: what you did, each test you added with one line of its failing output',
    'before the change, the checks you ran and their results, and anything left open.',
  ].join('\n');
}

export const APPEND =
  'You are a worker on this repository, not its admin: CLAUDE.md "Worker" and docs/worker.md apply. ' +
  'Never write a model name into a commit, a file or a comment.';

/**
 * The builder reviews its own work before the admin does (owner, 13 November, with the weekly
 * allowance at 74%: the review is paid by the builder's credit, not the owner's sessions): when the
 * build made commits, a reviewer on the stronger model reads them against the brief without changing
 * anything, and a fixer on the build's model fixes what it found. The budget is split between them.
 */
export const REVIEW_MODEL = 'claude-opus-5-5';
/** What the reviewer may not do: it reads and runs tests, it never changes the branch. */
export const READ_ONLY = [
  'Edit',
  'Write',
  'NotebookEdit',
  'Bash(git commit *)',
  'Bash(git add *)',
  'Bash(git checkout *)',
  'Bash(git restore *)',
  'Bash(git stash *)',
];
export const SHARES = { build: 0.55, review: 0.25, fix: 0.2 };
export function split(budget, review = true) {
  if (!review) return { build: budget, review: 0, fix: 0 };
  const cents = (x) => Math.max(0.5, Math.round(budget * x * 100) / 100);
  return { build: cents(SHARES.build), review: cents(SHARES.review), fix: cents(SHARES.fix) };
}

/** The reviewer's instruction: read only, every real defect, in a form the fixer can take. */
export function reviewPrompt({ block, entry, start }) {
  return [
    `Review the work just built for block ${block}, "${entry.title}", on the branch worker/${block}: the commits after ${start} (git log ${start}..HEAD, git diff ${start}..HEAD).`,
    `Read docs/worker.md and the brief ${entry.brief}. You change nothing: no edits, no commits.`,
    'Be adversarial. Look for: what the brief asks that is missing or wrong; bugs (wrong results, crashes, races, broken edge cases);',
    'tests that would not catch the problem they name, or that were not seen failing before the change; files changed that the brief did not ask for;',
    "UI that overlaps or leaves the screen at a phone or a PC size; anything that breaks what already worked. Run the brief's tests if that helps you decide.",
    'Report only real defects you can point at, not style. End your answer with a line "FINDINGS:" and then one line per finding:',
    '"- [blocker|major|minor] path:line: the problem. The fix." If there is nothing to fix, end with "FINDINGS: none".',
  ].join('\n');
}

/** The findings of a review's answer: the lines after its last FINDINGS: line. */
export function findingsOf(text) {
  const all = String(text ?? '');
  const at = all.lastIndexOf('FINDINGS:');
  if (at < 0) return [];
  const rest = all.slice(at + 'FINDINGS:'.length);
  if (/^\s*none\b/i.test(rest)) return [];
  return rest
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^- \[(blocker|major|minor)\]/i.test(l));
}

/** The fixer's instruction: the review's findings, fixed in the block's files and committed. */
export function fixPrompt({ block, entry, findings }) {
  return [
    `You are the worker for block ${block}, "${entry.title}", on the branch worker/${block} (docs/worker.md; your brief ${entry.brief}).`,
    'A review of your block found these. Fix each one that is real (check it first); for one that is not, say why in your report.',
    ...findings,
    '',
    "Same rules as the build: only your block's files, commit as you go adding files by name, no push, the checks before you finish.",
    'End every commit message with the line "Built-by: KichiCreator builder" and nothing after it: no Co-Authored-By line and no model name.',
    'End with a short report: each finding, fixed (how) or not (why), and the checks you ran.',
  ].join('\n');
}

/** The Agent SDK options for one run. */
export function options({ cwd, env, model, budget, turns, readOnly = false }) {
  return {
    cwd,
    model,
    maxTurns: turns,
    maxBudgetUsd: budget,
    effort: 'high',
    // The project's settings and CLAUDE.md: the guard's PreToolUse hook comes with them.
    settingSources: ['project'],
    systemPrompt: { type: 'preset', preset: 'claude_code', append: APPEND },
    // A throwaway GitHub runner with no credentials, held by the guard's hook: no one is there to
    // answer a permission prompt. Pushing and the web stay off whatever the mode.
    permissionMode: 'bypassPermissions',
    allowDangerouslySkipPermissions: true,
    disallowedTools: ['Bash(git push *)', 'WebFetch', 'WebSearch', ...(readOnly ? READ_ONLY : [])],
    env: { ...env, MMORPG_ROLE: 'content', CLAUDE_AGENT_SDK_CLIENT_APP: 'kichicreator-builder' },
  };
}

/** The exit code for a run's last message: 0 when it finished, else why it stopped. */
export function exitCode(result) {
  if (!result) return 1;
  if (result.subtype === 'success' && !result.is_error) return 0;
  if (result.subtype === 'error_max_budget_usd') return 3;
  if (result.subtype === 'error_max_turns') return 4;
  return 1;
}

export function report({ block, model, result, log, failure, stages = [] }) {
  const lines = [`# Builder run: ${block}`, ''];
  if (failure) lines.push(`The run stopped: ${failure}`, '');
  if (!result) lines.push('The run ended without a result.');
  else {
    lines.push(
      `- Ended: ${result.subtype}${result.is_error ? ' (error)' : ''}`,
      `- Model: ${model}`,
      `- Cost: $${Number(result.total_cost_usd ?? 0).toFixed(2)} (the SDK's estimate)`,
      `- Turns: ${result.num_turns}`,
      '',
    );
    if (result.subtype === 'success') lines.push(result.result ?? '');
    else lines.push(...(result.errors ?? []).map((e) => `- ${e}`));
  }
  if (log.length) lines.push('', '## Last notes from the run', '', ...log.slice(-20));
  for (const st of stages) {
    lines.push('', `## ${st.name === 'review' ? 'Review' : 'Fixes'} (${st.model})`, '');
    if (st.failure) lines.push(`The ${st.name} stopped: ${st.failure}`);
    if (!st.result) lines.push(`The ${st.name} ended without a result.`);
    else
      lines.push(
        `- Ended: ${st.result.subtype}${st.result.is_error ? ' (error)' : ''}`,
        `- Cost: $${Number(st.result.total_cost_usd ?? 0).toFixed(2)}`,
        `- Turns: ${st.result.num_turns}`,
        '',
        st.result.result ?? '',
      );
  }
  if (stages.length)
    lines.push(
      '',
      `Total cost of the run: $${totalCost([result, ...stages.map((st) => st.result)]).toFixed(2)}`,
    );
  return lines.join('\n') + '\n';
}

const totalCost = (results) => results.reduce((sum, r) => sum + Number(r?.total_cost_usd ?? 0), 0);

/** Runs one query to its end: its result, the run's notes and an error the SDK threw. */
async function stage(query, run, log, print) {
  let result;
  let failure;
  try {
    for await (const message of query(run)) {
      if (message.type === 'assistant') {
        for (const part of message.message?.content ?? []) {
          if (part.type === 'text' && part.text.trim()) {
            const line = part.text.trim().split('\n')[0].slice(0, 200);
            log.push(`- ${line}`);
            print(line);
          }
        }
      } else if (message.type === 'result') result = message;
    }
  } catch (err) {
    // The SDK throws on an API error (a wrong key, the month's credit used up): still report it.
    failure = String(err?.message ?? err);
  }
  return { result, failure };
}

/** Runs one block with `query` (the Agent SDK's, or a stand-in in the tests). */
export async function runBlock({
  query,
  cwd,
  env,
  args,
  write = writeFileSync,
  print = console.log,
}) {
  const { entry } = preflight({ cwd, env, block: args.block });
  const review = args.review !== false;
  const budgets = split(args.budget, review);
  const start = git(['rev-parse', 'HEAD'], cwd);
  const log = [];
  const { result, failure } = await stage(
    query,
    {
      prompt: prompt({ block: args.block, entry, task: args.task }),
      options: options({ cwd, env, ...args, budget: budgets.build }),
    },
    log,
    print,
  );
  const stages = [];
  const made = start ? Number(git(['rev-list', '--count', `${start}..HEAD`], cwd) || 0) : 0;
  let findings = [];
  if (review && exitCode(result) === 0 && made > 0) {
    const notes = [];
    const looked = await stage(
      query,
      {
        prompt: reviewPrompt({ block: args.block, entry, start }),
        options: options({
          cwd,
          env,
          model: REVIEW_MODEL,
          budget: budgets.review,
          turns: Math.min(args.turns, 120),
          readOnly: true,
        }),
      },
      notes,
      print,
    );
    stages.push({ name: 'review', model: REVIEW_MODEL, ...looked });
    findings = findingsOf(looked.result?.result);
    if (findings.length) {
      const fixed = await stage(
        query,
        {
          prompt: fixPrompt({ block: args.block, entry, findings }),
          options: options({ cwd, env, ...args, budget: budgets.fix }),
        },
        notes,
        print,
      );
      stages.push({ name: 'fix', model: args.model, ...fixed });
    }
  }
  const text = report({ block: args.block, model: args.model, result, log, failure, stages });
  if (args.report) write(args.report, text);
  const all = [result, ...stages.map((st) => st.result)];
  print(
    JSON.stringify({
      block: args.block,
      ended: result?.subtype ?? (failure ? 'failed' : 'none'),
      cost: totalCost(all),
      turns: all.reduce((sum, r) => sum + Number(r?.num_turns ?? 0), 0),
      findings: findings.length,
    }),
  );
  return exitCode(result);
}

/** The Agent SDK's query(), from `sdk` (a folder with it in node_modules) or the usual lookup. */
async function loadQuery(sdk) {
  const from = sdk ? join(resolve(sdk), 'package.json') : import.meta.url;
  const file = createRequire(from).resolve('@anthropic-ai/claude-agent-sdk');
  return (await import(pathToFileURL(file).href)).query;
}

async function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    // Checked before the SDK loads, so a missing key or a wrong branch says so plainly.
    preflight({ cwd: process.cwd(), env: process.env, block: args.block });
    const query = await loadQuery(args.sdk);
    process.exitCode = await runBlock({ query, cwd: process.cwd(), env: process.env, args });
  } catch (err) {
    process.stderr.write(`${err instanceof Refusal ? err.message : err?.stack || err}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
