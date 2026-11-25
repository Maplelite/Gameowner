import { afterEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { defineModule, standardEvents, type ModuleContext } from '@mmorpg/sdk';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { PaperdollApi } from '@mmorpg/module-paperdoll';
import { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import {
  bagMessage,
  depositItem,
  equipItem,
  itemSource,
  layoutMessage,
  moveItem,
  refusedMessage,
  unequipItem,
  type InventoryApi,
} from '../src/index.js';
import {
  ARROW,
  BOW,
  COSTUME_HAT,
  GREATSWORD,
  HIGH_HELM,
  MODULES,
  POTION,
  refusal,
  RING,
  SHIELD,
  start,
  STR_HELM,
  SWORD,
  worldContent,
} from './support.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';
import type { TestServer } from '../../../tests/support/server.js';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { ItemsApi } from '@mmorpg/module-items';

let ts: TestServer;
let inv: InventoryApi;
let items: ItemsApi;
let chars: CharactersApi;
let fight: CombatApi;
let worldApi: WorldApi;
let looks: PaperdollApi;
let effects: ModuleContext['effects'];
let events$: ModuleContext['events'];
const events: string[] = [];
const damage: number[] = [];

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      inventory: '^0.1.0',
      items: '^0.1.0',
      characters: '^0.1.0',
      combat: '^0.1.0',
      'core-world': '^0.1.0',
      paperdoll: '^0.1.0',
    },
  },
  start(c) {
    inv = c.modules.api<InventoryApi>('inventory')!;
    items = c.modules.api<ItemsApi>('items')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    fight = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    looks = c.modules.api<PaperdollApi>('paperdoll')!;
    effects = c.effects;
    events$ = c.events;
    c.events.on(standardEvents.itemEquipped, (e) => void events.push(`on ${e.slot} ${e.itemId}`));
    c.events.on(
      standardEvents.itemUnequipped,
      (e) => void events.push(`off ${e.slot} ${e.itemId}`),
    );
    c.events.on(standardEvents.entityDamaged, (e) => void damage.push(e.amount));
  },
});

const NO_REACTIONS = { knockback: 0, flinchMs: 0, blinkMs: 0, reviveBlinkMs: 0, critRate: 0 };

async function boot() {
  events.length = 0;
  damage.length = 0;
  ts = await start([...MODULES, probe], worldContent());
  await ts.server.settings.set('combat', NO_REACTIONS);
}

const clients: GameClient[] = [];
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts.server.stop();
});

async function character(email: string, name: string) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name, appearance: { body: 'male' } }),
  });
  const { character: c } = (await res.json()) as { character: { id: number } };
  return { id: c.id, cookie };
}

const tick = () => ts.server.runTick();
const ticksUntil = (cond: () => boolean, what: string) =>
  until(
    () => {
      tick();
      return cond();
    },
    5000,
    what,
  );

