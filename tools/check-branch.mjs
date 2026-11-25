#!/usr/bin/env node
// The admin's check of a collaborator's branch (content/... or worker/<block>) before a merge,
// also run by the GitHub check "Content guard". It looks at what merging the branch into the
// admin's branch would really change: the tree `git merge-tree` writes, compared with the
// admin's branch, renames counted as a deletion and an addition. So a rename cannot hide a
// deletion and a crafted merge on the branch cannot undo the admin's work unseen. The rules
// (tools/content-guard.mjs) and the worker list are the ones beside this file and in the
// admin's branch, never the branch's own.
//
//   node tools/check-branch.mjs --branch worker/h4e [--head origin/worker/h4e]
//        [--admin origin/claude/new-session-wqq51f] [--collaborator]
//
// The GitHub check is only an early signal: a branch can change the workflow that runs it. The
// admin runs this from its own checkout before every merge of a collaborator's branch.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADMIN_BRANCH, WORKER_BLOCKS_FILE, checkBranch } from './content-guard.mjs';

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return { ok: r.status === 0, status: r.status, out: (r.stdout ?? '').trim() };
}

/**
 * The files merging `head` into `admin` would change, or why it cannot be told: no common
 * history, or conflicts (the branch must take the admin's branch in first).
 */
export function mergeChanges(admin, head, cwd) {
  if (!git(['merge-base', admin, head], cwd).ok) {
    return { files: [], error: `${head} has no history in common with ${admin}` };
  }
  const merged = git(['merge-tree', '--write-tree', '--no-messages', admin, head], cwd);
  if (merged.status === 1) {
    return { files: [], error: `${head} conflicts with ${admin}: merge ${admin} into it first` };
  }
  if (!merged.ok) return { files: [], error: `git merge-tree failed on ${admin} and ${head}` };
  const tree = merged.out.split('\n')[0];
  const diff = git(['diff', '--name-only', '--no-renames', admin, tree], cwd);
  if (!diff.ok) return { files: [], error: `git diff failed on ${admin} and the merge` };
  return { files: diff.out.split('\n').filter(Boolean) };
}

/** The worker blocks as the admin's branch holds them; {} when it has none. */
export function blocksAt(admin, cwd) {
  const shown = git(['show', `${admin}:${WORKER_BLOCKS_FILE}`], cwd);
  if (!shown.ok) return {};
  try {
    const parsed = JSON.parse(shown.out);
    return parsed && typeof parsed.blocks === 'object' && parsed.blocks ? parsed.blocks : {};
  } catch {
    return {};
  }
}

/** The whole check: { ok, files, bad, why }. */
export function checkCollaboratorBranch({ branch, head, admin, collaborator, cwd }) {
  const changes = mergeChanges(admin, head, cwd);
  if (changes.error) return { ok: false, files: [], bad: [], why: changes.error };
  const { bad, why } = checkBranch(branch, changes.files, blocksAt(admin, cwd), collaborator);
  return { ok: bad.length === 0, files: changes.files, bad, why };
}

function main() {
  const args = process.argv.slice(2);
  const value = (name) => {
    const at = args.indexOf(name);
    return at >= 0 ? args[at + 1] : undefined;
  };
  const branch = value('--branch');
  if (!branch) {
    process.stderr.write('Usage: node tools/check-branch.mjs --branch <name> [--head <rev>]\n');
    process.exit(2);
  }
  const result = checkCollaboratorBranch({
    branch,
    head: value('--head') ?? `origin/${branch}`,
    admin: value('--admin') ?? `origin/${ADMIN_BRANCH}`,
    collaborator: args.includes('--collaborator'),
    cwd: process.cwd(),
  });
  if (!result.ok) {
    process.stderr.write(`Not allowed on ${branch} (${result.why}):\n`);
    for (const f of result.bad) process.stderr.write(`  ${f}\n`);
    process.exit(1);
  }
  process.stdout.write(`${result.files.length} files change on ${branch}, all allowed.\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
