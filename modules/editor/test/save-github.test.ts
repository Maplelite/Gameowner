import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { unzipSync } from 'fflate';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import type { ModuleDefinition } from '@mmorpg/sdk';
import { blobSha, buildTree, readTree, stable } from '../src/index.js';
import {
  ensureDatabase,
  resetDatabase,
  TEST_DATABASE_URL,
  withClient,
} from '../../../tests/support/db.js';
import { FakeGitHub } from '../../../tests/support/fake-github.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp, signUpWithTwoStep, TEST_PASSWORD } from '../../../tests/support/accounts.js';

/**
 * Save to GitHub (H4b), against a fake GitHub (never the real one): the files a save writes,
 * the one commit it makes, what it refuses, and that the token and private data stay home.
 */

const root = resolve(import.meta.dirname, '../../..');
const KEY = randomBytes(32).toString('base64');
const OWNER = 'owner@example.com';
const PLAYER = 'tess.player@example.com';
const TOKEN = 'github_pat_WRITE_0123456789abcdef';
const READ_TOKEN = 'github_pat_READONLY_0123456789abc';
const WRONG_TOKEN = 'github_pat_WRONG_0123456789abcdef';
const NO_ACCESS_TOKEN = 'github_pat_NOACCESS_0123456789ab';
const ROOT = 'game/opening';
// A JSON answer; the assertions check its shape.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

let modules: ModuleDefinition[];
let ts: TestServer;
let github: FakeGitHub;
let owner: Request;
let n = 0;

type Request = (
  method: string,
  path: string,
  body?: unknown,
  headers?: Record<string, string>,
) => Promise<{ status: number; body: Json; bytes: Buffer }>;

