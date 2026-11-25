import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineModule, type ContentRow } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  resourceDefs,
  statDefs,
  type CharactersApi,
  type StatsView,
} from '../src/index.js';
import { resetDatabase, withClient } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

let ts: TestServer;
let api: CharactersApi;

/** Reaches the characters API as a module that depends on it would (skills, items, combat). */
const user = defineModule({
  manifest: {
    id: 'stats-user',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { characters: '^0.1.0' },
  },
  start(ctx) {
    api = ctx.modules.api<CharactersApi>('characters')!;
  },
});

type StatRow = ContentRow<typeof statDefs>;
const stat = (key: string, over: Partial<StatRow> = {}) =>
  statDefs.schema.parse({ key, kind: 'base', ...over });

/** A small sample game: STR (allocatable), an HP base, max HP and MP, and a crit rating. */
const SAMPLE: StatRow[] = [
  stat('str', { label: 'stat.str', default_value: 4, ap_cost: 1, max: 999 }),
  stat('int', { default_value: 4, ap_cost: 1, max: 6 }),
  stat('hp_base', { default_value: 50, ap_cost: 1, ap_gain: 20 }),
  stat('max_hp', { kind: 'derived', formula: 'stat(hp_base) + stat(str) * 5 + level * 10' }),
  stat('max_mp', { kind: 'derived', formula: 'stat(int) * 10' }),
  stat('crit', { kind: 'rating', value_type: 'decimal', default_value: 5 }),
];

async function publish(stats: StatRow[], resources: ContentRow<typeof resourceDefs>[] = []) {
  const author = { author: 'test' };
  for (const r of stats) await ts.server.content.saveDraft(statDefs, r, author);
  for (const r of resources) await ts.server.content.saveDraft(resourceDefs, r, author);
  return ts.server.content.publish(author);
}

const RESOURCES = [
  resourceDefs.schema.parse({ key: 'hp', max_stat: 'max_hp', color: '#d33', hud_slot: 0 }),
  resourceDefs.schema.parse({ key: 'mp', max_stat: 'max_mp', color: '#36d', hud_slot: 1 }),
];

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([accounts, characters, user]);
  await ts.server.start();
  expect((await publish(SAMPLE, RESOURCES)).issues).toEqual([]);
});

afterEach(async () => {
  await ts.server.stop();
});

