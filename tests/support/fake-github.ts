import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A stand-in for GitHub's git data API, for the Save to GitHub tests (never the real
 * GitHub): repositories with branches, commits, trees and files, tokens that may read or
 * write, and the rules that matter to a save: a branch moves only forward unless forced, a
 * token without write access cannot store files, and an unknown or hidden repository is a
 * 404. It records every request (without the token) and can move a branch while a save
 * is being made.
 */

type Entry = { name: string; type: 'blob' | 'tree'; sha: string };
interface Commit {
  sha: string;
  tree: string;
  parents: string[];
  message: string;
}
interface Repo {
  defaultBranch: string;
  blobs: Map<string, Buffer>;
  trees: Map<string, Entry[]>;
  commits: Map<string, Commit>;
  branches: Map<string, string>;
}

const sha1 = (...parts: (string | Buffer)[]) => {
  const h = createHash('sha1');
  for (const p of parts) h.update(p);
  return h.digest('hex');
};
export const gitBlobSha = (data: Buffer) => sha1(`blob ${data.length}\0`, data);

export interface FakeRequest {
  method: string;
  path: string;
}

export class FakeGitHub {
  private server!: Server;
  url = '';
  private readonly repos = new Map<string, Repo>();
  private readonly tokens = new Map<string, Map<string, 'read' | 'write'>>();
  readonly requests: FakeRequest[] = [];
  /** Every Authorization header seen, so a test can check what reached GitHub. */
  readonly auth: string[] = [];
  /** Runs once, just before the next branch update: another person pushes meanwhile. */
  beforeRefUpdate: (() => void) | undefined;
  /** True: the hook above runs before every branch update, not once. */
  repeatRefUpdate = false;
  /** True: the recursive tree listing says it was cut short. */
  truncateTrees = false;
  /** True: creating blobs and trees is answered 403 (the token cannot write). */
  forbidWrites = false;
  /** The next this many requests are cut off without an answer (GitHub unreachable). */
  dropNext = 0;
  /** Updates asked with force: true (a save must never ask for one). */
  forced = 0;
  /** Tree and blob requests that make files, for checking how many calls a save takes. */
  treeRequests = 0;
  blobRequests = 0;
  /** The next this many content-making requests are answered 429 (GitHub's rate limit). */
  limitNext = 0;
  private serial = 0;

  async start(): Promise<this> {
    this.server = createServer((req, res) => {
      void this.handle(req, res).catch((e: Error) => {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: e.message }));
      });
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  stop(): Promise<void> {
    this.server.closeAllConnections();
    return new Promise((r) => this.server.close(() => r()));
  }

  /** A repository with one commit holding the given files on its default branch. */
  addRepo(
    name: string,
    files: Record<string, string> = { 'README.md': '# hello\n' },
    empty = false,
  ) {
    const repo: Repo = {
      defaultBranch: 'main',
      blobs: new Map(),
      trees: new Map(),
      commits: new Map(),
      branches: new Map(),
    };
    this.repos.set(name, repo);
    if (!empty) this.push(name, 'main', files, 'first commit');
  }

  /** A token and what it may do, by repository: 'write' (Contents: read and write) or 'read'. */
  addToken(token: string, access: Record<string, 'read' | 'write'>) {
    this.tokens.set(token, new Map(Object.entries(access)));
  }

  /** Someone commits files to a branch (made from the default branch if new). */
  push(name: string, branch: string, files: Record<string, string>, message: string): string {
    const repo = this.repo(name);
    const parent = repo.branches.get(branch) ?? repo.branches.get(repo.defaultBranch);
    const base = parent ? this.flatten(repo, repo.commits.get(parent)!.tree) : new Map();
    for (const [p, text] of Object.entries(files)) {
      const data = Buffer.from(text);
      repo.blobs.set(gitBlobSha(data), data);
      base.set(p, gitBlobSha(data));
    }
    const commit = this.commit(repo, this.build(repo, base), parent ? [parent] : [], message);
    repo.branches.set(branch, commit);
    return commit;
  }

  /** The files of a branch, by path. */
  files(name: string, branch: string): Map<string, Buffer> {
    const repo = this.repo(name);
    const head = repo.branches.get(branch);
    if (!head) return new Map();
    return new Map(
      [...this.flatten(repo, repo.commits.get(head)!.tree)].map(([p, sha]) => [
        p,
        repo.blobs.get(sha)!,
      ]),
    );
  }