function requester(server: TestServer, cookie: string | null): Request {
  return async (method, path, body, headers = {}) => {
    const res = await fetch(server.server.url(path), {
      method,
      headers: {
        'sec-fetch-site': 'same-origin',
        ...(cookie && { cookie }),
        ...(body !== undefined && { 'content-type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const bytes = Buffer.from(await res.arrayBuffer());
    let json: Json = {};
    try {
      json = JSON.parse(bytes.toString('utf8')) as Json;
    } catch {
      // A file.
    }
    return { status: res.status, body: json, bytes };
  };
}

async function staff(email: string, role: string): Promise<Request> {
  const { cookie } = await signUpWithTwoStep(ts, email);
  expect((await ts.server.executeCommand('accounts.role', { email, role })).ok).toBe(true);
  return requester(ts, cookie);
}

/** A repository of its own for each test, with the write token, and the editor pointed at it. */
async function setup(options: { branch?: string; token?: string; empty?: boolean } = {}) {
  const repo = `owner/game-${++n}`;
  github.addRepo(repo, undefined, options.empty);
  github.addToken(TOKEN, { [repo]: 'write' });
  github.addToken(READ_TOKEN, { [repo]: 'read' });
  // WRONG_TOKEN is not a token GitHub knows; this one is, for other repositories only.
  github.addToken(NO_ACCESS_TOKEN, {});
  await ts.server.settings.set('editor', {
    github: { repo, branch: options.branch ?? 'content/game-edits', api: github.url },
  });
  expect(
    (
      await owner('PUT', '/api/editor/settings/editor/secrets/github.token', {
        value: options.token ?? TOKEN,
      })
    ).status,
  ).toBe(200);
  return repo;
}

const save = (message?: string) =>
  owner('POST', '/api/editor/github/save', message === undefined ? {} : { message });
const writes = () => github.requests.filter((r) => r.method !== 'GET');

beforeAll(async () => {
  await ensureDatabase(TEST_DATABASE_URL);
  await resetDatabase(TEST_DATABASE_URL);
  github = await new FakeGitHub().start();
  const sources = await discoverModules([resolve(root, 'modules')]);
  modules = await loadEnabledModules(sources, await readModulesFile(resolve(root, 'modules.json')));
  ts = testServer(modules, {
    serverRole: 'test',
    secretsKey: KEY,
    adminToken: 'x'.repeat(32),
    routeRateLimits: {
      'POST /api/editor/github/save': { perSecond: 1000, burst: 1000 },
      'POST /api/editor/github/zip': { perSecond: 1000, burst: 1000 },
    },
  });
  await ts.server.start();
  await ts.server.seed();
  expect((await ts.server.content.publish({ author: 'test' })).ok).toBe(true);
  owner = await staff(OWNER, 'admin');
}, 120_000);

afterAll(async () => {
  await ts?.server.stop();
  await github?.stop();
});

describe('Save to GitHub', () => {
  beforeEach(() => {
    github.requests.length = 0;
    github.auth.length = 0;
  });

  it('writes the game as readable files in one commit on a new content branch', async () => {
    const repo = await setup();
    const mainHead = github.log(repo, 'main')[0]!;
    const r = await save('Tidewick map done');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      changed: true,
      created: true,
      branch: 'content/game-edits',
      world: 'opening',
      message: 'Tidewick map done',
    });
    expect(r.body.url).toMatch(/\/commit\/[0-9a-f]{40}$/);
    // Made from the default branch, with exactly one commit on top, and main untouched.
    const log = github.log(repo, 'content/game-edits');
    expect(log.map((c) => c.message)).toEqual(['Tidewick map done', 'first commit']);
    expect(log[1]!.sha).toBe(mainHead.sha);
    expect(github.log(repo, 'main')).toHaveLength(1);

    const files = github.files(repo, 'content/game-edits');
    const paths = [...files.keys()].filter((p) => p.startsWith(`${ROOT}/`));
    expect(paths).toContain(`${ROOT}/game.json`);
    expect(paths).toContain(`${ROOT}/assets/manifest.json`);
    // One folder per content type with its _type.json, and one file per row.
    expect(paths).toContain(`${ROOT}/items.item/_type.json`);
    expect(paths).toContain(`${ROOT}/core-world.map/_type.json`);
    expect(files.has('README.md')).toBe(true);
    const info = JSON.parse(files.get(`${ROOT}/game.json`)!.toString()) as Json;
    expect(info).toMatchObject({ format: 1, world: 'opening', serverRole: 'test' });
    expect(info.engine).toEqual(expect.any(String));
    expect(info.madeAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    const type = JSON.parse(files.get(`${ROOT}/core-world.map/_type.json`)!.toString()) as Json;
    expect(type).toMatchObject({ type: 'core-world.map', module: 'core-world', key: 'id' });
    const rowFiles = paths.filter(
      (p) => p.startsWith(`${ROOT}/core-world.map/`) && !p.endsWith('_type.json'),
    );
    expect(rowFiles.length).toBeGreaterThan(0);
    // Each row sits in the file its key names, as stable two-space JSON with a final newline.
    for (const p of rowFiles) {
      const text = files.get(p)!.toString();
      const row = JSON.parse(text) as Json;
      expect(p).toBe(`${ROOT}/core-world.map/${row.id}.json`);
      expect(text).toBe(`${JSON.stringify(stable(row), null, 2)}\n`);
    }
    // A save of the whole game takes a handful of requests, not one per file.
    expect(github.blobRequests).toBeLessThanOrEqual(
      JSON.parse(files.get(`${ROOT}/assets/manifest.json`)!.toString()).assets.length,
    );
    expect(github.treeRequests).toBeLessThanOrEqual(Math.ceil(paths.length / 400) + 1);
    // Several asset files with a manifest of hashes (every file matches its name).
    const manifest = JSON.parse(files.get(`${ROOT}/assets/manifest.json`)!.toString()) as Json;
    for (const a of manifest.assets as Json[]) {
      expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(files.has(`${ROOT}/${a.file}`)).toBe(true);
    }
    // The status shows it as the last save.
    const status = await owner('GET', '/api/editor/github');
    expect(status.body).toMatchObject({
      world: 'opening',
      repo,
      branch: 'content/game-edits',
      tokenSet: true,
      last: { url: r.body.url, message: 'Tidewick map done' },
    });
  });

  it('uses "Game edits from the <role> server on <date>" when no message is typed, never the play address', async () => {
    const repo = await setup();
    const r = await save();
    expect(r.status).toBe(200);
    const today = new Date().toISOString().slice(0, 10);
    expect(github.log(repo, 'content/game-edits')[0]!.message).toBe(
      `Game edits from the test server on ${today}`,
    );
  });

  it('makes no commit when nothing changed, and says so', async () => {
    const repo = await setup();
    expect((await save()).body.changed).toBe(true);
    const head = github.log(repo, 'content/game-edits')[0]!.sha;
    const before = writes().length;
    const again = await save('again');
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ changed: false, branch: 'content/game-edits' });
    expect(github.log(repo, 'content/game-edits')[0]!.sha).toBe(head);
    expect(writes()).toHaveLength(before);
  });

  it('changes exactly the file of the row that was edited, and removes the file of a deleted row', async () => {
    const repo = await setup();
    await save();
    // A new item, published and saved; then one edit to it.
    const key = 9001;
    const made = await owner('PUT', `/api/editor/content/items.item/${key}`, {
      row: { id: key, name: 'item.test.name', tier: 1 },
      revision: 0,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect((await owner('POST', '/api/editor/publish', { note: 'new item' })).status).toBe(200);
    expect((await save('Item added')).body.files).toMatchObject({
      added: 1,
      changed: 0,
      removed: 0,
    });
    const before = github.files(repo, 'content/game-edits');
    const got = await owner('GET', `/api/editor/content/items.item/${key}`);
    const edited = { ...got.body.row, tier: 8 };
    const put = await owner('PUT', `/api/editor/content/items.item/${key}`, {
      row: edited,
      revision: got.body.revision,
    });
    expect(put.status).toBe(200);
    expect((await owner('POST', '/api/editor/publish', { note: 'tier' })).status).toBe(200);
    const r = await save('Item tier');
    expect(r.body).toMatchObject({
      changed: true,
      created: false,
      files: { changed: 1, added: 0, removed: 0 },
    });
    const after = github.files(repo, 'content/game-edits');
    const changed = [...after.keys()].filter(
      (p) => !before.has(p) || !before.get(p)!.equals(after.get(p)!),
    );
    // The item's own file, and game.json (it carries the time it was made).
    expect(changed.sort()).toEqual([`${ROOT}/game.json`, `${ROOT}/items.item/${key}.json`]);
    const row = JSON.parse(after.get(`${ROOT}/items.item/${key}.json`)!.toString()) as Json;
    expect(row).toMatchObject({ id: key, tier: 8 });
    // On top of the earlier save: two commits and the first one's parent.
    expect(github.log(repo, 'content/game-edits').map((c) => c.message)).toEqual([
      'Item tier',
      'Item added',
      'Game edits from the test server on ' + new Date().toISOString().slice(0, 10),
      'first commit',
    ]);
    // Deleting the item removes exactly its file.
    const gone = await owner(
      'DELETE',
      `/api/editor/content/items.item/${key}?revision=${put.body.revision}`,
    );
    expect(gone.status, JSON.stringify(gone.body)).toBe(200);
    expect((await owner('POST', '/api/editor/publish', { note: 'gone' })).status).toBe(200);
    const removed = await save('Item removed');
    expect(removed.body.files).toMatchObject({ added: 0, changed: 0, removed: 1 });
    expect(github.files(repo, 'content/game-edits').has(`${ROOT}/items.item/${key}.json`)).toBe(
      false,
    );
  });

  it('waits out GitHub’s rate limit and goes on', async () => {
    const repo = await setup();
    github.limitNext = 1;
    const started = Date.now();
    const r = await save('slow down');
    expect(r.status).toBe(200);
    expect(r.body.changed).toBe(true);
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
    expect(github.log(repo, 'content/game-edits')[0]!.message).toBe('slow down');
  });

  it('puts the commit on top of a branch someone else changed, and never forces', async () => {
    const repo = await setup();
    github.push(repo, 'content/game-edits', { 'notes.txt': 'theirs' }, 'their note');
    const before = github.forced;
    // The branch also moves while the save is being made.
    github.beforeRefUpdate = () =>
      github.push(repo, 'content/game-edits', { 'late.txt': 'later' }, 'a late push');
    const r = await save('mine');
    expect(r.status).toBe(200);
    expect(r.body.changed).toBe(true);
    const log = github.log(repo, 'content/game-edits').map((c) => c.message);
    expect(log.slice(0, 4)).toEqual(['mine', 'a late push', 'their note', 'first commit']);
    const files = github.files(repo, 'content/game-edits');
    expect(files.get('notes.txt')!.toString()).toBe('theirs');
    expect(files.get('late.txt')!.toString()).toBe('later');
    expect(files.has(`${ROOT}/game.json`)).toBe(true);
    expect(github.forced).toBe(before);
  });

  it('removes files that are no longer in the game, and leaves other files alone', async () => {
    const repo = await setup();
    github.push(repo, 'content/game-edits', { [`${ROOT}/old.json`]: '{}', 'keep.txt': 'k' }, 'old');
    const r = await save('clean');
    expect(r.body.files.removed).toBe(1);
    const files = github.files(repo, 'content/game-edits');
    expect(files.has(`${ROOT}/old.json`)).toBe(false);
    expect(files.has('keep.txt')).toBe(true);
  });

  it('refuses clearly, and writes nothing, for a wrong token', async () => {
    const repo = await setup({ token: WRONG_TOKEN });
    const r = await save();
    expect(r.status).toBe(422);
    expect(r.body.error).toBe('bad_token');
    expect(r.body.message).toMatch(/did not accept the Save token/);
    expect(writes()).toHaveLength(0);
    expect(github.branches(repo)).toEqual(['main']);
    // A token that is real but was not made for this repository sees nothing there.
    await setup({ token: NO_ACCESS_TOKEN });
    const hidden = await save();
    expect(hidden.body.error).toBe('no_repo');
    expect(hidden.body.message).toMatch(/token was not made for it/);
    expect(writes()).toHaveLength(0);
  });

  it('refuses a token that can only read, and writes nothing', async () => {
    const repo = await setup({ token: READ_TOKEN });
    const r = await save();
    expect(r.status).toBe(422);
    expect(r.body.error).toBe('read_only');
    expect(r.body.message).toMatch(/Contents: read and write/);
    expect(writes()).toHaveLength(0);
    expect(github.branches(repo)).toEqual(['main']);
  });

  it('refuses a repository that is missing, and one that is not set', async () => {
    await setup();
    await ts.server.settings.set('editor', {
      github: { repo: 'owner/nowhere', branch: 'content/game-edits', api: github.url },
    });
    const missing = await save();
    expect(missing.status).toBe(422);
    expect(missing.body.error).toBe('no_repo');
    expect(missing.body.message).toMatch(/owner\/nowhere/);
    expect(writes()).toHaveLength(0);
    await ts.server.settings.set('editor', { github: { repo: '', api: github.url } });
    const unset = await save();
    expect(unset.body.error).toBe('no_repo');
    expect(unset.body.message).toMatch(/No repository is set/);
    expect(writes()).toHaveLength(0);
  });

  it('refuses a branch that does not start with content/, in the save and in the settings', async () => {
    const repo = await setup();
    for (const branch of ['main', 'game-edits', 'contents/x', 'content/../main', 'content/a b']) {
      await ts.server.settings.set('editor', { github: { repo, branch, api: github.url } });
      const r = await save();
      expect(r.status, branch).toBe(400);
      expect(r.body.error).toBe('bad_branch');
    }
    expect(writes()).toHaveLength(0);
    expect(github.branches(repo)).toEqual(['main']);
    // The settings screen refuses to save one, with the reason.
    const group = (await owner('GET', '/api/editor/settings')).body.groups.find(
      (g: Json) => g.id === 'editor',
    ) as Json;
    const bad = await owner('PUT', '/api/editor/settings/editor', {
      values: { github: { branch: 'main' } },
      revision: group.revision,
    });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body.issues)).toMatch(/must start with content\//);
  });

  it('says so when the repository has no commits yet', async () => {
    await setup({ empty: true });
    const r = await save();
    expect(r.status).toBe(422);
    expect(r.body.error).toBe('empty_repo');
    expect(writes()).toHaveLength(0);
  });

  it('asks for a token when none is set, and clears the token when the repository changes', async () => {
    await setup();
    const group = () =>
      owner('GET', '/api/editor/settings').then(
        (r) => r.body.groups.find((g: Json) => g.id === 'editor') as Json,
      );
    expect((await group()).secrets).toContainEqual(
      expect.objectContaining({ path: 'github.token', set: true }),
    );
    const g = await group();
    const moved = await owner('PUT', '/api/editor/settings/editor', {
      values: { github: { repo: 'owner/other-place' } },
      revision: g.revision,
    });
    expect(moved.status).toBe(200);
    expect(moved.body.clearedSecrets).toContain('github.token');
    const r = await save();
    expect(r.status).toBe(422);
    expect(r.body.error).toBe('no_token');
  });

  it('never lets the token into a log, an answer, the audit log or the saved files', async () => {
    const repo = await setup();
    const seen: string[] = [];
    const take = (r: { bytes: Buffer }) => seen.push(r.bytes.toString('utf8'));
    take(await save('first'));
    take(await owner('GET', '/api/editor/github'));
    take(await owner('GET', '/api/editor/settings'));
    take(await owner('POST', '/api/editor/github/zip', {}));
    await setup({ token: WRONG_TOKEN });
    take(await save());
    await setup({ token: READ_TOKEN });
    take(await save());
    const audit = await withClient(
      (db) => db.query('SELECT actor, action, target, data FROM core_audit_log'),
      TEST_DATABASE_URL,
    );
    seen.push(JSON.stringify(audit.rows), JSON.stringify(ts.logs));
    for (const file of github.files(repo, 'content/game-edits').values()) {
      seen.push(file.toString('latin1'));
    }
    for (const token of [TOKEN, READ_TOKEN, WRONG_TOKEN, NO_ACCESS_TOKEN]) {
      for (const text of seen) expect(text).not.toContain(token);
    }
    expect(JSON.stringify(audit.rows)).toContain('game.saved');
    expect(JSON.stringify(audit.rows)).toContain('game.save-refused');
    // GitHub itself did get the token, as the bearer: that is what it is for.
    expect(github.auth).toContain(`Bearer ${TOKEN}`);
  });

  it('lets only an admin with two-step sign-in save, download or see the settings', async () => {
    await setup();
    const publisher = await staff('pub@example.com', 'publisher');
    const moderator = await staff('mod@example.com', 'gm');
    const playerCookie = await signUp(ts, PLAYER);
    const player = requester(ts, playerCookie);
    await signUp(ts, 'admin2@example.com');
    await ts.server.executeCommand('accounts.role', { email: 'admin2@example.com', role: 'admin' });
    const plainLogin = await fetch(ts.server.url('/api/accounts/login'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'admin2@example.com', password: TEST_PASSWORD }),
    });
    const noTwoStep = requester(ts, plainLogin.headers.get('set-cookie')!.split(';')[0]!);
    const stranger = requester(ts, null);
    const before = writes().length;
    for (const who of [publisher, moderator, player, stranger]) {
      expect((await who('POST', '/api/editor/github/save', {})).status).toBeGreaterThanOrEqual(401);
      expect((await who('POST', '/api/editor/github/zip', {})).status).toBeGreaterThanOrEqual(401);
      expect((await who('GET', '/api/editor/github')).status).toBeGreaterThanOrEqual(401);
      expect((await who('POST', '/api/editor/github/save', {})).status).not.toBe(200);
    }
    for (const who of [publisher, moderator]) {
      expect((await who('POST', '/api/editor/github/save', {})).status).toBe(403);
    }
    expect((await noTwoStep('POST', '/api/editor/github/save', {})).body).toMatchObject({
      error: 'mfa_required',
    });
    expect((await noTwoStep('GET', '/api/editor/github')).body).toMatchObject({
      error: 'mfa_required',
    });
    // A page of another site cannot press the button either.
    expect(
      (await owner('POST', '/api/editor/github/save', {}, { 'sec-fetch-site': 'cross-site' })).body,
    ).toMatchObject({ error: 'bad_origin' });
    expect(writes()).toHaveLength(before);
  });

  it('keeps accounts, characters, secrets and server-local settings out of the files', async () => {
    const repo = await setup();
    // A player with a password and an email, a secret of the server, and a server-local setting.
    await ts.server.settings.set('editor', {
      github: { repo, branch: 'content/game-edits', api: github.url },
      playUrl: 'https://private-host.example.com',
    });
    // The operator's own name, email and address on the legal pages.
    await ts.server.settings.set('accounts', {
      legal: {
        operatorName: 'Private Operator Person',
        contactEmail: 'operator.private@example.com',
        address: '12 Private Street, Hidden Town',
      },
    });
    await signUp(ts, 'planted.person@example.com');
    // Saved with no message: the commit message names no private host either.
    expect((await save()).status).toBe(200);
    for (const c of github.log(repo, 'content/game-edits')) {
      expect(c.message).not.toContain('private-host.example.com');
    }
    const zip = unzipSync(
      new Uint8Array((await owner('POST', '/api/editor/github/zip', {})).bytes),
    );
    const everything = [
      ...[...github.files(repo, 'content/game-edits').entries()]
        .filter(([p]) => p.startsWith(`${ROOT}/`))
        .map(([, data]) => data.toString('latin1')),
      ...Object.values(zip).map((d) => Buffer.from(d).toString('latin1')),
    ];
    expect(everything.length).toBeGreaterThan(10);
    for (const text of everything) {
      for (const secret of [
        TEST_PASSWORD,
        'planted.person@example.com',
        OWNER,
        PLAYER,
        TOKEN,
        KEY,
        'private-host.example.com',
        'Private Operator Person',
        'operator.private@example.com',
        '12 Private Street',
        'x'.repeat(32),
      ]) {
        expect(text).not.toContain(secret);
      }
    }
    const files = github.files(repo, 'content/game-edits');
    // Only the game's own folders: no accounts, characters, mail or logs beside them.
    const tops = new Set(
      [...files.keys()]
        .filter((p) => p.startsWith(`${ROOT}/`))
        .map((p) => p.slice(ROOT.length + 1).split('/')[0]),
    );
    for (const top of tops) {
      // A content type's folder is named <module>.<type>; the rest are the other parts.
      expect(
        top === 'assets' ||
          top === 'game.json' ||
          top === 'settings' ||
          top === 'strings' ||
          /^[a-z0-9-]+\.[a-z0-9._-]+$/.test(top!),
      ).toBe(true);
    }
    expect(tops).toContain('core-world.map');
    // Every type folder is a content type of the game, never a table of players' data.
    const types = new Set(ts.server.content.listTypes().map((t: { id: string }) => t.id));
    for (const top of tops) {
      if (/^[a-z0-9-]+\.[a-z0-9.-]+$/.test(top!) && top !== 'game.json') {
        expect(types.has(top!), top).toBe(true);
      }
    }
    // No settings file holds the Save to GitHub settings or the play address.
    const settingsFiles = [...files.keys()].filter((p) => p.startsWith(`${ROOT}/settings/`));
    for (const p of settingsFiles) {
      expect(files.get(p)!.toString()).not.toMatch(/github|playUrl|repo/);
    }
  });

  it('answers a second save made at the same moment with save_running, and a download too', async () => {
    await setup();
    const [a, b] = await Promise.all([save('one'), save('two')]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const refused = a.status === 409 ? a : b;
    expect(refused.body.error).toBe('save_running');
    expect(refused.body.message).toMatch(/already running/);
    const [c, z] = await Promise.all([save('three'), owner('POST', '/api/editor/github/zip', {})]);
    expect([c.status, z.status].sort()).toEqual([200, 409]);
  });

  it('refuses an API address that is not https (or local), and writes nothing', async () => {
    const repo = await setup();
    await ts.server.settings.set('editor', {
      github: { repo, branch: 'content/game-edits', api: 'http://example.com' },
    });
    const r = await save();
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('bad_api');
    expect(github.requests).toHaveLength(0);
  });

  it('says GitHub cannot be reached, without the token', async () => {
    await setup();
    github.dropNext = 1000;
    try {
      const r = await save();
      expect(r.status).toBe(502);
      expect(r.body.error).toBe('unreachable');
      expect(r.body.message).toMatch(/Could not reach GitHub/);
      expect(r.bytes.toString()).not.toContain(TOKEN);
    } finally {
      github.dropNext = 0;
    }
    expect(writes()).toHaveLength(0);
  });

  it('gives up on a rate limit that does not lift, with a sentence', async () => {
    const repo = await setup();
    github.limitNext = 1000;
    try {
      const r = await save();
      expect(r.status).toBe(429);
      expect(r.body.error).toBe('rate_limited');
      expect(r.body.message).toMatch(/limiting requests/);
    } finally {
      github.limitNext = 0;
    }
    expect(github.branches(repo)).toEqual(['main']);
  }, 30_000);

  it('gives up when the branch keeps moving, and never forces', async () => {
    const repo = await setup();
    let n = 0;
    github.repeatRefUpdate = true;
    github.beforeRefUpdate = () =>
      github.push(repo, 'content/game-edits', { [`late-${n++}.txt`]: 'x' }, 'busy');
    github.push(repo, 'content/game-edits', { 'first.txt': 'x' }, 'their start');
    const before = github.forced;
    try {
      const r = await save();
      expect(r.status).toBe(409);
      expect(r.body.error).toBe('branch_busy');
      expect(r.body.message).toMatch(/kept changing/);
    } finally {
      github.repeatRefUpdate = false;
      github.beforeRefUpdate = undefined;
    }
    expect(github.forced).toBe(before);
  });

  it('refuses with a sentence when GitHub says the token may not write, and when the listing is cut short', async () => {
    const repo = await setup();
    github.forbidWrites = true;
    try {
      const r = await save();
      expect(r.status).toBe(422);
      expect(r.body.error).toBe('forbidden');
      expect(r.body.message).toMatch(/GitHub refused to /);
      expect(r.body.message).toMatch(/Contents: read and write/);
    } finally {
      github.forbidWrites = false;
    }
    await save('first');
    github.push(repo, 'content/game-edits', { 'x.txt': 'y' }, 'another');
    github.truncateTrees = true;
    try {
      const r = await save('again');
      expect(r.status).toBe(422);
      expect(r.body.error).toBe('too_big');
    } finally {
      github.truncateTrees = false;
    }
  });

  it('checks the world name in the settings, and saves under game/<name> for another one', async () => {
    const repo = await setup();
    const group = async () =>
      (await owner('GET', '/api/editor/settings')).body.groups.find(
        (g: Json) => g.id === 'editor',
      ) as Json;
    const bad = await owner('PUT', '/api/editor/settings/editor', {
      values: { worldName: 'Bad Name' },
      revision: (await group()).revision,
    });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body.issues)).toMatch(/lowercase letters/);
    const traversal = await owner('PUT', '/api/editor/settings/editor', {
      values: { worldName: '..' },
      revision: (await group()).revision,
    });
    expect(traversal.status).toBe(400);
    const ok = await owner('PUT', '/api/editor/settings/editor', {
      values: { worldName: 'second' },
      revision: (await group()).revision,
    });
    expect(ok.status).toBe(200);
    try {
      expect((await save('second world')).status).toBe(200);
      const paths = [...github.files(repo, 'content/game-edits').keys()];
      expect(paths).toContain('game/second/game.json');
      expect(paths.some((p) => p.startsWith('game/opening/'))).toBe(false);
    } finally {
      await ts.server.settings.set('editor', { worldName: 'opening' });
    }
  });

  it('starts with no repository, and a settings reset takes the Save token with it', async () => {
    await setup();
    expect((await owner('GET', '/api/editor/github')).body).toMatchObject({ tokenSet: true });
    expect((await ts.server.executeCommand('settings.reset', { module: 'editor' })).ok).toBe(true);
    const status = (await owner('GET', '/api/editor/github')).body;
    expect(status).toMatchObject({ repo: '', tokenSet: false });
    const r = await save();
    expect(r.status).toBe(422);
    expect(r.body.error).toBe('no_repo');
    expect(github.requests).toHaveLength(0);
  });

  it('downloads the same files as a zip under game/<world>/', async () => {
    const repo = await setup();
    await save();
    const r = await owner('POST', '/api/editor/github/zip', {});
    expect(r.status).toBe(200);
    const zip = unzipSync(new Uint8Array(r.bytes));
    const saved = [...github.files(repo, 'content/game-edits').entries()].filter(([p]) =>
      p.startsWith(`${ROOT}/`),
    );
    expect(Object.keys(zip).sort()).toEqual(saved.map(([p]) => p).sort());
    for (const [p, data] of saved) {
      if (p.endsWith('game.json')) continue;
      expect(Buffer.from(zip[p]!).equals(data), p).toBe(true);
    }
  });

  it('keeps the file layout readable back: the same game after a round trip', async () => {
    const repo = await setup();
    await save();
    const files = new Map(
      [...github.files(repo, 'content/game-edits').entries()]
        .filter(([p]) => p.startsWith(`${ROOT}/`))
        .map(([p, d]) => [p.slice(ROOT.length + 1), d]),
    );
    const folder = readTree(files);
    expect(folder.issues.filter((i) => i.severity === 'error')).toEqual([]);
    const check = await ts.server.transfer.check(folder.game);
    expect(check.ok, JSON.stringify(check.issues)).toBe(true);
    // Reading and writing again gives the same files.
    const again = await buildTree({
      game: folder.game,
      library: folder.library,
      bytes: async (hash) => folder.game.assets.find((a) => a.hash === hash)?.data,
      keyOf: (t) => JSON.parse(files.get(`${t}/_type.json`)!.toString()).key,
      world: 'opening',
      engine: folder.info!.engine,
      serverRole: 'test',
      contentVersion: folder.info!.contentVersion,
      now: new Date(folder.info!.madeAt),
    });
    for (const f of again.files) {
      expect(blobSha(f.data), f.path).toBe(blobSha(files.get(f.path)!));
    }
  });

  it('is reachable from the server app through the local door, and only with its token', async () => {
    const repo = await setup();
    const door = (token: string | null, path = '/local-admin/save-game', body: unknown = {}) =>
      fetch(ts.server.url(path), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token && { authorization: `Bearer ${token}` }),
        },
        body: JSON.stringify(body),
      });
    expect((await door(null)).status).toBe(404);
    expect((await door('y'.repeat(32))).status).toBe(404);
    expect(writes()).toHaveLength(0);
    const ok = await door('x'.repeat(32), '/local-admin/save-game', { message: 'From the app' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ changed: true, message: 'From the app' });
    expect(github.log(repo, 'content/game-edits')[0]!.message).toBe('From the app');
    const nothing = await door('x'.repeat(32));
    expect(await nothing.json()).toMatchObject({ changed: false });
    // A refusal is a sentence, and the token is not in it.
    await setup({ token: READ_TOKEN });
    const refused = await door('x'.repeat(32));
    expect(refused.status).toBe(422);
    const text = await refused.text();
    expect(text).toMatch(/can only read/);
    expect(text).not.toContain(READ_TOKEN);
    const zip = await door('x'.repeat(32), '/local-admin/game-zip');
    expect(zip.headers.get('content-type')).toMatch(/zip/);
    expect(Object.keys(unzipSync(new Uint8Array(await zip.arrayBuffer()))).length).toBeGreaterThan(
      5,
    );
  });

  it('refuses to save before anything is published', async () => {
    // A throw-away server with nothing published.
    await resetDatabase(TEST_DATABASE_URL);
    const empty = testServer(modules, {
      secretsKey: KEY,
      serverRole: 'test',
      adminToken: 'z'.repeat(32),
    });
    await empty.server.start();
    try {
      const { cookie } = await signUpWithTwoStep(empty, 'fresh@example.com');
      await empty.server.executeCommand('accounts.role', {
        email: 'fresh@example.com',
        role: 'admin',
      });
      const repo = 'owner/game-empty';
      github.addRepo(repo);
      github.addToken(TOKEN, { [repo]: 'write' });
      await empty.server.settings.set('editor', {
        github: { repo, branch: 'content/game-edits', api: github.url },
      });
      const who = requester(empty, cookie);
      await who('PUT', '/api/editor/settings/editor/secrets/github.token', { value: TOKEN });
      const before = writes().length;
      const r = await who('POST', '/api/editor/github/save', {});
      expect(r.status).toBe(409);
      expect(r.body.error).toBe('nothing_published');
      expect(r.body.message).toMatch(/Nothing is published on this server yet/);
      expect(writes()).toHaveLength(before);
      // The panel's door and the zip say the same, as a sentence.
      const door = await fetch(empty.server.url('/local-admin/save-game'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${'z'.repeat(32)}` },
        body: '{}',
      });
      expect(door.status).toBe(422);
      expect(await door.text()).toMatch(/Nothing is published on this server yet/);
      // The real limit: a burst of two, then a wait (the zip route has its own).
      expect((await who('POST', '/api/editor/github/save', {})).status).toBe(409);
      expect((await who('POST', '/api/editor/github/save', {})).status).toBe(429);
      const zips = [];
      for (let i = 0; i < 3; i++)
        zips.push((await who('POST', '/api/editor/github/zip', {})).status);
      expect(zips).toEqual([409, 409, 429]);
    } finally {
      await empty.server.stop();
    }
  }, 60_000);
});
