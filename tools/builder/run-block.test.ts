import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error: a plain JavaScript module with no types.
import { ADMIN_BRANCH, ADMIN_MARK, isContentSession } from '../content-guard.mjs';
import {
  Refusal,
  REVIEW_MODEL,
  exitCode,
  findingsOf,
  options,
  parseArgs,
  preflight,
  prompt,
  runBlock,
  split,
  // @ts-expect-error: a plain JavaScript module with no types.
} from './run-block.mjs';

/**
 * tools/builder/run-block.mjs, the owner's builder: everything is checked before the Agent SDK is
 * called, and the run goes out with the guard's settings, the content role and no push. The SDK's
 * query() is a stand-in here: no request reaches the API.
 */
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const BLOCKS = {
  blocks: {
    drop9: { title: 'Drop test', brief: 'docs/admin/worker/drop9.md', paths: ['modules/x/a.ts'] },
  },
};
const KEY = { ANTHROPIC_API_KEY: 'sk-test-not-a-key', PATH: process.env.PATH };

/** A checkout with the worker blocks committed, on `branch`; `admin` adds the admin mark. */
function checkout(branch = 'worker/drop9', admin = false): string {
  const dir = mkdtempSync(join(tmpdir(), 'builder-'));
  dirs.push(dir);
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] });
  git('init', '-q', '-b', ADMIN_BRANCH);
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  const file = join(dir, 'docs/admin/worker-blocks.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(BLOCKS));
  git('add', '.');
  git('commit', '-q', '-m', 'blocks');
  if (branch !== ADMIN_BRANCH) git('checkout', '-q', '-b', branch);
  if (admin) writeFileSync(join(dir, '.git', ADMIN_MARK), 'admin');
  return dir;
}

describe('the options', () => {
  it('defaults to the cheaper model, $15 and 250 turns', () => {
    expect(parseArgs(['--block', 'drop9'])).toMatchObject({
      block: 'drop9',
      model: 'claude-sonnet-5-5',
      budget: 15,
      turns: 250,
    });
  });
  it.each([
    [[], 'Name a block'],
    [['--block', 'Drop 9'], 'Name a block'],
    [['--block', 'drop9', '--model', 'gpt-4'], '--model must be one of'],
    [['--block', 'drop9', '--budget', '0'], '--budget must be'],
    [['--block', 'drop9', '--budget', '41'], '--budget must be'],
    [['--block', 'drop9', '--budget', 'lots'], '--budget must be'],
    [['--block', 'drop9', '--turns', '2.5'], '--turns must be'],
    [['--block', 'drop9', '--push'], 'Unknown option'],
    [['--block'], 'needs a value'],
  ])('refuses %j', (argv, why) => {
    expect(() => parseArgs(argv)).toThrow(why);
  });
});

describe('the checks before a cent is spent', () => {
  it("passes on the block's own branch with a key, and gives the block's files", () => {
    const r = preflight({ cwd: checkout(), env: KEY, block: 'drop9' });
    expect(r.paths).toEqual(['modules/x/a.ts']);
    expect(r.branch).toBe('worker/drop9');
  });
  it('refuses with no API key', () => {
    expect(() => preflight({ cwd: checkout(), env: {}, block: 'drop9' })).toThrow(
      /ANTHROPIC_API_KEY is not set/,
    );
  });
  it("refuses the admin's checkout", () => {
    expect(() =>
      preflight({ cwd: checkout('worker/drop9', true), env: KEY, block: 'drop9' }),
    ).toThrow(/admin mark/);
  });
  it('refuses a block the admin did not list', () => {
    const dir = checkout('worker/other');
    expect(() => preflight({ cwd: dir, env: KEY, block: 'other' })).toThrow(/is not in/);
  });
  it("refuses another branch than the block's", () => {
    expect(() => preflight({ cwd: checkout(ADMIN_BRANCH), env: KEY, block: 'drop9' })).toThrow(
      /must be on worker\/drop9/,
    );
  });
  it("reads the list from the admin's branch, so a worker branch cannot add itself", () => {
    const dir = checkout('worker/drop9');
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] });
    // origin's admin branch has no blocks; the worker branch lists drop9 itself.
    const emptyTree = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
    const empty = git('commit-tree', emptyTree, '-m', 'none').toString().trim();
    git('update-ref', `refs/remotes/origin/${ADMIN_BRANCH}`, empty);
    expect(() => preflight({ cwd: dir, env: KEY, block: 'drop9' })).toThrow(/is not in/);
  });
});

