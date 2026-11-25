import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineModule, standardEvents, type EntityKilled } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { CharacterFailure, type CharactersApi } from '../src/index.js';
import { resetDatabase, withClient } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

let ts: TestServer;
let api: CharactersApi;
const leveled: { characterId: number; level: number; previousLevel: number }[] = [];

/** A gameplay module using the characters API, as classes, combat or parties would. */
const user = defineModule({
  manifest: {
    id: 'progress-user',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { characters: '^0.1.0' },
  },
  register(ctx) {
    ctx.events.on(standardEvents.characterLeveled, (e) => void leveled.push(e));
  },
  start(ctx) {
    api = ctx.modules.api<CharactersApi>('characters')!;
  },
});

beforeEach(async () => {
  await resetDatabase();
  leveled.length = 0;
  ts = testServer([accounts, characters, user]);
  await ts.server.start();
  // 100 EXP per level makes the arithmetic easy to follow; the cap is level 5.
  await ts.server.settings.set('characters', { expFormula: '100', levelCap: 5 });
});

afterEach(async () => {
  await ts.server.stop();
});

let names = 0;
async function newCharacter(): Promise<number> {
  const cookie = await signUp(ts, `p${++names}@example.com`);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: `Hero${names}` }),
  });
  return ((await res.json()) as { character: { id: number } }).character.id;
}

const row = (id: number) =>
  withClient(async (c) => {
    const r = await c.query('SELECT level, exp, gold, fame, ap FROM characters WHERE id = $1', [
      id,
    ]);
    const x = r.rows[0] as Record<string, string | number>;
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, Number(v)]));
  });

const gm = { kind: 'console' as const, id: 'gm-test', roles: [] };

const death = (characterId: number): EntityKilled => ({
  spaceId: 'field',
  target: 1,
  killer: 2,
  contributors: [],
  characterId,
});

describe('level and EXP', () => {
  it('levels up as far as the EXP reaches, once per level, and saves the level at once', async () => {
    const id = await newCharacter();
    expect(await api.progress.give(id, 250)).toEqual({
      level: 3,
      exp: 50,
      expToNext: 100,
      levelsGained: 2,
    });
    expect(leveled).toEqual([
      { characterId: id, level: 2, previousLevel: 1 },
      { characterId: id, level: 3, previousLevel: 2 },
    ]);
    expect(await row(id)).toMatchObject({ level: 3, exp: 50 });
    // Stats follow the level at once.
    expect((await api.stats.load(id)).getLevel()).toBe(3);
  });

  it('stops at the level cap, where EXP stays at 0', async () => {
    const id = await newCharacter();
    expect(await api.progress.give(id, 10_000)).toMatchObject({ level: 5, exp: 0, expToNext: 0 });
    expect(leveled).toHaveLength(4);
    expect(await api.progress.give(id, 500)).toMatchObject({ level: 5, exp: 0, levelsGained: 0 });
    await expect(api.progress.setLevel(id, 6)).rejects.toThrow(CharacterFailure);
  });

  it('shares kill EXP through the first distributor that answers, after the EXP rate', async () => {
    const a = await newCharacter();
    const b = await newCharacter();
    await ts.server.settings.set('characters', { expFormula: '100', levelCap: 5, expRate: 2 });
    expect(await api.progress.award({ characterId: a, amount: 30, source: 'mob:1' })).toEqual([
      { characterId: a, amount: 60 },
    ]);
    // A party splits it evenly; a distributor that passes is skipped.
    const offPass = api.progress.distributors.register('pass', () => undefined);
    const off = api.progress.distributors.register('party', (award) => [
      { characterId: a, amount: award.amount / 2 },
      { characterId: b, amount: award.amount / 2 },
    ]);
    await api.progress.award({ characterId: a, amount: 30, source: 'mob:1' });
    off();
    offPass();
    expect((await api.progress.progress(a)).exp).toBe(90);
    expect((await api.progress.progress(b)).exp).toBe(30);
  });

  it('takes EXP on death after the penalty registry, never below 0 or down a level', async () => {
    const id = await newCharacter();
    await api.progress.give(id, 150); // level 2, 50 EXP
    // 10% of the 100 EXP to the next level.
    ts.server.events.emit(standardEvents.entityKilled.name, death(id));
    await expect.poll(async () => (await api.progress.progress(id)).exp).toBe(40);
    // A protection item halves it; a PvP zone removes it.
    const protect = api.progress.deathPenalties.register('protection', () => 0.5);
    expect(await api.progress.onDeath(death(id))).toBe(5);
    const pvp = api.progress.deathPenalties.register('pvp', (d) =>
      d.killer === 99 ? 0 : undefined,
    );
    expect(await api.progress.onDeath({ ...death(id), killer: 99 })).toBe(0);
    protect();
    pvp();
    await ts.server.settings.set('characters', {
      expFormula: '100',
      levelCap: 5,
      deathExpLossPercent: 90,
    });
    expect(await api.progress.onDeath(death(id))).toBe(35);
    expect(await api.progress.progress(id)).toMatchObject({ level: 2, exp: 0 });
    await api.stats.unload(id);
    expect(await row(id)).toMatchObject({ level: 2, exp: 0 });
  });

  it('grants AP to allocate, and GM commands change EXP and level', async () => {
    const id = await newCharacter();
    expect(await api.progress.grantAp(id, 5)).toBe(5);
    expect(await ts.server.commands.execute('characters.exp', { id, amount: 120 }, gm)).toEqual({
      ok: true,
      output: 'level 2, 20/100 EXP',
    });
    expect(await ts.server.commands.execute('characters.level', { id, level: 4 }, gm)).toEqual({
      ok: true,
      output: 'level 4',
    });
    expect(await row(id)).toMatchObject({ level: 4, exp: 0, ap: 5 });
    expect(await ts.server.commands.execute('characters.level', { id, level: 9 }, gm)).toEqual({
      ok: false,
      error: 'Levels run from 1 to 5.',
    });
  });
});

