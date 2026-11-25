import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  defineModule,
  standardEvents,
  type ContentRow,
  type EventDef,
  type ModuleContext,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  creationOptions,
  nameRules,
  statDefs,
  type CharactersApi,
  type CharacterSummary,
} from '../src/index.js';
import { resetDatabase, withClient } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

let ts: TestServer;
let api: CharactersApi;
let ctx: ModuleContext;
const heard: { name: string; payload: Record<string, unknown> }[] = [];
/** How many `character.purged` the probe refuses next, as a module whose purge fails. */
const failing = { purges: 0 };

/** Stands in for items and the cash shop (B6.3, B7.11): it calls the effects and the API. */
const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { characters: '^0.1.0' },
  },
  register(c) {
    const on = <T extends object>(e: EventDef<T>) =>
      c.events.on(
        e,
        (p) => void heard.push({ name: e.name, payload: { ...p } as Record<string, unknown> }),
      );
    on(standardEvents.characterRenamed);
    on(standardEvents.characterAppearanceChanged);
    on(standardEvents.characterStatsReset);
    on(standardEvents.characterPurged);
    on(standardEvents.characterRestored);
    c.events.on(standardEvents.characterPurged, () => {
      if (failing.purges > 0 && failing.purges--) throw new Error('disk full');
    });
  },
  start(c) {
    ctx = c;
    api = c.modules.api<CharactersApi>('characters')!;
  },
});

const stat = (key: string, over: Partial<ContentRow<typeof statDefs>> = {}) =>
  statDefs.schema.parse({ key, kind: 'base', ...over });

/** Four rolled stats as classic MapleStory has, an HP base, and max HP from them. */
const STATS = [
  stat('str', { default_value: 4, ap_cost: 1, roll_min: 4, roll_max: 13, max: 999 }),
  stat('dex', { default_value: 4, ap_cost: 1, roll_min: 4, roll_max: 13, tooltip_order: 1 }),
  stat('int', { default_value: 4, ap_cost: 1, roll_min: 4, roll_max: 13, tooltip_order: 2 }),
  stat('luk', { default_value: 4, ap_cost: 1, roll_min: 4, roll_max: 13, tooltip_order: 3 }),
  stat('hp_base', { default_value: 50, ap_cost: 1, ap_gain: 20 }),
  stat('cap', { default_value: 4, ap_cost: 1, max: 6 }),
  stat('max_hp', { kind: 'derived', formula: 'stat(hp_base) + stat(str) * 5' }),
];

const option = (key: string, category: string, bodyTypes: string[] = []) =>
  creationOptions.schema.parse({ key, category, part: key, body_types: bodyTypes });

const OPTIONS = [
  option('male', 'body'),
  option('female', 'body'),
  option('bangs', 'hair'),
  option('braid', 'hair', ['female']),
  option('mohawk', 'hair'),
  option('brown', 'hair_colour'),
  option('blonde', 'hair_colour'),
];

async function publish(rows: {
  stats?: ContentRow<typeof statDefs>[];
  options?: ContentRow<typeof creationOptions>[];
  rules?: ContentRow<typeof nameRules>[];
}) {
  const author = { author: 'test' };
  const c = ts.server.content;
  for (const r of rows.stats ?? []) await c.saveDraft(statDefs, r, author);
  for (const r of rows.options ?? []) await c.saveDraft(creationOptions, r, author);
  for (const r of rows.rules ?? []) await c.saveDraft(nameRules, r, author);
  const result = await c.publish(author);
  expect(result.issues).toEqual([]);
}

beforeEach(async () => {
  await resetDatabase();
  heard.length = 0;
  failing.purges = 0;
  ts = testServer([accounts, characters, probe]);
  await ts.server.start();
  await publish({ stats: STATS, options: OPTIONS });
});

afterEach(async () => {
  await ts.server.stop();
});

interface Reply {
  status: number;
  body: Record<string, unknown> & {
    error?: string;
    params?: Record<string, unknown>;
    character?: CharacterSummary;
  };
}

