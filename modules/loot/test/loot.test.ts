import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TestServer } from '../../../tests/support/server.js';
import loot, { lootTables } from '../src/index.js';
import { wholeShares } from '../src/service.js';
import {
  clock,
  expOf,
  fakeSummons,
  kill,
  LETTER,
  MODULES,
  player,
  POTION,
  probe,
  refusal,
  RING,
  start,
  summonOwners,
  SWORD,
  type Reach,
} from './support.js';

let ts: TestServer;
let r: Reach;

afterEach(async () => {
  vi.restoreAllMocks();
  await ts.server.stop();
});

const boot = async (extra = [fakeSummons]) => {
  ts = await start([...MODULES, ...extra, probe((x) => (r = x))]);
};

const ground = () => r.loot.groundIn(r.world.field(1).id);
const goldOf = (id: number) => r.chars.gold.balance(id);

describe('loot ownership (the done-when)', () => {
  it('lets only the top damage dealer pick up for a few seconds, then anyone', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    const bo = await player(ts, r, 'boris@example.com', { x: 210, y: 200 });
    clock.freeze();
    const { drops, credit } = await r.loot.killed(
      kill(
        r,
        [
          { entity: bo.entity, damage: 30 },
          { entity: ana.entity, damage: 70 },
        ],
        { table: 'slime', killer: bo.entity },
      ),
    );
    expect(credit.top).toBe(ana.id);
    // A sword, a stack of three potions and a pile of gold, in a row around the body.
    expect(drops).toHaveLength(3);
    const [sword, potions, gold] = drops.map((id) => r.loot.item(id)!);
    expect(sword!.stack).toMatchObject({ item: SWORD, quantity: 1 });
    expect(potions!.stack).toMatchObject({ item: POTION, quantity: 3 });
    expect(gold!.stack).toBeNull();
    expect(gold!.gold).toBeGreaterThanOrEqual(10);
    expect(gold!.gold).toBeLessThanOrEqual(20);
    expect(drops.map((id) => r.loot.item(id)!.x)).toEqual([180, 200, 220]);
    for (const g of [sword, potions, gold]) expect(g!.owners).toEqual([ana.id]);

    // Bo hit the last blow, but Ana did more: they are hers for five seconds.
    expect(await refusal(r.loot.pickup(bo.id, gold!.id))).toBe('not_yours');
    await r.loot.pickup(ana.id, sword!.id);
    expect(await r.inv.count(ana.id, SWORD)).toBe(1);
    clock.pass(4_999);
    expect(await refusal(r.loot.pickup(bo.id, potions!.id))).toBe('not_yours');
    // Then free for all: Bo takes the potions and the gold.
    clock.pass(2);
    await r.loot.pickup(bo.id, potions!.id);
    await r.loot.pickup(bo.id, gold!.id);
    expect(await r.inv.count(bo.id, POTION)).toBe(3);
    expect(await goldOf(bo.id)).toBe(gold!.gold);
    expect(ground()).toEqual([]);
    // Taken once: the same item cannot be picked up again.
    expect(await refusal(r.loot.pickup(ana.id, gold!.id))).toBe('gone');
  });

  it('keeps the rolled stats of each unique item, a stack once, and writes the ledger', async () => {
    await boot();
    // Published before anyone is on the map: a map in use keeps its content until it empties.
    await ts.server.content.saveDraft(
      lootTables,
      lootTables.schema.parse({
        key: 'swords',
        entries: [
          { item: SWORD, chance: 100, min: 3, max: 3, grade: 'rare' },
          { item: POTION, chance: 100, min: 7, max: 7 },
        ],
      }),
      { author: 'test' },
    );
    expect((await ts.server.content.publish({ author: 'test' })).ok).toBe(true);
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    const { drops } = await r.loot.killed(
      kill(r, [{ entity: ana.entity, damage: 10 }], { table: 'swords' }),
    );
    // Three swords, each its own roll; seven potions in one stack.
    expect(drops).toHaveLength(4);
    const swords = drops.map((id) => r.loot.item(id)!).filter((g) => g.stack?.item === SWORD);
    expect(swords).toHaveLength(3);
    for (const s of swords) {
      expect(s.stack!.grade).toBe('rare');
      expect(s.look.color).not.toBe('');
      const attack = s.stack!.stats!.find((x) => x.stat === 'attack')!.value;
      expect(attack).toBeGreaterThanOrEqual(12);
      expect(attack).toBeLessThanOrEqual(22);
    }
    for (const id of drops) await r.loot.pickup(ana.id, id);
    const held = await r.inv.contents(ana.id);
    const heldSwords = held.filter((i) => i.itemId === SWORD);
    const attacks = (list: { stat: string; value: number }[][]) =>
      list.map((stats) => stats.find((x) => x.stat === 'attack')!.value).sort((a, b) => a - b);
    expect(attacks(heldSwords.map((i) => i.stats))).toEqual(
      attacks(swords.map((s) => s.stack!.stats!)),
    );
    expect(heldSwords.every((i) => i.grade === 'rare')).toBe(true);
    const ledger = await ts.server.db.query<{
      reason: string;
      from_owner: string;
      to_owner: string;
    }>("SELECT reason, from_owner, to_owner FROM inventory_ledger WHERE reason = 'pickup'");
    expect(ledger.length).toBeGreaterThan(0);
    expect(
      ledger.every((l) => l.from_owner === 'ground' && l.to_owner === `character:${ana.id}`),
    ).toBe(true);
  });

  it('refuses a pickup from too far, from another map, and when the bag is full', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    const far = await player(ts, r, 'far@example.com', { x: 600, y: 600 });
    const away = await player(ts, r, 'away@example.com', { x: 200, y: 200 }, 2);
    await ts.server.settings.set('loot', { ownerSeconds: 0 });
    const { drops } = await r.loot.killed(
      kill(r, [{ entity: ana.entity, damage: 10 }], { table: 'slime' }),
    );
    const sword = drops[0]!;
    expect(await refusal(r.loot.pickup(far.id, sword))).toBe('too_far');
    expect(await refusal(r.loot.pickup(away.id, sword))).toBe('not_here');
    // A pet picks up near itself for its owner (B7.9).
    await r.loot.pickup(far.id, drops[1]!, { at: { x: 200, y: 200 } });
    expect(await r.inv.count(far.id, POTION)).toBe(3);
    // Ana's equipment tab holds four: full, the sword stays on the ground.
    await r.inv.add(ana.id, [{ item: SWORD, quantity: 4 }], { reason: 'test' });
    expect(await refusal(r.loot.pickup(ana.id, sword))).toBe('bag_full');
    expect(r.loot.item(sword)).toBeDefined();
    await r.inv.remove(ana.id, SWORD, 1, { reason: 'test' });
    await r.loot.pickup(ana.id, sword);
    expect(await r.inv.count(ana.id, SWORD)).toBe(4);
  });

  it('gives a contested item to exactly one of two players who press at once', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    const bo = await player(ts, r, 'boris@example.com', { x: 210, y: 200 });
    await ts.server.settings.set('loot', { ownerSeconds: 0 });
    const { drops } = await r.loot.killed(
      kill(r, [{ entity: ana.entity, damage: 10 }], { table: 'slime' }),
    );
    const results = await Promise.allSettled([
      r.loot.pickup(ana.id, drops[0]!),
      r.loot.pickup(bo.id, drops[0]!),
    ]);
    expect(results.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(
      (results.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason,
    ).toMatchObject({ code: 'gone' });
    expect((await r.inv.count(ana.id, SWORD)) + (await r.inv.count(bo.id, SWORD))).toBe(1);
    // The same for gold: paid once.
    const gold = drops[2]!;
    const amount = r.loot.item(gold)!.gold;
    await Promise.allSettled([r.loot.pickup(ana.id, gold), r.loot.pickup(bo.id, gold)]);
    expect((await goldOf(ana.id)) + (await goldOf(bo.id))).toBe(amount);
  });

  it('refuses a pickup while the character is down (B5.9)', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    const { drops } = await r.loot.killed(
      kill(r, [{ entity: ana.entity, damage: 10 }], { table: 'letter' }),
    );
    r.combat.damage(ana.entity, 100_000);
    expect(r.combat.health(ana.entity)?.dead).toBe(true);
    expect(await refusal(r.loot.pickup(ana.id, drops[0]!))).toBe('dead');
    // Nor does a pet pick up for its owner meanwhile (B7.9).
    expect(await refusal(r.loot.pickup(ana.id, drops[0]!, { at: { x: 200, y: 200 } }))).toBe(
      'dead',
    );
    // Back on her feet where she fell, she takes it.
    expect(r.chars.deaths.revive(ana.id, 100, 'here')).toBe(true);
    await r.loot.pickup(ana.id, drops[0]!);
    expect(await r.inv.count(ana.id, LETTER)).toBe(1);
  });

  it('binds an item bound on pickup as it comes in', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    const { drops } = await r.loot.killed(
      kill(r, [{ entity: ana.entity, damage: 10 }], { table: 'letter' }),
    );
    await r.loot.pickup(ana.id, drops[0]!);
    const [letter] = (await r.inv.contents(ana.id)).filter((i) => i.itemId === LETTER);
    expect(letter!.bound).toBe(true);
  });

  it('lets a registered ownership rule (a party, B7.5) and gold rule decide', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    const bo = await player(ts, r, 'boris@example.com', { x: 210, y: 200 });
    // Ana and Bo are a party: the party owns, and gold splits, the picker a little more.
    const party = [ana.id, bo.id];
    const stopRule = r.loot.ownership.register('test.party', (credit) =>
      credit.top !== undefined && party.includes(credit.top) ? party : undefined,
    );
    const stopGold = r.loot.goldShares.register('test.party', ({ characterId, amount }) => {
      const other = party.find((p) => p !== characterId)!;
      const theirs = Math.floor(amount * 0.4);
      return [
        { characterId, amount: amount - theirs },
        { characterId: other, amount: theirs },
      ];
    });
    clock.freeze();
    const { drops } = await r.loot.killed(
      kill(r, [{ entity: ana.entity, damage: 10 }], { table: 'slime' }),
    );
    expect(r.loot.item(drops[0]!)!.owners).toEqual(party);
    await r.loot.pickup(bo.id, drops[0]!);
    const gold = r.loot.item(drops[2]!)!.gold;
    await r.loot.pickup(bo.id, drops[2]!);
    expect((await goldOf(ana.id)) + (await goldOf(bo.id))).toBe(gold);
    expect(await goldOf(bo.id)).toBeGreaterThan(await goldOf(ana.id));
    stopRule();
    stopGold();
  });

  it('gives a gold rule’s shares as whole gold, the rest to the picker, in character id order', async () => {
    expect(
      wholeShares(5, 15, [
        { characterId: 9, amount: 7.5 },
        { characterId: 5, amount: 7.5 },
      ]),
    ).toEqual([
      { characterId: 5, amount: 8 },
      { characterId: 9, amount: 7 },
    ]);
    // One line per character, nothing below 0; more than the pile: the picker takes it all.
    expect(
      wholeShares(2, 10, [
        { characterId: 3, amount: 2 },
        { characterId: 3, amount: 3 },
        { characterId: 1, amount: -4 },
      ]),
    ).toEqual([
      { characterId: 2, amount: 5 },
      { characterId: 3, amount: 5 },
    ]);
    expect(wholeShares(2, 10, [{ characterId: 3, amount: 11 }])).toEqual([
      { characterId: 2, amount: 10 },
    ]);
    expect(wholeShares(2, 10, [])).toEqual([{ characterId: 2, amount: 10 }]);

    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    const bo = await player(ts, r, 'boris@example.com', { x: 210, y: 200 });
    const party = [ana.id, bo.id];
    // Halves, the other member listed first: 15 gold gives 8 and 7.
    const stop = r.loot.goldShares.register('test.halves', ({ characterId, amount }) => [
      { characterId: party.find((p) => p !== characterId)!, amount: amount / 2 },
      { characterId, amount: amount / 2 },
    ]);
    r.loot.ownership.register('test.party', () => party);
    r.loot.rollWith(() => 0.5);
    clock.freeze();
    const piles = async () => {
      const { drops } = await r.loot.killed(
        kill(r, [{ entity: ana.entity, damage: 10 }], { table: 'slime' }),
      );
      return drops.filter((id) => r.loot.item(id)!.gold > 0);
    };
    const [one] = await piles();
    expect(r.loot.item(one!)!.gold).toBe(15);
    await r.loot.pickup(bo.id, one!);
    expect([await goldOf(ana.id), await goldOf(bo.id)]).toEqual([7, 8]);
    // Two members pick two piles at the same moment: both shares go through.
    const [a] = await piles();
    const [b] = await piles();
    await Promise.all([r.loot.pickup(ana.id, a!), r.loot.pickup(bo.id, b!)]);
    expect([await goldOf(ana.id), await goldOf(bo.id)]).toEqual([7 + 8 + 7, 8 + 7 + 8]);
    stop();
  });

  it('a pickup that committed stays taken when telling the bag fails after the commit', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    const bo = await player(ts, r, 'boris@example.com', { x: 210, y: 200 });
    clock.freeze();
    const { drops } = await r.loot.killed(
      kill(r, [{ entity: ana.entity, damage: 10 }], { table: 'slime' }),
    );
    clock.pass(60_000);
    // The bag's read after the commit fails once (a lost connection).
    const query = ts.server.db.query.bind(ts.server.db);
    let failed = 0;
    vi.spyOn(ts.server.db, 'query').mockImplementation((sql, params) => {
      if (failed === 0 && sql.includes('SELECT extra FROM inventory_bags')) {
        failed++;
        return Promise.reject(new Error('connection lost'));
      }
      return query(sql, params);
    });
    await r.loot.pickup(ana.id, drops[0]!);
    expect(failed).toBe(1);
    expect(r.loot.item(drops[0]!)).toBeUndefined();
    // Nobody else gets a second sword.
    expect(await refusal(r.loot.pickup(bo.id, drops[0]!))).toBe('gone');
    const [row] = await ts.server.db.query<{ n: number }>(
      `SELECT coalesce(sum(quantity), 0)::int AS n FROM inventory_items WHERE item_id = $1`,
      [SWORD],
    );
    expect(row!.n).toBe(1);
    expect(
      ts.logs.some((l) => l.msg === 'telling an inventory change failed after its commit'),
    ).toBe(true);
    // The next change reads the bag again.
    await r.inv.changed(ana.id);
    expect(await r.inv.count(ana.id, SWORD)).toBe(1);
  });

  it('takes items that lay too long off the ground, and caps a map', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    await ts.server.settings.set('loot', { groundSeconds: 60, maxPerMap: 4 });
    clock.freeze();
    await r.loot.killed(kill(r, [{ entity: ana.entity, damage: 10 }], { table: 'slime' }));
    clock.pass(30_000);
    const { drops } = await r.loot.killed(
      kill(r, [{ entity: ana.entity, damage: 10 }], { table: 'slime' }),
    );
    // Six would lie there: the two oldest went.
    expect(ground()).toHaveLength(4);
    clock.pass(30_001);
    ts.server.runTick();
    expect(ground().map((g) => g.id)).toEqual(drops);
    clock.pass(30_000);
    ts.server.runTick();
    expect(ground()).toEqual([]);
  });
});