describe('gold', () => {
  it('changes only through the helper, never below 0, logging every change', async () => {
    const id = await newCharacter();
    expect(await api.gold.change(id, 500, 'quest:1')).toBe(500);
    expect(await api.gold.change(id, -200, 'shop:buy:7')).toBe(300);
    await expect(api.gold.change(id, -301, 'shop:buy:8')).rejects.toMatchObject({
      code: 'not_enough_gold',
      params: { amount: 301 },
    });
    expect(await api.gold.balance(id)).toBe(300);
    const log = await withClient((c) =>
      c.query(
        'SELECT delta, balance, reason FROM character_gold_log WHERE character_id = $1 ORDER BY id',
        [id],
      ),
    );
    expect(
      log.rows.map((r: Record<string, string>) => [Number(r.delta), Number(r.balance), r.reason]),
    ).toEqual([
      [500, 500, 'quest:1'],
      [-200, 300, 'shop:buy:7'],
    ]);
  });

  it('moves gold between characters in one transaction, or not at all', async () => {
    const a = await newCharacter();
    const b = await newCharacter();
    await api.gold.change(a, 100, 'test');
    expect(await api.gold.transfer(a, b, 60, 'trade:1')).toEqual({ from: 40, to: 60 });
    await expect(api.gold.transfer(a, b, 41, 'trade:2')).rejects.toMatchObject({
      code: 'not_enough_gold',
    });
    expect([await api.gold.balance(a), await api.gold.balance(b)]).toEqual([40, 60]);
    // Inside a caller's transaction, a later failure rolls the gold back too.
    await expect(
      ts.server.db.transaction(async (tx) => {
        await api.gold.change(a, -40, 'shop:buy:9', tx);
        throw new Error('the item did not fit');
      }),
    ).rejects.toThrow('the item did not fit');
    expect(await api.gold.balance(a)).toBe(40);
    expect(await ts.server.commands.execute('characters.gold', { id: a, amount: 10 }, gm)).toEqual({
      ok: true,
      output: '50 gold',
    });
  });

  it('is written by no other code in the module than the helper', () => {
    const src = join(import.meta.dirname, '../src');
    for (const file of readdirSync(src)) {
      if (file === 'gold.ts') continue;
      const text = readFileSync(join(src, file), 'utf8');
      expect(/SET[^;]*\bgold\s*=|gold_log/i.test(text.replace(/\/\*[\s\S]*?\*\//g, '')), file).toBe(
        file === 'migrations.ts' ? /gold_log/.test(text) : false,
      );
    }
  });
});

describe('fame', () => {
  it('lets a player raise or lower another once per day, never their own', async () => {
    const a = await newCharacter();
    const b = await newCharacter();
    expect(await api.fame.adjust(a, b, 1)).toBe(1);
    await expect(api.fame.adjust(a, b, -1)).rejects.toMatchObject({ code: 'fame_used' });
    await expect(api.fame.adjust(a, a, 1)).rejects.toMatchObject({ code: 'fame_self' });
    expect(await api.fame.adjust(b, a, -1)).toBe(-1);
    // Quest rewards have no limit.
    expect(await api.fame.add(b, 5, 'quest:3')).toBe(6);
    expect(await row(b)).toMatchObject({ fame: 6 });
  });
});

describe('registries (2.9.5)', () => {
  it('relations default to players friendly and monsters enemy, until a provider answers', () => {
    const p1 = { kind: 'player' as const, id: 1 };
    const p2 = { kind: 'player' as const, id: 2 };
    const mob = { kind: 'monster' as const, id: 100 };
    const npc = { kind: 'npc' as const, id: 200 };
    expect(api.relations.get(p1, p2)).toBe('friendly');
    expect(api.relations.get(p1, mob)).toBe('enemy');
    expect(api.relations.get(mob, p1)).toBe('enemy');
    expect(api.relations.get(mob, { kind: 'monster', id: 101 })).toBe('friendly');
    expect(api.relations.get(p1, npc)).toBe('neutral');
    // A summon fights for its owner.
    expect(api.relations.get({ kind: 'monster', id: 5, owner: p1 }, mob)).toBe('enemy');
    // pvp makes players enemies in its zones; it passes on everything else.
    const off = api.relations.register('pvp', (a, b) =>
      a.kind === 'player' && b.kind === 'player' && a.id + b.id === 3 ? 'enemy' : undefined,
    );
    expect(api.relations.get(p1, p2)).toBe('enemy');
    expect(api.relations.get(p1, mob)).toBe('enemy');
    expect(api.relations.get(p1, p1)).toBe('friendly');
    off();
    expect(api.relations.get(p1, p2)).toBe('friendly');
  });

  it('groups exist only for kinds a module provides; guards allow until one refuses', () => {
    expect(api.groups.kinds()).toEqual([]);
    expect(api.groups.of(1, 'party')).toBeUndefined();
    const off = api.groups.register('party', {
      of: (id) => (id <= 2 ? { id: 'p1', members: [1, 2] } : undefined),
    });
    expect(api.groups.kinds()).toEqual(['party']);
    expect(api.groups.same(1, 2, 'party')).toBe(true);
    expect(api.groups.same(1, 3, 'party')).toBe(false);
    expect(() => api.groups.register('party', { of: () => undefined })).toThrow(
      /already registered/,
    );
    off();

    expect(api.guards.check(1, 2, 'whisper')).toBe(true);
    const block = api.guards.register('friends.block', (from, to) => !(from === 1 && to === 2));
    expect(api.guards.check(1, 2, 'trade')).toBe(false);
    expect(api.guards.check(2, 1, 'trade')).toBe(true);
    block();
    expect(api.guards.check(1, 2, 'trade')).toBe(true);
  });
});

describe('stats window', () => {
  it('shows level, EXP, fame and gold with the stats', async () => {
    const cookie = await signUp(ts, 'window@example.com');
    const created = await fetch(ts.server.url('/api/characters'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'Viewer' }),
    });
    const id = ((await created.json()) as { character: { id: number } }).character.id;
    await api.progress.give(id, 130);
    await api.gold.change(id, 77, 'test');
    const res = await fetch(ts.server.url(`/api/characters/${id}/stats`), { headers: { cookie } });
    expect(await res.json()).toMatchObject({
      level: 2,
      exp: 30,
      expToNext: 100,
      fame: 0,
      gold: 77,
    });
  });
});