async function call(cookie: string, method: string, path: string, body?: unknown) {
  const res = await fetch(ts.server.url(`/api/characters${path}`), {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as Reply['body'] } as Reply;
}

let n = 0;
async function player(
  name = `Hero${++n}`,
  appearance = { body: 'male', hair: 'bangs', hair_colour: 'brown' },
) {
  const cookie = await signUp(ts, `${name.toLowerCase()}@example.com`);
  const made = await call(cookie, 'POST', '/', { name, appearance });
  expect(made.status).toBe(201);
  return { cookie, id: made.body.character!.id };
}

const base = async (id: number) => {
  const block = await api.stats.load(id);
  return Object.fromEntries(
    ['str', 'dex', 'int', 'luk', 'hp_base', 'cap'].map((k) => [k, block.getBase(k)]),
  );
};
const setAp = (id: number, ap: number) =>
  withClient((c) => c.query('UPDATE characters SET ap = $2 WHERE id = $1', [id, ap]));
const effect = (type: string, data: Record<string, unknown>, params: unknown = {}) =>
  ctx.effects.run([{ type, params }], { source: null, target: null, data });
const gm = { kind: 'gm' as const, id: 'gm-1', roles: ['admin'] };
const command = (name: string, params: unknown) => ts.server.commands.execute(name, params, gm);

describe('AP reset scroll (B3.3b)', () => {
  it('gives back exactly what was spent, keeping rolls, growth and the job', async () => {
    const { id } = await player();
    // A class's AP gain range: each point into hp_base adds a random 18 to 22. LUK costs 2.
    api.stats.overrideApGain((_c, s) => (s === 'hp_base' ? { min: 18, max: 22 } : undefined));
    const luk = STATS.find((r) => r.key === 'luk')!;
    await publish({ stats: [{ ...luk, ap_cost: 2 }] });
    const start = await base(id);
    await setAp(id, 40);
    await api.stats.allocate(id, 'hp_base', 7);
    await api.stats.allocate(id, 'str', 5);
    // Level-up growth and a stat scroll between allocations stay after the reset.
    await api.stats.raiseBase(id, 'hp_base', 13);
    await api.stats.raiseBase(id, 'dex', 2);
    await api.stats.allocate(id, 'hp_base', 3);
    await api.stats.allocate(id, 'luk', 6);
    await api.progress.setJob(id, 4);
    const spent = await base(id);
    expect(spent.hp_base).toBeGreaterThanOrEqual(start.hp_base! + 13 + 10 * 18);
    expect(spent.luk).toBe(start.luk! + 6);
    expect((await api.stats.state(id)).ap).toBe(13);
    // Prices and gains change before the scroll: it gives back what was paid and added then.
    const hpBase = STATS.find((r) => r.key === 'hp_base')!;
    await publish({
      stats: [
        { ...luk, ap_cost: 3 },
        { ...hpBase, ap_gain: 5 },
      ],
    });
    api.stats.overrideApGain(undefined);

    await effect('characters.reset-ap', { characterId: id });
    expect(await base(id)).toEqual({ ...start, hp_base: start.hp_base! + 13, dex: start.dex! + 2 });
    expect((await api.stats.state(id)).ap).toBe(40);
    expect((await api.stats.state(id)).jobId).toBe(4);
    // Saved too, not only in memory.
    const rows = await withClient((c) =>
      c.query<{ stat_key: string; base_value: number }>(
        "SELECT stat_key, base_value FROM character_stats WHERE character_id = $1 AND stat_key IN ('hp_base', 'str')",
        [id],
      ),
    );
    expect(Object.fromEntries(rows.rows.map((r) => [r.stat_key, r.base_value]))).toEqual({
      hp_base: start.hp_base! + 13,
      str: start.str,
    });
    expect(heard).toContainEqual({
      name: 'character.stats-reset',
      payload: { characterId: id, ap: 27 },
    });
    // A second scroll has nothing to give back and changes nothing.
    await expect(effect('characters.reset-ap', { characterId: id })).rejects.toMatchObject({
      code: 'nothing_to_reset',
    });
    expect((await api.stats.state(id)).ap).toBe(40);
    // Points spent again come back again, at the price paid for them (3 a point now).
    await api.stats.allocate(id, 'luk', 2);
    expect(await command('characters.reset-ap', { id })).toEqual({
      ok: true,
      output: 'gave back 6 AP, 40 free',
    });
  });

  it('gives back decimal gains with no rounding dust', async () => {
    const { id } = await player();
    api.stats.overrideApGain((_c, s) => (s === 'hp_base' ? { min: 0.1, max: 0.1 } : undefined));
    const start = (await base(id)).hp_base;
    await setAp(id, 10);
    for (let i = 0; i < 10; i++) await api.stats.allocate(id, 'hp_base', 1);
    await api.stats.raiseBase(id, 'hp_base', 0.7);
    await api.stats.resetAp(id);
    expect((await base(id)).hp_base).toBe(start! + 0.7);
  });
});

describe('AP auto-assign (B3.3b)', () => {
  it('spends new AP by weight through allocation, so a reset gives it back', async () => {
    const { id, cookie } = await player();
    const start = await base(id);
    expect(
      await call(cookie, 'PUT', `/${id}/auto-assign`, { weights: { str: 4, dex: 1 } }),
    ).toEqual({ status: 200, body: { weights: { dex: 1, str: 4 } } });
    expect(await api.progress.grantAp(id, 5)).toBe(0);
    expect(await base(id)).toMatchObject({ str: start.str! + 4, dex: start.dex! + 1 });
    // Shares round down; the rest goes to the heaviest first.
    await api.progress.grantAp(id, 3);
    expect(await base(id)).toMatchObject({ str: start.str! + 7, dex: start.dex! + 1 });
    expect((await api.stats.resetAp(id)).refunded).toBe(8);
    expect(await base(id)).toMatchObject({ str: start.str, dex: start.dex });
    // Refunded AP stays free: auto-assign only takes AP that is granted.
    expect((await api.stats.state(id)).ap).toBe(8);
  });

  it('leaves free what a stat at its maximum cannot take', async () => {
    const { id, cookie } = await player();
    await call(cookie, 'PUT', `/${id}/auto-assign`, { weights: { cap: 1 } });
    expect(await api.progress.grantAp(id, 5)).toBe(3);
    expect((await base(id)).cap).toBe(6);
  });

  it('takes only allocatable stats and sensible weights, for the owner only', async () => {
    const { id, cookie } = await player();
    const other = await player();
    const put = (weights: unknown, as = cookie) =>
      call(as, 'PUT', `/${id}/auto-assign`, { weights });
    expect((await put({ max_hp: 1 })).body.error).toBe('not_allocatable');
    expect((await put({ str: 0 })).body.error).toBe('auto_assign_invalid');
    expect((await put({ str: 1, dex: 1, int: 1, luk: 1, hp_base: 1 })).body).toMatchObject({
      error: 'auto_assign_invalid',
      params: { max: 4 },
    });
    expect((await put({ str: 1 }, other.cookie)).status).toBe(404);
    expect((await call(other.cookie, 'GET', `/${id}/auto-assign`)).status).toBe(404);
    await put({ str: 2 });
    expect((await put({})).body).toEqual({ weights: {} });
    expect(await api.progress.grantAp(id, 5)).toBe(5);
  });
});

describe('starting stats rolled by dice (B3.3b)', () => {
  it('rolls on the server, re-rolls freely, and creates the last roll', async () => {
    await ts.server.settings.set('characters', { rollTotal: 25 });
    const cookie = await signUp(ts, 'roller@example.com');
    expect((await call(cookie, 'GET', '/roll')).body).toEqual({ stats: null });
    let last: { key: string; value: number }[] = [];
    for (let i = 0; i < 20; i++) {
      last = (await call(cookie, 'POST', '/roll', {})).body.stats as typeof last;
      expect(last.map((s) => s.key)).toEqual(['str', 'dex', 'int', 'luk']);
      expect(last.reduce((t, s) => t + s.value, 0)).toBe(25);
      for (const s of last) {
        expect(s.value).toBeGreaterThanOrEqual(4);
        expect(s.value).toBeLessThanOrEqual(13);
      }
    }
    expect((await call(cookie, 'GET', '/roll')).body.stats).toEqual(last);
    // The client never sends stats: what it posts besides the name and look is ignored.
    const made = await call(cookie, 'POST', '/', {
      name: 'Roller',
      appearance: { body: 'male', hair: 'bangs', hair_colour: 'brown' },
      stats: { str: 99 },
    });
    expect(made.body.character).toMatchObject({ jobId: 0, level: 1 });
    const id = made.body.character!.id;
    expect(await base(id)).toMatchObject(Object.fromEntries(last.map((s) => [s.key, s.value])));
    expect((await base(id)).hp_base).toBe(50);
    // The roll was used up; the next character gets a fresh one.
    expect((await call(cookie, 'GET', '/roll')).body.stats).toBeNull();
  });

  it('rolls at creation when the player did not, each stat on its own without a total', async () => {
    // Defaults below the dice: a character that was not rolled would show them.
    await publish({ stats: STATS.slice(0, 4).map((r) => ({ ...r, default_value: 1 })) });
    const { id } = await player();
    const b = await base(id);
    for (const k of ['str', 'dex', 'int', 'luk']) {
      expect(b[k]).toBeGreaterThanOrEqual(4);
      expect(b[k]).toBeLessThanOrEqual(13);
      expect(Number.isInteger(b[k])).toBe(true);
    }
  });

  it('refuses half a dice range or one on a stat that is not base at publish', async () => {
    const c = ts.server.content;
    await c.saveDraft(statDefs, stat('wis', { roll_min: 3 }), { author: 'test' });
    await c.saveDraft(statDefs, stat('crit', { kind: 'rating', roll_min: 1, roll_max: 2 }), {
      author: 'test',
    });
    const result = await c.publish({ author: 'test' });
    expect(result.issues.map((i) => i.message).sort()).toEqual([
      'a dice range needs both roll_min and roll_max',
      'only base stats are rolled',
    ]);
  });
});

describe('character slots (B3.3b)', () => {
  it('has 3 free slots, and 3 more bought or earned, 6 in all', async () => {
    const { cookie, id } = await player('Anika');
    const accountId = await api.service.accountOf(id);
    await call(cookie, 'POST', '/', { name: 'Brann', appearance: OPTIONS_PICK });
    await call(cookie, 'POST', '/', { name: 'Corin', appearance: OPTIONS_PICK });
    expect(
      (await call(cookie, 'POST', '/', { name: 'Dagny', appearance: OPTIONS_PICK })).body,
    ).toMatchObject({ error: 'no_free_slot', params: { slots: 3 } });
    // The cash shop's slot coupon goes through the effect; a GM through the command.
    await effect('characters.add-slot', { characterId: id });
    expect((await call(cookie, 'GET', '/')).body).toMatchObject({
      slots: 4,
      extraSlots: 1,
      moreSlots: 2,
    });
    expect(
      (await call(cookie, 'POST', '/', { name: 'Dagny', appearance: OPTIONS_PICK })).body.character,
    ).toMatchObject({ slot: 3 });
    expect(await command('characters.add-slot', { accountId, slots: 2 })).toEqual({
      ok: true,
      output: '6 slots (3 extra)',
    });
    expect(await command('characters.add-slot', { accountId })).toEqual({
      ok: false,
      error: 'This account has all 6 character slots already.',
    });
    expect(
      (await call(cookie, 'POST', '/', { name: 'Erik', slot: 5, appearance: OPTIONS_PICK })).body
        .character,
    ).toMatchObject({ slot: 5 });
    expect(
      (await call(cookie, 'POST', '/', { name: 'Fenna', slot: 6, appearance: OPTIONS_PICK })).body
        .error,
    ).toBe('slot_invalid');
  });

  it('acts once for a payment delivered twice', async () => {
    const { id } = await player();
    const accountId = await api.service.accountOf(id);
    const by = { actor: 'cash-shop', reason: 'bought', key: 'payment-77' };
    expect((await api.service.addSlots(accountId, 1, by)).slots).toBe(4);
    expect((await api.service.addSlots(accountId, 1, by)).slots).toBe(4);
    expect((await api.service.addSlots(accountId, 1, { ...by, key: 'payment-78' })).slots).toBe(5);
  });
});

const OPTIONS_PICK = { body: 'male', hair: 'bangs', hair_colour: 'brown' };

describe('restoring one’s own deleted character (B3.3b)', () => {
  it('lists and restores the player’s own deleted characters within 7 days', async () => {
    const { cookie, id } = await player('Anika');
    const bo = await player('Bodo');
    await call(cookie, 'POST', `/${id}/delete`, { confirmName: 'Anika' });
    const list = await call(cookie, 'GET', '/deleted');
    expect(list.body.characters).toMatchObject([{ id, name: 'Anika', slot: 0, level: 1 }]);
    expect((await call(bo.cookie, 'GET', '/deleted')).body.characters).toEqual([]);
    // Not another account's character.
    expect((await call(bo.cookie, 'POST', `/${id}/restore`, {})).body.error).toBe('not_restorable');
    const restored = await call(cookie, 'POST', `/${id}/restore`, {});
    expect(restored).toMatchObject({ status: 200, body: { character: { id, slot: 0 } } });
    expect((await call(cookie, 'GET', '/')).body.characters).toMatchObject([{ id }]);
    const [audit] = await ts.server.db.query<{ actor: string }>(
      "SELECT actor FROM core_audit_log WHERE action = 'characters.restore'",
    );
    expect(audit!.actor).toMatch(/^account:\d+$/);
    // After the window it is gone.
    await call(cookie, 'POST', `/${id}/delete`, { confirmName: 'Anika' });
    await ts.server.db.query(
      "UPDATE characters SET deleted_at = now() - interval '8 days' WHERE id = $1",
      [id],
    );
    expect((await call(cookie, 'GET', '/deleted')).body.characters).toEqual([]);
    expect((await call(cookie, 'POST', `/${id}/restore`, {})).body.error).toBe('not_restorable');
  });

  it('says so when the name was taken or every slot is in use', async () => {
    const { cookie, id } = await player('Anika');
    await call(cookie, 'POST', `/${id}/delete`, { confirmName: 'Anika' });
    const taker = await player('Taker');
    await call(taker.cookie, 'POST', '/', { name: 'Anika2', appearance: OPTIONS_PICK });
    const thief = await call(taker.cookie, 'POST', '/', {
      name: 'ANIKA',
      appearance: OPTIONS_PICK,
    });
    expect((await call(cookie, 'POST', `/${id}/restore`, {})).body).toMatchObject({
      error: 'name_taken',
      messageKey: 'characters.error.name_taken',
    });
    await call(taker.cookie, 'POST', `/${thief.body.character!.id}/delete`, {
      confirmName: 'ANIKA',
    });
    for (const name of ['Brann', 'Corin', 'Dagny']) {
      await call(cookie, 'POST', '/', { name, appearance: OPTIONS_PICK });
    }
    expect((await call(cookie, 'POST', `/${id}/restore`, {})).body).toMatchObject({
      error: 'no_free_slot',
      params: { slots: 3 },
    });
    // A bought slot makes room: the character comes back in it.
    const deleted = (await api.service.deleted({ name: 'Anika' })).find((c) => c.id === id);
    await effect('characters.add-slot', { accountId: deleted!.accountId });
    const back = await call(cookie, 'POST', `/${id}/restore`, {});
    expect(back.body, JSON.stringify(back.body)).toMatchObject({ character: { id, slot: 3 } });
  });

  it('asks for the second password once per session first, as deleting does', async () => {
    const { cookie, id } = await player('Anika');
    await call(cookie, 'POST', `/${id}/delete`, { confirmName: 'Anika' });
    await fetch(ts.server.url('/api/accounts/second-password'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ secondPassword: '135790' }),
    });
    const login = await fetch(ts.server.url('/api/accounts/login'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'anika@example.com', password: 'correct horse battery' }),
    });
    const fresh = login.headers.get('set-cookie')!.split(';')[0]!;
    expect(await call(fresh, 'POST', `/${id}/restore`, {})).toMatchObject({
      status: 403,
      body: { error: 'second_password_required' },
    });
  });
});

