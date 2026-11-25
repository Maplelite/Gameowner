import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { contentTableSql, defineContentType, defineModule, LAYERS, MapGrid, z } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import world, { chunkRows, maps } from '@mmorpg/module-core-world';
import editor from '../src/index.js';
import { resetDatabase, withClient } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp, TEST_PASSWORD } from '../../../tests/support/accounts.js';
import { base32Decode, totp } from '@mmorpg/module-accounts';

let ts: TestServer;

/** A content type with no editor code of its own: the editor works from the registry. */
const notes = defineContentType({
  id: 'notes.note',
  table: 'notes_notes',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({ id: z.string().min(1), title: z.string(), body: z.string().default('') }),
  validate(rows, ctx) {
    for (const r of rows) if (r.title === '') ctx.error('a note needs a title', r.id);
  },
});

const notesModule = defineModule({
  manifest: { id: 'notes', version: '1.0.0', layer: 'gameplay', tables: ['notes_notes'] },
  register(ctx) {
    ctx.db.registerMigrations([
      {
        id: '0001_notes',
        sql: contentTableSql(
          'notes_notes',
          'id text NOT NULL, title text NOT NULL, body text NOT NULL',
          'id',
        ),
      },
    ]);
    ctx.content.register(notes);
  },
});

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([accounts, world, notesModule, editor]);
  await ts.server.start();
});

afterEach(async () => {
  await ts.server.stop();
});

