import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import {
  defineModule,
  MapGrid,
  standardEvents,
  type ContentRow,
  type ContentTypeDef,
  type EntityId,
  type ModuleContext,
} from '@mmorpg/sdk';
import { deathMessage, type CharactersApi } from '@mmorpg/module-characters';
import type { CombatApi } from '@mmorpg/module-combat';
import { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import { itemDefs, useDefs } from '@mmorpg/module-items';
import { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import { masterRolledMessage, skillDefs, type SkillsApi } from '@mmorpg/module-skills';
import { statusDefs } from '@mmorpg/module-status-effects';
import {
  bagMessage,
  refusedMessage,
  usedMessage,
  useItem,
  useSlot,
  type InventoryApi,
} from '../src/index.js';
import { MODULES, refusal, stored, worldContent } from './support.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/**
 * Item use (B6.3, design 2.20.4): potions (flat, percent, over time), buff scrolls, skill
 * and mastery books, the return scroll, gift boxes and reset scrolls, all as use rows whose
 * effects run through the effect registry; shared cooldown groups; refusals keep the item.
 */

let ts: TestServer;
let inv: InventoryApi;
let chars: CharactersApi;
let fight: CombatApi;
let worldApi: WorldApi;
let skillsApi: SkillsApi;
let effects: ModuleContext['effects'];
let probeCtx: ModuleContext;
/** Whether a connection is in the world with the character. */
const connected = (id: number) =>
  probeCtx.connections.list().some((c) => c.session.characterId === id && c.view !== null);
const used: { characterId: number; itemId: number; instanceId: number | null }[] = [];
const obtained: { itemId: number; reason: string }[] = [];
const learned: { characterId: number; skillId: number }[] = [];
const left: number[] = [];

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      inventory: '^0.1.0',
      characters: '^0.1.0',
      combat: '^0.1.0',
      'core-world': '^0.1.0',
      skills: '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.itemUsed, (e) => void used.push(e));
    c.events.on(standardEvents.itemObtained, (e) => void obtained.push(e));
    c.events.on(standardEvents.skillLearned, (e) => void learned.push(e));
    c.events.on(standardEvents.characterLeftWorld, (e) => void left.push(e.characterId));
  },
  start(c) {
    inv = c.modules.api<InventoryApi>('inventory')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    fight = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    skillsApi = c.modules.api<SkillsApi>('skills')!;
    effects = c.effects;
    probeCtx = c;
  },
});

// Item ids; the support's own ids (1 to 14) stay as they are.
const RED = 101; // 50% of max HP
const WHITE = 102; // 30 HP, shares the `hp` cooldown group
const BLUE = 103; // 20 MP and 10% of max MP, its own group
const ELIXIR = 104; // 30 HP and 20 MP, each over 3 s
const MIGHT_SCROLL = 105; // a buff scroll
const TOME = 106; // a skill book
const MASTERY = 107; // mastery book: master level 3, sure, needs skill level 1
const MASTERY_HARD = 108; // master level 3, needs skill level 3
const MASTERY_LUCKLESS = 109; // master level 3, never works
const RETURN = 110; // return scroll
const GIFT = 111; // gift box: 3 white potions and a sword
const AP_RESET = 112;
const SP_RESET = 113;
const EGG = 114; // its effect's module is not here
const SAGE_BOOK = 115; // level 30 to read
const QUIET = 116; // only out of combat
const HASTE_GIFT = 117; // a gift box with a 5 s cooldown: a sword
const RED_WAIT = 118; // 50% of max HP, a 2 s wait shared with WHITE_WAIT
const WHITE_WAIT = 119;
const TEACH_THEN_GIVE = 120; // teaches TOME_SKILL, then gives a sword
const GIVE_THEN_TEACH = 121; // gives 3 white potions, then teaches TOME_SKILL
const REVIVE = 122; // for the dead only: back with half the HP
const CHARM = 123; // no use: kept in the bag, it saves the EXP on death
const QUICK = 124; // a potion with the demo's 0.15 s wait

const TOME_SKILL = 13;
const FIELD = 1;
const TOWN = 2;

const parse = <D extends ContentTypeDef>(def: D, row: Record<string, unknown>) =>
  def.schema.parse(row) as ContentRow<D>;

