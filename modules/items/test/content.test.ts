import { describe, expect, it } from 'vitest';
import type { ContentTypeDef, ValidationContext } from '@mmorpg/sdk';
import {
  ammoTypes,
  collections,
  grades,
  itemDefs,
  itemSets,
  tokens,
  useDefs,
  type ItemDef,
} from '../src/index.js';

/** The problems a type's own check finds in these rows, as `error|warning key: message`. */
function issues<D extends ContentTypeDef>(def: D, rows: Record<string, unknown>[]): string[] {
  const out: string[] = [];
  const ctx: ValidationContext = {
    error: (m, k) => void out.push(`error ${k ?? ''}: ${m}`),
    warning: (m, k) => void out.push(`warning ${k ?? ''}: ${m}`),
    rows: () => [],
  };
  def.validate!(
    rows.map((r) => def.schema.parse(r)),
    ctx,
  );
  return out;
}

const item = (row: Partial<ItemDef> & { id: number }) => row as Record<string, unknown>;
const LOOK = [{ layer: 'torso', part: 'lpc.male.torso_robe' }];

describe('item definitions (B6.1)', () => {
  it('a sword, a bow, arrows, a potion and a costume as the defaults leave them pass', () => {
    expect(
      issues(itemDefs, [
        item({
          id: 1,
          kind: 'equipment',
          equip_type: 'weapon',
          weapon_type: 'sword',
          stats: [{ stat: 'attack', base: 17, variance: 5 }],
          jobs: [1],
          level: 10,
          stat_minimums: [{ stat: 'str', min: 35 }],
          look: [{ layer: 'weapon_main', part: 'lpc.weapon.longsword', palette: '' }],
        }),
        item({ id: 2, kind: 'equipment', equip_type: 'weapon', weapon_type: 'bow' }),
        item({ id: 3, kind: 'ammo', ammo_type: 'arrow', ammo_attack: 2, max_stack: 2000 }),
        item({ id: 4, kind: 'consumable', use: 'red_potion', max_stack: 100 }),
        item({ id: 5, kind: 'costume', look: LOOK as ItemDef['look'] }),
      ]),
    ).toEqual([]);
  });

  it('a costume carries no stats and is a look only (owner, costume-stats)', () => {
    expect(
      issues(itemDefs, [
        item({
          id: 1,
          kind: 'costume',
          look: LOOK as ItemDef['look'],
          stats: [{ stat: 'str', base: 1, variance: 0 }],
        }),
        item({
          id: 2,
          kind: 'costume',
          look: LOOK as ItemDef['look'],
          stat_minimums: [{ stat: 'str', min: 5 }],
        }),
        item({ id: 3, kind: 'costume', look: LOOK as ItemDef['look'], weapon_type: 'sword' }),
        item({ id: 4, kind: 'costume', look: LOOK as ItemDef['look'], use: 'red_potion' }),
        item({ id: 5, kind: 'costume' }),
        item({ id: 6, kind: 'costume', look: LOOK as ItemDef['look'], ammo_type: 'arrow' }),
        item({ id: 7, kind: 'costume', look: LOOK as ItemDef['look'], ammo_attack: 2 }),
      ]),
    ).toEqual([
      'error 1: a costume carries no stats (looks only)',
      'error 2: a costume carries no stats (looks only)',
      'error 3: a costume is a look only: no weapon type, ammo or use',
      'error 4: a costume is a look only: no weapon type, ammo or use',
      'error 5: a costume needs a look',
      'error 6: a costume is a look only: no weapon type, ammo or use',
      'error 7: a costume is a look only: no weapon type, ammo or use',
    ]);
  });

  it('checks stats: no stat twice, and a variance past its base warns that rolls start at 0', () => {
    expect(
      issues(itemDefs, [
        item({
          id: 1,
          kind: 'equipment',
          equip_type: 'ring',
          stats: [
            { stat: 'attack', base: 3, variance: 5 },
            { stat: 'attack', base: 1, variance: 0 },
          ],
        }),
        item({ id: 2, kind: 'material', stats: [{ stat: 'attack', base: 1, variance: 0 }] }),
      ]),
    ).toEqual([
      'warning 1: stats: attack varies by more than its base, so it rolls from 0 to 8 (never below 0)',
      'error 1: stats: attack is listed twice',
      'warning 2: only equipment applies its stats',
    ]);
    // A base or variance below 0 is refused by the schema itself.
    expect(itemDefs.schema.safeParse({ id: 1, stats: [{ stat: 'a', base: -1 }] }).success).toBe(
      false,
    );
    expect(
      itemDefs.schema.safeParse({ id: 1, stats: [{ stat: 'a', base: 1, variance: -1 }] }).success,
    ).toBe(false);
  });

  it('checks stacking, slots, weapons and ammo', () => {
    expect(
      issues(itemDefs, [
        item({ id: 1, kind: 'equipment', equip_type: 'ring', max_stack: 5 }),
        item({
          id: 2,
          kind: 'material',
          max_stack: 5,
          stats: [{ stat: 'a', base: 2, variance: 1 }],
        }),
        item({ id: 3, kind: 'consumable', weapon_type: 'sword', use: 'x' }),
        item({ id: 4, kind: 'ammo', max_stack: 1 }),
        item({ id: 5, kind: 'material', ammo_attack: 3 }),
        // A weapon spends its weapon type's ammo (combat): it names none of its own.
        item({
          id: 6,
          kind: 'equipment',
          equip_type: 'weapon',
          weapon_type: 'bow',
          ammo_type: 'bolt',
        }),
        item({ id: 7, kind: 'material', ammo_type: 'arrow' }),
        // No slot takes equipment without an equip type.
        item({ id: 8, kind: 'equipment', weapon_type: 'sword' }),
      ]),
    ).toEqual([
      'error 1: worn items do not stack: each one rolls and keeps its own stats',
      'warning 2: only equipment applies its stats',
      'error 2: a stack cannot hold rolled stats',
      'error 3: only equipment is a weapon',
      'error 4: ammo needs an ammo_type',
      'warning 4: ammo usually stacks (arrows to 2000)',
      'error 5: only ammo has ammo_attack',
      "error 6: only ammo names an ammo type: a weapon spends its weapon type's",
      "error 7: only ammo names an ammo type: a weapon spends its weapon type's",
      'error 8: equipment needs an equip_type: no slot takes it without one',
    ]);
  });

  it('checks flags: quest items are bound, bound items do not trade, the auction needs trading', () => {
    expect(
      issues(itemDefs, [
        item({ id: 1, kind: 'quest' }),
        item({ id: 2, kind: 'quest', bound_on_pickup: true, tradable: false, auctionable: false }),
        item({ id: 3, kind: 'material', tradable: false }),
        item({ id: 4, kind: 'material', bound_on_pickup: true, auctionable: false }),
        item({ id: 5, kind: 'material', bound_on_equip: true }),
        item({ id: 6, kind: 'equipment', equip_type: 'hat', bound_on_equip: true }),
      ]),
    ).toEqual([
      'error 1: a quest item is bound on pickup and neither tradable nor auction-listable',
      'error 3: auction-listable needs tradable',
      'error 4: an item bound on pickup cannot be tradable',
      'error 5: only worn items bind on equip',
    ]);
    expect(itemDefs.schema.safeParse({ id: 1, storage: 'guild' }).success).toBe(false);
    expect(itemDefs.schema.parse({ id: 1 })).toMatchObject({
      kind: 'misc',
      max_stack: 1,
      tradable: true,
      auctionable: true,
      bound_on_pickup: false,
      bound_on_equip: false,
      storage: 'any',
    });
  });

  it('checks looks: real paperdoll layers, each once, on worn items', () => {
    expect(itemDefs.schema.safeParse({ id: 1, look: [{ layer: 'aura', part: 'x' }] }).success).toBe(
      false,
    );
    expect(
      issues(itemDefs, [
        item({
          id: 1,
          kind: 'costume',
          look: [
            { layer: 'hat', part: 'a', palette: '' },
            { layer: 'hat', part: '', palette: '' },
          ],
        }),
        item({ id: 2, kind: 'material', look: [{ layer: 'hat', part: 'a', palette: '' }] }),
      ]),
    ).toEqual([
      'error 1: look: layer hat is listed twice',
      'warning 2: only worn items show a look',
    ]);
  });
});