  /** The commits of a branch, newest first. */
  log(name: string, branch: string): Commit[] {
    const repo = this.repo(name);
    const out: Commit[] = [];
    for (let at = repo.branches.get(branch); at;) {
      const c = repo.commits.get(at)!;
      out.push(c);
      at = c.parents[0];
    }
    return out;
  }

  branches(name: string): string[] {
    return [...this.repo(name).branches.keys()].sort();
  }

  private repo(name: string): Repo {
    const r = this.repos.get(name);
    if (!r) throw new Error(`no repo ${name}`);
    return r;
  }

  private flatten(repo: Repo, tree: string, prefix = '', out = new Map<string, string>()) {
    for (const e of repo.trees.get(tree) ?? []) {
      if (e.type === 'tree') this.flatten(repo, e.sha, `${prefix}${e.name}/`, out);
      else out.set(`${prefix}${e.name}`, e.sha);
    }
    return out;
  }

  /** Nested trees from a map of full paths to blob shas. */
  private build(repo: Repo, files: Map<string, string>): string {
    const level = (paths: [string[], string][]): string => {
      const direct: Entry[] = [];
      const dirs = new Map<string, [string[], string][]>();
      for (const [parts, sha] of paths) {
        if (parts.length === 1) direct.push({ name: parts[0]!, type: 'blob', sha });
        else {
          const list = dirs.get(parts[0]!) ?? [];
          list.push([parts.slice(1), sha]);
          dirs.set(parts[0]!, list);
        }
      }
      for (const [name, list] of dirs) direct.push({ name, type: 'tree', sha: level(list) });
      direct.sort((a, b) => (a.name < b.name ? -1 : 1));
      const sha = sha1(`tree ${JSON.stringify(direct)}`);
      repo.trees.set(sha, direct);
      return sha;
    };
    return level([...files].map(([p, s]) => [p.split('/'), s]));
  }

  private commit(repo: Repo, tree: string, parents: string[], message: string): string {
    const sha = sha1(`commit ${JSON.stringify({ tree, parents, message })}${this.serial++}`);
    repo.commits.set(sha, { sha, tree, parents, message });
    return sha;
  }