describe('equipping (B6.2)', () => {
  it('wears a sword: its stats go on, the weapon type and the look follow, it hits harder', async () => {
    await boot();
    const { id } = await character('ana@example.com', 'Ana');
    await chars.stats.load(id);
    const entity = worldApi.spawn(worldApi.field(1).id, { x: 100, y: 100 }, id);
    const dummy = worldApi.spawn(worldApi.field(1).id, { x: 130, y: 100 });
    fight.add(dummy, { kind: 'monster', maxHp: 10_000, radius: 12 });
    tick();
    const hit = async () => {
      damage.length = 0;
      await new Promise((r) => setTimeout(r, 1100));
      expect(fight.basicAttack(entity, { facing: 0 }).ok).toBe(true);
      await ticksUntil(() => damage.length > 0, 'a hit');
      return damage[0]!;
    };
    const bare = await hit();
    expect(bare).toBeLessThanOrEqual(5);

    const made = await inv.add(id, [{ item: SWORD }], { reason: 'pickup', other: 'ground' });
    const sword = made.value![0]!;
    const rolled = sword.stats[0]!.value;
    await inv.equip(id, 'equipment', sword.slot, undefined);
    expect(chars.stats.value(id, 'attack')).toBe(rolled);
    expect(items.weapon(id)).toBe('sword');
    expect(events).toEqual([`on weapon ${SWORD}`]);
    expect((await inv.worn(id)).weapon!.id).toBe(sword.id);
    // Drawn with the character's body type in place of {body}.
    await until(() => looks.look(id)?.weapon_main !== undefined, 3000, 'the look');
    expect(looks.look(id)!.weapon_main!.part).toBe('lpc.male.weapon_sword_longsword.longsword');
    expect(await hit()).toBeGreaterThan(bare);
    expect(damage[0]).toBeLessThanOrEqual(rolled + 10);

    // Taken off: its modifiers come off by source, the look and the weapon type go.
    await inv.unequip(id, 'weapon', undefined);
    expect(chars.stats.value(id, 'attack')).toBe(0);
    expect(items.weapon(id)).toBeUndefined();
    expect(events).toEqual([`on weapon ${SWORD}`, `off weapon ${SWORD}`]);
    await until(() => looks.look(id)?.weapon_main === undefined, 3000, 'the look');
  });

  it('checks requirements, swaps, blocks the shield with a two-hander and binds on equip', async () => {
    await boot();
    const { id } = await character('ana@example.com', 'Ana');
    await inv.add(
      id,
      [{ item: SWORD }, { item: GREATSWORD }, { item: SHIELD }, { item: HIGH_HELM }],
      { reason: 'test' },
    );
    const slotOf = async (item: number) =>
      (await inv.contents(id)).find((i) => i.itemId === item && i.place === 'bag')!.slot;
    // Level 50 needed: refused, and the helm stays where it was with nothing put on
    // (owner, equip-stat-requirements).
    await chars.stats.load(id);
    const helmSlot = await slotOf(HIGH_HELM);
    expect(await refusal(inv.equip(id, 'equipment', helmSlot, undefined))).toBe('requirements');
    expect(await slotOf(HIGH_HELM)).toBe(helmSlot);
    expect(await inv.worn(id)).toEqual({});
    expect(events).toEqual([]);
    expect(await refusal(inv.equip(id, 'equipment', await slotOf(SWORD), 'hat'))).toBe(
      'wrong_slot',
    );
    await inv.equip(id, 'equipment', await slotOf(SWORD), undefined);
    await inv.equip(id, 'equipment', await slotOf(SHIELD), undefined);
    expect(chars.stats.value(id, 'max_hp')).toBe(110);
    // The two-hander takes the sword's place and the shield comes off with it.
    const greatSlot = await slotOf(GREATSWORD);
    await inv.equip(id, 'equipment', greatSlot, undefined);
    const worn = await inv.worn(id);
    expect(Object.keys(worn)).toEqual(['weapon']);
    expect(worn.weapon!.itemId).toBe(GREATSWORD);
    expect(chars.stats.value(id, 'attack')).toBe(30);
    expect(chars.stats.value(id, 'max_hp')).toBe(100);
    // The sword it replaced went where the two-hander was.
    expect(await slotOf(SWORD)).toBe(greatSlot);
    expect(events.slice(-3).sort()).toEqual(
      [`off shield ${SHIELD}`, `off weapon ${SWORD}`, `on weapon ${GREATSWORD}`].sort(),
    );
    // A shield now takes the two-hander off.
    await inv.equip(id, 'equipment', await slotOf(SHIELD), undefined);
    expect(Object.keys(await inv.worn(id))).toEqual(['shield']);
    // Two rings: the second goes in the second ring slot; a ring binds when worn.
    await inv.unequip(id, 'shield', undefined);
    await inv.remove(id, GREATSWORD, 1, { reason: 'test' });
    await inv.remove(id, SHIELD, 1, { reason: 'test' });
    await inv.add(id, [{ item: RING, quantity: 2 }], { reason: 'test' });
    await inv.equip(id, 'equipment', await slotOf(RING), undefined);
    await inv.equip(id, 'equipment', await slotOf(RING), undefined);
    const rings = await inv.worn(id);
    expect([rings.ring_1?.itemId, rings.ring_2?.itemId]).toEqual([RING, RING]);
    expect(rings.ring_1!.bound && rings.ring_2!.bound).toBe(true);
    // A potion is not worn; a full bag keeps what would come off.
    await inv.add(id, [{ item: POTION }], { reason: 'test' });
    expect(await refusal(inv.equip(id, 'consumable', 0, undefined))).toBe('not_wearable');
    await inv.add(id, [{ item: SWORD, quantity: 2 }], { reason: 'test' });
    // The helm and three swords fill the four slots.
    expect(
      (await inv.contents(id)).filter((i) => i.place === 'bag' && i.tab === 'equipment'),
    ).toHaveLength(4);
    expect(await refusal(inv.unequip(id, 'ring_1', undefined))).toBe('bag_full');
    expect((await inv.worn(id)).ring_1?.itemId).toBe(RING);
  });

  it('costumes are looks only, drawn over gear, and stats reset takes off what is no longer met', async () => {
    await boot();
    const { id } = await character('ana@example.com', 'Ana');
    await chars.stats.load(id);
    worldApi.spawn(worldApi.field(1).id, { x: 100, y: 100 }, id);
    // A source that adds to every worn item (as enhancement's scrolls do): never to a costume.
    const off = inv.equipModifiers.register('test.bonus', () => [
      { stat: 'attack', stage: 'flat', value: 5 },
    ]);
    await inv.add(id, [{ item: COSTUME_HAT }, { item: STR_HELM }], { reason: 'test' });
    const hat = (await inv.contents(id)).find((i) => i.itemId === COSTUME_HAT)!;
    await inv.equip(id, hat.tab, hat.slot, undefined);
    expect((await inv.worn(id)).costume_hat!.itemId).toBe(COSTUME_HAT);
    expect(chars.stats.value(id, 'attack')).toBe(0);
    await until(() => looks.look(id)?.hat?.part === 'lpc.hat.wizard', 3000, 'the costume');
    // 50 STR for the helm: given through a buff, it goes on; without it, it comes off.
    chars.stats.addModifier(id, { source: 'test', stat: 'str', stage: 'flat', value: 46 });
    const helm = (await inv.contents(id)).find((i) => i.itemId === STR_HELM)!;
    await inv.equip(id, helm.tab, helm.slot, undefined);
    expect((await inv.worn(id)).hat!.itemId).toBe(STR_HELM);
    expect(chars.stats.value(id, 'attack')).toBe(5);
    // The helmet empties the hair layer; the costume hat (items' source, 200) is drawn over
    // the helmet (inventory's, 100).
    expect(await inv.look(id)).toEqual({ hat: { part: 'lpc.hat.helmet' }, hair_front: null });
    await new Promise((r) => setTimeout(r, 100));
    expect(looks.look(id)!.hat!.part).toBe('lpc.hat.wizard');
    // The costume off: the helmet shows.
    await inv.unequip(id, 'costume_hat', undefined);
    await until(() => looks.look(id)?.hat?.part === 'lpc.hat.helmet', 3000, 'the helmet');
    off();
    expect(chars.stats.value(id, 'attack')).toBe(0);
    // Points given back (the event, as characters sends it): the helm comes off.
    chars.stats.removeBySource(id, 'test');
    await events$.emitAndWait(standardEvents.characterStatsReset, { characterId: id, ap: 0 });
    expect((await inv.worn(id)).hat).toBeUndefined();
    expect(await inv.count(id, STR_HELM)).toBe(1);
  });

  it('draws worn gear for the body type the salon gives', async () => {
    await boot();
    const { id } = await character('ana@example.com', 'Ana');
    await chars.stats.load(id);
    worldApi.spawn(worldApi.field(1).id, { x: 100, y: 100 }, id);
    const made = await inv.add(id, [{ item: SHIELD }], { reason: 'test' });
    await inv.equip(id, 'equipment', made.value![0]!.slot, undefined);
    await until(
      () => looks.look(id)?.shield?.part === 'lpc.male.shield_kite.kite_blue_blue',
      3000,
      'the male shield',
    );
    await chars.service.changeAppearance(
      id,
      { body: 'female' },
      { actor: 'test', categories: ['body'] },
    );
    await until(
      () => looks.look(id)?.shield?.part === 'lpc.female.shield_kite.kite_blue_blue',
      3000,
      'the female shield',
    );
  });

  it('puts gear back on as the stats load, under its instance id', async () => {
    await boot();
    const { id } = await character('ana@example.com', 'Ana');
    const made = await inv.add(id, [{ item: SWORD }], { reason: 'test' });
    await inv.equip(id, 'equipment', made.value![0]!.slot, undefined);
    const attack = chars.stats.value(id, 'attack');
    await inv.forget(id);
    await chars.stats.unload(id);
    await chars.stats.load(id);
    expect(chars.stats.value(id, 'attack')).toBe(attack);
    expect(items.weapon(id)).toBe('sword');
    expect(chars.stats.removeBySource(id, itemSource(made.value![0]!.id))).toBe(1);
  });

  it('spends ammo per shot, adds its attack, refunds a cancel and saves it', async () => {
    await boot();
    const { id } = await character('ana@example.com', 'Ana');
    await chars.stats.load(id);
    await inv.add(id, [{ item: ARROW, quantity: 3 }, { item: BOW }], { reason: 'shop' });
    const c = { source: null, target: null, data: { characterId: id } };
    const costs = (amount: number) => [{ type: 'ammo', params: { ammo: 'arrow', amount } }];
    expect(effects.checkCosts(costs(4), c).ok).toBe(false);
    expect(effects.checkCosts(costs(2), c).ok).toBe(true);
    expect(effects.commitCosts(costs(2), c)).toEqual([{ stat: 'attack', stage: 'flat', value: 3 }]);
    expect(await inv.count(id, ARROW)).toBe(1);
    effects.refundCosts(costs(2), c);
    expect(await inv.count(id, ARROW)).toBe(3);
    effects.commitCosts(costs(3), c);
    // Out of ammo: refused, so nothing is spent (owner, ammo-or-quiver).
    expect(effects.checkCosts(costs(1), c)).toMatchObject({
      ok: false,
      reason: 'inventory.error.no_ammo',
    });
    // Not saved yet; leaving the world saves it, and the ledger sums the shots up.
    expect(
      (await ts.server.db.query('SELECT 1 FROM inventory_items WHERE item_id = $1', [ARROW]))
        .length,
    ).toBe(1);
    await inv.forget(id);
    expect(
      (await ts.server.db.query('SELECT 1 FROM inventory_items WHERE item_id = $1', [ARROW]))
        .length,
    ).toBe(0);
    const [line] = await ts.server.db.query<{ quantity: number; reason: string; to_owner: string }>(
      `SELECT quantity, reason, to_owner FROM inventory_ledger WHERE reason = 'ammo'`,
    );
    expect(line).toEqual({ quantity: 3, reason: 'ammo', to_owner: 'gone' });
    // A monster needs no ammo, and a turned-off ammo type needs none either.
    expect(effects.checkCosts(costs(1), { source: null, target: null }).ok).toBe(true);
    expect(
      effects.checkCosts([{ type: 'ammo', params: { ammo: 'bullet', amount: 1 } }], c).ok,
    ).toBe(true);
  });

  it('serves the client: the bag, equipping by message, refusals and repeated ids', async () => {
    await boot();
    const { id, cookie } = await character('ana@example.com', 'Ana');
    await inv.add(id, [{ item: SWORD }, { item: POTION, quantity: 5 }], { reason: 'test' });
    const res = await fetch(ts.server.url('/api/accounts/ticket'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: '{}',
    });
    const { ticket } = (await res.json()) as { ticket: string };
    const client = new GameClient();
    clients.push(client);
    let entered = false;
    let layout: unknown;
    const bags: { items: { item: number; place: number; tab: string; slot: number }[] }[] = [];
    const refused: { request: string; messageKey: string }[] = [];
    client.on(enteredWorld, () => (entered = true));
    client.on(layoutMessage, (m) => (layout = m));
    client.on(bagMessage, (m) => void bags.push(m));
    client.on(refusedMessage, (m) => void refused.push(m));
    client.register(enterWorld, moveItem, equipItem, unequipItem, depositItem);
    await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
    client.send(enterWorld, { characterId: id });
    client.flush();
    await ticksUntil(() => entered && bags.length > 0 && layout !== undefined, 'entered');
    expect(
      bags
        .at(-1)!
        .items.map((i) => i.item)
        .sort(),
    ).toEqual([SWORD, POTION]);
    // Equip by message: the next bag shows it worn (place 1) on the weapon slot.
    client.send(equipItem, { request: 'r1', tab: 'equipment', slot: 0, to: '' });
    client.flush();
    await ticksUntil(() => bags.at(-1)!.items.some((i) => i.place === 1), 'worn');
    expect(bags.at(-1)!.items.find((i) => i.item === SWORD)).toMatchObject({ tab: 'weapon' });
    // The same request id again does nothing (it was applied).
    const seen = bags.length;
    client.send(unequipItem, { request: 'r1', slot: 'weapon', to: 0xffff });
    client.flush();
    await ticksUntil(() => bags.length > seen, 'the bag again');
    expect(bags.at(-1)!.items.find((i) => i.item === SWORD)).toMatchObject({ tab: 'weapon' });
    // A refusal comes with its string key, then the truth.
    client.send(moveItem, { request: 'r2', tab: 'consumable', from: 9, to: 1 });
    client.flush();
    await ticksUntil(() => refused.length > 0, 'a refusal');
    expect(refused).toEqual([{ request: 'r2', messageKey: 'inventory.error.empty', params: [] }]);
    // Another module's request ids are not the client's: a client id cannot block them.
    client.send(moveItem, { request: 'starting-kit', tab: 'consumable', from: 0, to: 3 });
    client.flush();
    await ticksUntil(
      () => bags.at(-1)!.items.some((i) => i.item === POTION && i.slot === 3),
      'moved',
    );
    expect(
      (await inv.add(id, [{ item: POTION }], { reason: 'kit', request: 'starting-kit' })).repeated,
    ).toBe(false);
    // Storage only while a storage keeper has it open.
    client.send(depositItem, {
      request: 'r3',
      box: 'bank',
      tab: 'consumable',
      slot: 3,
      quantity: 1,
    });
    client.flush();
    await ticksUntil(() => refused.length > 1, 'the storage refusal');
    expect(refused[1]).toMatchObject({
      request: 'r3',
      messageKey: 'inventory.error.storage_closed',
    });
    // A request id longer than any client makes is a violation, and nothing moves.
    const violations = ts.server.metrics.value('core_protocol_violations') ?? 0;
    client.send(moveItem, { request: 'x'.repeat(65), tab: 'consumable', from: 3, to: 4 });
    client.flush();
    await ticksUntil(
      () => (ts.server.metrics.value('core_protocol_violations') ?? 0) > violations,
      'the violation',
    );
    expect((await inv.contents(id)).find((i) => i.itemId === POTION && i.slot === 3)).toBeDefined();
    expect(refused).toHaveLength(2);
  });
});