describe('grades, ammo types, uses, sets and the collection list (B6.1)', () => {
  it('grades: a colour, one grade per rank, ranges that make sense', () => {
    expect(grades.schema.safeParse({ key: 'rare', color: 'gold' }).success).toBe(false);
    expect(
      issues(grades, [
        { key: 'normal', rank: 0, drop_weight: 0 },
        { key: 'magic', rank: 0, bonus_lines_min: 2, bonus_lines_max: 1 },
        { key: 'rare', rank: 2, bonus_percent_min: 150, bonus_percent_max: 120 },
      ]),
    ).toEqual([
      'error magic: rank 0 is also grade normal',
      'error magic: bonus_lines_min is more than bonus_lines_max',
      'error rare: bonus_percent_min is more than bonus_percent_max',
      'warning : no grade has a drop_weight: gear that rolls its grade always gets the lowest',
    ]);
  });

  it('ammo types: a recharge price only for rechargeable ammo', () => {
    expect(
      issues(ammoTypes, [
        { key: 'arrow' },
        { key: 'bullet', enabled: false, rechargeable: true, recharge_gold: 1 },
        { key: 'bolt', recharge_gold: 2 },
      ]),
    ).toEqual(['warning bolt: recharge_gold does nothing unless the ammo is rechargeable']);
  });

  // The effects' own parameters are checked against their real handlers at publish
  // (modules/items/test/items.test.ts): this is the type's own check.
  it('uses: at least one effect; a percent potion, a buff scroll and books fit the type', () => {
    expect(
      issues(useDefs, [
        {
          key: 'red_potion',
          cooldown_group: 'hp',
          cooldown_ms: 1000,
          effects: [{ type: 'combat.heal', params: { percent: 50 } }],
        },
        {
          key: 'haste_scroll',
          effects: [{ type: 'status-effects.apply', params: { status: 'haste' } }],
        },
        { key: 'slash_book', effects: [{ type: 'skills.teach', params: { skill: 3 } }] },
        {
          key: 'mastery_20',
          conditions: { condition: 'characters.level', params: { min: 120 } },
          effects: [
            {
              type: 'skills.raise-master-level',
              params: { skill: 9, to: 20, success_percent: 70, required_level: 5 },
            },
          ],
        },
        { key: 'nothing' },
      ]),
    ).toEqual(['error nothing: a use needs at least one effect']);
    expect(useDefs.schema.parse({ key: 'x', effects: [{ type: 'a' }] })).toMatchObject({
      consumed: true,
      cooldown_ms: 0,
      conditions: null,
      effects: [{ type: 'a', params: {} }],
    });
  });

  it('sets: 2 or more pieces, each once, and bonuses for 2 up to every piece', () => {
    const mod = [{ stat: 'str', stage: 'flat', value: 3 }];
    expect(
      issues(itemSets, [
        {
          key: 'ok',
          pieces: [1, 2, 3],
          bonuses: [
            { pieces: 2, modifiers: mod },
            { pieces: 3, modifiers: mod },
          ],
        },
        { key: 'one', pieces: [1], bonuses: [{ pieces: 2, modifiers: mod }] },
        { key: 'twice', pieces: [1, 1, 2], bonuses: [{ pieces: 2, modifiers: mod }] },
        { key: 'none', pieces: [1, 2] },
        {
          key: 'bad',
          pieces: [1, 2],
          bonuses: [
            { pieces: 3, modifiers: mod },
            { pieces: 2, modifiers: mod },
            { pieces: 2, modifiers: [] },
          ],
        },
      ]),
    ).toEqual([
      'error one: a set needs 2 or more pieces',
      'error one: a bonus for 2 pieces: from 2 to 1',
      'error twice: a piece is listed twice',
      'error none: a set needs a bonus',
      'error bad: a bonus for 3 pieces: from 2 to 2',
      'error bad: two bonuses for 2 pieces',
      'error bad: the 2-piece bonus is empty',
    ]);
  });

  it('collection categories: items, each once', () => {
    expect(
      issues(collections, [
        { key: 'slimes', items: [1, 2], bonuses: [{ stat: 'max_hp', value: 10 }] },
        { key: 'empty' },
        { key: 'twice', items: [3, 3] },
      ]),
    ).toEqual(['error empty: a category needs items', 'error twice: an item is listed twice']);
  });
});

