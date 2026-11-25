import { afterEach, describe, expect, it } from 'vitest';
import { defineModule } from '@mmorpg/sdk';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { TestServer } from '../../../tests/support/server.js';
import { OUTCOMES } from '../src/index.js';
import {
  asked,
  FAIL,
  fresh,
  give,
  held,
  HAT,
  KEEP,
  LUCK,
  LUCK_S60,
  newCharacter,
  PROTECT,
  reach,
  refusal,
  RESET,
  RESTORE,
  RISK,
  rolls,
  S100,
  S60,
  SAFEGUARD,
  start,
  STARTER,
  SWORD,
  WIN,
} from './support.js';

let ts: TestServer;
afterEach(async () => {
  reach.enh.rollWith(Math.random);
  reach.enh.failAt(undefined);
  await ts.server.stop();
});

async function boot() {
  ts = await start();
  const { id } = await newCharacter(ts, 'ana@example.com', 'Ana', undefined, { body: 'male' });
  await reach.chars.stats.load(id);
  return id;
}

let requests = 0;
const nextRequest = () => `r${++requests}`;

/** One attempt: the scroll item on a piece of gear, with helpers. */
async function use(id: number, scroll: number, gear: number, helpers: number[] = []) {
  const main = (await reach.inv.contents(id)).find((i) => i.itemId === scroll)!;
  const hs = helpers.map((h) => reach.inv.contents(id).then((c) => c.find((i) => i.itemId === h)!));
  const target = (await fresh(id, gear))!;
  return reach.enh.apply(id, nextRequest(), asked(main, target, await Promise.all(hs)));
}

const outcome = (r: { outcome: number }) => OUTCOMES[r.outcome];

async function logOf(instance: number) {
  return reach.enh.log({ instance }, 1000);
}

describe('a scroll that works (B6.5)', () => {
  it('spends the scroll, uses a slot, adds the stat and writes the log', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    await give(id, S100, 2);
    await reach.inv.equip(id, sword.tab, sword.slot, undefined);
    expect(reach.chars.stats.value(id, 'attack')).toBe(17);
    reach.enh.rollWith(rolls(WIN));

    const res = await use(id, S100, sword.id);
    expect(outcome(res)).toBe('success');
    expect(res).toMatchObject({
      gain: 3,
      levelBefore: 0,
      levelAfter: 1,
      slotsBefore: 3,
      slotsAfter: 2,
    });

    const after = (await fresh(id, sword.id))!;
    expect(after).toMatchObject({ upgradeSlots: 2, upgrades: 1, place: 'worn' });
    expect(await held(id, S100)).toBe(1);
    // The bonus joins the sword's own stat while it is worn.
    expect(reach.chars.stats.value(id, 'attack')).toBe(20);

    const [line] = await logOf(sword.id);
    expect(line).toMatchObject({
      character: id,
      item: SWORD,
      scrollItem: S100,
      scroll: 's100',
      success: 100,
      destroy: 0,
      gain: 3,
      outcome: 'success',
      levelBefore: 0,
      levelAfter: 1,
      slotsBefore: 3,
      slotsAfter: 2,
      bonusBefore: {},
      bonusAfter: { attack: 3 },
    });
    // The scroll is in the item ledger too.
    const ledger = await reach.inv.ledger.of(`character:${id}`, 50);
    expect(ledger.filter((l) => l.reason === 'enhance' && l.item === S100)).toHaveLength(1);
  });

  it('stacks bonuses over scrolls and keeps them when the gear comes off and goes on', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    await give(id, S100, 3);
    reach.enh.rollWith(rolls(WIN, WIN, WIN));
    for (let n = 0; n < 3; n++) await use(id, S100, sword.id);
    expect((await fresh(id, sword.id))!).toMatchObject({ upgradeSlots: 0, upgrades: 3 });
    // No slots left: refused, the scroll is kept.
    await give(id, S100);
    expect(await refusal(use(id, S100, sword.id))).toBe('no_slots');
    expect(await held(id, S100)).toBe(1);

    const slot = (await fresh(id, sword.id))!.slot;
    await reach.inv.equip(id, 'equipment', slot, undefined);
    expect(reach.chars.stats.value(id, 'attack')).toBe(26);
    await reach.inv.unequip(id, 'weapon', undefined);
    expect(reach.chars.stats.value(id, 'attack')).toBe(0);
  });

  it('puts a scroll on worn gear and reads the bonuses again when the character comes back', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    await give(id, S100);
    await reach.inv.equip(id, sword.tab, sword.slot, undefined);
    reach.enh.rollWith(rolls(WIN));
    await use(id, S100, sword.id);
    expect(reach.chars.stats.value(id, 'attack')).toBe(20);
    // Leaves the world, comes back: the bonus is read from the database as stats load.
    reach.enh.forget(id);
    await reach.inv.forget(id);
    await reach.chars.stats.unload(id);
    await reach.chars.stats.load(id);
    expect(reach.chars.stats.value(id, 'attack')).toBe(20);
  });
});