function content(): [ContentTypeDef, Record<string, unknown>][] {
  const use = (
    key: string,
    row: Record<string, unknown>,
  ): [ContentTypeDef, Record<string, unknown>] => [useDefs, { key, ...row }];
  const item = (id: number, use: string, row: Record<string, unknown> = {}) =>
    [itemDefs, { id, kind: 'consumable', max_stack: 100, use, ...row }] as [
      ContentTypeDef,
      Record<string, unknown>,
    ];
  const rows = worldContent().filter(([def, row]) => !(def === maps && row.id === FIELD));
  rows.push(
    [maps, { id: FIELD, width: 40, height: 30, return_map: TOWN }],
    [maps, { id: TOWN, width: 20, height: 20, spawn_x: 200, spawn_y: 210 }],
    ...chunkRows(TOWN, new MapGrid({ width: 20, height: 20, tileSize: 32 })).map(
      (r): [ContentTypeDef, Record<string, unknown>] => [mapChunks, r],
    ),
    [
      statusDefs,
      {
        key: 'might',
        category: 'buff',
        duration_ms: 60_000,
        modifiers: [{ stat: 'attack', stage: 'flat', value: 10 }],
      },
    ],
    [
      statusDefs,
      { key: 'stun', category: 'crowd_control', duration_ms: 60_000, blocks: ['move', 'items'] },
    ],
    [
      skillDefs,
      { id: TOME_SKILL, name: 'skill.tome', job: 0, book: true, max_level: 3, master_level: 1 },
    ],
    use('red', {
      cooldown_group: 'hp',
      effects: [{ type: 'combat.heal', params: { percent: 50 } }],
    }),
    use('white', {
      cooldown_group: 'hp',
      effects: [{ type: 'combat.heal', params: { amount: 30 } }],
    }),
    use('blue', { effects: [{ type: 'characters.restore', params: { amount: 20, percent: 10 } }] }),
    use('elixir', {
      effects: [
        { type: 'combat.heal', params: { amount: 30, over_ms: 3000 } },
        { type: 'characters.restore', params: { resource: 'mp', amount: 20, over_ms: 3000 } },
      ],
    }),
    use('might', { effects: [{ type: 'status-effects.apply', params: { status: 'might' } }] }),
    use('tome', { effects: [{ type: 'skills.teach', params: { skill: TOME_SKILL } }] }),
    use('mastery', {
      effects: [
        {
          type: 'skills.raise-master-level',
          params: { skill: TOME_SKILL, to: 3, success_percent: 100, required_level: 1 },
        },
      ],
    }),
    use('mastery_hard', {
      effects: [
        {
          type: 'skills.raise-master-level',
          params: { skill: TOME_SKILL, to: 3, success_percent: 100, required_level: 3 },
        },
      ],
    }),
    use('mastery_luckless', {
      effects: [
        {
          type: 'skills.raise-master-level',
          params: { skill: TOME_SKILL, to: 3, success_percent: 0, required_level: 0 },
        },
      ],
    }),
    use('return', { effects: [{ type: 'movement.return-to-town' }] }),
    use('gift', {
      effects: [
        { type: 'inventory.give', params: { items: [{ item: WHITE, quantity: 3 }, { item: 1 }] } },
      ],
    }),
    use('haste_gift', {
      cooldown_ms: 5000,
      effects: [{ type: 'inventory.give', params: { items: [{ item: 1 }] } }],
    }),
    use('red_wait', {
      cooldown_group: 'hp_wait',
      cooldown_ms: 2000,
      effects: [{ type: 'combat.heal', params: { percent: 50 } }],
    }),
    use('white_wait', {
      cooldown_group: 'hp_wait',
      cooldown_ms: 2000,
      effects: [{ type: 'combat.heal', params: { amount: 30 } }],
    }),
    use('teach_then_give', {
      effects: [
        { type: 'skills.teach', params: { skill: TOME_SKILL } },
        { type: 'inventory.give', params: { items: [{ item: 1 }] } },
      ],
    }),
    use('give_then_teach', {
      effects: [
        { type: 'inventory.give', params: { items: [{ item: WHITE, quantity: 3 }] } },
        { type: 'skills.teach', params: { skill: TOME_SKILL } },
      ],
    }),
    use('revive', {
      conditions: { condition: 'combat.dead' },
      effects: [{ type: 'characters.revive', params: { hp_percent: 50 } }],
    }),
    use('quick', {
      cooldown_group: 'potion',
      cooldown_ms: 150,
      effects: [{ type: 'combat.heal', params: { amount: 5 } }],
    }),
    use('ap_reset', { effects: [{ type: 'characters.reset-ap' }] }),
    use('sp_reset', { effects: [{ type: 'skills.reset-sp' }] }),
    use('egg', { effects: [{ type: 'pets.hatch', params: { pet: 1 } }] }),
    use('quiet', {
      conditions: { not: { condition: 'combat.in-combat' } },
      effects: [{ type: 'combat.heal', params: { amount: 1 } }],
    }),
    item(RED, 'red'),
    item(WHITE, 'white'),
    item(BLUE, 'blue'),
    item(ELIXIR, 'elixir'),
    item(MIGHT_SCROLL, 'might'),
    item(TOME, 'tome', { max_stack: 1 }),
    item(MASTERY, 'mastery', { max_stack: 1 }),
    item(MASTERY_HARD, 'mastery_hard', { max_stack: 1 }),
    item(MASTERY_LUCKLESS, 'mastery_luckless', { max_stack: 1 }),
    item(RETURN, 'return'),
    item(GIFT, 'gift', { max_stack: 1 }),
    item(AP_RESET, 'ap_reset'),
    item(SP_RESET, 'sp_reset'),
    item(EGG, 'egg'),
    item(SAGE_BOOK, 'tome', { max_stack: 1, level: 30 }),
    item(QUIET, 'quiet'),
    item(HASTE_GIFT, 'haste_gift'),
    item(RED_WAIT, 'red_wait'),
    item(WHITE_WAIT, 'white_wait'),
    item(TEACH_THEN_GIVE, 'teach_then_give', { max_stack: 1 }),
    item(GIVE_THEN_TEACH, 'give_then_teach', { max_stack: 1 }),
    item(REVIVE, 'revive'),
    item(CHARM, '', { kind: 'misc' }),
    item(QUICK, 'quick'),
  );
  return rows;
}