describe('the drop handler (Review D5)', () => {
  it('puts an item dropped from the bag at the player’s feet, with its stats', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 300, y: 250 });
    const bo = await player(ts, r, 'boris@example.com', { x: 310, y: 250 });
    const [made] = (await r.inv.add(ana.id, [{ item: SWORD }], { reason: 'test' })).value!;
    await r.inv.drop(ana.id, made!.tab, made!.slot, 1);
    await r.loot.idle();
    const [g] = ground();
    expect(g).toMatchObject({ x: 300, y: 250, owners: [] });
    expect(g!.stack).toMatchObject({ item: SWORD, instanceId: made!.id, stats: made!.stats });
    // Free for all at once (MapleStory): Bo picks it up, the same instance.
    await r.loot.pickup(bo.id, g!.id);
    const [held] = (await r.inv.contents(bo.id)).filter((i) => i.itemId === SWORD);
    expect(held!.id).toBe(made!.id);
    expect(held!.stats).toEqual(made!.stats);
    const history = await r.inv.ledger.history(made!.id);
    expect(history.map((l) => `${l.reason} ${l.from} -> ${l.to}`)).toEqual([
      `test made -> character:${ana.id}`,
      `drop character:${ana.id} -> ground`,
      `pickup ground -> character:${bo.id}`,
    ]);
  });

  it('leaves nothing on the ground when the drop’s transaction rolls back', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 300, y: 250 });
    const [made] = (await r.inv.add(ana.id, [{ item: SWORD }], { reason: 'test' })).value!;
    await expect(
      ts.server.db.transaction(async (tx) => {
        await r.inv.drop(ana.id, made!.tab, made!.slot, 1, { tx });
        throw new Error('the caller changed its mind');
      }),
    ).rejects.toThrow('changed its mind');
    await r.inv.changed(ana.id);
    await r.loot.idle();
    expect(ground()).toEqual([]);
    expect(await r.inv.count(ana.id, SWORD)).toBe(1);
  });

  it('keeps a dropped item its dropper’s for droppedOwnerSeconds', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 300, y: 250 });
    const bo = await player(ts, r, 'boris@example.com', { x: 310, y: 250 });
    await ts.server.settings.set('loot', { droppedOwnerSeconds: 10 });
    clock.freeze();
    await r.inv.add(ana.id, [{ item: POTION, quantity: 5 }], { reason: 'test' });
    const [stack] = await r.inv.contents(ana.id);
    await r.inv.drop(ana.id, stack!.tab, stack!.slot, 2);
    await r.loot.idle();
    const [g] = ground();
    expect(g!.stack).toMatchObject({ item: POTION, quantity: 2 });
    expect(await refusal(r.loot.pickup(bo.id, g!.id))).toBe('not_yours');
    clock.pass(10_001);
    await r.loot.pickup(bo.id, g!.id);
    expect(await r.inv.count(bo.id, POTION)).toBe(2);
    expect(await r.inv.count(ana.id, POTION)).toBe(3);
  });
});