describe('renaming (B3.3b)', () => {
  it('applies the name rules, and refuses a taken name or the same one', async () => {
    const { id } = await player('Anika');
    await player('Bodo');
    const rename = (name: string) => effect('characters.rename', { characterId: id, name });
    await expect(rename('Ana Bel')).rejects.toMatchObject({
      code: 'name_invalid',
      problem: 'characters',
    });
    await expect(rename('Zoë')).rejects.toMatchObject({ code: 'name_invalid' });
    await expect(rename('bodo')).rejects.toMatchObject({ code: 'name_taken' });
    await expect(rename('Anika')).rejects.toMatchObject({ code: 'name_same' });
    await rename('Ｖｅｒａ'); // full-width letters fold to Vera
    expect((await api.service.get(id))!.name).toBe('Vera');
    expect(heard).toContainEqual({
      name: 'character.renamed',
      payload: {
        characterId: id,
        accountId: expect.any(Number),
        name: 'Vera',
        previousName: 'Anika',
      },
    });
    const [audit] = await ts.server.db.query<{ data: unknown }>(
      "SELECT data FROM core_audit_log WHERE action = 'characters.rename'",
    );
    expect(audit!.data).toEqual({ from: 'Anika', to: 'Vera', reason: 'item' });
  });

  it('holds the old name 30 days for the character that gave it up', async () => {
    const { id } = await player('Anika');
    const bo = await player('Bodo');
    await api.service.rename(id, 'Vera', { actor: 'test' });
    // Nobody else can take Anika: not by creating, renaming or restoring.
    expect(
      (await call(bo.cookie, 'POST', '/', { name: 'anika', appearance: OPTIONS_PICK })).body,
    ).toMatchObject({ error: 'name_held', params: { name: 'anika' } });
    await expect(api.service.rename(bo.id, 'Anika', { actor: 'test' })).rejects.toMatchObject({
      code: 'name_held',
    });
    // Changing only the case holds nothing, and the character may take its old name back.
    await api.service.rename(id, 'VERA', { actor: 'test' });
    await api.service.rename(id, 'Anika', { actor: 'test' });
    expect((await api.service.get(id))!.name).toBe('Anika');
    expect(await command('characters.rename', { id: bo.id, name: 'Vera' })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/^The name Vera was just given up/),
    });
    // After 30 days the name is free.
    const hold = await ts.server.db.query<{ held_until: Date }>(
      'SELECT held_until FROM character_old_names WHERE character_id = $1',
      [id],
    );
    expect(hold.map((h) => Math.round((h.held_until.getTime() - Date.now()) / 86_400_000))).toEqual(
      [30],
    );
    await ts.server.db.query(
      "UPDATE character_old_names SET held_until = now() - interval '1 second'",
    );
    expect(await command('characters.rename', { id: bo.id, name: 'Vera' })).toEqual({
      ok: true,
      output: 'renamed Bodo to Vera',
    });
  });

  it('holds the old name for a creation that runs while the rename does', async () => {
    const { id } = await player('Anika');
    const other = await signUp(ts, 'late@example.com');
    const waiting = async (c: { query: (q: string) => Promise<{ rows: unknown[] }> }) =>
      (
        (
          await c.query(
            "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted",
          )
        ).rows[0] as { n: number }
      ).n;
    await withClient(async (c) => {
      // Something else holds the new name, so the rename stops part way, inside its lock.
      await c.query('BEGIN');
      await c.query("SELECT pg_advisory_xact_lock(hashtext('characters.name:1:vera'))");
      const renaming = api.service.rename(id, 'Vera', { actor: 'test' });
      await expect.poll(() => waiting(c), { timeout: 5000 }).toBe(1);
      // A creation of the old name waits for the rename instead of slipping past it.
      const creating = call(other, 'POST', '/', { name: 'Anika', appearance: OPTIONS_PICK });
      await expect.poll(() => waiting(c), { timeout: 5000 }).toBe(2);
      await c.query('COMMIT');
      expect(await renaming).toEqual({ name: 'Vera', previousName: 'Anika' });
      expect((await creating).body).toMatchObject({ error: 'name_held' });
    });
  });

  it('keeps a deleted character from coming back under a held name', async () => {
    const { cookie, id } = await player('Anika');
    const bo = await player('Bodo');
    await call(cookie, 'POST', `/${id}/delete`, { confirmName: 'Anika' });
    await api.service.rename(bo.id, 'Anika', { actor: 'test' });
    await api.service.rename(bo.id, 'Bodo', { actor: 'test' });
    expect((await call(cookie, 'POST', `/${id}/restore`, {})).body.error).toBe('name_held');
    // A deleted character's hold does not count (review D27: names free at once).
    await call(bo.cookie, 'POST', `/${bo.id}/delete`, { confirmName: 'Bodo' });
    expect((await call(cookie, 'POST', `/${id}/restore`, {})).status).toBe(200);
  });
});