async function call(cookie: string, method: string, path: string, body?: unknown) {
  const res = await fetch(ts.server.url(`/api/characters${path}`), {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as StatsView & Record<string, unknown> };
}

async function newCharacter(email = 'ana@example.com', name = 'Anika') {
  const cookie = await signUp(ts, email);
  const created = await call(cookie, 'POST', '/', { name });
  return { cookie, id: (created.body.character as { id: number }).id };
}

const valueOf = (view: StatsView, key: string) => view.stats.find((s) => s.key === key)?.value;

const setAp = (id: number, ap: number) =>
  withClient((c) => c.query('UPDATE characters SET ap = $2 WHERE id = $1', [id, ap]));

describe('stats', () => {
  it('starts every base stat at its default and shows the stats window', async () => {
    const { cookie, id } = await newCharacter();
    const view = (await call(cookie, 'GET', `/${id}/stats`)).body;
    expect(view.level).toBe(1);
    expect(view.ap).toBe(0);
    expect(view.stats.find((s) => s.key === 'str')).toMatchObject({
      label: 'stat.str',
      kind: 'base',
      value: 4,
      base: 4,
      apCost: 1,
      apGain: { min: 1, max: 1 },
      modifiers: [],
    });
    // max_hp = 50 + 4 * 5 + 1 * 10.
    expect(valueOf(view, 'max_hp')).toBe(80);
    expect(valueOf(view, 'crit')).toBe(5);
    expect(view.resources).toEqual([
      {
        key: 'hp',
        label: '',
        value: 80,
        max: 80,
        color: '#d33',
        hudSlot: 0,
        icon: '',
        pips: false,
      },
      {
        key: 'mp',
        label: '',
        value: 40,
        max: 40,
        color: '#36d',
        hudSlot: 1,
        icon: '',
        pips: false,
      },
    ]);
    // Base stats are stored at creation; derived and rating stats never are.
    const rows = await withClient((c) =>
      c.query('SELECT stat_key FROM character_stats WHERE character_id = $1 ORDER BY 1', [id]),
    );
    expect(rows.rows.map((r: { stat_key: string }) => r.stat_key)).toEqual([
      'hp_base',
      'int',
      'str',
    ]);
  });

  it('adds a stat as a row that feeds a formula, with no migration (5.2.6)', async () => {
    const { cookie, id } = await newCharacter();
    const tables = () =>
      withClient((c) =>
        c.query(
          "SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = 'public'",
        ),
      );
    const columnsBefore = (await tables()).rows[0].n as number;
    const result = await publish([
      stat('cha', { label: 'stat.cha', default_value: 7, ap_cost: 1 }),
      stat('max_hp', {
        kind: 'derived',
        formula: 'stat(hp_base) + stat(str) * 5 + stat(cha) * 2 + level * 10',
      }),
    ]);
    expect(result.issues).toEqual([]);
    expect((await tables()).rows[0].n).toBe(columnsBefore);
    const view = (await call(cookie, 'GET', `/${id}/stats`)).body;
    // The character made before Charisma existed has it at its default.
    expect(view.stats.find((s) => s.key === 'cha')).toMatchObject({ label: 'stat.cha', value: 7 });
    expect(valueOf(view, 'max_hp')).toBe(80 + 14);
    // And it can be raised with AP like any other.
    await setAp(id, 1);
    await api.stats.unload(id);
    expect((await call(cookie, 'POST', `/${id}/allocate`, { stat: 'cha' })).body).toEqual({
      ap: 0,
      base: 8,
    });
  });

  it('refuses formulas that loop, read unknown stats, and resources with unknown stats', async () => {
    const result = await publish(
      [
        stat('a', { kind: 'derived', formula: 'stat(b) + 1' }),
        stat('b', { kind: 'derived', formula: 'stat(a) + 1' }),
        stat('c', { kind: 'derived', formula: 'stat(luck) * 2' }),
        stat('d', { kind: 'derived', ap_cost: 1, formula: '1' }),
      ],
      [resourceDefs.schema.parse({ key: 'rage', max_stat: 'max_rage' })],
    );
    const messages = result.issues.map((i) => i.message);
    expect(messages.some((m) => /formulas form a cycle/.test(m))).toBe(true);
    expect(messages).toContain('formula reads unknown stat luck');
    expect(messages).toContain('only base stats are allocatable');
    expect(messages).toContain('unknown max stat max_rage');
  });

  it('allocates AP: checks points, caps and allocatable stats, and saves the base value', async () => {
    const { cookie, id } = await newCharacter();
    await setAp(id, 3);
    const allocate = (stat: string, points?: number) =>
      call(cookie, 'POST', `/${id}/allocate`, { stat, points });
    expect((await allocate('hp_base', 2)).body).toEqual({ ap: 1, base: 90 });
    expect(await allocate('max_hp')).toMatchObject({
      status: 400,
      body: { error: 'not_allocatable', params: { stat: 'max_hp' } },
    });
    expect(await allocate('str', 2)).toMatchObject({
      status: 409,
      body: { error: 'not_enough_ap', params: { cost: 2 } },
    });
    await setAp(id, 5);
    expect(await allocate('int', 3)).toMatchObject({
      status: 409,
      body: { error: 'stat_capped', messageKey: 'characters.error.stat_capped' },
    });
    // The refused allocations spent nothing; the window shows the new maximum at once.
    const view = (await call(cookie, 'GET', `/${id}/stats`)).body;
    expect(valueOf(view, 'max_hp')).toBe(80 + 40);
    // A fresh load reads the saved base value.
    await api.stats.unload(id);
    expect((await api.stats.load(id)).getBase('hp_base')).toBe(90);
    // Another account cannot see or spend on this character.
    const bo = await signUp(ts, 'bo@example.com');
    expect((await call(bo, 'GET', `/${id}/stats`)).status).toBe(404);
    expect((await call(bo, 'POST', `/${id}/allocate`, { stat: 'str' })).status).toBe(404);
  });

  it('rolls a class override of the AP gain', async () => {
    const { id } = await newCharacter();
    await setAp(id, 2);
    api.stats.overrideApGain((_, stat) => (stat === 'hp_base' ? { min: 30, max: 30 } : undefined));
    expect(await api.stats.allocate(id, 'hp_base', 2)).toEqual({ ap: 0, base: 110 });
    api.stats.overrideApGain(undefined);
  });

  it('keeps max HP unstored: modifiers change it after load, and current HP follows the cap', async () => {
    const { id } = await newCharacter();
    await api.stats.load(id);
    api.stats.addModifier(id, { source: 'equip:7', stat: 'str', stage: 'flat', value: 6 });
    api.stats.addModifier(id, { source: 'buff:fort', stat: 'max_hp', stage: 'percent', value: 50 });
    // (50 + 10 * 5 + 10) * 1.5 = 165.
    expect(api.stats.value(id, 'max_hp')).toBe(165);
    expect(api.stats.resource(id, 'hp')).toEqual({ value: 165, max: 165 });
    expect(api.stats.removeBySource(id, 'buff:fort')).toBe(1);
    expect(api.stats.resource(id, 'hp')).toEqual({ value: 110, max: 110 });
    const view = await api.stats.view(id);
    expect(view.stats.find((s) => s.key === 'str')?.modifiers).toEqual([
      { source: 'equip:7', stage: 'flat', value: 6 },
    ]);
  });

  it('shows a stat with what a game setting adds to it (B5.1f), without changing the stat itself', async () => {
    const { id } = await newCharacter();
    await api.stats.load(id);
    api.stats.addModifier(id, { source: 'equip:9', stat: 'str', stage: 'flat', value: 2 });
    const before = (await api.stats.view(id)).stats.find((s) => s.key === 'str')!;
    // Another module (combat's base crit chance) adds 5 to what the window shows for str.
    const remove = api.stats.addShownBonuses(() => [
      { stat: 'str', source: 'combat.stat.base_chance', value: 5 },
    ]);
    const shown = (await api.stats.view(id)).stats.find((s) => s.key === 'str')!;
    expect(shown.value).toBe(before.value + 5);
    expect(shown.modifiers).toEqual([
      { source: 'equip:9', stage: 'flat', value: 2 },
      { source: 'combat.stat.base_chance', stage: 'flat', value: 5 },
    ]);
    // Only the window's number: the stat the formulas read is unchanged.
    expect(api.stats.value(id, 'str')).toBe(before.value);
    // A bonus of 0 is left out, and removing the provider removes the line.
    const zero = api.stats.addShownBonuses(() => [{ stat: 'str', source: 'x', value: 0 }]);
    remove();
    zero();
    const after = (await api.stats.view(id)).stats.find((s) => s.key === 'str')!;
    expect(after.value).toBe(before.value);
    expect(after.modifiers).toEqual([{ source: 'equip:9', stage: 'flat', value: 2 }]);
  });

  it('spends and restores MP, saved write-behind; HP is left to combat', async () => {
    const { id } = await newCharacter();
    await api.stats.load(id);
    expect(api.stats.spend(id, 'mp', 15)).toBe(true);
    expect(api.stats.spend(id, 'mp', 30)).toBe(false); // 25 left
    expect(api.stats.restore(id, 'mp', 100)).toBe(40);
    expect(api.stats.spend(id, 'mp', 40)).toBe(true);
    expect(() => api.stats.spend(id, 'hp', 1)).toThrow(/combat/);
    api.stats.saveHp(id, 33);
    await api.stats.unload(id); // logout saves
    const [row] = (
      await withClient((c) => c.query('SELECT hp, mp FROM characters WHERE id = $1', [id]))
    ).rows as { hp: number; mp: number }[];
    expect(row).toEqual({ hp: 33, mp: 0 });
    await api.stats.load(id);
    expect(api.stats.resource(id, 'mp')).toEqual({ value: 0, max: 40 });
  });

  it('gives monsters and pets stat blocks with the same definitions', async () => {
    const mob = api.stats.createBlock({ str: 20, hp_base: 500 }, 10);
    expect(mob.value('max_hp')).toBe(500 + 100 + 100);
  });
});

describe('the stat panel preview (B4.7)', () => {
  it('computes the draft stats of a test character for designers only', async () => {
    const player = await signUp(ts, 'pia@example.com');
    const dee = await signUp(ts, 'dee@example.com');
    await ts.server.executeCommand('accounts.role', { email: 'dee@example.com', role: 'designer' });
    // A draft change, not yet published: max HP gains a flat 100.
    await ts.server.content.saveDraft(
      statDefs,
      stat('max_hp', {
        kind: 'derived',
        formula: 'stat(hp_base) + stat(str) * 5 + level * 10 + 100',
      }),
      { author: 'test' },
    );
    const preview = { level: 10, base: { str: 7 } };
    expect((await call(player, 'POST', '/stats/preview', preview)).status).toBe(403);
    const res = await call(dee, 'POST', '/stats/preview', preview);
    expect(res.status).toBe(200);
    const stats = res.body.stats as { key: string; kind: string; base: number; value: number }[];
    const value = (key: string) => stats.find((s) => s.key === key)?.value;
    expect(value('str')).toBe(7);
    expect(value('int')).toBe(4);
    // 50 + 7 * 5 + 10 * 10 + 100
    expect(value('max_hp')).toBe(285);
    expect(stats.map((s) => s.kind).indexOf('derived')).toBeGreaterThan(
      stats.map((s) => s.key).indexOf('crit'),
    );

    // A broken draft shows its problems instead of values.
    await ts.server.content.saveDraft(
      statDefs,
      stat('max_mp', { kind: 'derived', formula: 'stat(max_hp) + stat(nope)' }),
      { author: 'test' },
    );
    const broken = await call(dee, 'POST', '/stats/preview', preview);
    expect(broken.body.stats).toEqual([]);
    expect(broken.body.problems).toEqual([
      { key: 'max_mp', message: 'formula reads unknown stat nope' },
    ]);
  });
});

describe('the stats window reset (B6.12)', () => {
  const reset = (cookie: string, id: number) => call(cookie, 'POST', `/${id}/reset-ap`, {});
  const goldOf = async (id: number) => api.gold.balance(id);

  it('has no reset in the window until the game sets a price', async () => {
    const { cookie, id } = await newCharacter();
    expect((await call(cookie, 'GET', `/${id}/stats`)).body.resetGold).toBeNull();
    await setAp(id, 3);
    await call(cookie, 'POST', `/${id}/allocate`, { stat: 'str', points: 2 });
    expect(await reset(cookie, id)).toMatchObject({ status: 409, body: { error: 'reset_off' } });
    // Nothing was given back.
    const view = (await call(cookie, 'GET', `/${id}/stats`)).body;
    expect(view.ap).toBe(1);
    expect(valueOf(view, 'str')).toBe(6);
  });

  it('takes the gold and gives every AP back, as one step', async () => {
    await ts.server.settings.set('characters', { windowResetGold: 100 });
    const { cookie, id } = await newCharacter();
    expect((await call(cookie, 'GET', `/${id}/stats`)).body.resetGold).toBe(100);
    await setAp(id, 4);
    await api.stats.unload(id);
    await call(cookie, 'POST', `/${id}/allocate`, { stat: 'str', points: 3 });
    expect(valueOf((await call(cookie, 'GET', `/${id}/stats`)).body, 'str')).toBe(7);

    // Too little gold: refused, and the AP stay spent.
    await api.gold.change(id, 60, 'test');
    expect(await reset(cookie, id)).toMatchObject({
      status: 409,
      body: { error: 'not_enough_gold', params: { amount: 100 } },
    });
    let view = (await call(cookie, 'GET', `/${id}/stats`)).body;
    expect([view.ap, valueOf(view, 'str'), await goldOf(id)]).toEqual([1, 7, 60]);

    await api.gold.change(id, 90, 'test');
    expect((await reset(cookie, id)).body).toEqual({ ap: 4, refunded: 3 });
    view = (await call(cookie, 'GET', `/${id}/stats`)).body;
    expect([view.ap, valueOf(view, 'str'), await goldOf(id)]).toEqual([4, 4, 50]);

    // Nothing left to give back: refused before any gold is taken.
    expect(await reset(cookie, id)).toMatchObject({
      status: 409,
      body: { error: 'nothing_to_reset' },
    });
    expect(await goldOf(id)).toBe(50);
  });

  it('a free reset costs nothing, and only the owner can ask', async () => {
    await ts.server.settings.set('characters', { windowResetGold: 0 });
    const { cookie, id } = await newCharacter();
    await setAp(id, 2);
    await api.stats.unload(id);
    await call(cookie, 'POST', `/${id}/allocate`, { stat: 'str', points: 2 });
    const other = await signUp(ts, 'bo@example.com');
    expect((await reset(other, id)).status).toBe(404);
    expect((await reset(cookie, id)).body).toEqual({ ap: 2, refunded: 2 });
    expect(await goldOf(id)).toBe(0);
  });
});