describe('kill rewards (B5.7b)', () => {
  it('splits a kill’s EXP by damage dealt (the done-when)', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    const bo = await player(ts, r, 'boris@example.com', { x: 210, y: 200 });
    await r.loot.killed(
      kill(r, [
        { entity: ana.entity, damage: 70 },
        { entity: bo.entity, damage: 30 },
      ]),
    );
    expect(await expOf(r, ana.id)).toBe(70);
    expect(await expOf(r, bo.id)).toBe(30);
    // A monster that hit it too takes its share of the total, and nobody gets that.
    const imp = r.world.spawn(r.world.field(1).id, { x: 220, y: 200 });
    await r.loot.killed(
      kill(r, [
        { entity: ana.entity, damage: 25 },
        { entity: imp, damage: 50 },
        { entity: bo.entity, damage: 25 },
      ]),
    );
    expect(await expOf(r, ana.id)).toBe(95);
    expect(await expOf(r, bo.id)).toBe(55);
    // The server rate (characters' expRate) multiplies both, once.
    await ts.server.settings.set('characters', { expFormula: '1000000', expRate: 2 });
    await r.loot.killed(
      kill(r, [
        { entity: ana.entity, damage: 60 },
        { entity: bo.entity, damage: 40 },
      ]),
    );
    expect(await expOf(r, ana.id)).toBe(95 + 120);
    expect(await expOf(r, bo.id)).toBe(55 + 80);
  });

  it('gives no EXP to a character on another map, nor for a kill nobody damaged', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    const away = await player(ts, r, 'away@example.com', { x: 200, y: 200 }, 2);
    const { exp, credit } = await r.loot.killed(
      kill(r, [
        { entity: ana.entity, damage: 50 },
        { entity: away.entity, damage: 50 },
      ]),
    );
    expect(exp).toEqual([{ characterId: ana.id, amount: 50 }]);
    expect(credit.shares.map((s) => s.characterId)).toEqual([ana.id]);
    expect(await expOf(r, away.id)).toBe(0);
    const none = await r.loot.killed(kill(r, [], { table: 'slime' }));
    expect(none.exp).toEqual([]);
    // Nobody owns its drops: free for all at once.
    expect(none.drops.every((id) => r.loot.item(id)!.owners.length === 0)).toBe(true);
  });

  it('counts a living summon’s damage for its owner (B5.8)', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    const bo = await player(ts, r, 'boris@example.com', { x: 210, y: 200 });
    const turret = r.world.spawn(r.world.field(1).id, { x: 190, y: 200 });
    summonOwners.set(turret, ana.entity);
    const { credit } = await r.loot.killed(
      kill(
        r,
        [
          { entity: turret, damage: 40 },
          { entity: bo.entity, damage: 50 },
          { entity: ana.entity, damage: 20 },
        ],
        { exp: 110 },
      ),
    );
    expect(credit.top).toBe(ana.id);
    expect(credit.shares).toEqual([
      { characterId: ana.id, damage: 60 },
      { characterId: bo.id, damage: 50 },
    ]);
    expect(await expOf(r, ana.id)).toBe(60);
    expect(await expOf(r, bo.id)).toBe(50);
  });

  it('cuts EXP by the level gap', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    // Level 1 against level 6: within the five free levels.
    await r.loot.killed(kill(r, [{ entity: ana.entity, damage: 1 }], { level: 6 }));
    expect(await expOf(r, ana.id)).toBe(100);
    // Level 8: two levels past, 10 percent each.
    await r.loot.killed(kill(r, [{ entity: ana.entity, damage: 1 }], { level: 8 }));
    expect(await expOf(r, ana.id)).toBe(180);
    // Level 40: never below the floor of 10 percent.
    await r.loot.killed(kill(r, [{ entity: ana.entity, damage: 1 }], { level: 40 }));
    expect(await expOf(r, ana.id)).toBe(190);
    // The other way round too: a level 30 character on a level 1 monster.
    const bo = await player(ts, r, 'boris@example.com', { x: 200, y: 200 });
    await r.chars.progress.setLevel(bo.id, 30);
    await r.loot.killed(kill(r, [{ entity: bo.entity, damage: 1 }]));
    expect(await expOf(r, bo.id)).toBe(10);
    // Off: full EXP.
    await ts.server.settings.set('loot', { levelGap: { enabled: false } });
    await r.loot.killed(kill(r, [{ entity: bo.entity, damage: 1 }]));
    expect(await expOf(r, bo.id)).toBe(110);
  });

  it('doubles EXP for a 2x coupon’s holder only, until it ends (the done-when)', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    const bo = await player(ts, r, 'boris@example.com', { x: 210, y: 200 });
    clock.freeze();
    const out = await ts.server.executeCommand('loot.rate', {
      character: ana.id,
      kind: 'exp',
      multiplier: 2,
      minutes: 30,
    });
    expect(out).toMatchObject({ ok: true, output: 'exp rate 2x for 30 minutes' });
    const both = () =>
      kill(r, [
        { entity: ana.entity, damage: 50 },
        { entity: bo.entity, damage: 50 },
      ]);
    await r.loot.killed(both());
    expect(await expOf(r, ana.id)).toBe(100);
    expect(await expOf(r, bo.id)).toBe(50);
    // The coupon item's effect (B6.3) gives Bo a 1.5x one; two of a kind do not stack.
    await r.ctx.effects.run(
      [{ type: 'loot.rate', params: { kind: 'exp', multiplier: 1.5, minutes: 10 } }],
      { source: bo.entity, target: bo.entity, data: { characterId: bo.id } },
    );
    await ts.server.executeCommand('loot.rate', {
      character: bo.id,
      kind: 'exp',
      multiplier: 1.2,
      minutes: 60,
    });
    await r.loot.killed(both());
    expect(await expOf(r, ana.id)).toBe(200);
    expect(await expOf(r, bo.id)).toBe(125);
    // Thirty minutes on, Ana's has ended and Bo's 1.5x too; Bo's 1.2x goes on.
    clock.pass(30 * 60_000 + 1);
    await r.loot.killed(both());
    expect(await expOf(r, ana.id)).toBe(250);
    expect(await expOf(r, bo.id)).toBe(185);
    // It is kept: a character that comes back still has it.
    r.loot.rates.forget(bo.id);
    expect(await r.loot.rates.of(bo.id, 'exp')).toBe(1.2);
    expect(await ts.server.executeCommand('loot.rates', { character: bo.id })).toMatchObject({
      output: expect.stringContaining('exp 1.2x (gm)'),
    });
  });

  it('multiplies by the rates other modules register (an event’s double EXP), for whom they name', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    const bo = await player(ts, r, 'boris@example.com', { x: 210, y: 200 });
    clock.freeze();
    // Double EXP and gold for Ana only, from another module's source.
    const stop = r.loot.rates.sources.register('test.event', (id, kind) =>
      id === ana.id && kind !== 'drop' ? 2 : undefined,
    );
    expect(await r.loot.rates.of(ana.id, 'exp')).toBe(2);
    expect(await r.loot.rates.of(ana.id, 'drop')).toBe(1);
    expect(await r.loot.rates.of(bo.id, 'exp')).toBe(1);
    // It multiplies the personal rate once: Ana's 1.5x coupon makes it 3x.
    await ts.server.executeCommand('loot.rate', {
      character: ana.id,
      kind: 'exp',
      multiplier: 1.5,
      minutes: 30,
    });
    expect(await r.loot.rates.of(ana.id, 'exp')).toBe(3);
    await r.loot.killed(
      kill(r, [
        { entity: ana.entity, damage: 50 },
        { entity: bo.entity, damage: 50 },
      ]),
    );
    expect(await expOf(r, ana.id)).toBe(150);
    expect(await expOf(r, bo.id)).toBe(50);
    // Gold 10 to 20 at 0.5 is 15; Ana is the top dealer, so her 2x makes it 30.
    r.loot.rollWith(() => 0.5);
    const { drops } = await r.loot.killed(
      kill(r, [{ entity: ana.entity, damage: 10 }], { table: 'slime' }),
    );
    expect(r.loot.item(drops.at(-1)!)!.gold).toBe(30);
    stop();
    expect(await r.loot.rates.of(ana.id, 'exp')).toBe(1.5);
  });

  it('a coupon used in a caller’s transaction (an item use) counts only once it commits', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    const coupon = [{ type: 'loot.rate', params: { kind: 'exp', multiplier: 2, minutes: 10 } }];
    const run = (
      tx: Parameters<Parameters<typeof ts.server.db.transaction>[0]>[0],
      after: (() => unknown)[],
    ) =>
      r.ctx.effects.run(coupon, {
        source: ana.entity,
        target: ana.entity,
        data: { characterId: ana.id },
        transaction: { tx, afterCommit: (fn) => void after.push(fn) },
      });
    // Rolled back (the item use refused later): no rate, and nothing to do after.
    const dropped: (() => unknown)[] = [];
    await expect(
      ts.server.db.transaction(async (tx) => {
        await run(tx, dropped);
        throw new Error('refused');
      }),
    ).rejects.toThrow('refused');
    expect(await r.loot.rates.of(ana.id, 'exp')).toBe(1);
    const [none] = await ts.server.db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM loot_rates WHERE character_id = $1',
      [ana.id],
    );
    expect(none!.n).toBe(0);
    // Committed: the rate is there once what follows the commit runs.
    const after: (() => unknown)[] = [];
    await ts.server.db.transaction((tx) => run(tx, after));
    for (const fn of after) await fn();
    expect(await r.loot.rates.of(ana.id, 'exp')).toBe(2);
  });

  it('multiplies drop chances and gold by the server and the owner’s rates', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    // Rolls that always land at 0.5: the bat's 50 percent ring just misses.
    r.loot.rollWith(() => 0.5);
    const bat = () => r.loot.killed(kill(r, [{ entity: ana.entity, damage: 1 }], { table: 'bat' }));
    expect((await bat()).drops).toEqual([]);
    await ts.server.settings.set('loot', { dropRate: 1.1 });
    expect((await bat()).drops).toHaveLength(1);
    await ts.server.settings.set('loot', { dropRate: 0 });
    expect((await bat()).drops).toEqual([]);
    await ts.server.settings.set('loot', {});
    await ts.server.executeCommand('loot.rate', {
      character: ana.id,
      kind: 'drop',
      multiplier: 2,
      minutes: 5,
    });
    expect((await bat()).drops).toHaveLength(1);
    // Gold: 10 to 20 at 0.5 is 15; the server's 2x and Ana's 3x make it 90.
    await ts.server.settings.set('loot', { goldRate: 2 });
    await ts.server.executeCommand('loot.rate', {
      character: ana.id,
      kind: 'gold',
      multiplier: 3,
      minutes: 5,
    });
    const { drops } = await r.loot.killed(
      kill(r, [{ entity: ana.entity, damage: 1 }], { table: 'slime' }),
    );
    expect(r.loot.item(drops.at(-1)!)!.gold).toBe(90);
  });

  it('rolls tables shared by a monster family or a level band', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    const items = async (k: Parameters<typeof kill>[2]) =>
      (await r.loot.killed(kill(r, [{ entity: ana.entity, damage: 1 }], k))).drops.map(
        (id) => r.loot.item(id)!.stack?.item ?? 0,
      );
    // A slime of level 3: its own table and the slime family's ring.
    expect(await items({ table: 'slime', family: 'slime', level: 3 })).toEqual([
      SWORD,
      POTION,
      RING,
      0,
    ]);
    // A bat of level 12 (its own ring missed): the level band's letter.
    r.loot.rollWith(() => 0.99);
    expect(await items({ table: 'bat', family: 'bat', level: 12 })).toEqual([LETTER]);
    // A level 21 bat: past the band.
    expect(await items({ table: 'bat', family: 'bat', level: 21 })).toEqual([]);
  });
});

