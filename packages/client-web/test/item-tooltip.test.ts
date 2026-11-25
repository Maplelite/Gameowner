import { describe, expect, it } from 'vitest';
import type { HeldItem, InventoryState, ItemView } from '@mmorpg/module-inventory/client';
import { itemTip, timeLeft, wornFor, type TipText } from '../src/game/item-tooltip.js';

/** The tooltip's comparison with the worn piece (B6.12), over plain data. */

const text: TipText = {
  t: (key, params = {}) =>
    key.replace(/\{(\w+)\}/g, (_, n: string) => String(params[n] ?? `{${n}}`)),
  stat: (key) => key.toUpperCase(),
};

const def = (id: number, over: Partial<ItemView> = {}): ItemView => ({
  id,
  name: `item${id}`,
  prompt: '',
  icon: '',
  kind: 'equipment',
  equipType: 'weapon',
  tab: 'equipment',
  maxStack: 1,
  level: 0,
  part: '',
  usable: false,
  group: '',
  cooldownMs: 0,
  description: '',
  oneOfAKind: false,
  bindOnPickup: false,
  bindOnEquip: false,
  bindTo: 'character',
  stats: [],
  minimums: [],
  value: 0,
  ...over,
});

const held = (id: number, item: number, over: Partial<HeldItem> = {}): HeldItem => ({
  id,
  item,
  quantity: 1,
  place: 'bag',
  tab: 'equipment',
  slot: 0,
  grade: '',
  bound: false,
  boundAccount: false,
  expiresAt: 0,
  stats: [],
  upgradeSlots: -1,
  upgrades: 0,
  ...over,
});

const stateOf = (items: HeldItem[], defs: ItemView[]): InventoryState => ({
  tabs: [],
  slots: [],
  grades: new Map(),
  items,
  defs: new Map(defs.map((d) => [d.id, d])),
  storage: { open: false, slots: 0, gold: 0, fee: 0, items: [] },
  bank: { open: false, slots: 0, gold: 0, fee: 0, items: [] },
  tokens: [],
  tokensLost: [],
  expired: null,
  refused: null,
  cooldowns: new Map(),
  ammo: null,
});

const lines = (tip: ReturnType<typeof itemTip>) => tip.lines.map((l) => `${l.tone}:${l.text}`);

