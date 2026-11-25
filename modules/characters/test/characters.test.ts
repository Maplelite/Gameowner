import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineModule, standardEvents, type ContentRow } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  creationOptions,
  type CharactersApi,
  nameRules,
  startingKits,
  type CharacterSummary,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

let ts: TestServer;
const seen = {
  created: [] as unknown[],
  deleted: [] as unknown[],
  restored: [] as unknown[],
  purged: [] as unknown[],
};

/** Records the character events, as inventory and other modules would hear them. */
const listener = defineModule({
  manifest: { id: 'listener', version: '1.0.0', layer: 'meta' },
  register(ctx) {
    ctx.events.on(standardEvents.characterCreated, (p) => void seen.created.push(p));
    ctx.events.on(standardEvents.characterDeleted, (p) => void seen.deleted.push(p));
    ctx.events.on(standardEvents.characterRestored, (p) => void seen.restored.push(p));
    ctx.events.on(standardEvents.characterPurged, (p) => void seen.purged.push(p));
  },
});

beforeEach(async () => {
  await resetDatabase();
  for (const list of Object.values(seen)) list.length = 0;
  ts = testServer([accounts, characters, listener]);
  await ts.server.start();
});

afterEach(async () => {
  await ts.server.stop();
});

/** The fields the routes answer with; each test reads the ones its route sends. */
interface Body {
  error?: string;
  problem?: string;
  messageKey?: string;
  params?: Record<string, unknown>;
  slots: number;
  character: CharacterSummary;
  characters: CharacterSummary[];
  restorableUntil: string;
  name: unknown;
  options: { key: string }[];
}

interface Reply {
  status: number;
  body: Body;
}