describe('the roll', () => {
  it('is the server’s own, from the scroll’s table: 50 percent comes out near half', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    const attempts = 300;
    await give(id, KEEP, attempts);
    // Plenty of slots, so every attempt can run; this scroll keeps its slot on a failure.
    await ts.server.db.query(
      'UPDATE inventory_items SET upgrade_slots = 100000 WHERE instance_id = $1',
      [sword.id],
    );
    await reach.inv.changed(id);
    reach.enh.rollWith(Math.random);
    const tally = { success: 0, fail: 0 };
    for (let n = 0; n < attempts; n++) {
      const r = await use(id, KEEP, sword.id);
      tally[outcome(r) as 'success' | 'fail']++;
    }
    expect(tally.success + tally.fail).toBe(attempts);
    expect(tally.success).toBeGreaterThan(attempts * 0.5 - 60);
    expect(tally.success).toBeLessThan(attempts * 0.5 + 60);
    expect(await logOf(sword.id)).toHaveLength(attempts);
  });
});

describe('failures', () => {
  it('a plain failure uses the slot and keeps the item', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    await give(id, S60);
    reach.enh.rollWith(rolls(FAIL));
    const res = await use(id, S60, sword.id);
    expect(outcome(res)).toBe('fail');
    expect(await fresh(id, sword.id)).toMatchObject({ upgradeSlots: 2, upgrades: 0 });
    expect(await held(id, S60)).toBe(0);
    expect((await logOf(sword.id))[0]).toMatchObject({
      outcome: 'fail',
      slotsBefore: 3,
      slotsAfter: 2,
    });
  });

  it('a scroll that keeps its slot leaves the item as it was', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    await give(id, KEEP);
    reach.enh.rollWith(rolls(FAIL));
    const res = await use(id, KEEP, sword.id);
    expect(outcome(res)).toBe('fail');
    expect(res).toMatchObject({ slotsBefore: 3, slotsAfter: 3 });
    expect(await held(id, KEEP)).toBe(0);
  });

  it('a failed risk scroll destroys the item, and the log, ledger and bonus say so', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    await give(id, S100);
    await give(id, RISK);
    await reach.inv.equip(id, sword.tab, sword.slot, undefined);
    reach.enh.rollWith(rolls(WIN));
    await use(id, S100, sword.id);
    expect(reach.chars.stats.value(id, 'attack')).toBe(20);

    // Fails (0.999 against 10%), then the destroy roll hits (0 against 50%).
    reach.enh.rollWith(rolls(FAIL, WIN));
    const res = await use(id, RISK, sword.id);
    expect(outcome(res)).toBe('destroyed');
    expect(await fresh(id, sword.id)).toBeUndefined();
    expect(await held(id, SWORD)).toBe(0);
    expect(await held(id, RISK)).toBe(0);
    // Worn gear that is destroyed takes its stats with it.
    expect(reach.chars.stats.value(id, 'attack')).toBe(0);
    expect((await reach.inv.worn(id)).weapon).toBeUndefined();

    const log = await logOf(sword.id);
    expect(log.map((l) => l.outcome)).toEqual(['success', 'destroyed']);
    expect(log[1]).toMatchObject({ success: 10, destroy: 50, scroll: 'risk' });
    const history = await reach.inv.ledger.history(sword.id);
    expect(history.at(-1)).toMatchObject({ to: 'gone', reason: 'enhance-destroyed' });
    const rows = await ts.server.db.query(
      'SELECT 1 FROM enhancement_applied WHERE instance_id = $1',
      [sword.id],
    );
    expect(rows).toHaveLength(0);
  });

  it('a risk scroll that fails but survives the destroy roll only uses a slot', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    await give(id, RISK);
    reach.enh.rollWith(rolls(FAIL, FAIL));
    const res = await use(id, RISK, sword.id);
    expect(outcome(res)).toBe('fail');
    expect(await fresh(id, sword.id)).toMatchObject({ upgradeSlots: 2 });
  });
});