const clients: GameClient[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of clients.splice(0)) c.close();
  await ts.server.stop();
});

async function boot() {
  used.length = 0;
  obtained.length = 0;
  learned.length = 0;
  left.length = 0;
  await resetDatabase();
  ts = testServer([...MODULES, probe]);
  await ts.server.start();
  for (const [def, row] of content()) {
    await ts.server.content.saveDraft(def, parse(def, row), { author: 'test' });
  }
  const issues = (await ts.server.content.publish({ author: 'test' })).issues;
  expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
  // The egg's handler is missing: publish warns, and using it keeps the egg.
  expect(issues.map((i) => i.message)).toEqual([
    expect.stringContaining("'pets.hatch' has no handler"),
  ]);
  await ts.server.settings.set('combat', { knockback: 0, flinchMs: 0, blinkMs: 0 });
}

/** A player in the world through a real connection, with what its client hears. */
async function player(email: string, name: string) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name, appearance: { body: 'male' } }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  return { cookie, ...(await enter(cookie, character.id)) };
}

/** A character of the account `cookie` signs in to enters the world on a new connection. */
async function enter(cookie: string, id: number) {
  const ticket = (
    (await (
      await fetch(ts.server.url('/api/accounts/ticket'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: '{}',
      })
    ).json()) as { ticket: string }
  ).ticket;
  const client = new GameClient();
  clients.push(client);
  const heard = {
    entered: false,
    bags: 0,
    items: [] as number[],
    used: [] as { request: string; item: number; group: string; cooldownMs: number }[],
    refused: [] as {
      request: string;
      messageKey: string;
      params: { key: string; value: string }[];
    }[],
    rolls: [] as { skill: number; raised: boolean; master: number }[],
    deaths: [] as number[],
  };
  client.on(enteredWorld, () => (heard.entered = true));
  client.on(bagMessage, (m) => {
    heard.bags++;
    heard.items = m.items.map((i) => i.item);
  });
  client.on(usedMessage, (m) => void heard.used.push(m));
  client.on(refusedMessage, (m) => void heard.refused.push(m));
  client.on(masterRolledMessage, (m) => void heard.rolls.push(m));
  client.on(deathMessage, (m) => void heard.deaths.push(m.expLost));
  client.register(enterWorld, useSlot, useItem);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
  client.send(enterWorld, { characterId: id });
  client.flush();
  await ticks(() => heard.entered && heard.bags > 0, 'in the world');
  const entity = fight.entityOf(id)! as EntityId;
  expect(entity).toBeDefined();
  return { id, client, heard, entity };
}

const ticks = (cond: () => boolean, what: string) =>
  until(
    () => {
      ts.server.runTick();
      return cond();
    },
    5000,
    what,
  );

/** The bag slot of an item's first stack. */
async function slotOf(id: number, item: number) {
  const i = (await inv.contents(id)).find((x) => x.itemId === item && x.place === 'bag');
  return { tab: i!.tab, slot: i!.slot };
}

const hp = (entity: EntityId) => fight.health(entity)!.hp;
const mp = (id: number) => chars.stats.resource(id, 'mp').value;