describe('GM tools', () => {
  it('rolls a table onto the ground free for all, and takes a rate away at 1x', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    expect(
      await ts.server.executeCommand('loot.drop', { table: 'slime', map: 1, x: 400, y: 300 }),
    ).toMatchObject({ ok: true, output: 'dropped 3' });
    expect(ground().every((g) => g.owners.length === 0 && g.y === 300)).toBe(true);
    // A table and what it includes, but no shared table (the level band 10 to 20 is for kills).
    const before = new Set(ground().map((g) => g.id));
    expect(
      await ts.server.executeCommand('loot.drop', {
        table: 'chest',
        map: 1,
        x: 400,
        y: 360,
        level: 15,
      }),
    ).toMatchObject({ output: 'dropped 2' });
    expect(
      ground()
        .filter((g) => !before.has(g.id))
        .map((g) => g.stack?.item),
    ).toEqual([RING, LETTER]);
    expect(
      await ts.server.executeCommand('loot.drop', { table: 'nowhere', map: 1, x: 0, y: 0 }),
    ).toMatchObject({ output: 'nowhere is not a loot table' });
    await ts.server.executeCommand('loot.rate', {
      character: ana.id,
      kind: 'gold',
      multiplier: 2,
      minutes: 5,
    });
    expect(await r.loot.rates.of(ana.id, 'gold')).toBe(2);
    expect(
      await ts.server.executeCommand('loot.rate', {
        character: ana.id,
        kind: 'gold',
        multiplier: 1,
        minutes: 5,
      }),
    ).toMatchObject({ output: 'gold rate back to normal' });
    expect(await r.loot.rates.of(ana.id, 'gold')).toBe(1);
    expect(await ts.server.executeCommand('loot.rates', { character: ana.id })).toMatchObject({
      output: 'no personal rates',
    });
  });
});