describe('helpers', () => {
  it('a safeguard stops the destruction; a protection scroll saves the slot; both are used up', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    await give(id, RISK, 2);
    await give(id, SAFEGUARD);
    await give(id, PROTECT);
    reach.enh.rollWith(rolls(FAIL));
    const safe = await use(id, RISK, sword.id, [SAFEGUARD]);
    expect(outcome(safe)).toBe('fail');
    expect(safe.destroy).toBe(0);
    expect(await fresh(id, sword.id)).toMatchObject({ upgradeSlots: 2 });
    expect(await held(id, SAFEGUARD)).toBe(0);

    // Fail, no destroy roll needed to be hit, protected: the slot stays.
    reach.enh.rollWith(rolls(FAIL, FAIL));
    const kept = await use(id, RISK, sword.id, [PROTECT]);
    expect(outcome(kept)).toBe('fail');
    expect(kept).toMatchObject({ slotsBefore: 2, slotsAfter: 2 });
    expect(await held(id, PROTECT)).toBe(0);
    expect((await logOf(sword.id)).at(-1)!.supports).toEqual([{ key: 'protect', item: PROTECT }]);
  });

  it('luck adds points to success, only to the scroll it is for, and never above 100', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    await give(id, S60, 3);
    await give(id, LUCK);
    await give(id, LUCK_S60);
    // 60% plus 10 is 70: a roll of 0.65 works with the luck item and would not without it.
    reach.enh.rollWith(rolls(0.65));
    const res = await use(id, S60, sword.id, [LUCK]);
    expect(outcome(res)).toBe('success');
    expect(res.success).toBe(70);
    // Level 1 now loses 10 points: 50, plus 30 from the s60-only luck, is 80.
    reach.enh.rollWith(rolls(0.79));
    expect(outcome(await use(id, S60, sword.id, [LUCK_S60]))).toBe('success');
    const log = await logOf(sword.id);
    expect(log.map((l) => l.success)).toEqual([70, 80]);
  });

  it('refuses helpers that do not fit, with nothing spent', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    await give(id, S100);
    await give(id, LUCK_S60);
    await give(id, PROTECT);
    await give(id, RESTORE);
    await give(id, POTION_ITEM());
    // A helper made for another scroll.
    expect(await refusal(use(id, S100, sword.id, [LUCK_S60]))).toBe('support_not_for_scroll');
    // A restoring scroll is used alone.
    expect(await refusal(use(id, S100, sword.id, [RESTORE]))).toBe('support_alone');
    // Something that is no helper.
    expect(await refusal(use(id, S100, sword.id, [POTION_ITEM()]))).toBe('bad_support');
    // A helper used as the scroll.
    expect(await refusal(use(id, PROTECT, sword.id))).toBe('needs_scroll');
    expect(await held(id, S100)).toBe(1);
    expect(await held(id, LUCK_S60)).toBe(1);
    expect(await logOf(sword.id)).toEqual([]);
  });

  it('two helpers of one kind are refused', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    await give(id, S100);
    await give(id, PROTECT, 2);
    expect(await refusal(use(id, S100, sword.id, [PROTECT, PROTECT]))).toBe('duplicate_support');
    expect(await held(id, PROTECT)).toBe(2);
  });
});