  private ancestors(repo: Repo, from: string): Set<string> {
    const seen = new Set<string>();
    for (const todo = [from]; todo.length;) {
      const at = todo.pop()!;
      if (seen.has(at)) continue;
      seen.add(at);
      todo.push(...(repo.commits.get(at)?.parents ?? []));
    }
    return seen;
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://x');
    const method = req.method ?? 'GET';
    const path = url.pathname;
    this.requests.push({ method, path: path + url.search });
    this.auth.push(String(req.headers.authorization ?? ''));
    if (this.dropNext > 0) {
      this.dropNext--;
      req.socket.destroy();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length
      ? (JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>)
      : {};
    const send = (status: number, json: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(json));
    };
    const token = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''))?.[1] ?? '';
    const grants = this.tokens.get(token);
    if (!grants) return send(401, { message: 'Bad credentials' });
    const m = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(path);
    if (!m) return send(404, { message: 'Not Found' });
    const name = m[1]!;
    const rest = m[2] ?? '';
    const repo = this.repos.get(name);
    const level = grants.get(name);
    if (!repo || !level) return send(404, { message: 'Not Found' });
    const write = level === 'write';
    const denied = () => send(403, { message: 'Resource not accessible by personal access token' });

    if (method === 'GET' && rest === '') {
      return send(200, {
        full_name: name,
        default_branch: repo.defaultBranch,
        permissions: { admin: false, push: write, pull: true },
      });
    }
    let g = /^\/git\/ref\/heads\/(.+)$/.exec(rest);
    if (method === 'GET' && g) {
      if (repo.branches.size === 0) return send(409, { message: 'Git Repository is empty.' });
      const head = repo.branches.get(decodeURIComponent(g[1]!));
      if (!head) return send(404, { message: 'Not Found' });
      return send(200, { ref: `refs/heads/${g[1]}`, object: { type: 'commit', sha: head } });
    }
    g = /^\/git\/commits\/([0-9a-f]+)$/.exec(rest);
    if (method === 'GET' && g) {
      const c = repo.commits.get(g[1]!);
      if (!c) return send(404, { message: 'Not Found' });
      return send(200, { sha: c.sha, tree: { sha: c.tree }, message: c.message });
    }
    g = /^\/git\/trees\/([0-9a-f]+)$/.exec(rest);
    if (method === 'GET' && g) {
      const tree = repo.trees.get(g[1]!);
      if (!tree) return send(404, { message: 'Not Found' });
      if (url.searchParams.get('recursive')) {
        const flat = this.flatten(repo, g[1]!);
        return send(200, {
          sha: g[1],
          truncated: this.truncateTrees,
          tree: [...flat].map(([p, sha]) => ({ path: p, type: 'blob', mode: '100644', sha })),
        });
      }
      return send(200, {
        sha: g[1],
        truncated: false,
        tree: tree.map((e) => ({ path: e.name, type: e.type, mode: '100644', sha: e.sha })),
      });
    }
    if (
      method === 'POST' &&
      (rest === '/git/blobs' || rest === '/git/trees') &&
      this.limitNext > 0
    ) {
      this.limitNext--;
      res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '1' });
      res.end(JSON.stringify({ message: 'You have exceeded a secondary rate limit.' }));
      return;
    }
    if (
      method === 'POST' &&
      (rest === '/git/blobs' || rest === '/git/trees') &&
      this.forbidWrites
    ) {
      return denied();
    }
    if (method === 'POST' && rest === '/git/blobs') {
      if (!write) return denied();
      this.blobRequests++;
      const data = Buffer.from(
        String(body.content),
        body.encoding === 'base64' ? 'base64' : 'utf8',
      );
      const sha = gitBlobSha(data);
      repo.blobs.set(sha, data);
      return send(201, { sha });
    }
    if (method === 'POST' && rest === '/git/trees') {
      if (!write) return denied();
      const baseCommitTree = String(body.base_tree);
      if (!repo.trees.has(baseCommitTree)) return send(422, { message: 'base tree not found' });
      const files = this.flatten(repo, baseCommitTree);
      this.treeRequests++;
      for (const e of body.tree as { path: string; sha?: string | null; content?: string }[]) {
        if (e.sha === null) files.delete(e.path);
        else if (typeof e.content === 'string') {
          const data = Buffer.from(e.content, 'utf8');
          repo.blobs.set(gitBlobSha(data), data);
          files.set(e.path, gitBlobSha(data));
        } else if (!e.sha || !repo.blobs.has(e.sha)) {
          return send(422, { message: `blob ${String(e.sha)} not found` });
        } else files.set(e.path, e.sha);
      }
      return send(201, { sha: this.build(repo, files) });
    }
    if (method === 'POST' && rest === '/git/commits') {
      if (!write) return denied();
      const sha = this.commit(
        repo,
        String(body.tree),
        body.parents as string[],
        String(body.message),
      );
      return send(201, { sha, html_url: `https://github.com/${name}/commit/${sha}` });
    }
    if (method === 'POST' && rest === '/git/refs') {
      if (!write) return denied();
      const branch = String(body.ref).replace(/^refs\/heads\//, '');
      if (repo.branches.has(branch)) return send(422, { message: 'Reference already exists' });
      repo.branches.set(branch, String(body.sha));
      return send(201, { ref: body.ref });
    }
    g = /^\/git\/refs\/heads\/(.+)$/.exec(rest);
    if (method === 'PATCH' && g) {
      if (!write) return denied();
      const hook = this.beforeRefUpdate;
      if (!this.repeatRefUpdate) this.beforeRefUpdate = undefined;
      hook?.();
      const branch = decodeURIComponent(g[1]!);
      const current = repo.branches.get(branch);
      if (!current) return send(404, { message: 'Reference does not exist' });
      if (body.force === true) this.forced++;
      else if (!this.ancestors(repo, String(body.sha)).has(current)) {
        return send(422, { message: 'Update is not a fast forward' });
      }
      repo.branches.set(branch, String(body.sha));
      return send(200, { ref: `refs/heads/${branch}` });
    }
    return send(404, { message: 'Not Found' });
  }
}