describe('item tooltip (B6.12)', () => {
  it('compares each stat with the worn piece: gains, losses, and stats only one has', () => {
    const worn = held(1, 10, {
      place: 'worn',
      tab: 'weapon',
      stats: [
        { stat: 'atk', value: 12 },
        { stat: 'str', value: 3 },
      ],
    });
    const next = held(2, 11, {
      stats: [
        { stat: 'atk', value: 15 },
        { stat: 'dex', value: 2 },
      ],
    });
    const state = stateOf([worn, next], [def(10), def(11)]);
    expect(wornFor(next, state)).toBe(worn);
    expect(lines(itemTip(next, state, text))).toEqual([
      'name:item11',
      'muted:inventory.ui.kind_equipment',
      'up:ATK 15 (+3)',
      'up:DEX 2 (+2)',
      'down:STR 0 (-3)',
      'muted:inventory.ui.compared',
    ]);
  });

  it('shows an equal stat as no change, and rolled stats over the definition', () => {
    const worn = held(1, 10, { place: 'worn', stats: [{ stat: 'atk', value: 12 }] });
    // Not rolled: the definition's stats; rolled: what the instance has.
    const plain = held(2, 11);
    const rolled = held(3, 11, { stats: [{ stat: 'atk', value: 13.456 }] });
    const state = stateOf(
      [worn, plain, rolled],
      [def(10), def(11, { stats: [{ stat: 'atk', value: 12 }] })],
    );
    expect(lines(itemTip(plain, state, text))).toContain('same:ATK 12 (0)');
    expect(lines(itemTip(rolled, state, text))).toContain('up:ATK 13.46 (+1.46)');
  });

  it('compares only equipment of the same type that is worn, and never an item with itself', () => {
    const ring = held(1, 20, { place: 'worn', stats: [{ stat: 'atk', value: 1 }] });
    const sword = held(2, 21, { stats: [{ stat: 'atk', value: 9 }] });
    const state = stateOf([ring, sword], [def(20, { equipType: 'ring' }), def(21)]);
    // A sword against a worn ring: nothing to compare with.
    expect(wornFor(sword, state)).toBeUndefined();
    expect(itemTip(sword, state, text).against).toBe('');
    expect(lines(itemTip(sword, state, text))).toEqual([
      'name:item21',
      'muted:inventory.ui.kind_equipment',
      'plain:ATK 9',
    ]);
    // The worn piece itself, and a costume, a potion: no comparison either.
    expect(wornFor(ring, state)).toBeUndefined();
    const potion = held(3, 22, { tab: 'consumable' });
    expect(
      wornFor(potion, stateOf([ring, potion], [def(20), def(22, { kind: 'consumable' })])),
    ).toBeUndefined();
  });

  it('skips a worn piece used up, takes the first of two rings, and adds the facts', () => {
    const gone = held(1, 20, { place: 'worn', quantity: 0 });
    const left = held(2, 20, { place: 'worn', stats: [{ stat: 'atk', value: 2 }] });
    const right = held(3, 20, { place: 'worn', stats: [{ stat: 'atk', value: 9 }] });
    const next = held(4, 20, { stats: [{ stat: 'atk', value: 5 }], bound: true, upgradeSlots: 2 });
    const state = stateOf(
      [gone, left, right, next],
      [
        def(20, {
          equipType: 'ring',
          level: 7,
          description: 'item.desc',
          minimums: [{ stat: 'str', value: 30 }],
        }),
      ],
    );
    expect(wornFor(next, state)).toBe(left);
    expect(lines(itemTip(next, state, text))).toEqual([
      'name:item20',
      'muted:inventory.ui.kind_equipment',
      'muted:inventory.ui.level',
      'plain:item.desc',
      'up:ATK 5 (+3)',
      'muted:inventory.ui.needs',
      'muted:inventory.ui.upgrades',
      'muted:inventory.ui.bound',
      'muted:inventory.ui.compared',
    ]);
    expect(itemTip(next, state, text).plain.split('\n')).toHaveLength(9);
  });

  it('says what an item is bound to, that it is one of a kind, and when it goes (B6.3b)', () => {
    const now = 1_000_000_000_000;
    const at = { ...text, now: () => now };
    const tip = (over: Partial<HeldItem>, d: Partial<ItemView> = {}) => {
      const item = held(1, 30, { tab: 'consumable', ...over });
      const state = stateOf([item], [def(30, { kind: 'misc', equipType: '', ...d })]);
      return lines(itemTip(item, state, at));
    };
    expect(tip({ bound: true })).toContain('muted:inventory.ui.bound');
    expect(tip({ bound: true, boundAccount: true })).toContain('muted:inventory.ui.bound_account');
    expect(tip({}, { oneOfAKind: true })).toContain('muted:inventory.ui.one_of_a_kind');
    // Not bound yet: the tooltip says what will bind it, and to whom.
    expect(tip({}, { bindOnEquip: true, bindTo: 'account' })).toContain(
      'muted:inventory.ui.binds_equip_account',
    );
    expect(tip({}, { bindOnEquip: true })).toContain('muted:inventory.ui.binds_equip');
    expect(tip({}, { bindOnPickup: true })).toContain('muted:inventory.ui.binds_pickup');
    expect(tip({ bound: true }, { bindOnEquip: true })).not.toContain(
      'muted:inventory.ui.binds_equip',
    );
    // Two days left: the time. An hour or less: marked as running out. A month: a date.
    expect(tip({ expiresAt: now + 2 * 86_400_000 + 3 * 3_600_000 })).toContain(
      'muted:inventory.ui.expires_in',
    );
    expect(tip({ expiresAt: now + 90_000 })).toContain('down:inventory.ui.expires_in');
    expect(tip({ expiresAt: now + 30 * 86_400_000 })).toContain('muted:inventory.ui.expires_on');
    expect(tip({ expiresAt: now - 1 })).toContain('down:inventory.ui.expired');
    // 0 means it does not expire; an unbound plain item shows none of it.
    expect(tip({ expiresAt: 0 })).toEqual(['name:item30', 'muted:inventory.ui.kind_misc']);
  });

  it('writes the time left in plain short words', () => {
    expect(timeLeft(20_000)).toBe('20 s');
    expect(timeLeft(270_000)).toBe('4 min 30 s');
    expect(timeLeft(300_000)).toBe('5 min');
    expect(timeLeft(2 * 3_600_000 + 5 * 60_000)).toBe('2 h 5 min');
    expect(timeLeft(3 * 86_400_000)).toBe('3 d');
    expect(timeLeft(3 * 86_400_000 + 4 * 3_600_000)).toBe('3 d 4 h');
  });
});
