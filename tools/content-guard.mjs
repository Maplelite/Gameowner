#!/usr/bin/env node
// The content creator's guard (owner, 7 November: "make sure they never edit the server files
// and only edit game"). A Claude Code PreToolUse hook (.claude/settings.json). Every Claude
// session on this repository is the content creator, unless its checkout carries the admin
// mark (only the owner's admin session puts it there, CLAUDE.md "Two roles"), so a
// collaborator's Claude is held to the game's folders from its first step, on any branch.
// The content creator is refused: a file change outside the game's folders; a push to a
// branch that is not content/...; a change through the GitHub tools outside those folders or
// branches; merging. The GitHub check content-guard.yml enforces the same paths on every
// content/ branch, and the admin reviews what is merged.
//
// A worker (owner, 11 November: a collaborator's Claude builds small engine blocks the admin
// hands out) is the same session on a branch worker/<block>: there it may change only the
// files its block lists in docs/admin/worker-blocks.json, read from the admin's branch so a
// worker branch can never widen its own list, and push only to that branch.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** What the content creator may change: the game, never the engine or the server. */
export const CONTENT_PATHS = [
  'modules/opening/',
  'docs/game/',
  'assets/',
  'packages/client-web/public/assets/',
  'game/',
];

/** A file's path inside the checkout, with forward slashes; undefined when it leaves it. */
function inside(file, root) {
  const rel = relative(root, resolve(root, file)).replaceAll('\\', '/');
  return rel === '' || rel.startsWith('..') ? undefined : rel;
}

/** Whether a path (inside the checkout) is one of `paths`: a folder ends in '/', else exact. */
function listed(rel, paths) {
  return paths.some((p) => (p.endsWith('/') ? rel.startsWith(p) : rel === p));
}

/**
 * Files that steer Claude or the checks, at any depth: no collaborator branch may add or change
 * one, whatever folder it is in (a CLAUDE.md in a folder becomes instructions to whoever reads
 * that folder, the admin included).
 */
export function isRulesFile(rel) {
  const parts = String(rel).split('/');
  const name = parts[parts.length - 1];
  return (
    parts.some((part) => part === '.claude' || part === '.github' || part === '.husky') ||
    ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.mcp.json'].includes(name)
  );
}

export function allowed(file, root = process.cwd()) {
  const rel = inside(file, root);
  return rel !== undefined && !isRulesFile(rel) && CONTENT_PATHS.some((p) => rel.startsWith(p));
}

/** The admin's branch: the worker blocks and the rules are always read from it. */
export const ADMIN_BRANCH = 'claude/new-session-wqq51f';
/** The blocks the admin hands to workers: { blocks: { <id>: { title, paths, brief } } }. */
export const WORKER_BLOCKS_FILE = 'docs/admin/worker-blocks.json';

/** The block id of a worker branch (worker/<id>), or undefined. */
export function workerId(branch) {
  const m = /^worker\/([a-z0-9][a-z0-9.-]*)$/.exec(String(branch ?? ''));
  return m ? m[1] : undefined;
}

/** Never in a worker's list, whatever the list says: the rules and the checks themselves. */
const PROTECTED = [
  'tools/content-guard.mjs',
  'tools/content-guard.test.ts',
  'tools/check-branch.mjs',
  'tools/check-branch.test.ts',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  '.npmrc',
  WORKER_BLOCKS_FILE,
];

/** Whether a listed path takes in a protected one: equal, inside one, or a folder holding one. */
function protectedPath(p) {
  if (isRulesFile(p.replace(/\/$/, ''))) return true;
  return PROTECTED.some((q) => p === q || q.startsWith(p) || (q.endsWith('/') && p.startsWith(q)));
}

/** A block's list of paths, checked: only plain relative paths, never the rules' files. */
export function blockPaths(blocks, id) {
  const block = id === undefined || !Object.hasOwn(blocks ?? {}, id) ? undefined : blocks[id];
  if (!block || !Array.isArray(block.paths)) return undefined;
  const paths = block.paths.filter(
    (p) =>
      typeof p === 'string' &&
      /^[A-Za-z0-9_@][\w@.-]*(\/[\w@.-]+)*\/?$/.test(p) &&
      !p.split('/').some((part) => part === '.' || part === '..') &&
      !protectedPath(p),
  );
  return paths.length > 0 ? paths : undefined;
}

/** Whether `file` may change on `branch`: a listed worker block's paths, else the game's. */
export function allowedOn(branch, file, root, blocks) {
  const id = workerId(branch);
  if (id === undefined) return allowed(file, root);
  const paths = blockPaths(blocks, id);
  const rel = inside(file, root);
  return (
    paths !== undefined &&
    rel !== undefined &&
    !isRulesFile(rel) &&
    !protectedPath(rel) &&
    listed(rel, paths)
  );
}