describe('item use (B6.3)', () => {
  it('drinks a percent potion from a bag slot and by item id from the skill bar, one used up each', async () => {
    await boot();
    const p = await player('ana@example.com', 'Ana');
    await inv.add(
      p.id,
      [
        { item: RED, quantity: 5 },
        { item: BLUE, quantity: 2 },
      ],
      { reason: 'shop' },
    );
    fight.damage(p.entity, 80);
    expect(hp(p.entity)).toBe(20);
    // The bag window's double-click: half of 100 at once, one of five used up.
    const done = await inv.use(p.id, await slotOf(p.id, RED));
    expect(done.value).toMatchObject({ item: RED, consumed: true, group: 'hp', cooldownMs: 0 });
    expect(hp(p.entity)).toBe(70);
    expect(await stored(ts, p.id, RED)).toBe(4);
    // The skill bar's key: by item id, no wait (owner, combat-potions), capped at the maximum.
    await inv.use(p.id, { item: RED });
    expect(hp(p.entity)).toBe(100);
    expect(await inv.count(p.id, RED)).toBe(3);
    expect(used.map((u) => u.itemId)).toEqual([RED, RED]);
    // MP: 20 and 10% of 50.
    await chars.stats.spend(p.id, 'mp', 40);
    await inv.use(p.id, { item: BLUE });
    expect(mp(p.id)).toBe(35);
    // The ledger: used up by `use`, summed for common stacks (Review D19).
    const lines = await ts.server.db.query<{ item_id: number; quantity: number; to_owner: string }>(
      `SELECT item_id, quantity, to_owner FROM inventory_ledger WHERE reason = 'use' ORDER BY id`,
    );
    expect(lines).toEqual([
      { item_id: RED, quantity: 1, to_owner: 'used' },
      { item_id: RED, quantity: 1, to_owner: 'used' },
      { item_id: BLUE, quantity: 1, to_owner: 'used' },
    ]);
  });

  it('serves the client: use by slot and by item, the used message, refusals and repeated ids', async () => {
    await boot();
    const p = await player('ana@example.com', 'Ana');
    await inv.add(p.id, [{ item: RED, quantity: 2 }], { reason: 'shop' });
    fight.damage(p.entity, 60);
    const at = await slotOf(p.id, RED);
    p.client.send(useSlot, { request: 'u1', ...at, input: [] });
    p.client.flush();
    await ticks(() => p.heard.used.length === 1, 'used');
    expect(p.heard.used[0]).toEqual({ request: 'u1', item: RED, group: 'hp', cooldownMs: 0 });
    expect(hp(p.entity)).toBe(90);
    // The same request id again uses nothing.
    p.client.send(useSlot, { request: 'u1', ...at, input: [] });
    p.client.send(useItem, { request: 'u2', item: RED });
    p.client.flush();
    await ticks(() => p.heard.used.length === 2, 'used by item');
    expect(p.heard.used[1]!.request).toBe('u2');
    expect(await stored(ts, p.id, RED)).toBe(0);
    // None left: refused with its reason, nothing used.
    p.client.send(useItem, { request: 'u3', item: RED });
    p.client.flush();
    await ticks(() => p.heard.refused.length === 1, 'refused');
    expect(p.heard.refused[0]).toMatchObject({
      request: 'u3',
      messageKey: 'inventory.error.none_left',
    });
  });

  it('two uses of the last potion at once use it once', async () => {
    await boot();
    const p = await player('ana@example.com', 'Ana');
    await inv.add(p.id, [{ item: WHITE, quantity: 1 }], { reason: 'shop' });
    fight.damage(p.entity, 90);
    const results = await Promise.allSettled([
      inv.use(p.id, { item: WHITE }),
      inv.use(p.id, { item: WHITE }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(await refusal(Promise.reject(refused.reason))).toBe('none_left');
    expect(hp(p.entity)).toBe(40);
    expect(await stored(ts, p.id, WHITE)).toBe(0);
  });

  it('heals and restores over time: one part a second, adding up to the whole', async () => {
    await boot();
    const p = await player('ana@example.com', 'Ana');
    await inv.add(p.id, [{ item: ELIXIR, quantity: 1 }], { reason: 'shop' });
    fight.damage(p.entity, 50);
    await chars.stats.spend(p.id, 'mp', 40);
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    await inv.use(p.id, { item: ELIXIR });
    // Nothing at once.
    ts.server.runTick();
    expect([hp(p.entity), mp(p.id)]).toEqual([50, 10]);
    const after = (ms: number) => {
      now += ms;
      ts.server.runTick();
      return [hp(p.entity), mp(p.id)];
    };
    expect(after(1000)).toEqual([60, 17]);
    expect(after(1000)).toEqual([70, 23]);
    expect(after(1000)).toEqual([80, 30]);
    // Done: nothing more comes.
    expect(after(5000)).toEqual([80, 30]);
  });

  it('red and white potions share a cooldown group; blue has its own', async () => {
    await boot();
    // Potions wait 2 s here, as data on their use rows (owner, combat-potions: no wait by
    // default; boss rooms may add a short one).
    const p = await player('ana@example.com', 'Ana');
    await inv.add(
      p.id,
      [
        { item: RED_WAIT, quantity: 3 },
        { item: WHITE_WAIT, quantity: 3 },
        { item: BLUE, quantity: 3 },
      ],
      { reason: 'shop' },
    );
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    expect((await inv.use(p.id, { item: RED_WAIT })).value).toMatchObject({
      group: 'hp_wait',
      cooldownMs: 2000,
    });
    expect(await refusal(inv.use(p.id, { item: WHITE_WAIT }))).toBe('cooldown');
    expect(await refusal(inv.use(p.id, { item: RED_WAIT }))).toBe('cooldown');
    await inv.use(p.id, { item: BLUE });
    now += 1999;
    expect(await refusal(inv.use(p.id, { item: WHITE_WAIT }))).toBe('cooldown');
    now += 1;
    await inv.use(p.id, { item: WHITE_WAIT });
    expect([await inv.count(p.id, RED_WAIT), await inv.count(p.id, WHITE_WAIT)]).toEqual([2, 2]);
    expect(inv.cooldownLeft(p.id, 'hp_wait')).toBe(2000);
  });

  it('a refused use starts no cooldown: a gift box in a full bag is kept and can try again', async () => {
    await boot();
    const p = await player('ana@example.com', 'Ana');
    await inv.add(p.id, [{ item: HASTE_GIFT, quantity: 3 }], { reason: 'shop' });
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    // One box: a sword in the equipment tab (4 slots in this game); then a 5 s wait.
    await inv.use(p.id, { item: HASTE_GIFT });
    expect(await inv.count(p.id, 1)).toBe(1);
    expect(await refusal(inv.use(p.id, { item: HASTE_GIFT }))).toBe('cooldown');
    now += 5000;
    // The equipment tab full: the box refuses, is kept, and starts no wait.
    await inv.add(p.id, [{ item: 1, quantity: 3 }], { reason: 'shop' });
    expect(await refusal(inv.use(p.id, { item: HASTE_GIFT }))).toBe('bag_full');
    expect(await inv.count(p.id, HASTE_GIFT)).toBe(2);
    expect(inv.cooldownLeft(p.id, `item:${HASTE_GIFT}`)).toBe(0);
    await inv.remove(p.id, 1, 1, { reason: 'test' });
    await inv.use(p.id, { item: HASTE_GIFT });
    expect(await inv.count(p.id, HASTE_GIFT)).toBe(1);
    expect(await inv.count(p.id, 1)).toBe(4);
  });

  it('refuses and keeps the item: no handler, dead, stunned, its level, its conditions, ammo, out of the world', async () => {
    await boot();
    const p = await player('ana@example.com', 'Ana');
    await inv.add(
      p.id,
      [
        { item: EGG },
        { item: SAGE_BOOK },
        { item: QUIET },
        { item: RED, quantity: 2 },
        { item: 5, quantity: 10 }, // arrows
        { item: 1 }, // a sword
      ],
      { reason: 'shop' },
    );
    // The egg's effect has no handler: kept, with what is missing named.
    await expect(inv.use(p.id, { item: EGG })).rejects.toMatchObject({
      code: 'no_effect',
      params: { effect: 'pets.hatch' },
    });
    expect(await inv.count(p.id, EGG)).toBe(1);
    // Level 30 to read.
    expect(await refusal(inv.use(p.id, { item: SAGE_BOOK }))).toBe('requirements');
    // Only out of combat.
    fight.damage(p.entity, 5, { source: p.entity });
    expect(await refusal(inv.use(p.id, { item: QUIET }))).toBe('conditions');
    // Arrows and swords have no use.
    expect(await refusal(inv.use(p.id, { item: 5 }))).toBe('not_usable');
    expect(await refusal(inv.use(p.id, await slotOf(p.id, 1)))).toBe('not_usable');
    expect(await refusal(inv.use(p.id, { tab: 'consumable', slot: 20 }))).toBe('empty');
    // Stunned: no items.
    await effects.run([{ type: 'status-effects.apply', params: { status: 'stun' } }], {
      source: null,
      target: p.entity,
    });
    expect(await refusal(inv.use(p.id, { item: RED }))).toBe('blocked');
    await effects.run([{ type: 'status-effects.remove', params: { status: 'stun' } }], {
      source: null,
      target: p.entity,
    });
    // Dead: no items (a potion cannot bring you back).
    fight.damage(p.entity, 1000);
    expect(await refusal(inv.use(p.id, { item: RED }))).toBe('dead');
    expect(await inv.count(p.id, RED)).toBe(2);
    expect(await inv.count(p.id, QUIET)).toBe(1);
    // Out of the world: once the server has dropped the connection, one use is refused.
    p.client.close();
    await until(() => !connected(p.id), 5000, 'the connection gone');
    expect(await refusal(inv.use(p.id, { item: RED }))).toBe('not_in_world');
    expect(used).toEqual([]);
  });

  it('a buff scroll puts its status on; a return scroll takes the player to the nearest town', async () => {
    await boot();
    const p = await player('ana@example.com', 'Ana');
    await inv.add(p.id, [{ item: MIGHT_SCROLL }, { item: RETURN, quantity: 2 }], {
      reason: 'shop',
    });
    const attack = chars.stats.value(p.id, 'attack');
    await inv.use(p.id, { item: MIGHT_SCROLL });
    expect(chars.stats.value(p.id, 'attack')).toBe(attack + 10);
    // On the field: to the town's spawn point.
    expect(worldApi.spaceOf(p.entity)!.id).toBe(worldApi.field(FIELD).id);
    await inv.use(p.id, { item: RETURN });
    expect(worldApi.spaceOf(p.entity)!.id).toBe(worldApi.field(TOWN).id);
    expect(worldApi.position(p.entity)).toMatchObject({ x: 200, y: 210 });
    expect(await inv.count(p.id, RETURN)).toBe(1);
  });

  it('a skill book teaches its skill; a mastery book raises the cap with its chance and needed level', async () => {
    await boot();
    const p = await player('ana@example.com', 'Ana');
    await inv.add(
      p.id,
      [
        { item: TOME },
        { item: TOME },
        { item: TOME },
        { item: MASTERY },
        { item: MASTERY },
        { item: MASTERY_HARD },
        { item: MASTERY_LUCKLESS },
      ],
      { reason: 'shop' },
    );
    const level = async () => (await skillsApi.learned(p.id)).get(TOME_SKILL) ?? 0;
    // The book teaches level 1, up to the master level (1): a second is refused and kept.
    await inv.use(p.id, { item: TOME });
    expect(await level()).toBe(1);
    await expect(inv.use(p.id, { item: TOME })).rejects.toMatchObject({
      code: 'effect',
      key: 'skills.error.master_level',
    });
    expect(await inv.count(p.id, TOME)).toBe(2);
    // Needs the skill at level 3 first: refused before any roll, kept.
    await expect(inv.use(p.id, { item: MASTERY_HARD })).rejects.toMatchObject({
      key: 'skills.error.skill_level_too_low',
      params: { level: 3 },
    });
    expect(await inv.count(p.id, MASTERY_HARD)).toBe(1);
    // A roll that fails uses the book up all the same, and the reader is told.
    await inv.use(p.id, { item: MASTERY_LUCKLESS });
    expect(await inv.count(p.id, MASTERY_LUCKLESS)).toBe(0);
    await ticks(() => p.heard.rolls.length === 1, 'the failed roll');
    expect(p.heard.rolls[0]).toMatchObject({ skill: TOME_SKILL, raised: false, master: 1 });
    // The sure one raises the cap to 3; the next book teaches level 2.
    await inv.use(p.id, { item: MASTERY });
    await ticks(() => p.heard.rolls.length === 2, 'the raise');
    expect(p.heard.rolls[1]).toMatchObject({ raised: true, master: 3 });
    await inv.use(p.id, { item: TOME });
    expect(await level()).toBe(2);
    // Already at 3: the second mastery book is kept.
    await expect(inv.use(p.id, { item: MASTERY })).rejects.toMatchObject({
      key: 'skills.error.master_level_reached',
    });
    expect(await inv.count(p.id, MASTERY)).toBe(1);
    const log = await ts.server.db.query<{ raised: boolean; source: string }>(
      'SELECT raised, source FROM character_skill_master_log WHERE character_id = $1 ORDER BY id',
      [p.id],
    );
    expect(log).toEqual([
      { raised: false, source: `item:${MASTERY_LUCKLESS}` },
      { raised: true, source: `item:${MASTERY}` },
    ]);
  });

  it('a gift box gives its items in the same use; reset scrolls give points back', async () => {
    await boot();
    const p = await player('ana@example.com', 'Ana');
    await inv.add(p.id, [{ item: GIFT }, { item: AP_RESET }, { item: SP_RESET }], {
      reason: 'shop',
    });
    obtained.length = 0;
    await inv.use(p.id, { item: GIFT });
    expect(await inv.count(p.id, GIFT)).toBe(0);
    expect(await inv.count(p.id, WHITE)).toBe(3);
    expect(await inv.count(p.id, 1)).toBe(1);
    expect(obtained.map((o) => [o.itemId, o.reason])).toEqual([
      [WHITE, 'gift'],
      [1, 'gift'],
    ]);
    const gift = await ts.server.db.query<{ item_id: number; from_owner: string }>(
      `SELECT item_id, from_owner FROM inventory_ledger WHERE reason = 'gift' ORDER BY id`,
    );
    expect(gift.map((g) => g.from_owner)).toEqual([`item:${GIFT}`, `item:${GIFT}`]);
    // Nothing spent: the reset scrolls refuse and are kept.
    await expect(inv.use(p.id, { item: AP_RESET })).rejects.toMatchObject({
      key: 'characters.error.nothing_to_reset',
    });
    await expect(inv.use(p.id, { item: SP_RESET })).rejects.toMatchObject({
      key: 'skills.error.nothing_to_reset',
    });
    // One AP spent: the scroll gives it back and is used up.
    await chars.progress.grantAp(p.id, 1);
    await chars.stats.allocate(p.id, 'str', 1);
    const ap = chars.stats.ifLoaded(p.id)!.ap;
    await inv.use(p.id, { item: AP_RESET });
    expect(chars.stats.ifLoaded(p.id)!.ap).toBe(ap + 1);
    expect(await inv.count(p.id, AP_RESET)).toBe(0);
    expect(await inv.count(p.id, SP_RESET)).toBe(1);
  });

  it('an effect that refuses undoes the ones before it: the database, the bag and the events', async () => {
    await boot();
    const p = await player('ana@example.com', 'Ana');
    await inv.add(
      p.id,
      [
        { item: TOME },
        { item: TEACH_THEN_GIVE },
        { item: GIVE_THEN_TEACH },
        { item: 1, quantity: 4 },
      ],
      { reason: 'shop' },
    );
    const level = async () => (await skillsApi.learned(p.id)).get(TOME_SKILL) ?? 0;
    // The equipment tab is full: the skill taught first goes with the sword that cannot.
    expect(await refusal(inv.use(p.id, { item: TEACH_THEN_GIVE }))).toBe('bag_full');
    expect(await level()).toBe(0);
    expect(learned).toEqual([]);
    expect(await inv.count(p.id, TEACH_THEN_GIVE)).toBe(1);
    // Learned to its master level by the book, the skill refuses the next: the potions the
    // box gave first are gone again, from the database, the bag in memory and the client.
    await inv.use(p.id, { item: TOME });
    expect(await level()).toBe(1);
    obtained.length = 0;
    const bags = p.heard.bags;
    await expect(inv.use(p.id, { item: GIVE_THEN_TEACH })).rejects.toMatchObject({
      key: 'skills.error.master_level',
    });
    expect(await stored(ts, p.id, WHITE)).toBe(0);
    expect(await inv.count(p.id, WHITE)).toBe(0);
    expect(await inv.count(p.id, GIVE_THEN_TEACH)).toBe(1);
    expect(obtained).toEqual([]);
    await ticks(() => p.heard.bags > bags, 'the bag again');
    expect(p.heard.items).not.toContain(WHITE);
    expect(p.heard.items).toContain(GIVE_THEN_TEACH);
  });

  it('effects that write run in the use: ten books and scrolls at once do not stall the pool', async () => {
    await boot();
    // As many players as the pool has connections, each using a scroll whose effect writes
    // (refused: nothing spent): each use holds a connection, and its effect needs none more.
    const players = await Promise.all(
      Array.from({ length: 10 }, (_, i) => player(`p${i}@example.com`, `Player${i}`)),
    );
    for (const p of players) {
      await inv.add(p.id, [{ item: SP_RESET }, { item: AP_RESET }], { reason: 'shop' });
    }
    const all = Promise.allSettled(
      players.flatMap((p, i) => [inv.use(p.id, { item: i % 2 ? SP_RESET : AP_RESET })]),
    );
    const timer = new Promise<'stalled'>((r) => setTimeout(() => r('stalled'), 15_000).unref());
    const results = await Promise.race([all, timer]);
    expect(results).not.toBe('stalled');
    const done = results as PromiseSettledResult<unknown>[];
    expect(done.map((r) => r.status)).toEqual(Array(10).fill('rejected'));
    for (const r of done) {
      expect((r as PromiseRejectedResult).reason).toMatchObject({ code: 'effect' });
    }
    // The scrolls are kept and the pool still serves.
    for (const p of players) expect(await inv.count(p.id, SP_RESET)).toBe(1);
    // An SP reset that works commits with the scroll used up.
    const first = players[0]!;
    await chars.progress.grantAp(first.id, 1);
    await chars.stats.allocate(first.id, 'str', 1);
    const ap = chars.stats.ifLoaded(first.id)!.ap;
    await inv.use(first.id, { item: AP_RESET });
    expect(chars.stats.ifLoaded(first.id)!.ap).toBe(ap + 1);
    expect(await stored(ts, first.id, AP_RESET)).toBe(0);
  }, 90_000);

  it('a wait goes on while away, and a second use queued behind the first meets it', async () => {
    await boot();
    const p = await player('ana@example.com', 'Ana');
    await inv.add(
      p.id,
      [
        { item: RED_WAIT, quantity: 3 },
        { item: WHITE_WAIT, quantity: 3 },
      ],
      { reason: 'shop' },
    );
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    // Two at once: the second waits in the queue and meets the wait the first started.
    const both = await Promise.allSettled([
      inv.use(p.id, { item: RED_WAIT }),
      inv.use(p.id, { item: WHITE_WAIT }),
    ]);
    expect(both.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(await refusal(Promise.reject((both[1] as PromiseRejectedResult).reason))).toBe(
      'cooldown',
    );
    // Out and back in within the wait: still waiting.
    p.client.close();
    await until(() => left.includes(p.id), 5000, 'left the world');
    now += 1000;
    const back = await enter(p.cookie, p.id);
    expect(inv.cooldownLeft(p.id, 'hp_wait')).toBe(1000);
    expect(await refusal(inv.use(p.id, { item: WHITE_WAIT }))).toBe('cooldown');
    now += 1000;
    await inv.use(p.id, { item: WHITE_WAIT });
    expect([await inv.count(p.id, RED_WAIT), await inv.count(p.id, WHITE_WAIT)]).toEqual([2, 2]);
    back.client.close();
  });

  it('says a short wait in tenths of a second, as the demo potions wait 0.15 s', async () => {
    await boot();
    const p = await player('ana@example.com', 'Ana');
    await inv.add(p.id, [{ item: QUICK, quantity: 3 }], { reason: 'shop' });
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    await inv.use(p.id, { item: QUICK });
    now += 100;
    await expect(inv.use(p.id, { item: QUICK })).rejects.toMatchObject({
      code: 'cooldown',
      params: { seconds: 0.1 },
    });
    now += 50;
    await inv.use(p.id, { item: QUICK });
    expect(await inv.count(p.id, QUICK)).toBe(1);
    // The client hears the same through the refusal's parameters.
    p.client.send(useItem, { request: 'q1', item: QUICK });
    p.client.flush();
    await ticks(() => p.heard.refused.length === 1, 'refused');
    expect(p.heard.refused[0]).toMatchObject({
      messageKey: 'inventory.error.cooldown',
      params: [{ key: 'seconds', value: '0.2' }],
    });
  });

  it('a revive item is for the dead: it brings them back; the living cannot use it up', async () => {
    await boot();
    const p = await player('ana@example.com', 'Ana');
    await inv.add(p.id, [{ item: REVIVE, quantity: 2 }], { reason: 'shop' });
    expect(await refusal(inv.use(p.id, { item: REVIVE }))).toBe('conditions');
    fight.damage(p.entity, 1000);
    expect(fight.health(p.entity)!.dead).toBe(true);
    await inv.use(p.id, { item: REVIVE });
    expect(fight.health(p.entity)).toMatchObject({ dead: false, hp: 50 });
    expect(await inv.count(p.id, REVIVE)).toBe(1);
  });

  it('a protection charm in the bag is used up on death and the death costs no EXP', async () => {
    await boot();
    await ts.server.settings.set('inventory', { deathCharms: [CHARM] });
    const p = await player('ana@example.com', 'Ana');
    await inv.add(p.id, [{ item: CHARM }], { reason: 'shop' });
    const need = (await chars.progress.progress(p.id)).expToNext;
    await chars.progress.give(p.id, Math.floor(need / 2));
    const exp = (await chars.progress.progress(p.id)).exp;
    // First death: the charm goes, the EXP stays (the client hears it cost nothing).
    fight.damage(p.entity, 1000);
    await ticks(() => p.heard.deaths.length === 1, 'the death box');
    expect(p.heard.deaths).toEqual([0]);
    expect(await inv.count(p.id, CHARM)).toBe(0);
    expect((await chars.progress.progress(p.id)).exp).toBe(exp);
    // Back up and dead again with no charm: 10% of the level's EXP is lost.
    chars.deaths.revive(p.id, 100, 'here');
    fight.damage(p.entity, 1000);
    await ticks(() => p.heard.deaths.length === 2, 'the second death box');
    expect(p.heard.deaths[1]).toBe(Math.floor(need / 10));
    expect((await chars.progress.progress(p.id)).exp).toBe(exp - Math.floor(need / 10));
  });

  it('gives the gift of a milestone level once, and keeps it waiting while the bag is full', async () => {
    await boot();
    await ts.server.settings.set('inventory', {
      levelGifts: [
        { level: 2, items: [{ item: WHITE, quantity: 2 }] },
        { level: 3, items: [{ item: 1 }] },
      ],
    });
    const p = await player('ana@example.com', 'Ana');
    const levelUp = async () =>
      chars.progress.give(p.id, (await chars.progress.progress(p.id)).expToNext);
    await levelUp();
    expect(await inv.count(p.id, WHITE)).toBe(2);
    // Level 3's sword: the equipment tab is full, so it waits.
    await inv.add(p.id, [{ item: 1, quantity: 4 }], { reason: 'shop' });
    await levelUp();
    expect((await chars.progress.progress(p.id)).level).toBe(3);
    expect(await inv.count(p.id, 1)).toBe(4);
    // Room again, and back in the world: it comes, once.
    await inv.remove(p.id, 1, 1, { reason: 'test' });
    p.client.close();
    await until(() => left.includes(p.id), 5000, 'left the world');
    const back = await enter(p.cookie, p.id);
    await expect.poll(() => inv.count(p.id, 1), { timeout: 5000 }).toBe(4);
    const rows = await ts.server.db.query<{ level: number; given: boolean }>(
      'SELECT level, given FROM inventory_level_gifts WHERE character_id = $1 ORDER BY level',
      [p.id],
    );
    expect(rows).toEqual([
      { level: 2, given: true },
      { level: 3, given: true },
    ]);
    expect(await inv.count(p.id, WHITE)).toBe(2);
    back.client.close();
  });
});