describe('item services (B6.3b)', () => {
  it('an item expires after a time or at a date, never both, and the date must be a date', () => {
    expect(
      issues(itemDefs, [
        item({ id: 1, expires_after_s: 3600 }),
        item({ id: 2, expires_at: '2027-01-31T23:59:00Z' }),
        item({ id: 3, expires_after_s: 60, expires_at: '2027-01-31T23:59:00Z' }),
        item({ id: 4, expires_at: 'next week' }),
      ]),
    ).toEqual([
      'error 3: an item expires after a time or at a date, not both',
      'error 4: expires_at is not a date and time (such as 2027-01-31T23:59:00Z)',
    ]);
  });

  it('a one-of-a-kind item cannot stack', () => {
    expect(
      issues(itemDefs, [
        item({ id: 1, one_of_a_kind: true }),
        item({ id: 2, one_of_a_kind: true, max_stack: 5 }),
      ]),
    ).toEqual(['error 2: a one-of-a-kind item cannot stack: a character holds only one']);
  });

  it('binding to the account needs a binding, and account-bound items still cannot trade', () => {
    expect(
      issues(itemDefs, [
        item({
          id: 1,
          bound_on_pickup: true,
          bind_to: 'account',
          tradable: false,
          auctionable: false,
        }),
        item({ id: 2, bind_to: 'account' }),
        item({ id: 3, bound_on_pickup: true, bind_to: 'account' }),
      ]),
    ).toEqual([
      'warning 2: bind_to does nothing unless the item is bound on pickup or on equip',
      'error 3: an item bound on pickup cannot be tradable',
    ]);
  });

  it('keeps the defaults that existing items had before: no time, not unique, bound to the character', () => {
    const plain = itemDefs.schema.parse({ id: 1 });
    expect(plain).toMatchObject({
      expires_after_s: 0,
      expires_at: '',
      one_of_a_kind: false,
      bind_to: 'character',
    });
  });

  it('a token has a name, an icon, a cap (0: none) and where it comes from', () => {
    expect(
      tokens.schema.parse({ key: 'honor', cap: 5000, source: 'tokens.honor.source' }),
    ).toMatchObject({ key: 'honor', cap: 5000, icon: '', sort_order: 0 });
    expect(tokens.schema.parse({ key: 'coins' }).cap).toBe(0);
    expect(() => tokens.schema.parse({ key: 'Honor!' })).toThrow();
    expect(() => tokens.schema.parse({ key: 'honor', cap: -1 })).toThrow();
  });
});