describe('what the run is sent', () => {
  const opts = options({
    cwd: '/w',
    env: { ...KEY, CLAUDE_CODE_ACCOUNT_UUID: 'owner-account' },
    model: 'claude-sonnet-5-5',
    budget: 15,
    turns: 250,
  });
  it("loads the project settings (the guard's hook) and runs as the content role", () => {
    expect(opts.settingSources).toEqual(['project']);
    expect(opts.env.MMORPG_ROLE).toBe('content');
    expect(opts.env.ANTHROPIC_API_KEY).toBe(KEY.ANTHROPIC_API_KEY);
    // Even started from an admin session, the guard holds it as the content creator or worker.
    const dir = checkout('worker/drop9', true);
    expect(isContentSession(dir, opts.env, [])).toBe(true);
  });
  it('caps spend and turns, and never pushes or browses', () => {
    expect(opts).toMatchObject({ model: 'claude-sonnet-5-5', maxBudgetUsd: 15, maxTurns: 250 });
    expect(opts.disallowedTools).toEqual(['Bash(git push *)', 'WebFetch', 'WebSearch']);
    expect(opts.systemPrompt).toMatchObject({ type: 'preset', preset: 'claude_code' });
  });
  it('the prompt names the brief and the task, and forbids git add -A and pushing', () => {
    const text = prompt({ block: 'drop9', entry: BLOCKS.blocks.drop9, task: 'steps 1 to 5' });
    expect(text).toContain('docs/admin/worker/drop9.md');
    expect(text).toContain('do steps 1 to 5, exactly as written');
    expect(text).toContain('never git add -A');
    expect(text).toContain('Do not push');
  });
});

describe('a run', () => {
  type Msg = Record<string, unknown>;
  function fake(messages: Msg[]) {
    const calls: { prompt: string; options: Record<string, unknown> }[] = [];
    const query = (input: { prompt: string; options: Record<string, unknown> }) => {
      calls.push(input);
      return (async function* () {
        yield* messages;
      })();
    };
    return { query, calls };
  }
  const args = parseArgs(['--block', 'drop9', '--task', 'steps 1 to 5', '--report', 'r.md']);

  it("finishes: exit 0, and the report gives the cost, the turns and the agent's own report", async () => {
    const { query, calls } = fake([
      { type: 'assistant', message: { content: [{ type: 'text', text: 'Reading the brief.' }] } },
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'Done: drop.test.ts added.',
        total_cost_usd: 6.214,
        num_turns: 88,
      },
    ]);
    const written: Record<string, string> = {};
    const code = await runBlock({
      query,
      cwd: checkout(),
      env: KEY,
      args,
      write: (f: string, t: string) => (written[f] = t),
      print: () => {},
    });
    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.options.cwd).toBeDefined();
    expect(written['r.md']).toContain('Cost: $6.21');
    expect(written['r.md']).toContain('Turns: 88');
    expect(written['r.md']).toContain('Done: drop.test.ts added.');
    expect(written['r.md']).toContain('- Reading the brief.');
  });

  it('out of budget: exit 3 and the reasons listed', async () => {
    const { query } = fake([
      {
        type: 'result',
        subtype: 'error_max_budget_usd',
        is_error: true,
        errors: ['Reached the budget'],
        total_cost_usd: 15.4,
        num_turns: 140,
      },
    ]);
    const written: Record<string, string> = {};
    const code = await runBlock({
      query,
      cwd: checkout(),
      env: KEY,
      args,
      write: (f: string, t: string) => (written[f] = t),
      print: () => {},
    });
    expect(code).toBe(3);
    expect(written['r.md']).toContain('Ended: error_max_budget_usd (error)');
    expect(written['r.md']).toContain('- Reached the budget');
  });

  it('an API error (a wrong key, no credit left) still gives a report and exit 1', async () => {
    const query = () =>
      (async function* () {
        yield { type: 'system', subtype: 'init' };
        throw new Error('Claude Code returned an error result: Invalid API key');
      })();
    const written: Record<string, string> = {};
    const code = await runBlock({
      query,
      cwd: checkout(),
      env: KEY,
      args,
      write: (f: string, t: string) => (written[f] = t),
      print: () => {},
    });
    expect(code).toBe(1);
    expect(written['r.md']).toContain(
      'The run stopped: Claude Code returned an error result: Invalid API key',
    );
  });

  it('a refused check never calls the SDK', async () => {
    const { query, calls } = fake([]);
    await expect(
      runBlock({ query, cwd: checkout(), env: {}, args, print: () => {} }),
    ).rejects.toBeInstanceOf(Refusal);
    expect(calls).toHaveLength(0);
  });

  it('maps each ending to its exit code', () => {
    expect(exitCode(undefined)).toBe(1);
    expect(exitCode({ subtype: 'success', is_error: true })).toBe(1);
    expect(exitCode({ subtype: 'error_max_turns', is_error: true })).toBe(4);
    expect(exitCode({ subtype: 'error_during_execution', is_error: true })).toBe(1);
  });
});