/**
 * The verdict on a branch's changed files (paths from the repository root): the files that may
 * not change there, and why. A content/ branch keeps to the game's folders; a worker/ branch to
 * its block's list. Any other name passes unless `collaborator` is set (the admin's own check
 * of a collaborator's branch before a merge), where it fails.
 */
export function checkBranch(branch, files, blocks, collaborator = false) {
  const name = String(branch);
  const lower = name.toLowerCase();
  const id = workerId(name);
  if (lower.startsWith('worker/') && id === undefined) {
    return {
      bad: files,
      why: `${name} is not a worker branch name (worker/<block id>, lower case)`,
    };
  }
  if (id !== undefined && blockPaths(blocks, id) === undefined) {
    return {
      bad: files,
      why: `worker/${id} is not a block in ${WORKER_BLOCKS_FILE} on ${ADMIN_BRANCH}`,
    };
  }
  if (id === undefined && !name.startsWith('content/')) {
    if (lower.startsWith('content/') || collaborator) {
      return { bad: files, why: `${name} is not a content/... or worker/<block> branch` };
    }
    return { bad: [], why: '' };
  }
  const bad = files.filter((f) => !allowedOn(name, f, '/repo', blocks));
  const why =
    id === undefined
      ? `the content creator edits only ${CONTENT_PATHS.join(', ')}, and never a rules file`
      : `worker/${id} may change only ${blockPaths(blocks, id).join(', ')}`;
  return { bad, why };
}

/**
 * The worker blocks: the admin's copy (origin's admin branch) when the checkout has that branch,
 * so a worker branch cannot widen its own list; the checkout's own file only where there is no
 * such branch (a checkout with no remote, as in the tests). Empty when there are none.
 */
export function loadWorkerBlocks(root) {
  const adminRef = `refs/remotes/origin/${ADMIN_BRANCH}`;
  const text = git(['rev-parse', '--verify', '-q', adminRef], root)
    ? git(['show', `${adminRef}:${WORKER_BLOCKS_FILE}`], root)
    : readText(join(root, WORKER_BLOCKS_FILE));
  try {
    const parsed = JSON.parse(text || '{}');
    return parsed && typeof parsed.blocks === 'object' && parsed.blocks ? parsed.blocks : {};
  } catch {
    return {};
  }
}

function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/**
 * The owner's Claude account, as one-way hashes of its id (accountHash); never the id itself.
 * Sessions on it, and the workers they start, are the admin.
 */
export const ADMIN_ACCOUNTS = ['af87d2596e0813a26dfe02dbd9b0b7aff7698cd07a018ba5abecf56452b6b78a'];

export const accountHash = (id) =>
  createHash('sha256').update(`kichicreator-admin:${id}`).digest('hex');

/** The file, in the git folder its worktrees share, that makes a checkout the admin's. */
export const ADMIN_MARK = 'mmorpg-admin-session';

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
 * Whether the session working in `cwd` is the content creator: always, unless it runs on the
 * owner's account, its checkout has the admin mark, or its environment sets MMORPG_ROLE=admin. MMORPG_ROLE=content makes it
 * the content creator even with the mark (CLAUDE_ROLE is read too, though the cloud settings
 * reserve CLAUDE_ names). Outside a git checkout there is nothing to guard.
 */
export function isContentSession(cwd, env = process.env, admins = ADMIN_ACCOUNTS) {
  const role = env.MMORPG_ROLE || env.CLAUDE_ROLE;
  if (role === 'content') return true;
  if (role === 'admin') return false;
  const account = env.CLAUDE_CODE_ACCOUNT_UUID;
  if (account && admins.includes(accountHash(account))) return false;
  const shared = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd);
  if (!shared) return false;
  return !existsSync(join(shared, ADMIN_MARK));
}

const RULE =
  'This session is the content creator (CLAUDE.md, "Roles"): it changes only ' +
  `${CONTENT_PATHS.join(', ')}, and pushes only to a content/... branch ` +
  '(git push -u origin HEAD:content/<topic>). As a worker, on the branch worker/<block> of a ' +
  `block in ${WORKER_BLOCKS_FILE}, it changes only that block's files and pushes only there ` +
  '(docs/worker.md). The owner and the admin session do the rest.';

/**
 * Why a command's `git push` is refused, or null. Each push names its remote and then its
 * refspecs; every destination must be a content/... branch or the worker's own worker/<id>
 * (`worker`, set only for a listed block). Deleting a branch, pushing every branch or tag, a
 * bare `git push` with no refspec, and any destination it cannot read are refused.
 */