/** A signed-in person with roles, calling the editor API. */
async function staff(email: string, ...roles: string[]) {
  const cookie = await signUp(ts, email);
  for (const role of roles) {
    const r = await ts.server.commands.execute(
      'accounts.role',
      { email, role },
      { kind: 'console', roles: [] },
    );
    expect(r.ok).toBe(true);
  }
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(ts.server.url(`/api/editor${path}`), {
      method,
      headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // The assertions check the shape; any keeps them short.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  return {
    get: (path: string) => call('GET', path),
    put: (path: string, body: unknown) => call('PUT', path, body),
    post: (path: string, body: unknown = {}) => call('POST', path, body),
    del: (path: string) => call('DELETE', path),
  };
}

const note = (id: string, title: string, body = '') => ({ id, title, body });

describe('row conflicts (B4.1)', () => {
  it('gives the second of two editors saving one row a conflict with both versions', async () => {
    const ana = await staff('ana@example.com', 'designer');
    const bo = await staff('bo@example.com', 'designer');
    expect(
      (await ana.put('/content/notes.note/n1', { row: note('n1', 'Start'), revision: 0 })).body,
    ).toEqual({ row: note('n1', 'Start'), revision: 1 });

    // Both open the row at revision 1.
    const [a, b] = await Promise.all([
      ana.get('/content/notes.note/n1'),
      bo.get('/content/notes.note/n1'),
    ]);
    expect(a.body).toMatchObject({ revision: 1, row: note('n1', 'Start'), live: null });
    expect(b.body.revision).toBe(1);

    const saved = await ana.put('/content/notes.note/n1', { row: note('n1', 'Ana'), revision: 1 });
    expect(saved).toMatchObject({ status: 200, body: { revision: 2 } });

    const late = await bo.put('/content/notes.note/n1', { row: note('n1', 'Bo'), revision: 1 });
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({
      error: 'conflict',
      yours: note('n1', 'Bo'),
      theirs: { row: note('n1', 'Ana'), revision: 2 },
      changedBy: { author: 'ana@example.com', action: 'save' },
    });

    // Bo merges and saves on top of Ana's revision.
    expect(
      (await bo.put('/content/notes.note/n1', { row: note('n1', 'Ana and Bo'), revision: 2 })).body,
    ).toMatchObject({ revision: 3 });
  });

  it('conflicts on two creations of one key and on deleting a changed row', async () => {
    const ana = await staff('ana@example.com', 'designer');
    const bo = await staff('bo@example.com', 'designer');
    expect(
      (await ana.put('/content/notes.note/n2', { row: note('n2', 'A'), revision: 0 })).status,
    ).toBe(200);
    const twice = await bo.put('/content/notes.note/n2', { row: note('n2', 'B'), revision: 0 });
    expect(twice).toMatchObject({ status: 409, body: { theirs: { revision: 1 } } });

    await ana.put('/content/notes.note/n2', { row: note('n2', 'A2'), revision: 1 });
    expect(await bo.del('/content/notes.note/n2?revision=1')).toMatchObject({
      status: 409,
      body: { error: 'conflict', yours: null, theirs: { row: note('n2', 'A2'), revision: 2 } },
    });
    expect(await bo.del('/content/notes.note/n2?revision=2')).toMatchObject({ status: 200 });
    expect((await bo.get('/content/notes.note/n2')).body).toMatchObject({ row: null, revision: 0 });
  });

  it('refuses rows that fail the schema, or whose key is not the path', async () => {
    const ana = await staff('ana@example.com', 'designer');
    const bad = await ana.put('/content/notes.note/n3', { row: { id: 'n3' }, revision: 0 });
    expect(bad).toMatchObject({ status: 400, body: { error: 'invalid' } });
    expect(bad.body.issues[0]).toMatchObject({ path: 'title' });
    expect(
      (await ana.put('/content/notes.note/n3', { row: note('other', 'x'), revision: 0 })).body,
    ).toEqual({ error: 'key_mismatch' });
    expect((await ana.get('/content/nope.nope')).status).toBe(404);
  });
});

describe('map leases', () => {
  const town = () =>
    maps.schema.parse({ id: 1, name: 'Town', width: 16, height: 16, spawn_x: 32, spawn_y: 32 });

  it('lets one person edit a map at a time, shows who, and frees it when it expires', async () => {
    const ana = await staff('ana@example.com', 'designer');
    const bo = await staff('bo@example.com', 'designer');
    expect(await ana.put('/content/core-world.map/1', { row: town(), revision: 0 })).toMatchObject({
      status: 428,
      body: { error: 'lease_required', resource: 'map:1' },
    });

    const taken = await ana.post('/leases', { resource: 'map:1' });
    expect(taken.body.lease).toMatchObject({ resource: 'map:1', holderName: 'ana@example.com' });
    const refused = await bo.post('/leases', { resource: 'map:1' });
    expect(refused).toMatchObject({
      status: 423,
      body: { error: 'leased', lease: { holderName: 'ana@example.com' } },
    });

    expect((await ana.put('/content/core-world.map/1', { row: town(), revision: 0 })).status).toBe(
      200,
    );
    // The map's layers share the lease.
    const [chunk] = chunkRows(1, new MapGrid({ width: 16, height: 16, tileSize: 32 }));
    const asJson = { ...chunk!, data: Buffer.from(chunk!.data).toString('base64') };
    expect(
      (await bo.put(`/content/core-world.map-chunk/${chunk!.key}`, { row: asJson, revision: 0 }))
        .status,
    ).toBe(423);
    const saved = await ana.put(`/content/core-world.map-chunk/${chunk!.key}`, {
      row: asJson,
      revision: 0,
    });
    expect(saved.status).toBe(200);
    // Bytes travel as base64 both ways.
    expect((await ana.get(`/content/core-world.map-chunk/${chunk!.key}`)).body.row.data).toBe(
      asJson.data,
    );
    expect((await bo.get('/content/core-world.map/1')).body.lease).toMatchObject({
      holderName: 'ana@example.com',
    });
    expect((await bo.get('/leases')).body.leases).toHaveLength(1);

    // Renewing keeps it; once it expires, anyone may take it.
    expect((await ana.post('/leases', { resource: 'map:1' })).status).toBe(200);
    await withClient((c) =>
      c.query("UPDATE editor_leases SET expires_at = now() - interval '1 second'"),
    );
    expect((await bo.get('/leases')).body.leases).toEqual([]);
    expect((await bo.post('/leases', { resource: 'map:1' })).body.lease.holderName).toBe(
      'bo@example.com',
    );
    expect((await ana.put('/content/core-world.map/1', { row: town(), revision: 1 })).status).toBe(
      423,
    );
    expect((await bo.del('/leases/map:1')).body).toEqual({ released: true });
    expect((await ana.post('/leases', { resource: 'map:1' })).status).toBe(200);
  });
});

describe('map saves (B4.4)', () => {
  it("lists one map's chunks and saves many in one request, row by row", async () => {
    const ana = await staff('ana@example.com', 'designer');
    await ana.post('/leases', { resource: 'map:1' });
    await ana.post('/leases', { resource: 'map:2' });
    const grid = new MapGrid({ width: 16, height: 16, tileSize: 32 });
    const json = (map: number) =>
      chunkRows(map, grid).map((c) => ({
        row: { ...c, data: Buffer.from(c.data).toString('base64') },
        revision: 0,
      }));
    const first = await ana.post('/content/core-world.map-chunk/batch', { rows: json(1) });
    expect(first.body.ok).toBe(true);
    expect(first.body.results).toHaveLength(LAYERS.length); // one chunk of each layer
    await ana.post('/content/core-world.map-chunk/batch', { rows: json(2) });
    const one = await ana.get('/content/core-world.map-chunk?map=2');
    expect(one.body.rows).toHaveLength(LAYERS.length);
    expect(one.body.rows.every((r: { row: { map: number } }) => r.row.map === 2)).toBe(true);

    // A stale revision fails that row only; the others save.
    const rows = json(1).slice(0, 2);
    rows[1]!.revision = 1;
    const mixed = await ana.post('/content/core-world.map-chunk/batch', { rows });
    expect(mixed.body.ok).toBe(false);
    expect(mixed.body.results.map((r: { ok: boolean; error?: string }) => r.error ?? 'ok')).toEqual(
      ['conflict', 'ok'],
    );
  });
});

describe('roles and two-factor', () => {
  it('needs editor roles to read, edit and publish', async () => {
    const player = await staff('pat@example.com');
    const designer = await staff('dee@example.com', 'designer');
    const publisher = await staff('pub@example.com', 'publisher');
    expect((await player.get('/types')).status).toBe(403);
    const types = await designer.get('/types');
    expect(types.body.types).toEqual(
      expect.arrayContaining([
        { id: 'notes.note', module: 'notes', key: 'id', schemaVersion: 1, leased: false },
        expect.objectContaining({ id: 'core-world.map', leased: true }),
      ]),
    );
    expect((await designer.post('/publish', {})).status).toBe(403);
    expect((await publisher.post('/publish', {})).status).toBe(200);
  });

  it('counts publish roles only after two-factor sign-in when it is required', async () => {
    const publisher = await staff('pub@example.com', 'publisher');
    await ts.server.settings.set('accounts', { totpRequired: true });
    expect((await publisher.post('/publish', {})).status).toBe(403);
    await ts.server.settings.set('accounts', { totpRequired: false });
    expect((await publisher.post('/publish', {})).status).toBe(200);
  });
});

describe('the code on a trusted device (B3.1e)', () => {
  /** A publisher with an authenticator, signed in on a browser trusted with the code. */
  async function trustedPublisher(role = 'publisher') {
    const email = 'pub@example.com';
    const first = await signUp(ts, email);
    await ts.server.commands.execute(
      'accounts.role',
      { email, role },
      { kind: 'console', roles: [] },
    );
    const post = async (path: string, body: unknown, cookie: string, method = 'POST') => {
      const res = await fetch(ts.server.url(`/api${path}`), {
        method,
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify(body),
      });
      const jar = res.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ');
      return { status: res.status, jar, body: (await res.json()) as Record<string, unknown> };
    };
    const { body } = await post('/accounts/totp/setup', {}, first);
    const code = () => totp(base32Decode(String(body.secret)), Date.now());
    await post('/accounts/totp/enable', { code: code() }, first);
    // The code with "Trust this device": the browser keeps a device and a trust cookie.
    const typed = await post(
      '/accounts/login',
      { email, password: TEST_PASSWORD, totp: code(), trustDevice: true },
      '',
    );
    const browser = typed.jar.split('; ').filter((c) => !c.startsWith('mmorpg_session='));
    // Back in by trust alone: this session never typed a code.
    const trusted = await post(
      '/accounts/login',
      { email, password: TEST_PASSWORD },
      browser.join('; '),
    );
    expect(trusted.status).toBe(200);
    const session = trusted.jar.split('; ').find((c) => c.startsWith('mmorpg_session='))!;
    return { post, code, trusted: session, typed: typed.jar.split('; ')[0]! };
  }

  it('lets a trusted device publish, unless the setting asks for the code', async () => {
    const p = await trustedPublisher();
    expect((await p.post('/editor/publish', {}, p.trusted)).status).toBe(200);

    await ts.server.settings.set('editor', { codeOnPublish: true });
    const refused = await p.post('/editor/publish', {}, p.trusted);
    expect(refused).toMatchObject({ status: 403, body: { error: 'code_required' } });
    expect((await p.post('/editor/rollback', { versionId: 1 }, p.trusted)).body.error).toBe(
      'code_required',
    );
    // A wrong code opens nothing; the right one does, for this session.
    expect((await p.post('/accounts/totp/verify', { code: '000000' }, p.trusted)).status).toBe(401);
    expect((await p.post('/editor/publish', {}, p.trusted)).status).toBe(403);
    expect((await p.post('/accounts/totp/verify', { code: p.code() }, p.trusted)).status).toBe(200);
    expect((await p.post('/editor/publish', {}, p.trusted)).status).toBe(200);
  });

  it('also asks before a game file import and before the code rules are loosened', async () => {
    const p = await trustedPublisher('admin');
    await ts.server.settings.set('editor', { codeOnPublish: true });
    const imp = () => p.post('/editor/transfer/uploads/none/import', {}, p.trusted);
    expect(await imp()).toMatchObject({ status: 403, body: { error: 'code_required' } });
    for (const group of ['editor', 'accounts']) {
      const save = await p.post(
        `/editor/settings/${group}`,
        { values: { codeOnPublish: false }, revision: 0 },
        p.trusted,
        'PUT',
      );
      expect(save).toMatchObject({ status: 403, body: { error: 'code_required' } });
    }
    // The setting is still on: the refused save changed nothing.
    expect((await p.post('/editor/publish', {}, p.trusted)).status).toBe(403);
    // With the code typed in this session the import gets past the check.
    expect((await p.post('/accounts/totp/verify', { code: p.code() }, p.trusted)).status).toBe(200);
    expect((await imp()).body.error).not.toBe('code_required');
  });

  it('does not ask a session that typed its code at sign-in', async () => {
    const p = await trustedPublisher();
    await ts.server.settings.set('editor', { codeOnPublish: true });
    expect((await p.post('/editor/publish', {}, p.typed)).status).toBe(200);
  });
});

describe('publish panel', () => {
  it('validates, diffs with author and time, publishes, rolls back and keeps an audit', async () => {
    const ana = await staff('ana@example.com', 'designer');
    const pub = await staff('pub@example.com', 'publisher');
    await ana.put('/content/notes.note/a', { row: note('a', 'Alpha'), revision: 0 });
    await pub.put('/content/notes.note/b', { row: note('b', ''), revision: 0 });

    const checked = await ana.post('/validate');
    expect(checked.body).toMatchObject({
      ok: false,
      issues: [
        { severity: 'error', contentType: 'notes.note', key: 'b', message: 'a note needs a title' },
      ],
    });
    expect(await pub.post('/publish', { note: 'first' })).toMatchObject({
      status: 422,
      body: { error: 'invalid_content' },
    });
    await pub.put('/content/notes.note/b', { row: note('b', 'Beta'), revision: 1 });

    const diff = (await ana.get('/diff')).body.changes as Record<string, unknown>[];
    expect(diff.map((c) => [c.contentType, c.key, c.change, c.author])).toEqual([
      ['notes.note', 'a', 'added', 'ana@example.com'],
      ['notes.note', 'b', 'added', 'pub@example.com'],
    ]);
    expect(typeof diff[0]!.at).toBe('string');

    const first = await pub.post('/publish', { note: 'first' });
    expect(first.body).toMatchObject({ ok: true });
    const v1 = first.body.versionId as number;
    expect((await ana.get('/diff')).body.changes).toEqual([]);
    expect(
      (await ana.get('/content/notes.note')).body.rows.map((r: { status: string }) => r.status),
    ).toEqual(['same', 'same']);

    await ana.put('/content/notes.note/a', { row: note('a', 'Alpha 2'), revision: 1 });
    await ana.del('/content/notes.note/b?revision=2');
    expect(
      ((await pub.get('/diff')).body.changes as Record<string, unknown>[]).map((c) => [
        c.key,
        c.change,
      ]),
    ).toEqual([
      ['a', 'changed'],
      ['b', 'removed'],
    ]);

    // Publishes run one at a time: two at once both land, one after the other.
    const [x, y] = await Promise.all([
      pub.post('/publish', { note: 'x' }),
      pub.post('/publish', { note: 'y' }),
    ]);
    expect([x.body.versionId, y.body.versionId].sort((m, n) => m - n)).toEqual([v1 + 1, v1 + 2]);

    expect((await ana.post('/rollback', { versionId: v1 })).status).toBe(403);
    expect((await pub.post('/rollback', { versionId: v1 })).body).toEqual({
      ok: true,
      versionId: v1,
    });
    const versions = await ana.get('/versions');
    expect(versions.body.active).toBe(v1);
    expect(versions.body.versions[0]).toMatchObject({ author: 'pub@example.com' });

    const audit = (await ana.get('/audit?type=notes.note&key=a')).body.entries as Record<
      string,
      unknown
    >[];
    expect(audit.map((e) => [e.action, e.author, e.revision])).toEqual([
      ['save', 'ana@example.com', 2],
      ['save', 'ana@example.com', 1],
    ]);
    const all = (await ana.get('/audit?limit=2')).body.entries as Record<string, unknown>[];
    expect(all[0]).toMatchObject({ action: 'rollback', contentType: '*', key: String(v1) });
    expect(all[1]).toMatchObject({ action: 'delete', key: 'b', author: 'ana@example.com' });
    const older = (await ana.get(`/audit?before=${all[1]!.id as number}`)).body.entries;
    expect(older[0]).toMatchObject({ action: 'save', key: 'a', revision: 2 });
  });
});