const POTION_ITEM = () => 4;

describe('restore and reset', () => {
  it('a restoring scroll gives a slot back at its chance and never above the original', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    await give(id, S100);
    await give(id, RESTORE, 3);
    // Nothing to restore on gear with all its slots: refused, nothing spent.
    expect(await refusal(use(id, RESTORE, sword.id))).toBe('nothing_to_restore');
    expect(await held(id, RESTORE)).toBe(3);

    reach.enh.rollWith(rolls(WIN));
    await use(id, S100, sword.id);
    expect((await fresh(id, sword.id))!.upgradeSlots).toBe(2);
    reach.enh.rollWith(rolls(FAIL));
    expect(outcome(await use(id, RESTORE, sword.id))).toBe('restore-failed');
    expect((await fresh(id, sword.id))!.upgradeSlots).toBe(2);
    reach.enh.rollWith(rolls(WIN));
    expect(outcome(await use(id, RESTORE, sword.id))).toBe('restored');
    expect((await fresh(id, sword.id))!.upgradeSlots).toBe(3);
    expect(await held(id, RESTORE)).toBe(1);
    // All slots are back: another is refused and kept.
    expect(await refusal(use(id, RESTORE, sword.id))).toBe('nothing_to_restore');
    expect(await held(id, RESTORE)).toBe(1);
  });

  it('a reset scroll takes every scroll off and gives all the slots back', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    await give(id, S100, 2);
    await give(id, RESET, 2);
    await reach.inv.equip(id, sword.tab, sword.slot, undefined);
    expect(await refusal(use(id, RESET, sword.id))).toBe('nothing_to_reset');
    reach.enh.rollWith(rolls(WIN, WIN));
    await use(id, S100, sword.id);
    await use(id, S100, sword.id);
    expect(reach.chars.stats.value(id, 'attack')).toBe(23);
    const res = await use(id, RESET, sword.id);
    expect(outcome(res)).toBe('reset');
    expect(await fresh(id, sword.id)).toMatchObject({ upgradeSlots: 3, upgrades: 0 });
    expect(reach.chars.stats.value(id, 'attack')).toBe(17);
    expect((await logOf(sword.id)).at(-1)).toMatchObject({
      outcome: 'reset',
      // A reset cannot fail: the log says 100, not the 0 of a scroll that was not rolled.
      success: 100,
      bonusBefore: { attack: 6 },
      bonusAfter: {},
    });
  });
});