async function call(cookie: string | null, method: string, path: string, body?: unknown) {
  const res = await fetch(ts.server.url(`/api/characters${path}`), {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as Body } as Reply;
}

const create = (cookie: string, body: Record<string, unknown>) => call(cookie, 'POST', '/', body);

/** Saves content rows as drafts and publishes them. */
async function publish(rows: {
  rules?: ContentRow<typeof nameRules>[];
  options?: ContentRow<typeof creationOptions>[];
  kits?: ContentRow<typeof startingKits>[];
}) {
  const author = { author: 'test' };
  for (const r of rows.rules ?? []) await ts.server.content.saveDraft(nameRules, r, author);
  for (const r of rows.options ?? []) await ts.server.content.saveDraft(creationOptions, r, author);
  for (const r of rows.kits ?? []) await ts.server.content.saveDraft(startingKits, r, author);
  const result = await ts.server.content.publish(author);
  expect(result.issues).toEqual([]);
}

const gm = { kind: 'console' as const, id: 'gm-test', roles: [] };
const command = (name: string, params: unknown) => ts.server.commands.execute(name, params, gm);

describe('creating and listing characters', () => {
  it('creates characters in the lowest free slot and lists them by slot', async () => {
    const ana = await signUp(ts, 'ana@example.com');
    expect(await call(null, 'GET', '/')).toMatchObject({ status: 401 });
    expect(await call(ana, 'GET', '/')).toEqual({
      status: 200,
      body: { slots: 3, extraSlots: 0, moreSlots: 3, characters: [] },
    });
    expect(await create(ana, { name: 'Brann', slot: 1 })).toMatchObject({
      status: 201,
      body: { character: { slot: 1, name: 'Brann', level: 1 } },
    });
    expect((await create(ana, { name: 'Anika' })).body.character.slot).toBe(0);
    expect((await create(ana, { name: 'Corin' })).body.character.slot).toBe(2);
    const list = await call(ana, 'GET', '/');
    expect(list.body.characters.map((c: { name: string }) => c.name)).toEqual([
      'Anika',
      'Brann',
      'Corin',
    ]);
  });

  it('refuses a fourth character, a taken slot and a slot outside the range', async () => {
    const ana = await signUp(ts, 'ana@example.com');
    await create(ana, { name: 'Anika' });
    expect(await create(ana, { name: 'Brann', slot: 0 })).toMatchObject({
      status: 409,
      body: { error: 'slot_taken', messageKey: 'characters.error.slot_taken' },
    });
    expect(await create(ana, { name: 'Brann', slot: 3 })).toMatchObject({
      status: 400,
      body: { error: 'slot_invalid' },
    });
    await create(ana, { name: 'Brann' });
    await create(ana, { name: 'Corin' });
    expect(await create(ana, { name: 'Dagny' })).toMatchObject({
      status: 409,
      body: { error: 'no_free_slot', params: { slots: 3 } },
    });
  });

  it('keeps names unique per game without case, across accounts', async () => {
    const ana = await signUp(ts, 'ana@example.com');
    const bo = await signUp(ts, 'bo@example.com');
    await create(ana, { name: 'Anika' });
    expect(await create(bo, { name: 'ANIKA' })).toMatchObject({
      status: 409,
      body: { error: 'name_taken', messageKey: 'characters.error.name_taken' },
    });
    // Full-width letters fold to the same name.
    expect((await create(bo, { name: 'Ａｎｉｋａ' })).status).toBe(409);
  });

  it('checks names against the default rules and the published name rules', async () => {
    const ana = await signUp(ts, 'ana@example.com');
    const problem = async (name: string) => (await create(ana, { name })).body.problem;
    expect(await problem('Al')).toBe('too_short');
    expect(await problem('Abcdefghijklm')).toBe('too_long');
    expect(await problem('Ana Bel')).toBe('characters');
    await publish({
      rules: [
        { key: 'length', kind: 'length', text: '', min: 4, max: 8 },
        { key: 'admin', kind: 'reserved', text: 'Admin', min: null, max: null },
        { key: 'gm', kind: 'blocked', text: 'gm', min: null, max: null },
      ],
    });
    expect(await problem('Anna')).toBeUndefined();
    expect(await create(ana, { name: 'Ana' })).toMatchObject({
      status: 400,
      body: { error: 'name_invalid', problem: 'too_short', params: { min: 4, max: 8 } },
    });
    expect(await problem('admin')).toBe('reserved');
    // A reserved word only blocks the exact name; a blocked word blocks any name holding it.
    expect((await create(ana, { name: 'Admina' })).status).toBe(201);
    expect(await problem('XgMx')).toBe('blocked');
    expect((await call(null, 'GET', '/creation')).body.name).toEqual({
      min: 4,
      max: 8,
      pattern: '^[A-Za-z0-9]+$',
    });
  });

  it('refuses a name rule set that cannot work at publish', async () => {
    await ts.server.content.saveDraft(
      nameRules,
      { key: 'pattern', kind: 'pattern', text: '([a-z', min: null, max: null },
      { author: 'test' },
    );
    const result = await ts.server.content.publish({ author: 'test' });
    expect(result.ok).toBe(false);
    expect(result.issues[0]?.message).toMatch(/invalid pattern/);
  });
});

describe('appearance and starting kit', () => {
  const option = (
    key: string,
    category: string,
    bodyTypes: string[] = [],
  ): ContentRow<typeof creationOptions> => ({
    key,
    category,
    part: key,
    palette: '',
    layers: [],
    at_creation: true,
    needs: [],
    body_types: bodyTypes,
    label: '',
    sort_order: 0,
  });

  it('needs one choice per category, offered for the chosen body', async () => {
    const ana = await signUp(ts, 'ana@example.com');
    await publish({
      options: [
        option('male', 'body'),
        option('female', 'body'),
        option('bangs', 'hair'),
        option('braid', 'hair', ['female']),
      ],
    });
    const options = (await call(null, 'GET', '/creation')).body.options;
    expect(options.map((o: { key: string }) => o.key)).toEqual([
      'female',
      'male',
      'bangs',
      'braid',
    ]);
    expect(await create(ana, { name: 'Anika', appearance: { hair: 'bangs' } })).toMatchObject({
      status: 400,
      body: { error: 'appearance_invalid', params: { category: 'body' } },
    });
    expect(
      await create(ana, { name: 'Anika', appearance: { body: 'male', hair: 'braid' } }),
    ).toMatchObject({ status: 400, body: { params: { category: 'hair' } } });
    expect(
      (await create(ana, { name: 'Anika', appearance: { body: 'male', hair: 'bangs', eyes: 'x' } }))
        .body.params,
    ).toEqual({ category: 'eyes' });
    const made = await create(ana, {
      name: 'Anika',
      appearance: { body: 'female', hair: 'braid' },
    });
    expect(made.status).toBe(201);
    const [stored] = await ts.server.db.query<{ choices: unknown }>(
      'SELECT choices FROM character_appearance WHERE character_id = $1',
      [made.body.character.id],
    );
    expect(stored!.choices).toEqual({ body: 'female', hair: 'braid' });
  });

  it('refuses options limited to a body type that does not exist', async () => {
    await ts.server.content.saveDraft(creationOptions, option('braid', 'hair', ['elf']), {
      author: 'test',
    });
    const result = await ts.server.content.publish({ author: 'test' });
    expect(result.issues.map((i) => i.message)).toEqual(['unknown body type elf']);
  });

  it('places the character from the starting kit and hands its items to listeners', async () => {
    const ana = await signUp(ts, 'ana@example.com');
    await publish({
      kits: [
        {
          key: 'default',
          map_id: 7,
          x: 320,
          y: 480,
          gold: 50,
          items: [{ item: 'red-potion', quantity: 3 }],
        },
      ],
    });
    const made = await create(ana, { name: 'Anika' });
    expect(made.body.character).toMatchObject({ mapId: 7 });
    const [row] = await ts.server.db.query<Record<string, unknown>>(
      'SELECT map_id, x, y, return_map_id, gold, hp, mp FROM characters WHERE id = $1',
      [made.body.character.id],
    );
    expect(row).toEqual({
      map_id: 7,
      x: 320,
      y: 480,
      return_map_id: 7,
      gold: 50,
      hp: null,
      mp: null,
    });
    expect(seen.created).toEqual([
      {
        characterId: made.body.character.id,
        accountId: expect.any(Number),
        startingItems: [{ item: 'red-potion', quantity: 3 }],
      },
    ]);
  });
});

describe('deleting and restoring', () => {
  async function anika() {
    const cookie = await signUp(ts, 'ana@example.com');
    const id = (await create(cookie, { name: 'Anika' })).body.character.id as number;
    return { cookie, id };
  }

  it('soft deletes after the name is typed, freeing the slot and the name', async () => {
    const { cookie, id } = await anika();
    expect(await call(cookie, 'POST', `/${id}/delete`, { confirmName: 'Anik' })).toMatchObject({
      status: 400,
      body: { error: 'wrong_name' },
    });
    const removed = await call(cookie, 'POST', `/${id}/delete`, { confirmName: 'anika' });
    expect(removed.status).toBe(200);
    const until = new Date(removed.body.restorableUntil).getTime();
    expect(until - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
    expect(until - Date.now()).toBeLessThan(7.1 * 86_400_000);
    expect((await call(cookie, 'GET', '/')).body.characters).toEqual([]);
    expect(seen.deleted).toEqual([{ characterId: id, accountId: expect.any(Number) }]);
    // Slot 0 and the name are free again.
    expect((await create(cookie, { name: 'Anika' })).body.character.slot).toBe(0);
  });

  it('asks for the second password once per session before a delete (B3.1b)', async () => {
    const { cookie, id } = await anika();
    const accounts = (path: string, body: unknown, as = cookie) =>
      fetch(ts.server.url(`/api/accounts${path}`), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: as },
        body: JSON.stringify(body),
      });
    expect((await accounts('/second-password', { secondPassword: '135790' })).status).toBe(200);
    // A new session of the same account has not typed it yet.
    const login = await accounts('/login', {
      email: 'ana@example.com',
      password: 'correct horse battery',
    });
    const fresh = login.headers.get('set-cookie')!.split(';')[0]!;
    expect(await call(fresh, 'POST', `/${id}/delete`, { confirmName: 'Anika' })).toMatchObject({
      status: 403,
      body: {
        error: 'second_password_required',
        messageKey: 'accounts.error.second_password_required',
      },
    });
    expect((await call(fresh, 'GET', '/')).body.characters).toHaveLength(1);
    expect(
      (await accounts('/second-password/verify', { secondPassword: '135790' }, fresh)).status,
    ).toBe(200);
    expect((await call(fresh, 'POST', `/${id}/delete`, { confirmName: 'Anika' })).status).toBe(200);
    // Where the game requires one, an account without it sets one first.
    await ts.server.settings.set('accounts', { secondPassword: 'required' });
    const bo = await signUp(ts, 'bo@example.com');
    const boId = (await create(bo, { name: 'Bodo' })).body.character.id as number;
    expect((await call(bo, 'POST', `/${boId}/delete`, { confirmName: 'Bodo' })).body.error).toBe(
      'second_password_unset',
    );
  });

  it("refuses to delete another account's character or one in the game", async () => {
    const { id } = await anika();
    const bo = await signUp(ts, 'bo@example.com');
    expect(await call(bo, 'POST', `/${id}/delete`, { confirmName: 'Anika' })).toMatchObject({
      status: 404,
      body: { error: 'not_found' },
    });
    const ana = await signUp(ts, 'ana2@example.com');
    const online = (await create(ana, { name: 'Online' })).body.character.id as number;
    await ts.server.sessions.claim(online);
    expect(await call(ana, 'POST', `/${online}/delete`, { confirmName: 'Online' })).toMatchObject({
      status: 409,
      body: { error: 'online' },
    });
  });

  it('lets a GM restore inside the window, and says so when the name was taken', async () => {
    const { cookie, id } = await anika();
    await call(cookie, 'POST', `/${id}/delete`, { confirmName: 'Anika' });
    expect(await command('characters.deleted', { name: 'anika' })).toMatchObject({
      ok: true,
      output: expect.stringMatching(new RegExp(`^#${id} Anika \\(account \\d+, level 1\\)`)),
    });
    const bo = await signUp(ts, 'bo@example.com');
    const taker = (await create(bo, { name: 'Anika' })).body.character.id as number;
    expect(await command('characters.restore', { id })).toEqual({
      ok: false,
      error: 'The name Anika is already taken.',
    });
    await call(bo, 'POST', `/${taker}/delete`, { confirmName: 'Anika' });
    expect(await command('characters.restore', { id })).toEqual({
      ok: true,
      output: 'restored Anika to slot 0',
    });
    expect((await call(cookie, 'GET', '/')).body.characters).toMatchObject([{ id, slot: 0 }]);
    expect(seen.restored).toEqual([{ characterId: id, accountId: expect.any(Number) }]);
    const audit = await ts.server.db.query<{ actor: string; action: string; target: string }>(
      "SELECT actor, action, target FROM core_audit_log WHERE action = 'characters.restore'",
    );
    expect(audit).toEqual([
      { actor: 'gm-test', action: 'characters.restore', target: `character:${id}` },
    ]);
  });

  it('restores into the lowest free slot when the old one was reused', async () => {
    const { cookie, id } = await anika();
    await call(cookie, 'POST', `/${id}/delete`, { confirmName: 'Anika' });
    await create(cookie, { name: 'Brann' }); // takes slot 0
    expect(await command('characters.restore', { id })).toMatchObject({
      output: 'restored Anika to slot 1',
    });
  });

  it('never counts a test play character (B4.8b) as holding a slot or a name', async () => {
    const { cookie, id } = await anika();
    await call(cookie, 'POST', `/${id}/delete`, { confirmName: 'Anika' });
    const [row] = await ts.server.db.query<{ account_id: number }>(
      'SELECT account_id FROM characters WHERE id = $1',
      [id],
    );
    const accountId = row!.account_id;
    // A test play of hers is open: its character sits in slot 0, under the same name.
    const api = (ts.server as unknown as { loaded: Map<string, { api: unknown }> }).loaded.get(
      'characters',
    )!.api as CharactersApi;
    const test = await api.service.createTest(Number(accountId), 'Anika');
    expect(await command('characters.restore', { id })).toEqual({
      ok: true,
      output: 'restored Anika to slot 0',
    });
    // Renaming to a test character's name is fine; deleting one through the routes is not.
    const bo = await signUp(ts, 'bo@example.com');
    const boId = (await create(bo, { name: 'Bodil' })).body.character.id as number;
    const tester = await api.service.createTest(Number(accountId), 'Testerin');
    expect(
      await api.service.rename(boId, 'Testerin', { actor: 'gm-test', reason: 'test' }),
    ).toMatchObject({ name: 'Testerin' });
    expect(
      await call(cookie, 'POST', `/${test.id}/delete`, { confirmName: 'Anika' }),
    ).toMatchObject({ status: 404 });
    expect(await command('characters.deleted', {})).toMatchObject({
      output: 'no restorable characters',
    });
    expect(await api.service.removeTest(tester.id)).toBe(true);
  });

  it('purges characters past the window; they can no longer be restored', async () => {
    const { cookie, id } = await anika();
    await call(cookie, 'POST', `/${id}/delete`, { confirmName: 'Anika' });
    expect(await command('characters.purge', {})).toEqual({ ok: true, output: 'purged 0' });
    await ts.server.db.query(
      "UPDATE characters SET deleted_at = now() - interval '8 days' WHERE id = $1",
      [id],
    );
    expect(await command('characters.deleted', {})).toMatchObject({
      output: 'no restorable characters',
    });
    expect(await command('characters.restore', { id })).toEqual({
      ok: false,
      error: 'That character cannot be restored any more.',
    });
    expect(await command('characters.purge', {})).toEqual({ ok: true, output: 'purged 1' });
    expect(seen.purged).toEqual([{ characterId: id, accountId: expect.any(Number) }]);
    expect(
      await ts.server.db.query('SELECT 1 FROM character_appearance WHERE character_id = $1', [id]),
    ).toEqual([]);
  });

  it('gates the GM commands behind the restore permission', async () => {
    const result = await ts.server.commands.execute(
      'characters.restore',
      { id: 1 },
      { kind: 'gm', id: 'helper', roles: ['helper'] },
    );
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/permission/) });
  });
});