describe('the command line', () => {
  it('stops with a plain sentence and exit 2 when the key is missing, before loading the SDK', () => {
    const dir = checkout();
    let out = '';
    let status = 0;
    try {
      execFileSync(
        process.execPath,
        [join(import.meta.dirname, 'run-block.mjs'), '--block', 'drop9', '--sdk', dir],
        { cwd: dir, env: { PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'] },
      );
    } catch (e) {
      const err = e as { status: number; stderr: Buffer };
      status = err.status;
      out = err.stderr.toString();
    }
    // That folder has no SDK either: the key is checked first, so the message names the key.
    expect(status).toBe(2);
    expect(out).toContain('ANTHROPIC_API_KEY is not set');
    expect(readFileSync(join(dir, 'docs/admin/worker-blocks.json'), 'utf8')).toContain('drop9');
  });
});

describe('the workflow (.github/workflows/worker-builder.yml)', () => {
  const flow = readFileSync(
    join(import.meta.dirname, '../../.github/workflows/worker-builder.yml'),
    'utf8',
  );
  const pick = flow.slice(flow.indexOf('\n  pick:'), flow.indexOf('\n  build:'));
  const build = flow.slice(flow.indexOf('\n  build:'), flow.indexOf('\n  push:'));
  const push = flow.slice(flow.indexOf('\n  push:'), flow.indexOf('\n  next:'));
  const next = flow.slice(flow.indexOf('\n  next:'));
  it("only the repository owner, the daily timer or the builder's own chain (block next) starts it", () => {
    expect(pick).toContain('github.actor == github.repository_owner');
    expect(pick).toContain("github.event_name == 'schedule'");
    expect(pick).toContain("(github.actor == 'github-actions[bot]' && inputs.block == 'next')");
    expect(build).toContain('needs: pick');
    expect(build).toContain("if: needs.pick.outputs.block != ''");
  });
  it('the job that picks the block has no key and cannot write', () => {
    expect(pick).not.toContain('ANTHROPIC_API_KEY');
    expect(pick).not.toMatch(/contents: write|actions: write/);
    expect(pick).toContain('node tools/builder/pick-next.mjs');
  });
  it("one run at a time, and only a pushed block starts the next run, on the admin's branch", () => {
    // The chain is one at a time; a named block has its own group and runs beside it.
    expect(flow).toMatch(
      /concurrency:\n\s+group: worker-builder-\$\{\{ \(github.event_name == 'schedule' \|\| inputs.block == '' \|\| inputs.block == 'next'\) && 'chain' \|\| inputs.block \}\}\n\s+cancel-in-progress: false/,
    );
    expect(next).toContain("if: always() && needs.push.result == 'success'");
    expect(next).toContain(
      'gh workflow run worker-builder.yml --repo "$GITHUB_REPOSITORY" --ref "$ADMIN_BRANCH" -f block=next',
    );
    expect(next).not.toContain('ANTHROPIC_API_KEY');
    expect(next).toMatch(/permissions:\n\s+actions: write\n/);
    expect(next).not.toContain('contents: write');
  });
  it('the job with the key reads only and keeps no git credentials', () => {
    expect(build).toContain('ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}');
    expect(build).toMatch(/permissions:\n\s+contents: read/);
    expect(build).toContain('persist-credentials: false');
    expect(build).not.toContain('git push');
  });
  it('the job that pushes has no key, checks the files first and never forces', () => {
    expect(push).not.toContain('ANTHROPIC_API_KEY');
    const check = push.indexOf('node tools/check-branch.mjs');
    const pushAt = push.indexOf('git push origin');
    expect(check).toBeGreaterThan(-1);
    expect(pushAt).toBeGreaterThan(check);
    expect(push).toContain('--collaborator');
    expect(push).toContain('"refs/builder/worker:refs/heads/worker/$BLOCK"');
    expect(push).not.toMatch(/push[^\n]*(--force|\s-f\b|\+refs)/);
  });
});

describe('the builder reviews its own work (build, review on the stronger model, fixes)', () => {
  const ok = (text: string, cost: number) => ({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: text,
    total_cost_usd: cost,
    num_turns: 10,
  });
  /** A stand-in SDK whose build stage commits in the checkout, and whose later stages answer `later`. */
  function staged(cwd: string, later: Record<string, unknown>[]) {
    const calls: { prompt: string; options: Record<string, unknown> }[] = [];
    const query = (input: { prompt: string; options: Record<string, unknown> }) => {
      calls.push(input);
      const n = calls.length;
      return (async function* () {
        if (n === 1) {
          execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'built'], { cwd });
          yield ok('Built.', 4);
        } else yield later[n - 2]!;
      })();
    };
    return { query, calls };
  }
  const args = parseArgs(['--block', 'drop9', '--budget', '20', '--report', 'r.md']);

  it('splits the budget 55/25/20, and gives the whole budget to the build when the review is off', () => {
    expect(split(20)).toEqual({ build: 11, review: 5, fix: 4 });
    expect(split(20, false)).toEqual({ build: 20, review: 0, fix: 0 });
    expect(parseArgs(['--block', 'drop9', '--review', 'off']).review).toBe(false);
    expect(() => parseArgs(['--block', 'drop9', '--review', 'maybe'])).toThrow('on or off');
  });

  it('reads the findings after the last FINDINGS: line, and none when it says none', () => {
    const text =
      'Looked.\nFINDINGS:\n- [major] a.ts:3: wrong sum. Add b.\n- [minor] b.ts:1: typo. Fix.\nnot one';
    expect(findingsOf(text)).toEqual([
      '- [major] a.ts:3: wrong sum. Add b.',
      '- [minor] b.ts:1: typo. Fix.',
    ]);
    expect(findingsOf('All good.\nFINDINGS: none')).toEqual([]);
    expect(findingsOf('no section at all')).toEqual([]);
  });

  it('after a build with commits: a read-only review on the stronger model, then a fix of its findings', async () => {
    const cwd = checkout();
    const { query, calls } = staged(cwd, [
      ok('Checked.\nFINDINGS:\n- [blocker] modules/x/a.ts:2: drops the item. Keep it.', 3),
      ok('Fixed the blocker.', 2),
    ]);
    const written: Record<string, string> = {};
    const code = await runBlock({
      query,
      cwd,
      env: KEY,
      args,
      write: (f: string, t: string) => (written[f] = t),
      print: () => {},
    });
    expect(code).toBe(0);
    expect(calls).toHaveLength(3);
    expect(calls[0]!.options.maxBudgetUsd).toBe(11);
    expect(calls[1]!.options.model).toBe(REVIEW_MODEL);
    expect(calls[1]!.options.maxBudgetUsd).toBe(5);
    expect(calls[1]!.options.disallowedTools).toEqual(
      expect.arrayContaining(['Edit', 'Write', 'Bash(git commit *)']),
    );
    expect(calls[1]!.prompt).toContain('You change nothing');
    expect(calls[2]!.prompt).toContain('- [blocker] modules/x/a.ts:2: drops the item. Keep it.');
    expect(calls[2]!.options.maxBudgetUsd).toBe(4);
    expect(calls[2]!.options.disallowedTools).not.toContain('Edit');
    expect(written['r.md']).toContain('## Review (claude-opus-5-5)');
    expect(written['r.md']).toContain('## Fixes (claude-sonnet-5-5)');
    expect(written['r.md']).toContain('Total cost of the run: $9.00');
  });

  it('no findings: no fix stage; no commits or the review off: no review either', async () => {
    const cwd = checkout();
    const clean = staged(cwd, [ok('Checked.\nFINDINGS: none', 3)]);
    await runBlock({ query: clean.query, cwd, env: KEY, args, write: () => {}, print: () => {} });
    expect(clean.calls).toHaveLength(2);
    const off = staged(checkout(), []);
    await runBlock({
      query: off.query,
      cwd: checkout(),
      env: KEY,
      args: { ...args, review: false },
      write: () => {},
      print: () => {},
    });
    expect(off.calls).toHaveLength(1);
  });
});