describe('refusals change nothing', () => {
  it('gear without slots, the wrong kind, a full level, an empty place and a non-scroll', async () => {
    const id = await boot();
    const starter = await give(id, STARTER);
    const sword = await give(id, SWORD);
    const hat = await give(id, HAT);
    await give(id, S100, 5);
    await give(id, S60, 5);
    // The starter sword is tier 0: no slots in the table.
    expect(await refusal(use(id, S100, starter.id))).toBe('no_slots');
    // A hat has slots, but the scroll fits weapons only.
    expect(await refusal(use(id, S100, hat.id))).toBe('wrong_gear');
    // Not gear at all.
    expect(await refusal(use(id, S100, (await give(id, POTION_ITEM())).id))).toBe('not_gear');
    // Not a scroll.
    expect(await refusal(use(id, POTION_ITEM(), sword.id))).toBe('not_a_scroll');
    // A level cap (s60 stops at 3): three successes, the next is refused (the slots ran out
    // first, so use a sword with room: reset slots by the table).
    expect(await held(id, S100)).toBe(5);
    expect(await held(id, S60)).toBe(5);
    expect(await ts.server.db.query('SELECT 1 FROM enhancement_log')).toHaveLength(0);
    // An empty place.
    const main = (await reach.inv.contents(id)).find((i) => i.itemId === S100)!;
    const gone = { ...sword, tab: sword.tab, slot: 39 };
    expect(await refusal(reach.enh.apply(id, nextRequest(), asked(main, gone)))).toBe('empty');
  });

  it('a level cap stops a scroll even with slots left', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    await ts.server.db.query(
      'UPDATE inventory_items SET upgrade_slots = 5, upgrades = 3 WHERE instance_id = $1',
      [sword.id],
    );
    await reach.inv.changed(id);
    await give(id, S60);
    expect(await refusal(use(id, S60, sword.id))).toBe('max_level');
    expect(await held(id, S60)).toBe(1);
  });

  it('is refused while scrolls are turned off, nothing spent', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    await give(id, S100);
    await ts.server.settings.set('enhancement', { enabled: false });
    expect(await refusal(use(id, S100, sword.id))).toBe('disabled');
    expect(await held(id, S100)).toBe(1);
    await ts.server.settings.set('enhancement', { enabled: true, worn: false });
    await reach.inv.equip(id, sword.tab, sword.slot, undefined);
    expect(await refusal(use(id, S100, sword.id))).toBe('worn_off');
    expect(await held(id, S100)).toBe(1);
  });
});