export function pushRefusal(cmd, worker) {
  const allowedHere = worker
    ? `push only to worker/${worker} (or a content/... branch)`
    : 'push only to a content/... branch';
  // git, its own options (-C <dir>, -c <name=value>, --no-pager, --git-dir=...), then push.
  const pushes = [
    ...cmd.matchAll(/\bgit(?:\s+-[cC]\s+\S+|\s+--?[\w-]+(?:=\S+)?)*\s+push\b([^;&|\n]*)/g),
  ];
  for (const [, rest] of pushes) {
    const words = rest.trim().split(/\s+/).filter(Boolean);
    const refs = [];
    let remote;
    for (const word of words) {
      if (word.startsWith('-')) {
        if (
          /^(--all|--mirror|--tags|--delete|-d|--prune|--follow-tags)$/.test(word) ||
          /^--(delete|mirror|all)\b/.test(word)
        )
          return `Refused: ${allowedHere}; ${word} is not allowed.`;
        continue;
      }
      if (remote === undefined) remote = word;
      else refs.push(word);
    }
    if (refs.length === 0) return `Refused: ${allowedHere}; name the branch (HEAD:<branch>).`;
    for (const raw of refs) {
      const ref = raw.replace(/^\+/, '').replace(/^['"]|['"]$/g, '');
      if (ref.startsWith(':')) return `Refused: ${allowedHere}; deleting a branch is not allowed.`;
      const dest = (ref.includes(':') ? ref.slice(ref.indexOf(':') + 1) : ref).replace(
        /^refs\/heads\//,
        '',
      );
      const ok =
        /^content\/[\w.-]+(\/[\w.-]+)*$/.test(dest) ||
        (worker !== undefined && dest === `worker/${worker}`);
      if (!ok) return `Refused: ${allowedHere}; ${dest} is not one.`;
    }
  }
  return null;
}

/**
 * Why a tool call is refused for the content creator or a worker, or null when it may go
 * ahead. `ctx` gives the checkout's branch and the worker blocks (read from `root` when left
 * out).
 */
export function refusal(tool, args, root, ctx) {
  const branch = ctx?.branch ?? git(['rev-parse', '--abbrev-ref', 'HEAD'], root);
  const id = workerId(branch);
  const blocks = ctx?.blocks ?? (id === undefined ? {} : loadWorkerBlocks(root));
  const known = id !== undefined && blockPaths(blocks, id) !== undefined;
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
    const file = args.file_path ?? args.notebook_path ?? '';
    if (file && id !== undefined && !known)
      return `Refused: worker/${id} is not a block in ${WORKER_BLOCKS_FILE}.`;
    if (file && !allowedOn(branch, file, root, blocks))
      return id === undefined
        ? `Refused: ${file} is not a game file.`
        : `Refused: ${file} is not one of the files of block ${id}.`;
  }
  if (tool === 'Bash') {
    const why = pushRefusal(String(args.command ?? ''), known ? id : undefined);
    if (why) return why;
  }
  if (tool.startsWith('mcp__github__')) {
    const name = tool.slice('mcp__github__'.length);
    if (['merge_pull_request', 'enable_pr_auto_merge', 'update_pull_request_branch'].includes(name))
      return 'Refused: the admin merges; the content creator does not.';
    if (['push_files', 'create_or_update_file', 'delete_file', 'create_branch'].includes(name)) {
      const target = String(args.branch ?? '');
      const targetId = workerId(target);
      const targetKnown = targetId !== undefined && blockPaths(blocks, targetId) !== undefined;
      if (!target.startsWith('content/') && !(targetKnown && targetId === id))
        return known
          ? `Refused: change only worker/${id} or a content/... branch.`
          : 'Refused: change only a content/... branch.';
      const paths = [
        ...(Array.isArray(args.files) ? args.files.map((f) => f?.path ?? '') : []),
        ...(args.path ? [args.path] : []),
      ];
      const bad = paths.find((p) => !allowedOn(target, String(p), '/repo', blocks));
      if (bad !== undefined)
        return targetId === undefined
          ? `Refused: ${bad} is not a game file.`
          : `Refused: ${bad} is not one of the files of block ${targetId}.`;
    }
  }
  return null;
}

function main() {
  let input = {};
  try {
    input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  } catch {
    return;
  }
  const cwd = input.cwd ?? process.cwd();
  if (!isContentSession(cwd)) return;
  // Paths are the checkout's, wherever in it the session stands.
  const root = git(['rev-parse', '--show-toplevel'], cwd) || cwd;
  const why = refusal(input.tool_name ?? '', input.tool_input ?? {}, root);
  if (why) {
    process.stderr.write(`${why}\n${RULE}\n`);
    process.exit(2);
  }
}

// Run as the hook; imported (by the checks and the tests), it only gives its exports. Code run
// with node -e or -p has no script of its own, so its first argument is never this file's run.
const evaluated = process.execArgv.some((a) => /^(-e|-p|--eval|--print)(=|$)/.test(a));
if (!evaluated && process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main();