describe('hot reload (design 2.26.5)', () => {
  it('hands the ground, the players and the registered rules to the new version', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    const bo = await player(ts, r, 'boris@example.com', { x: 210, y: 200 });
    // A party's rules (B7.5) and an event's rate, registered before the reload.
    const party = [ana.id, bo.id];
    r.loot.ownership.register('test.party', () => party);
    r.loot.goldShares.register('test.party', ({ characterId, amount }) => [
      { characterId, amount: amount - 1 },
      { characterId: party.find((p) => p !== characterId)!, amount: 1 },
    ]);
    r.loot.rates.sources.register('test.event', (_id, kind) => (kind === 'exp' ? 2 : undefined));
    const before = await r.loot.killed(
      kill(r, [{ entity: ana.entity, damage: 10 }], { table: 'slime' }),
    );
    await ts.server.reloadModule('loot', loot);
    expect(ground().map((g) => g.id)).toEqual(before.drops);
    // The new version knows where Bo stands, and the rule still names him an owner.
    await r.loot.pickup(bo.id, before.drops[0]!);
    expect(await r.inv.count(bo.id, SWORD)).toBe(1);
    const after = await r.loot.killed(
      kill(r, [{ entity: ana.entity, damage: 10 }], { table: 'slime' }),
    );
    expect(r.loot.item(after.drops[0]!)!.owners).toEqual(party);
    expect(after.drops.some((id) => before.drops.includes(id))).toBe(false);
    // The gold rule and the rate source came along too.
    expect(await r.loot.rates.of(ana.id, 'exp')).toBe(2);
    const gold = before.drops.find((id) => (r.loot.item(id)?.gold ?? 0) > 0)!;
    const pile = r.loot.item(gold)!.gold;
    await r.loot.pickup(bo.id, gold);
    expect([await goldOf(ana.id), await goldOf(bo.id)]).toEqual([1, pile - 1]);
    // Its drop handler is the new version's: a drop from the bag still lands.
    const [made] = (await r.inv.add(ana.id, [{ item: RING }], { reason: 'test' })).value!;
    await r.inv.drop(ana.id, made!.tab, made!.slot, 1);
    await r.loot.idle();
    expect(ground().some((g) => g.stack?.instanceId === made!.id)).toBe(true);
  });
});