describe('the hair and face salon (B3.3b)', () => {
  it('changes salon categories with options offered for the body', async () => {
    const { id } = await player('Anika');
    const look = (appearance: Record<string, string>, params = {}) =>
      effect('characters.change-look', { characterId: id, appearance }, params);
    await look({ hair: 'mohawk', hair_colour: 'blonde' });
    expect(await api.service.appearance(id)).toEqual({
      body: 'male',
      hair: 'mohawk',
      hair_colour: 'blonde',
    });
    expect(heard).toContainEqual({
      name: 'character.appearance-changed',
      payload: { characterId: id, accountId: expect.any(Number) },
    });
    // The body is not a salon choice; a female-only braid is not offered to a male body.
    await expect(look({ body: 'female' })).rejects.toMatchObject({
      code: 'appearance_invalid',
      params: { category: 'body' },
    });
    await expect(look({ hair: 'braid' })).rejects.toMatchObject({ params: { category: 'hair' } });
    await expect(look({ hair: 'nope' })).rejects.toMatchObject({ code: 'appearance_invalid' });
    await expect(look({ hair: 'mohawk' })).rejects.toMatchObject({ code: 'appearance_unchanged' });
    // A coupon for one category only.
    await expect(look({ hair: 'bangs' }, { categories: ['hair_colour'] })).rejects.toMatchObject({
      params: { category: 'hair' },
    });
    expect(await command('characters.look', { id, appearance: { hair: 'bangs' } })).toEqual({
      ok: true,
      output: 'body=male hair=bangs hair_colour=blonde',
    });
  });

  it('checks every choice against the body it ends with, when a coupon changes the body', async () => {
    const { id } = await player('Anika');
    const coupon = { categories: ['body', 'hair'] };
    const look = (appearance: Record<string, string>) =>
      effect('characters.change-look', { characterId: id, appearance }, coupon);
    // A braid comes with the female body it needs, whatever the order of the two.
    await look({ hair: 'braid', body: 'female' });
    expect(await api.service.appearance(id)).toMatchObject({ body: 'female', hair: 'braid' });
    // Back to the male body alone would leave the braid on it, so it is refused as hair.
    await expect(look({ body: 'male' })).rejects.toMatchObject({
      code: 'appearance_invalid',
      params: { category: 'hair' },
    });
    await look({ body: 'male', hair: 'bangs' });
    expect(await api.service.appearance(id)).toMatchObject({ body: 'male', hair: 'bangs' });
  });
});

