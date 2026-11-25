import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  accountHash,
  ADMIN_MARK,
  allowed,
  blockPaths,
  checkBranch,
  isContentSession,
  loadWorkerBlocks,
  pushRefusal,
  WORKER_BLOCKS_FILE,
  // @ts-expect-error: a plain JavaScript module with no types.
} from './content-guard.mjs';

const guard = resolve(import.meta.dirname, 'content-guard.mjs');
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'guard-'));
  dirs.push(dir);
  return dir;
};

/** A git checkout on the given branch, with one commit; the admin's when `admin`. */
function checkout(branch: string, admin = false, files: Record<string, string> = {}): string {
  const dir = temp();
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '-q', '-b', branch);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
    git('add', path);
  }
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x');
  if (admin) writeFileSync(join(dir, '.git', ADMIN_MARK), 'admin\n');
  return dir;
}

/** The worker blocks of these tests: one block, h4e, with a file, a folder and bad entries. */
const BLOCKS = {
  blocks: {
    h4e: {
      title: 'No local links',
      paths: [
        'packages/server-app/src/page.ts',
        'packages/server-app/test/',
        // Never allowed, whatever the list says: the rules, a way out, the root.
        'tools/content-guard.mjs',
        '.github/',
        '../outside/',
        '/etc/passwd',
        '',
      ],
    },
  },
};

/** Runs the hook as Claude Code does; its exit code (2 refuses). */
function hook(cwd: string, tool: string, input: object, env: Record<string, string> = {}) {
  return spawnSync('node', [guard], {
    input: JSON.stringify({ tool_name: tool, tool_input: input, cwd }),
    env: { ...process.env, MMORPG_ROLE: '', CLAUDE_ROLE: '', CLAUDE_CODE_ACCOUNT_UUID: '', ...env },
  }).status;
}

describe('content guard', () => {
  it('lets only the game folders through', () => {
    expect(allowed('modules/opening/src/parts/x.ts', '/r')).toBe(true);
    expect(allowed('docs/game/opening.md', '/r')).toBe(true);
    expect(allowed('modules/core-world/src/content.ts', '/r')).toBe(false);
    expect(allowed('../elsewhere/modules/opening/x.ts', '/r')).toBe(false);
  });

  it('holds any checkout without the admin mark to the game, on any branch', () => {
    for (const branch of ['claude/friend-work', 'main', 'content/port']) {
      const dir = checkout(branch);
      expect(isContentSession(dir, {})).toBe(true);
      expect(hook(dir, 'Edit', { file_path: join(dir, 'modules/core/src/x.ts') })).toBe(2);
      expect(hook(dir, 'Write', { file_path: join(dir, 'tools/content-guard.mjs') })).toBe(2);
      expect(hook(dir, 'Edit', { file_path: join(dir, 'modules/opening/src/x.ts') })).toBe(0);
      expect(hook(dir, 'Bash', { command: 'git push -u origin claude/friend-work' })).toBe(2);
      expect(hook(dir, 'Bash', { command: 'git push origin HEAD:claude/new-session' })).toBe(2);
      expect(hook(dir, 'Bash', { command: 'git push -u origin HEAD:content/port' })).toBe(0);
      expect(hook(dir, 'Bash', { command: 'pnpm vitest run modules/opening' })).toBe(0);
    }
  });

  it('passes the admin, and its worktrees, through everything', () => {
    const dir = checkout('claude/new-session', true);
    expect(isContentSession(dir, {})).toBe(false);
    expect(hook(dir, 'Edit', { file_path: join(dir, 'packages/editor/src/App.tsx') })).toBe(0);
    expect(hook(dir, 'Bash', { command: 'git push -u origin claude/new-session' })).toBe(0);
    const tree = join(temp(), 'wt');
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'wip/x', tree], { cwd: dir });
    expect(hook(tree, 'Write', { file_path: join(tree, 'modules/core/src/x.ts') })).toBe(0);
    // An environment can still make it the content creator.
    const env = { MMORPG_ROLE: 'content' };
    expect(hook(dir, 'Edit', { file_path: join(dir, 'modules/core/src/x.ts') }, env)).toBe(2);
  });

  it('holds the GitHub tools to content/ branches and game files, and never merges', () => {
    const dir = checkout('claude/friend-work');
    const push = (branch: string, path: string) =>
      hook(dir, 'mcp__github__push_files', { branch, files: [{ path, content: 'x' }] });
    expect(push('claude/new-session', 'modules/opening/src/x.ts')).toBe(2);
    expect(push('content/port', 'modules/core/src/x.ts')).toBe(2);
    expect(push('content/port', 'modules/opening/src/x.ts')).toBe(0);
    const file = { branch: 'content/port', path: 'packages/server/src/x.ts', content: 'x' };
    expect(hook(dir, 'mcp__github__create_or_update_file', file)).toBe(2);
    expect(hook(dir, 'mcp__github__merge_pull_request', { pullNumber: 1 })).toBe(2);
    expect(hook(dir, 'mcp__github__pull_request_read', { pullNumber: 1 })).toBe(0);
  });

  it("passes the owner's account with no mark, and holds any other account", () => {
    const dir = checkout('claude/worker');
    const owner = '11111111-2222-3333-4444-555555555555';
    const admins = [accountHash(owner)];
    expect(isContentSession(dir, { CLAUDE_CODE_ACCOUNT_UUID: owner }, admins)).toBe(false);
    const friend = { CLAUDE_CODE_ACCOUNT_UUID: '99999999-8888-7777-6666-555555555555' };
    expect(isContentSession(dir, friend, admins)).toBe(true);
    expect(isContentSession(dir, {}, admins)).toBe(true);
    // The hook itself knows only the real owner's hash: any other account is held.
    expect(hook(dir, 'Edit', { file_path: join(dir, 'modules/core/src/x.ts') }, friend)).toBe(2);
    // The hash never holds the id itself.
    expect(accountHash(owner)).not.toContain(owner);
  });

  it('guards nothing outside a git checkout', () => {
    const dir = temp();
    expect(isContentSession(dir, {})).toBe(false);
    expect(hook(dir, 'Write', { file_path: join(dir, 'notes.txt') })).toBe(0);
  });
});