describe('one transaction', () => {
  it.each(['scroll', 'item', 'log'])(
    'a failure after the %s step leaves the scroll, the item and the log as they were',
    async (step) => {
      const id = await boot();
      const sword = await give(id, SWORD);
      await give(id, S100);
      await give(id, SAFEGUARD);
      await reach.inv.equip(id, sword.tab, sword.slot, undefined);
      const before = await ts.server.db.query(
        'SELECT instance_id, upgrade_slots, upgrades, quantity, item_id FROM inventory_items ORDER BY instance_id',
      );
      reach.enh.rollWith(rolls(WIN));
      reach.enh.failAt((at) => {
        if (at === step) throw new Error(`crash at ${at}`);
      });
      await expect(use(id, S100, sword.id, [SAFEGUARD])).rejects.toThrow(`crash at ${step}`);
      expect(
        await ts.server.db.query(
          'SELECT instance_id, upgrade_slots, upgrades, quantity, item_id FROM inventory_items ORDER BY instance_id',
        ),
      ).toEqual(before);
      expect(await ts.server.db.query('SELECT 1 FROM enhancement_log')).toHaveLength(0);
      expect(await ts.server.db.query('SELECT 1 FROM enhancement_applied')).toHaveLength(0);
      // The bag in memory and the modifiers agree with the database.
      expect(await held(id, S100)).toBe(1);
      expect(await held(id, SAFEGUARD)).toBe(1);
      expect(reach.chars.stats.value(id, 'attack')).toBe(17);
      // And the same request goes through once the fault is gone.
      reach.enh.failAt(undefined);
      reach.enh.rollWith(rolls(WIN));
      expect(outcome(await use(id, S100, sword.id, [SAFEGUARD]))).toBe('success');
    },
  );

  it('a repeated request id applies once and answers with the first result', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    await give(id, S100, 2);
    const main = (await reach.inv.contents(id)).find((i) => i.itemId === S100)!;
    reach.enh.rollWith(rolls(WIN));
    const first = await reach.enh.apply(id, 'same', asked(main, (await fresh(id, sword.id))!));
    const again = await reach.enh.apply(id, 'same', asked(main, (await fresh(id, sword.id))!));
    expect(again).toEqual(first);
    expect(await held(id, S100)).toBe(1);
    expect(await logOf(sword.id)).toHaveLength(1);
    expect(await fresh(id, sword.id)).toMatchObject({ upgradeSlots: 2, upgrades: 1 });
  });

  it('two scrolls racing for the last slot: one works, the other is refused and kept', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    await ts.server.db.query(
      'UPDATE inventory_items SET upgrade_slots = 1, upgrades = 0 WHERE instance_id = $1',
      [sword.id],
    );
    await reach.inv.changed(id);
    await give(id, S100, 2);
    const stacks = (await reach.inv.contents(id)).filter((i) => i.itemId === S100);
    const target = (await fresh(id, sword.id))!;
    reach.enh.rollWith(rolls(WIN, WIN));
    const results = await Promise.allSettled([
      reach.enh.apply(id, 'a', asked(stacks[0]!, target)),
      reach.enh.apply(id, 'b', asked(stacks[0]!, target)),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((lost.reason as { code: string }).code).toBe('no_slots');
    expect(await held(id, S100)).toBe(1);
    expect(await fresh(id, sword.id)).toMatchObject({ upgradeSlots: 0, upgrades: 1 });
    expect(await logOf(sword.id)).toHaveLength(1);
  });

  it('a player who leaves while the attempt runs finds all of it or none of it', async () => {
    const id = await boot();
    const sword = await give(id, SWORD);
    await give(id, S100);
    await reach.inv.equip(id, sword.tab, sword.slot, undefined);
    reach.enh.rollWith(rolls(WIN));
    const pending = use(id, S100, sword.id);
    // The character leaves the world right behind the request.
    reach.enh.forget(id);
    await reach.inv.forget(id);
    const settled = await pending.then(
      (r) => r,
      (e: unknown) => e,
    );
    void settled;
    const [row] = await ts.server.db.query<{ upgrade_slots: number | null; upgrades: number }>(
      'SELECT upgrade_slots, upgrades FROM inventory_items WHERE instance_id = $1',
      [sword.id],
    );
    const scrolls = await ts.server.db.query(
      'SELECT 1 FROM inventory_items WHERE character_id = $1 AND item_id = $2',
      [id, S100],
    );
    const bonus = await ts.server.db.query('SELECT 1 FROM enhancement_applied');
    const log = await ts.server.db.query('SELECT 1 FROM enhancement_log');
    if (row!.upgrades === 1) {
      expect(scrolls).toHaveLength(0);
      expect(bonus).toHaveLength(1);
      expect(log).toHaveLength(1);
    } else {
      expect(row).toMatchObject({ upgrades: 0 });
      expect(scrolls).toHaveLength(1);
      expect(bonus).toHaveLength(0);
      expect(log).toHaveLength(0);
    }
    // Back in the world, the stats follow the database.
    await reach.chars.stats.unload(id);
    await reach.chars.stats.load(id);
    expect(reach.chars.stats.value(id, 'attack')).toBe(17 + (row!.upgrades === 1 ? 3 : 0));
  });
});

describe('an item in an open trade (security audit, 19 November)', () => {
  it('is refused a scroll while it is offered, so the other side gets what they saw', async () => {
    // A stand-in for trade: it holds the items it is told are offered, as trade does.
    const offered = new Set<number>();
    const trade = defineModule({
      manifest: {
        id: 'trade-stand-in',
        version: '0.1.0',
        layer: 'gameplay',
        requires: { inventory: '^0.1.0' },
      },
      start(c) {
        c.modules
          .api<InventoryApi>('inventory')!
          .itemHolds.register('trade', (_c, instance) => offered.has(instance));
      },
    });
    ts = await start(undefined, [trade]);
    const { id } = await newCharacter(ts, 'ana@example.com', 'Ana', undefined, { body: 'male' });
    await reach.chars.stats.load(id);
    const sword = await give(id, SWORD);
    await give(id, S100, 2);
    offered.add(sword.id);
    expect(await refusal(use(id, S100, sword.id))).toBe('in_trade');
    // Out of the trade, the scroll goes on.
    offered.delete(sword.id);
    reach.enh.rollWith(rolls(WIN));
    expect(outcome(await use(id, S100, sword.id))).toBe('success');
  });
});