/** Every audit entry as one line of text. */
const auditText = async () =>
  (
    await ts.server.db.query<{ text: string }>(
      "SELECT concat_ws(' ', actor, target, data::text) AS text FROM core_audit_log ORDER BY id",
    )
  ).map((l) => l.text);

describe('purging an account (B3.2b)', () => {
  it('purges every character of the account, deleted ones too, and its account rows', async () => {
    const { cookie, id } = await player('Anika');
    const accountId = await api.service.accountOf(id);
    // Null is a fine name; the log also holds null and true (JSON) the purge must keep.
    const second = (await call(cookie, 'POST', '/', { name: 'Null', appearance: OPTIONS_PICK }))
      .body.character!.id;
    await call(cookie, 'POST', `/${second}/delete`, { confirmName: 'Null' });
    expect((await call(cookie, 'POST', `/${second}/restore`, {})).status).toBe(200);
    await call(cookie, 'POST', `/${second}/delete`, { confirmName: 'Null' });
    await api.service.rename(id, 'Vera', { actor: 'gm-1' });
    await api.service.addSlots(accountId, 1, { actor: 'test' });
    await call(cookie, 'POST', '/roll', {});
    // Once the hold on Anika ends, another player takes the name: their log keeps it.
    await ts.server.db.query("UPDATE character_old_names SET held_until = now() - interval '1s'");
    const other = await player('Bodo');
    await api.service.rename(other.id, 'Anika', { actor: 'gm-1' });
    await api.stats.load(id); // in memory, as a character in play is
    heard.length = 0;

    await ctx.events.emitAndWait(standardEvents.accountPurged, { accountId });
    expect(
      heard
        .filter((h) => h.name === 'character.purged')
        .map((h) => h.payload)
        .sort((a, b) => Number(a.characterId) - Number(b.characterId)),
    ).toEqual([
      { characterId: id, accountId },
      { characterId: second, accountId },
    ]);
    const [left] = await ts.server.db.query<{ n: number }>(
      `SELECT (SELECT count(*) FROM characters WHERE account_id = $1)
        + (SELECT count(*) FROM characters_slot_grants WHERE account_id = $1)
        + (SELECT count(*) FROM characters_rolls WHERE account_id = $1)
        + (SELECT count(*) FROM character_old_names WHERE character_id = ANY($2))
        + (SELECT count(*) FROM character_stats WHERE character_id = ANY($2)) AS n`,
      [accountId, [id, second]],
    );
    expect(left!.n).toBe(0);
    expect(api.stats.ifLoaded(id)).toBeUndefined();
    expect(await api.service.get(other.id)).toMatchObject({ name: 'Anika' });
    // The audit log keeps what happened, without the names; the other player's stays whole.
    const log = await auditText();
    const about = (c: number) => new RegExp(`character:${c}\\b`);
    const mine = log.filter((l) => about(id).test(l) || about(second).test(l));
    expect(mine).toHaveLength(2); // the rename and the restore
    expect(mine.join('\n')).not.toMatch(/Anika|Vera|Null/);
    expect(log.join('\n')).toMatch(/"byPlayer": true/);
    expect(log.join('\n')).toMatch(/"reason": null/);
    const theirs = log.filter((l) => about(other.id).test(l));
    expect(theirs.join('\n')).toMatch(/"to": "Anika"/);
    expect(theirs.join('\n')).toMatch(/"from": "Bodo"/);
  });

  it('finishes on the next try when a module failed to purge a character', async () => {
    const { cookie, id } = await player('Anika');
    const accountId = await api.service.accountOf(id);
    expect(
      (await call(cookie, 'POST', '/', { name: 'Brann', appearance: OPTIONS_PICK })).status,
    ).toBe(201);
    failing.purges = 1;
    await expect(
      ctx.events.emitAndWait(standardEvents.accountPurged, { accountId }),
    ).rejects.toThrow(/disk full/);
    // The character whose purge failed, and the next one, are still there to purge again.
    expect(await api.service.list(accountId)).toHaveLength(2);
    await ctx.events.emitAndWait(standardEvents.accountPurged, { accountId });
    expect(await api.service.deleted({ accountId })).toEqual([]);
    expect(await api.service.list(accountId)).toEqual([]);
    expect((await auditText()).join('\n')).not.toMatch(/Anika|Brann/);
  });

  it('takes a purged character’s names, old ones too, out of its log entries (7-day purge)', async () => {
    const { cookie, id } = await player('Anika');
    await api.service.rename(id, 'Vera', { actor: 'gm-1' });
    const other = await player('Bodo');
    await call(cookie, 'POST', `/${id}/delete`, { confirmName: 'Vera' });
    expect((await call(cookie, 'POST', `/${id}/restore`, {})).status).toBe(200);
    await call(cookie, 'POST', `/${id}/delete`, { confirmName: 'Vera' });
    await ts.server.db.query(
      "UPDATE characters SET deleted_at = now() - interval '8 days' WHERE id = $1",
      [id],
    );
    failing.purges = 1;
    const purge = () => ts.server.executeCommand('characters.purge', {});
    expect(await purge()).toEqual({ ok: true, output: 'purged 0' });
    const row = () => ts.server.db.query('SELECT 1 FROM characters WHERE id = $1', [id]);
    expect(await row()).toHaveLength(1);
    expect(await purge()).toEqual({ ok: true, output: 'purged 1' });
    expect(await row()).toEqual([]);
    const log = await auditText();
    expect(log.filter((l) => new RegExp(`character:${id}\\b`).test(l))).toHaveLength(2);
    expect(log.join('\n')).not.toMatch(/Anika|Vera/);
    expect(await api.service.get(other.id)).toMatchObject({ name: 'Bodo' });
  });
});