describe('publish checks', () => {
  it('refuses tables that name missing items, grades or tables, or loop', async () => {
    await boot();
    const save = (row: Record<string, unknown>) =>
      ts.server.content.saveDraft(lootTables, lootTables.schema.parse(row), { author: 'test' });
    await save({ key: 'bad', entries: [{ item: 99, chance: 5, grade: 'shiny', min: 3, max: 2 }] });
    await save({ key: 'a', includes: ['b'], gold_min: 5, gold_max: 1 });
    await save({ key: 'b', includes: ['a', 'nowhere'] });
    await save({ key: 'band', shared: true, min_level: 20, max_level: 10 });
    const result = await ts.server.content.publish({ author: 'test' });
    expect(result.ok).toBe(false);
    expect(
      result.issues.filter((i) => i.severity === 'error').map((i) => `${i.key}: ${i.message}`),
    ).toEqual(
      expect.arrayContaining([
        'bad: entries 1: min is above max',
        'bad: entries 1: item 99 does not exist',
        'bad: entries 1: grade shiny does not exist',
        'a: gold_min is above gold_max',
        'a: includes itself (a loop)',
        'b: includes itself (a loop)',
        'b: includes: nowhere is not a loot table',
        'band: min_level is above max_level',
      ]),
    );
  });
});