describe('worker branches (worker/<block>)', () => {
  const blocksFile = { [WORKER_BLOCKS_FILE]: JSON.stringify(BLOCKS) };

  it('drops paths a block may never list', () => {
    expect(blockPaths(BLOCKS.blocks, 'h4e')).toEqual([
      'packages/server-app/src/page.ts',
      'packages/server-app/test/',
    ]);
    expect(blockPaths(BLOCKS.blocks, 'nope')).toBeUndefined();
    expect(blockPaths({ x: { paths: ['CLAUDE.md', 'docs/'] } }, 'x')).toBeUndefined();
  });

  it("lets a worker change only its block's files, and push only to its own branch", () => {
    const dir = checkout('worker/h4e', false, blocksFile);
    expect(isContentSession(dir, {})).toBe(true);
    const edit = (path: string) => hook(dir, 'Edit', { file_path: join(dir, path) });
    expect(edit('packages/server-app/src/page.ts')).toBe(0);
    expect(edit('packages/server-app/test/page.test.ts')).toBe(0);
    expect(edit('packages/server-app/src/panel.ts')).toBe(2);
    expect(edit('packages/server-app/src/page.ts.bak')).toBe(2);
    expect(edit('tools/content-guard.mjs')).toBe(2);
    expect(edit(WORKER_BLOCKS_FILE)).toBe(2);
    expect(edit('CLAUDE.md')).toBe(2);
    // On a worker branch the game's folders are not its own either.
    expect(edit('modules/opening/src/x.ts')).toBe(2);
    const push = (command: string) => hook(dir, 'Bash', { command });
    expect(push('git push -u origin HEAD:worker/h4e')).toBe(0);
    expect(push('git push -u origin HEAD:worker/other')).toBe(2);
    expect(push('git push -u origin HEAD:worker/H4E')).toBe(2);
    expect(push('git push origin worker/h4e worker/other')).toBe(2);
    expect(push('git push origin HEAD:claude/new-session-wqq51f')).toBe(2);
    expect(push('git push')).toBe(2);
  });

  it('holds a worker branch whose block is not listed to nothing', () => {
    const dir = checkout('worker/made-up', false, blocksFile);
    expect(hook(dir, 'Edit', { file_path: join(dir, 'packages/server-app/src/page.ts') })).toBe(2);
    expect(hook(dir, 'Edit', { file_path: join(dir, 'modules/opening/src/x.ts') })).toBe(2);
    expect(hook(dir, 'Bash', { command: 'git push origin HEAD:worker/made-up' })).toBe(2);
  });

  it("reads the blocks from the admin's branch, never from the worker's own copy", () => {
    // The admin's repository has h4e; the worker's clone widens its own copy.
    const admin = checkout('claude/new-session-wqq51f', true, blocksFile);
    const dir = temp();
    execFileSync('git', ['clone', '-q', admin, dir], { stdio: 'ignore' });
    execFileSync('git', ['checkout', '-q', '-b', 'worker/h4e'], { cwd: dir });
    const wider = { blocks: { h4e: { paths: ['modules/core/'] } } };
    writeFileSync(join(dir, WORKER_BLOCKS_FILE), JSON.stringify(wider));
    expect(loadWorkerBlocks(dir)).toEqual(BLOCKS.blocks);
    expect(hook(dir, 'Edit', { file_path: join(dir, 'modules/core/src/x.ts') })).toBe(2);
    expect(hook(dir, 'Edit', { file_path: join(dir, 'packages/server-app/src/page.ts') })).toBe(0);
  });

  it("holds the GitHub tools to the worker's own branch and files", () => {
    const dir = checkout('worker/h4e', false, blocksFile);
    const push = (branch: string, path: string) =>
      hook(dir, 'mcp__github__push_files', { branch, files: [{ path, content: 'x' }] });
    expect(push('worker/h4e', 'packages/server-app/src/page.ts')).toBe(0);
    expect(push('worker/h4e', 'modules/core/src/x.ts')).toBe(2);
    expect(push('worker/other', 'packages/server-app/src/page.ts')).toBe(2);
    expect(push('claude/new-session-wqq51f', 'packages/server-app/src/page.ts')).toBe(2);
    expect(hook(dir, 'mcp__github__merge_pull_request', { pullNumber: 1 })).toBe(2);
  });

  it('gives the GitHub check its verdict for content, worker and other branches', () => {
    const blocks = BLOCKS.blocks;
    expect(checkBranch('content/port', ['modules/opening/x.ts'], blocks).bad).toEqual([]);
    expect(checkBranch('content/port', ['modules/core/x.ts'], blocks).bad).toEqual([
      'modules/core/x.ts',
    ]);
    const files = ['packages/server-app/src/page.ts', 'packages/server-app/test/a.test.ts'];
    expect(checkBranch('worker/h4e', files, blocks).bad).toEqual([]);
    expect(checkBranch('worker/h4e', [...files, 'tools/content-guard.mjs'], blocks).bad).toEqual([
      'tools/content-guard.mjs',
    ]);
    expect(checkBranch('worker/nope', files, blocks).bad).toEqual(files);
    expect(checkBranch('worker/H4E', files, blocks).bad).toEqual(files);
    expect(checkBranch('claude/new-session-wqq51f', ['anything'], blocks).bad).toEqual([]);
  });

  it('passes the admin on a worker branch through everything', () => {
    const dir = checkout('worker/h4e', true, blocksFile);
    expect(hook(dir, 'Edit', { file_path: join(dir, 'modules/core/src/x.ts') })).toBe(0);
    expect(hook(dir, 'Bash', { command: 'git push origin HEAD:claude/new-session-wqq51f' })).toBe(
      0,
    );
  });

  it('never lets a list name the rules, the checks or the package files', () => {
    const odd = {
      x: {
        paths: [
          '.github/workflows/content-guard.yml',
          '.claude/settings.json',
          'packages/server-app/.claude/',
          'packages/server-app/CLAUDE.md',
          'tools/check-branch.mjs',
          'tools/',
          'package.json',
          'packages/server-app/src/',
        ],
      },
    };
    expect(blockPaths(odd, 'x')).toEqual(['packages/server-app/src/']);
    expect(blockPaths({ ...odd, constructor: undefined }, 'constructor')).toBeUndefined();
    expect(blockPaths({}, 'toString')).toBeUndefined();
  });

  it('refuses a rules file inside an allowed folder, on content and worker branches', () => {
    const content = checkout('content/port');
    expect(hook(content, 'Write', { file_path: join(content, 'modules/opening/CLAUDE.md') })).toBe(
      2,
    );
    expect(hook(content, 'Write', { file_path: join(content, 'game/.claude/settings.json') })).toBe(
      2,
    );
    const worker = checkout('worker/h4e', false, blocksFile);
    const file = join(worker, 'packages/server-app/test/CLAUDE.md');
    expect(hook(worker, 'Write', { file_path: file })).toBe(2);
    expect(checkBranch('content/port', ['modules/opening/CLAUDE.md'], {}).bad).toEqual([
      'modules/opening/CLAUDE.md',
    ]);
  });

  it("uses no local list when the admin's branch is there without one", () => {
    const admin = checkout('claude/new-session-wqq51f', true);
    const dir = temp();
    execFileSync('git', ['clone', '-q', admin, dir], { stdio: 'ignore' });
    execFileSync('git', ['checkout', '-q', '-b', 'worker/h4e'], { cwd: dir });
    mkdirSync(join(dir, 'docs/admin'), { recursive: true });
    writeFileSync(join(dir, WORKER_BLOCKS_FILE), JSON.stringify(BLOCKS));
    expect(loadWorkerBlocks(dir)).toEqual({});
    expect(hook(dir, 'Edit', { file_path: join(dir, 'packages/server-app/src/page.ts') })).toBe(2);
  });

  it('reads every destination of a push', () => {
    const refused = [
      'git push origin HEAD:worker/h4e HEAD:claude/new-session-wqq51f',
      'git push origin :claude/new-session-wqq51f worker/h4e',
      'git push origin :worker/h4e',
      'git push origin :content/port',
      'git push origin HEAD:worker/h4e/extra',
      'git push --all origin',
      'git push --mirror origin',
      'git push origin --delete worker/h4e',
      'git push',
      'git push origin',
      'git push -u origin HEAD:worker/h4e && git push origin HEAD:main',
      'git --no-pager push origin HEAD:main',
    ];
    for (const cmd of refused) expect(pushRefusal(cmd, 'h4e'), cmd).not.toBeNull();
    const allowedPushes = [
      'git push -u origin HEAD:worker/h4e',
      'git push origin +HEAD:refs/heads/worker/h4e',
      'git -C /repo push -u origin HEAD:content/port',
      'git commit -m "then push it"',
    ];
    for (const cmd of allowedPushes) expect(pushRefusal(cmd, 'h4e'), cmd).toBeNull();
    // Without a listed block, only content/ branches.
    expect(pushRefusal('git push -u origin HEAD:worker/h4e', undefined)).not.toBeNull();
  });

  it("measures paths from the checkout's top, wherever the session stands", () => {
    const dir = checkout('worker/h4e', false, blocksFile);
    const sub = join(dir, 'packages/server-app');
    mkdirSync(sub, { recursive: true });
    expect(hook(sub, 'Edit', { file_path: join(sub, 'src/page.ts') })).toBe(0);
    expect(hook(sub, 'Edit', { file_path: join(sub, 'docs/server-app.md') })).toBe(2);
  });

  it('does not run the hook when another script imports it under node -e', () => {
    const run = spawnSync(
      'node',
      [
        '--input-type=module',
        '-e',
        'await import(process.argv[1]); console.log("imported")',
        guard,
      ],
      {
        input: JSON.stringify({
          tool_name: 'Edit',
          tool_input: { file_path: '/x/modules/core/a.ts' },
          cwd: checkout('content/port'),
        }),
        encoding: 'utf8',
        env: { ...process.env, MMORPG_ROLE: 'content' },
      },
    );
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('imported');
  });
});
