import { createHash } from 'node:crypto';
import type { TreeFile } from './gamefiles.js';

/** A save that GitHub, or the settings, did not allow; `message` is a sentence for the owner. */
export class GitHubError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

/** The body as text, or undefined when it is longer than the cap (the stream is cancelled). */
async function readCapped(res: Response, cap: number): Promise<string | undefined> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > cap) {
      await reader.cancel().catch(() => undefined);
      return undefined;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** The git hash of a file's bytes, as GitHub names a file by it. */
export function blobSha(data: Uint8Array): string {
  return createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');
}

export interface SaveTarget {
  /** The GitHub API's address, for example https://api.github.com. */
  api: string;
  /** owner/name. */
  repo: string;
  /** Always starts with `content/`. */
  branch: string;
  token: string;
  /** Where the game's files sit in the repository, for example game/opening. */
  root: string;
  fetch?: typeof fetch;
  /** Milliseconds one request may take; the default is a minute (a Test passes less). */
  timeoutMs?: number;
  /** Most bytes of an answer that are read (a Test passes a small one); default: all of it. */
  maxBytes?: number;
  /** How often a request waits out GitHub's rate limit and goes again (default 3; a Test passes 0). */
  retries?: number;
  /** Waits when GitHub asks to slow down; tests pass a quick one. */
  wait?: (ms: number) => Promise<void>;
}

export interface SaveFiles {
  files: TreeFile[];
  /** Files that are compared and written only with others (game.json, which has the time in it). */
  stamp: string[];
  message: string;
}

export type SaveOutcome =
  | { changed: false; branch: string; repo: string; created: false; head: string }
  | {
      changed: true;
      repo: string;
      branch: string;
      /** The branch did not exist and was made from the default branch. */
      created: boolean;
      commit: string;
      url: string;
      files: { added: number; changed: number; removed: number };
    };

const BRANCH = /^content\/[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const TOKEN = /^[A-Za-z0-9_\-.=+/]{8,255}$/;
/** How often a save starts again when the branch moved while it was being made. */
const ATTEMPTS = 4;
const REQUEST_MS = 60_000;
/** How often one request waits out GitHub's rate limit before giving up. */
const RATE_RETRIES = 3;
/** Text files go into the tree inline, this many to a request (or this many bytes). */
const BATCH_FILES = 400;
const BATCH_BYTES = 4 * 1_048_576;

/** The branch name, or why it is refused. Only `content/...` branches, so the guard and the review apply. */
export function checkBranch(input: string): string {
  const branch = input.trim().replace(/^refs\/heads\//, '');
  if (!branch.startsWith('content/')) {
    throw new GitHubError(
      'bad_branch',
      'The branch must start with content/ (for example content/game-edits), so the admin can review it before it joins the game.',
    );
  }
  if (!BRANCH.test(branch) || branch.includes('..') || /\.lock(\/|$)/.test(branch)) {
    throw new GitHubError(
      'bad_branch',
      'The branch name may use letters, digits, dots, dashes and underscores, and slashes between parts.',
    );
  }
  return branch;
}

export function checkRepo(input: string): string {
  const repo = input
    .trim()
    .replace(/^https:\/\/github\.com\//, '')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '');
  if (!REPO.test(repo)) {
    throw new GitHubError(
      'bad_repo',
      'The repository must look like owner/name, for example maplelite/my-game.',
    );
  }
  return repo;
}

export function checkToken(input: string | undefined): string {
  const token = (input ?? '').trim();
  if (!token) {
    throw new GitHubError(
      'no_token',
      'There is no Save token yet. Make one on GitHub and enter it in Settings, Editor, Save to GitHub, Token.',
    );
  }
  if (!TOKEN.test(token)) {
    throw new GitHubError(
      'bad_token',
      'The Save token does not look like a GitHub token. Enter it again in Settings, with nothing else.',
    );
  }
  return token;
}

/** The API address: https, or http only for this computer (tests and local fakes). */
export function checkApi(input: string): string {
  const text = input.trim().replace(/\/+$/, '');
  let url: URL | undefined;
  try {
    url = new URL(text);
  } catch {
    // Below.
  }
  const local = url && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (!url || !(url.protocol === 'https:' || (url.protocol === 'http:' && local))) {
    throw new GitHubError('bad_api', 'The GitHub API address must start with https://');
  }
  return text;
}

interface Reply {
  status: number;
  json: Record<string, unknown>;
  /** Milliseconds GitHub asked us to wait before asking again (rate limited). */
  wait?: number;
}

class Api {
  constructor(private readonly t: SaveTarget) {}

  /** Never lets the token into a message, whatever GitHub or the network says. */
  private clean(text: string): string {
    return text.split(this.t.token).join('[token]');
  }

  async call(method: string, path: string, body?: unknown): Promise<Reply> {
    // GitHub limits how many files a token may create in a minute; it says how long to wait.
    for (let slowed = 0; ; slowed++) {
      const r = await this.once(method, path, body);
      if (r.wait === undefined || slowed >= (this.t.retries ?? RATE_RETRIES)) return r;
      await (this.t.wait ?? ((ms: number) => new Promise((ok) => setTimeout(ok, ms))))(r.wait);
    }
  }

  private async once(method: string, path: string, body?: unknown): Promise<Reply> {
    const doFetch = this.t.fetch ?? fetch;
    let res: Response;
    try {
      res = await doFetch(`${this.t.api}${path}`, {
        method,
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${this.t.token}`,
          'x-github-api-version': '2022-11-28',
          'user-agent': 'KichiCreator-game-save',
          ...(body !== undefined && { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.t.timeoutMs ?? REQUEST_MS),
      });
    } catch (err) {
      throw new GitHubError(
        'unreachable',
        this.clean(
          `Could not reach GitHub (${(err as Error).message}). Check the internet connection and try again.`,
        ),
      );
    }
    let json: Record<string, unknown> = {};
    try {
      const parsed: unknown =
        this.t.maxBytes === undefined
          ? await res.json()
          : JSON.parse((await readCapped(res, this.t.maxBytes)) ?? '');
      if (parsed && typeof parsed === 'object') json = parsed as Record<string, unknown>;
    } catch {
      // Not JSON.
    }
    const reply: Reply = { status: res.status, json };
    if (
      (res.status === 429 || res.status === 403) &&
      (res.status === 429 || /rate limit|secondary|abuse/i.test(String(json.message ?? '')))
    ) {
      const after = Number(res.headers.get('retry-after'));
      reply.wait =
        Math.min(Math.max(Number.isFinite(after) && after > 0 ? after : 60, 1), 90) * 1000;
    }
    return reply;
  }

  /** Fails with a sentence for the statuses that mean the same whatever was asked. */
  guard(r: Reply, doing: string): Reply {
    if (r.status < 400) return r;
    const note =
      typeof r.json.message === 'string' ? ` GitHub says: ${this.clean(r.json.message)}` : '';
    if (r.status === 401) {
      throw new GitHubError(
        'bad_token',
        'GitHub did not accept the Save token. It may be wrong, expired or revoked. Make a new one and enter it in Settings.',
        401,
      );
    }
    if (r.status === 403 || r.status === 429) {
      const limited = /rate limit|abuse|secondary/i.test(String(r.json.message ?? ''));
      throw new GitHubError(
        limited ? 'rate_limited' : 'forbidden',
        limited
          ? 'GitHub is limiting requests right now. Wait a minute and save again.'
          : `GitHub refused to ${doing}. The Save token needs Contents: read and write on this repository.${note}`,
        r.status,
      );
    }
    throw new GitHubError(
      'github_error',
      `GitHub could not ${doing} (${r.status}).${note}`,
      r.status,
    );
  }
}

const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};

interface Remote {
  /** The sha of the branch's head commit and of its tree. */
  head: string;
  tree: string;
  created: boolean;
  /** Files under the game's folder, by path inside it. */
  files: Map<string, string>;
}

/**
 * Saves files into a folder of a branch as one commit through GitHub's API (no git needed):
 * reads the branch, compares the files by their git hash, writes only what changed and what
 * went, and moves the branch on with a plain (never forced) update. A branch that does not
 * exist is made from the default branch; one that someone else moved meanwhile gets the
 * commit on top of what it holds now. Nothing is written until the repository, the branch
 * and the token's right to write are all checked.
 */
export async function saveToGitHub(t: SaveTarget, save: SaveFiles): Promise<SaveOutcome> {
  const api = new Api(t);
  const repoPath = `/repos/${t.repo}`;
  const stamps = new Set(save.stamp);

  // The repository, and the token's right to write to it.
  const found = await api.call('GET', repoPath);
  if (found.status === 404) {
    throw new GitHubError(
      'no_repo',
      `GitHub does not know the repository ${t.repo}, or the Save token was not made for it. Check the name in Settings, and that the token has access to this repository.`,
      404,
    );
  }
  const repo = api.guard(found, 'read the repository').json;
  const permissions = obj(repo.permissions);
  if (permissions.push === false) {
    throw new GitHubError(
      'read_only',
      'The Save token can only read this repository. Make a token with Contents: read and write on it.',
    );
  }
  const defaultBranch = str(repo.default_branch);

  for (let attempt = 1; ; attempt++) {
    const remote = await readRemote(api, repoPath, t, defaultBranch);
    const local = new Map(save.files.map((f) => [f.path, f]));
    const writes: TreeFile[] = [];
    const counts = { added: 0, changed: 0, removed: 0 };
    for (const f of save.files) {
      if (stamps.has(f.path)) continue;
      const there = remote.files.get(f.path);
      if (there === undefined) counts.added++;
      else if (there !== blobSha(f.data)) counts.changed++;
      else continue;
      writes.push(f);
    }
    const removes = [...remote.files.keys()].filter((p) => !local.has(p) && !stamps.has(p));
    counts.removed = removes.length;
    if (writes.length === 0 && removes.length === 0) {
      return { changed: false, repo: t.repo, branch: t.branch, created: false, head: remote.head };
    }
    for (const f of save.files) {
      if (stamps.has(f.path) && remote.files.get(f.path) !== blobSha(f.data)) writes.push(f);
    }

    // Text files (all the JSON) go into the tree as they are, many to a request: one request
    // per file would be thousands of calls, and GitHub limits how fast files are created.
    // Pictures and sounds need a blob each.
    type Entry = { path: string; mode: string; type: string } & (
      { sha: string | null } | { content: string }
    );
    const entries: Entry[] = [];
    const binary: TreeFile[] = [];
    for (const f of writes) {
      if (f.path.endsWith('.json')) {
        entries.push({
          path: `${t.root}/${f.path}`,
          mode: '100644',
          type: 'blob',
          content: f.data.toString('utf8'),
        });
      } else binary.push(f);
    }
    for (let i = 0; i < binary.length; i += 4) {
      const made = await Promise.all(
        binary.slice(i, i + 4).map(async (f) => {
          const r = api.guard(
            await api.call('POST', `${repoPath}/git/blobs`, {
              content: f.data.toString('base64'),
              encoding: 'base64',
            }),
            'store a file',
          );
          return {
            path: `${t.root}/${f.path}`,
            mode: '100644',
            type: 'blob',
            sha: str(r.json.sha),
          };
        }),
      );
      entries.push(...made);
    }
    for (const p of removes) {
      entries.push({ path: `${t.root}/${p}`, mode: '100644', type: 'blob', sha: null });
    }
    // Each request builds on the tree the last one made; the commit takes the last tree.
    let tree = remote.tree;
    for (let at = 0; at < entries.length;) {
      let bytes = 0;
      const batch: Entry[] = [];
      while (at < entries.length && batch.length < BATCH_FILES && bytes < BATCH_BYTES) {
        const e = entries[at++]!;
        batch.push(e);
        if ('content' in e) bytes += e.content.length;
      }
      tree = str(
        api.guard(
          await api.call('POST', `${repoPath}/git/trees`, { base_tree: tree, tree: batch }),
          'build the commit',
        ).json.sha,
      );
    }
    const commit = api.guard(
      await api.call('POST', `${repoPath}/git/commits`, {
        message: save.message,
        tree,
        parents: [remote.head],
      }),
      'make the commit',
    ).json;
    const sha = str(commit.sha);

    // A plain update: GitHub refuses it (422) when the branch moved, and we start again.
    const moved = remote.created
      ? await api.call('POST', `${repoPath}/git/refs`, { ref: `refs/heads/${t.branch}`, sha })
      : await api.call('PATCH', `${repoPath}/git/refs/heads/${encodePath(t.branch)}`, {
          sha,
          force: false,
        });
    if (moved.status === 422 || moved.status === 409) {
      if (attempt < ATTEMPTS) continue;
      throw new GitHubError(
        'branch_busy',
        'The branch kept changing while the save was made. Wait a moment and save again.',
        moved.status,
      );
    }
    api.guard(moved, 'move the branch to the new commit');
    return {
      changed: true,
      repo: t.repo,
      branch: t.branch,
      created: remote.created,
      commit: sha,
      url: str(commit.html_url) || `https://github.com/${t.repo}/commit/${sha}`,
      files: counts,
    };
  }
}

/** The branch as it is now (made from the default branch when it does not exist). */
async function readRemote(
  api: Api,
  repoPath: string,
  t: SaveTarget,
  defaultBranch: string,
): Promise<Remote> {
  let created = false;
  let ref = await api.call('GET', `${repoPath}/git/ref/heads/${encodePath(t.branch)}`);
  if (ref.status === 409) {
    throw new GitHubError(
      'empty_repo',
      'The repository has no commits yet. Add a first file (for example a README) on GitHub, then save again.',
      409,
    );
  }
  if (ref.status === 404) {
    created = true;
    if (!defaultBranch) {
      throw new GitHubError('no_default', 'GitHub did not say which branch is the default one.');
    }
    ref = await api.call('GET', `${repoPath}/git/ref/heads/${encodePath(defaultBranch)}`);
    if (ref.status === 404 || ref.status === 409) {
      throw new GitHubError(
        'empty_repo',
        'The repository has no commits yet. Add a first file (for example a README) on GitHub, then save again.',
        ref.status,
      );
    }
  }
  api.guard(ref, 'find the branch');
  const head = str(obj(ref.json.object).sha);
  const commit = api.guard(
    await api.call('GET', `${repoPath}/git/commits/${head}`),
    'read the branch',
  ).json;
  const rootTree = str(obj(commit.tree).sha);
  // Down to the game's folder one step at a time, then everything inside it.
  let at = rootTree;
  const files = new Map<string, string>();
  const parts = t.root.split('/');
  for (const [i, name] of parts.entries()) {
    const level = api.guard(
      await api.call('GET', `${repoPath}/git/trees/${at}`),
      'read the files',
    ).json;
    const next = (Array.isArray(level.tree) ? level.tree : [])
      .map(obj)
      .find((e) => e.path === name && e.type === 'tree');
    if (!next) return { head, tree: rootTree, created, files };
    at = str(next.sha);
    if (i === parts.length - 1) {
      const all = api.guard(
        await api.call('GET', `${repoPath}/git/trees/${at}?recursive=1`),
        'read the files',
      ).json;
      if (all.truncated === true) {
        throw new GitHubError(
          'too_big',
          'The saved game has too many files for GitHub to list in one go. Ask the admin to take it from here.',
        );
      }
      for (const e of Array.isArray(all.tree) ? all.tree.map(obj) : []) {
        if (e.type === 'blob') files.set(str(e.path), str(e.sha));
      }
    }
  }
  return { head, tree: rootTree, created, files };
}

/**
 * The Test of the Save token (H2c): the same calls a save starts with, writing nothing. It
 * says whether GitHub knows the token, whether the token can see the repository, whether it
 * may write to it, and whether the branch exists (a save makes it from the default branch
 * when it does not). The token only goes to `t.api`, the address Settings binds it to.
 */
export async function testGitHubToken(t: SaveTarget): Promise<{ ok: boolean; message: string }> {
  let repoName: string, branchName: string, target: SaveTarget;
  try {
    if (t.repo.trim() === '') {
      return { ok: false, message: 'Set the repository first (Settings, Editor, Save to GitHub).' };
    }
    // The same cleaned-up values a Save uses.
    target = {
      ...t,
      token: checkToken(t.token),
      repo: (repoName = checkRepo(t.repo)),
      branch: (branchName = checkBranch(t.branch)),
      api: checkApi(t.api),
    };
  } catch (err) {
    if (err instanceof GitHubError) return { ok: false, message: err.message };
    throw err;
  }
  // The panel gives the game 20 s for a Test: three requests of 6 s at most, and no waiting
  // out GitHub's limits (which would keep the token going out after the panel gave up).
  const api = new Api({
    ...target,
    timeoutMs: t.timeoutMs ?? 6_000,
    retries: 0,
    maxBytes: 64 * 1024,
  });
  const repoPath = `/repos/${repoName}`;
  const limited = {
    ok: false,
    message: 'GitHub is limiting requests right now. Wait a minute and test again.',
  };
  try {
    const found = await api.call('GET', repoPath);
    if (found.wait !== undefined) return limited;
    if (found.status === 401) {
      return {
        ok: false,
        message:
          'GitHub refused this token: it is wrong, has expired or was removed. Make a new one and paste it here.',
      };
    }
    if (found.status === 404) {
      return {
        ok: false,
        message: `GitHub cannot see ${repoName} with this token: the name is wrong, or the token was not given access to that repository. Choose that repository when you make the token.`,
      };
    }
    const repo = api.guard(found, 'read the repository').json;
    const readOnly = `The token can only read ${repoName}. Make a token with Contents: Read and write on it.`;
    if (obj(repo.permissions).push === false) return { ok: false, message: readOnly };
    // permissions.push can show the person's role, not what a fine-grained token may do, so
    // prove it with a harmless write: a one-byte blob nothing refers to (GitHub removes it).
    const probe = await api.call('POST', `${repoPath}/git/blobs`, {
      content: '\n',
      encoding: 'utf-8',
    });
    // 409 is an empty repository: nothing to prove against yet; the first save finds out.
    if (probe.wait !== undefined) return limited;
    if (probe.status === 403) return { ok: false, message: readOnly };
    if (probe.status !== 409) api.guard(probe, 'write to the repository');
    const branch = await api.call('GET', `${repoPath}/branches/${encodePath(branchName)}`);
    if (branch.wait !== undefined) return limited;
    if (branch.status === 200) {
      return {
        ok: true,
        message: `Works: the token can write to ${repoName}, and the branch ${branchName} is there.`,
      };
    }
    if (branch.status === 404) {
      return {
        ok: true,
        message: `Works: the token can write to ${repoName}. The branch ${branchName} does not exist yet; the first save makes it.`,
      };
    }
    api.guard(branch, 'read the branch');
    return { ok: true, message: `Works: the token can write to ${repoName}.` };
  } catch (err) {
    if (err instanceof GitHubError) return { ok: false, message: err.message };
    throw err;
  }
}
