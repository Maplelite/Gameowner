import { afterEach, describe, expect, it } from 'vitest';
import {
  defineModule,
  standardEvents,
  z,
  type ContentRow,
  type ContentTypeDef,
  type ModuleContext,
  type ModuleDefinition,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { startingKits, statDefs, type CharactersApi } from '@mmorpg/module-characters';
import classes, { jobs, type ClassesApi } from '@mmorpg/module-classes';
import combat, { weaponTypes } from '@mmorpg/module-combat';
import world from '@mmorpg/module-core-world';
import movement from '@mmorpg/module-movement';
import paperdoll, { type PaperdollApi } from '@mmorpg/module-paperdoll';
import skills from '@mmorpg/module-skills';
import statusEffects from '@mmorpg/module-status-effects';
import items, {
  ammoTypes,
  collections,
  grades,
  ItemFailure,
  itemDefs,
  itemSets,
  SAMPLE_AMMO,
  SAMPLE_GRADES,
  useDefs,
  type ItemsApi,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

let ts: TestServer;
let ctx: ModuleContext;
let api: ItemsApi;
let chars: CharactersApi;
let looks: PaperdollApi | undefined;

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { items: '^0.1.0', characters: '^0.1.0' },
    optional: { classes: '^0.1.0', paperdoll: '^0.1.0' },
  },
  register(c) {
    // A percent potion's effect, as combat or characters would register it.
    c.effects.registerEffect({
      type: 'probe.heal',
      params: z.object({ percent: z.number().min(1).max(100) }),
      apply: () => {},
    });
  },
  start(c) {
    ctx = c;
    api = c.modules.api<ItemsApi>('items')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    looks = c.modules.api<PaperdollApi>('paperdoll');
    // Equipment through inventory draws below costumes (B6.2 registers its own like this).
    looks?.sources.register('probe.equipment', {
      priority: 100,
      look: () => ({ hat: { part: 'lpc.hat.helmet' } }),
    });
  },
});

const parse = <D extends ContentTypeDef>(def: D, row: Record<string, unknown>) =>
  def.schema.parse(row) as ContentRow<D>;

const HAT = [{ layer: 'hat', part: 'lpc.hat.wizard' }];

/** Content of every part, as a creator would make it in the editor. */
function content(full: boolean): [ContentTypeDef, Record<string, unknown>][] {
  const weapons: [ContentTypeDef, Record<string, unknown>][] = full
    ? [
        [weaponTypes, { key: 'bare_hands', hands: 0, damage_max: '5' }],
        [weaponTypes, { key: 'sword', damage_max: '10' }],
        [weaponTypes, { key: 'bow', ammo: 'arrow', damage_max: '8' }],
        [weaponTypes, { key: 'claw', ammo: 'throwing_star', damage_max: '8' }],
        [jobs, { id: 0, tier: 0 }],
        [jobs, { id: 1, tier: 1, parent: 0, advance_level: 10, weapons: ['sword'] }],
        [jobs, { id: 2, tier: 2, parent: 1, advance_level: 10 }],
      ]
    : [];
  // A mastery book (B5.4d's effect; the book item itself is B6.3), when skills is on.
  const book: [ContentTypeDef, Record<string, unknown>][] = full
    ? [
        [
          itemDefs,
          {
            id: 12,
            kind: 'consumable',
            use: 'mastery_20',
            bound_on_pickup: true,
            tradable: false,
            auctionable: false,
          },
        ],
        [
          useDefs,
          {
            key: 'mastery_20',
            conditions: { condition: 'characters.level', params: { min: 10 } },
            effects: [
              {
                type: 'skills.raise-master-level',
                params: { skill: 9, to: 20, success_percent: 70, required_level: 5 },
              },
            ],
          },
        ],
        // Design 2.20.5: a percent potion, a buff scroll and a skill book, checked against
        // the real effects of combat, status-effects and skills.
        [
          useDefs,
          { key: 'half_potion', effects: [{ type: 'combat.heal', params: { percent: 50 } }] },
        ],
        [
          useDefs,
          {
            key: 'haste_scroll',
            effects: [{ type: 'status-effects.apply', params: { status: 'haste' } }],
          },
        ],
        [useDefs, { key: 'slash_book', effects: [{ type: 'skills.teach', params: { skill: 3 } }] }],
      ]
    : [];
  return [
    [statDefs, { key: 'str', kind: 'base', default_value: 4, ap_cost: 1 }],
    [statDefs, { key: 'attack', kind: 'base' }],
    [statDefs, { key: 'max_hp', kind: 'base', default_value: 100 }],
    [statDefs, { key: 'crit', kind: 'base', value_type: 'decimal' }],
    ...weapons,
    ...SAMPLE_GRADES.map((g): [ContentTypeDef, Record<string, unknown>] => [grades, g]),
    ...SAMPLE_AMMO.map((a): [ContentTypeDef, Record<string, unknown>] => [ammoTypes, a]),
    [
      itemDefs,
      {
        id: 1,
        kind: 'equipment',
        equip_type: 'weapon',
        weapon_type: 'sword',
        stats: [
          { stat: 'attack', base: 17, variance: 5 },
          { stat: 'crit', base: 1.5, variance: 0.5 },
        ],
        level: 10,
        jobs: full ? [1] : [],
        stat_minimums: [{ stat: 'str', min: 35 }],
      },
    ],
    [itemDefs, { id: 2, kind: 'equipment', equip_type: 'weapon', weapon_type: 'bow' }],
    [itemDefs, { id: 3, kind: 'ammo', ammo_type: 'arrow', ammo_attack: 1, max_stack: 2000 }],
    [itemDefs, { id: 4, kind: 'consumable', use: 'red_potion', max_stack: 100 }],
    [itemDefs, { id: 5, kind: 'equipment', equip_type: 'hat', grade: 'rare' }],
    [itemDefs, { id: 6, kind: 'equipment', equip_type: 'top' }],
    [itemDefs, { id: 7, kind: 'equipment', equip_type: 'boots' }],
    [itemDefs, { id: 8, kind: 'costume', look: HAT }],
    [itemDefs, { id: 9, kind: 'costume', look: [{ layer: 'torso', part: 'lpc.torso.robe' }] }],
    [itemDefs, { id: 10, kind: 'costume', look: [{ layer: 'hat', part: '' }] }],
    [itemDefs, { id: 11, kind: 'material', max_stack: 200 }],
    ...book,
    [
      useDefs,
      {
        key: 'red_potion',
        cooldown_group: 'hp',
        cooldown_ms: 1000,
        effects: [{ type: 'probe.heal', params: { percent: 50 } }],
      },
    ],
    [
      itemSets,
      {
        key: 'slime',
        pieces: [5, 6, 7],
        bonuses: [
          { pieces: 2, modifiers: [{ stat: 'str', value: 2 }] },
          { pieces: 3, modifiers: [{ stat: 'attack', value: 5 }] },
        ],
      },
    ],
    [collections, { key: 'slimes', items: [11, 8], bonuses: [{ stat: 'max_hp', value: 20 }] }],
  ];
}

async function start(modules: ModuleDefinition[], full = true) {
  await resetDatabase();
  ts = testServer(modules);
  await ts.server.start();
  for (const [def, row] of content(full)) {
    await ts.server.content.saveDraft(def, parse(def, row), { author: 'test' });
  }
  expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
}

const ALL = [
  accounts,
  characters,
  classes,
  world,
  movement,
  combat,
  statusEffects,
  skills,
  paperdoll,
  items,
  probe,
];

async function newCharacter(email: string, name: string, cookie?: string) {
  cookie ??= await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  return { cookie, id: character.id };
}

const equip = (characterId: number, slot: string, itemId: number, instanceId = itemId) =>
  ctx.events.emit(standardEvents.itemEquipped, { characterId, itemId, instanceId, slot });
const unequip = (characterId: number, slot: string, itemId: number, instanceId = itemId) =>
  ctx.events.emit(standardEvents.itemUnequipped, { characterId, itemId, instanceId, slot });

const failure = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return err instanceof ItemFailure ? err.code : String(err);
  }
  return 'no refusal';
};

afterEach(async () => {
  await ts.server.stop();
});

describe('items (B6.1)', () => {
  it('rolls each item made: attack 17 with variance 5 gives 12 to 22, and a grade', async () => {
    await start(ALL);
    const attack = new Map<number, number>();
    const gradesSeen = new Set<string>();
    for (let i = 0; i < 5000; i++) {
      const made = api.roll(1);
      const a = made.stats.find((s) => s.stat === 'attack')!.value;
      attack.set(a, (attack.get(a) ?? 0) + 1);
      const crit = made.stats.find((s) => s.stat === 'crit')!.value;
      expect(crit).toBeGreaterThanOrEqual(1);
      expect(crit).toBeLessThanOrEqual(2);
      expect(Math.round(crit * 100)).toBe(Math.round(crit * 100 * 1e6) / 1e6);
      gradesSeen.add(made.grade);
    }
    expect([...attack.keys()].sort((a, b) => a - b)).toEqual([
      12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22,
    ]);
    // Gear without a grade of its own rolls one by drop weight; the rest keep theirs.
    expect(gradesSeen).toContain('normal');
    expect(gradesSeen).toContain('magic');
    expect(api.roll(5).grade).toBe('rare');
    expect(api.roll(3)).toEqual({ item: 3, grade: 'normal', stats: [] });
    // A grade asked for (loot, a GM give) is the one it gets; random 0 alone would give normal.
    expect(api.roll(1, { grade: 'epic', random: () => 0 })).toEqual({
      item: 1,
      grade: 'epic',
      stats: [
        { stat: 'attack', value: 12 },
        { stat: 'crit', value: 1 },
      ],
    });
    expect(api.roll(1, { random: () => 0 }).grade).toBe('normal');
    // A definition's own grade is what every one gets, whatever is asked for.
    expect(api.roll(5, { grade: 'epic' }).grade).toBe('rare');
    expect(() => api.roll(999)).toThrow(ItemFailure);
    expect(() => api.roll(1, { grade: 'mythic' })).toThrow(ItemFailure);
    const shown = await ts.server.executeCommand('items.roll', { item: 1, count: 3 });
    expect(shown.ok && shown.output.split('\n')).toHaveLength(3);
    expect(await ts.server.executeCommand('items.roll', { item: 999 })).toEqual({
      ok: false,
      error: 'That item does not exist.',
    });
    // Use definitions come with the item: inventory runs them (B6.3).
    expect(api.useOf(4)).toMatchObject({ cooldown_group: 'hp', consumed: true });
    expect(api.useOf(1)).toBeUndefined();
  });

  it('publish finds broken references in every part', async () => {
    await start(ALL);
    const bad: [ContentTypeDef, Record<string, unknown>][] = [
      [itemDefs, { id: 101, kind: 'equipment', stats: [{ stat: 'luk', base: 1 }] }],
      [itemDefs, { id: 102, kind: 'equipment', stats: [{ stat: 'attack', base: 2.5 }] }],
      [itemDefs, { id: 103, kind: 'equipment', grade: 'mythic', use: 'nope' }],
      [itemDefs, { id: 104, kind: 'equipment', weapon_type: 'scythe' }],
      [itemDefs, { id: 105, kind: 'equipment', weapon_type: 'bare_hands' }],
      [itemDefs, { id: 106, kind: 'equipment', weapon_type: 'claw' }],
      [itemDefs, { id: 107, kind: 'ammo', ammo_type: 'pebble', max_stack: 50 }],
      [itemDefs, { id: 108, kind: 'ammo', ammo_type: 'bullet', max_stack: 50 }],
      [itemDefs, { id: 109, kind: 'equipment', jobs: [7] }],
      [itemDefs, { id: 110, kind: 'equipment', requirement: { condition: 'quests.done' } }],
      [
        itemDefs,
        {
          id: 114,
          kind: 'equipment',
          equip_type: 'hat',
          requirement: {
            all: [
              { condition: 'quests.done', params: { quest: 1 } },
              { condition: 'characters.level', params: { min: 'ten' } },
            ],
          },
        },
      ],
      [
        itemDefs,
        {
          id: 115,
          kind: 'equipment',
          equip_type: 'hat',
          requirement: { condition: 'items.stat', params: { stat: 'strr', min: 60 } },
        },
      ],
      [itemDefs, { id: 116, kind: 'equipment', weapon_type: 'sword' }],
      [
        itemDefs,
        {
          id: 117,
          kind: 'equipment',
          equip_type: 'hat',
          stats: [{ stat: 'attack', base: 2, variance: 0.5 }],
        },
      ],
      [
        itemDefs,
        { id: 118, kind: 'quest', bound_on_pickup: true, tradable: false, auctionable: false },
      ],
      [
        itemDefs,
        { id: 119, kind: 'equipment', equip_type: 'weapon', weapon_type: 'bow', ammo_type: 'bolt' },
      ],
      [
        itemDefs,
        {
          id: 111,
          kind: 'equipment',
          requirement: { condition: 'characters.level', params: { min: 'ten' } },
        },
      ],
      [itemDefs, { id: 112, kind: 'equipment', stat_minimums: [{ stat: 'wis', min: 9 }] }],
      [itemDefs, { id: 113, kind: 'consumable' }],
      [useDefs, { key: 'hatch', effects: [{ type: 'pets.hatch', params: {} }] }],
      [useDefs, { key: 'all_hp', effects: [{ type: 'combat.heal', params: { percent: 'all' } }] }],
      [
        useDefs,
        {
          key: 'bad_book',
          effects: [{ type: 'skills.raise-master-level', params: { skill: 9, to: 'twenty' } }],
        },
      ],
      [
        useDefs,
        {
          key: 'bad_when',
          conditions: { condition: 'characters.level', params: { min: 'x' } },
          effects: [{ type: 'combat.heal', params: { percent: 10 } }],
        },
      ],
      [
        useDefs,
        {
          key: 'strong_only',
          conditions: { not: { condition: 'items.stat', params: { stat: 'wis', min: 9 } } },
          effects: [{ type: 'combat.heal', params: { percent: 10 } }],
        },
      ],
      [
        itemSets,
        {
          key: 'broken',
          pieces: [5, 8, 999],
          bonuses: [{ pieces: 2, modifiers: [{ stat: 'luk', value: 1 }] }],
        },
      ],
      [collections, { key: 'broken', items: [999], bonuses: [{ stat: 'luk', value: 1 }] }],
      [collections, { key: 'quests', items: [118, 11] }],
      [weaponTypes, { key: 'sling', ammo: 'stone', damage_max: '3' }],
      [
        startingKits,
        { key: 'default', map_id: 1, x: 0, y: 0, items: [{ item: 'red-potion', quantity: 1 }] },
      ],
    ];
    const issues = await ts.server.content.validate({
      with: bad.map(([def, row]) => ({ def, row: parse(def, row) })),
    });
    const lines = issues.map((i) => `${i.severity} ${i.contentType}/${i.key}: ${i.message}`);
    expect(lines).toEqual(
      expect.arrayContaining([
        'error items.item/101: stats: luk is not a stat',
        'error items.item/102: stats: attack is a whole number, so its base and variance are too',
        'error items.item/103: grade mythic is not a grade',
        'error items.item/103: use nope is not a use definition',
        'error items.item/104: weapon_type scythe is not a weapon type',
        'error items.item/105: bare_hands is the weapon type of having nothing equipped',
        'warning items.item/106: the weapon uses throwing_star, but no ammo item supplies it',
        'error items.item/107: ammo_type pebble is not an ammo type',
        'warning items.item/108: ammo type bullet is off: no weapon spends this ammo',
        'error items.item/109: jobs: 7 is not a job',
        "error items.item/110: requirement: unknown condition 'quests.done' (is its module enabled?)",
        expect.stringMatching(/^error items\.item\/111: requirement: /),
        'error items.item/112: stat_minimums: wis is not a stat',
        'warning items.item/113: a consumable with no use does nothing',
        // Every node is checked, though one has no handler; items.stat names a real stat.
        "error items.item/114: requirement: unknown condition 'quests.done' (is its module enabled?)",
        expect.stringMatching(
          /^error items\.item\/114: requirement: condition 'characters\.level' has invalid parameters/,
        ),
        'error items.item/115: requirement: strr is not a stat',
        'error items.item/116: equipment needs an equip_type: no slot takes it without one',
        'error items.item/117: stats: attack is a whole number, so its base and variance are too',
        "error items.item/119: only ammo names an ammo type: a weapon spends its weapon type's",
        "warning items.use/hatch: effect 1 'pets.hatch' has no handler (is its module enabled?): the item is kept and the player told",
        expect.stringMatching(/^error items\.use\/all_hp: effect 1: /),
        expect.stringMatching(/^error items\.use\/bad_book: effect 1: /),
        expect.stringMatching(/^error items\.use\/bad_when: conditions: /),
        'error items.use/strong_only: conditions: wis is not a stat',
        'error items.set/broken: pieces: 5 is in set slime too',
        'error items.set/broken: pieces: 8 is not equipment',
        'error items.set/broken: pieces: 999 is not an item',
        'error items.set/broken: the 2-piece bonus: luk is not a stat',
        'error items.collection/broken: items: 999 is not an item',
        'error items.collection/broken: bonuses: luk is not a stat',
        'warning items.collection/quests: items: 118 is a quest item, taken away when its quest ends',
        'warning combat.weapon-type/sling: ammo stone is not an ammo type (items)',
        'warning characters.starting-kit/default: items: red-potion is not an item id',
      ]),
    );
    // The valid content still has nothing to say.
    expect(
      lines.filter((l) =>
        /items\.(item|use|set|collection)\/([1-9]|1[0-2]|slime|slimes|red_potion|mastery_20|half_potion|haste_scroll|slash_book):/.test(
          l,
        ),
      ),
    ).toEqual(['error items.set/slime: pieces: 5 is in set broken too']);
  });

  it('a game with no ammo types asks no weapon for ammo', async () => {
    await start(ALL);
    const c = ts.server.content;
    for (const a of SAMPLE_AMMO) await c.deleteDraft(ammoTypes, a.key, 'test');
    // The arrows name a type that is gone; nothing else needs one.
    await c.deleteDraft(itemDefs, 3, 'test');
    const claw = parse(itemDefs, {
      id: 30,
      kind: 'equipment',
      equip_type: 'weapon',
      weapon_type: 'claw',
    });
    // A bow (arrow) and a claw (throwing star): no ammo item, no ammo type, and no warning.
    expect(await c.validate({ with: [{ def: itemDefs, row: claw }] })).toEqual([]);
  });

  it('fills equipment.weapon from what is worn, so combat sees the weapon (Review D29)', async () => {
    await start(ALL);
    const { id } = await newCharacter('ana@example.com', 'Ana');
    expect(chars.equipment.weapon(id)).toBeUndefined();
    equip(id, 'weapon', 2);
    expect(chars.equipment.weapon(id)).toBe('bow');
    // inventory reports everything worn as the character enters the world (B6.2).
    api.wear(id, { weapon: 1, hat: 5 });
    expect(chars.equipment.weapon(id)).toBe('sword');
    expect(api.wornBy(id)).toEqual({ weapon: 1, hat: 5 });
    unequip(id, 'weapon', 1);
    expect(chars.equipment.weapon(id)).toBeUndefined();
    // A swap told new item first: the old one's unequip leaves the new one on.
    equip(id, 'weapon', 1);
    equip(id, 'weapon', 2);
    unequip(id, 'weapon', 1);
    expect(chars.equipment.weapon(id)).toBe('bow');
    expect(api.wornBy(id)).toEqual({ weapon: 2, hat: 5 });
    // Two bows of one definition: the instance says which one came off.
    equip(id, 'weapon', 2, 22);
    unequip(id, 'weapon', 2, 2);
    expect(chars.equipment.weapon(id)).toBe('bow');
    unequip(id, 'weapon', 2, 22);
    expect(chars.equipment.weapon(id)).toBeUndefined();
    // Worn as it entered the world (no instance known): the item says which came off.
    api.wear(id, { weapon: 2 });
    unequip(id, 'weapon', 1);
    expect(chars.equipment.weapon(id)).toBe('bow');
    // Leaving the world forgets it.
    equip(id, 'weapon', 2);
    ctx.events.emit(standardEvents.characterLeftWorld, { characterId: id, reason: 'logout' });
    expect(chars.equipment.weapon(id)).toBeUndefined();
  });

  it('gives set bonuses for the pieces worn, and puts them back when the stats load', async () => {
    await start(ALL);
    const { id } = await newCharacter('bo@example.com', 'Bodo');
    await chars.stats.load(id);
    const str = () => chars.stats.value(id, 'str');
    const attack = () => chars.stats.value(id, 'attack');
    expect([str(), attack()]).toEqual([4, 0]);
    equip(id, 'hat', 5);
    expect([str(), attack()]).toEqual([4, 0]);
    equip(id, 'top', 6);
    expect([str(), attack()]).toEqual([6, 0]);
    equip(id, 'boots', 7);
    expect([str(), attack()]).toEqual([6, 5]);
    // Two of the same piece count once.
    equip(id, 'ring', 7);
    expect([str(), attack()]).toEqual([6, 5]);
    unequip(id, 'top', 6);
    expect([str(), attack()]).toEqual([6, 0]);
    await chars.stats.unload(id);
    await chars.stats.load(id);
    expect([str(), attack()]).toEqual([6, 0]);
    // A new content version changes the bonus at once, and a set taken away takes its bonus.
    const c = ts.server.content;
    const a = { author: 'test' };
    const slime = parse(itemSets, {
      key: 'slime',
      pieces: [5, 6, 7],
      bonuses: [{ pieces: 2, modifiers: [{ stat: 'str', value: 4 }] }],
    });
    await c.saveDraft(itemSets, slime, a);
    expect((await c.publish(a)).ok).toBe(true);
    expect([str(), attack()]).toEqual([8, 0]);
    await c.deleteDraft(itemSets, 'slime', 'test');
    expect((await c.publish(a)).ok).toBe(true);
    expect([str(), attack()]).toEqual([4, 0]);
    await c.saveDraft(itemSets, slime, a);
    expect((await c.publish(a)).ok).toBe(true);
    expect([str(), attack()]).toEqual([8, 0]);
    unequip(id, 'hat', 5);
    expect([str(), attack()]).toEqual([4, 0]);
  });

  it('turns requirements into conditions: level, job, weapon type and stats, gear counted', async () => {
    await start(ALL);
    const { id } = await newCharacter('cy@example.com', 'Cyra');
    await chars.stats.load(id);
    expect(api.requirementOf(api.item(1)!)).toEqual({
      all: [
        { condition: 'characters.level', params: { min: 10 } },
        { condition: 'classes.job', params: { jobs: [1], descendants: true } },
        { condition: 'items.job-weapon', params: { weapon_type: 'sword' } },
        { condition: 'items.stat', params: { stat: 'str', min: 35 } },
      ],
    });
    expect(api.requirementOf(api.item(11)!)).toBeNull();
    expect(api.meets(id, 11)).toBe(true);
    expect(api.meets(id, 1)).toBe(false);
    // The base class lists no weapon types: any weapon goes.
    expect(api.meets(id, 2)).toBe(true);
    await chars.progress.setLevel(id, 10);
    const classesApi = ctx.modules.api<ClassesApi>('classes')!;
    await classesApi.service.advance(id, 1);
    expect(api.meets(id, 1)).toBe(false);
    // Job 1 uses swords only (classes' weapons), so the bow is out.
    expect(api.meets(id, 2)).toBe(false);
    await chars.stats.raiseBase(id, 'str', 29);
    expect(api.meets(id, 1)).toBe(false);
    // The set's 2-piece bonus brings STR to 35: gear counts, as in MapleStory.
    equip(id, 'hat', 5);
    equip(id, 'top', 6);
    expect(api.meets(id, 1)).toBe(true);
    // Job 2 lists no weapon types, so it keeps those of job 1, the job it branches from.
    await classesApi.service.advance(id, 2);
    expect(api.meets(id, 1)).toBe(true);
    expect(api.meets(id, 2)).toBe(false);
  });

  it('keeps the collection list: each hand-in once, a bonus per completed category', async () => {
    await start(ALL);
    const ana = await newCharacter('di@example.com', 'Dina');
    const alt = await newCharacter('', 'Dido', ana.cookie);
    const other = await newCharacter('ed@example.com', 'Edda');
    await chars.stats.load(ana.id);
    expect(await api.collection.progress(ana.id)).toEqual([
      { key: 'slimes', items: [], complete: false },
    ]);
    expect(await api.collection.collect(ana.id, 'slimes', 11)).toEqual({ completed: false });
    expect(await failure(api.collection.collect(ana.id, 'slimes', 11))).toBe('already_collected');
    expect(await failure(api.collection.collect(ana.id, 'slimes', 1))).toBe('not_in_category');
    expect(await failure(api.collection.collect(ana.id, 'beasts', 11))).toBe('unknown_category');
    const done = { condition: 'items.collected', params: { category: 'slimes' } };
    const completed = (id: number) =>
      ctx.conditions.evaluate(done, null, { data: { characterId: id } });
    expect(completed(ana.id)).toBe(false);
    expect(chars.stats.value(ana.id, 'max_hp')).toBe(100);
    // A hand-in inside the caller's transaction changes only the database: one that rolls
    // back leaves no trace, in the list, the bonus or the wardrobe.
    await expect(
      ts.server.db.transaction(async (tx) => {
        expect(await api.collection.collect(ana.id, 'slimes', 8, { tx })).toEqual({
          completed: true,
        });
        expect(chars.stats.value(ana.id, 'max_hp')).toBe(100);
        throw new Error('the bag was busy');
      }),
    ).rejects.toThrow('the bag was busy');
    expect((await api.collection.progress(ana.id))[0]!.items).toEqual([11]);
    expect((await api.collection.wardrobe(ana.id)).owned).toEqual([]);
    expect(chars.stats.value(ana.id, 'max_hp')).toBe(100);
    expect(completed(ana.id)).toBe(false);
    // One that commits: the caller reloads, and the costume completes the category and
    // goes to the account's wardrobe.
    await ts.server.db.transaction((tx) => api.collection.collect(ana.id, 'slimes', 8, { tx }));
    expect(chars.stats.value(ana.id, 'max_hp')).toBe(100);
    await api.collection.reload(ana.id);
    expect(chars.stats.value(ana.id, 'max_hp')).toBe(120);
    expect(completed(ana.id)).toBe(true);
    expect(await api.collection.progress(ana.id)).toEqual([
      { key: 'slimes', items: [11, 8], complete: true },
    ]);
    // The bonus is permanent: it comes back with the stats.
    await chars.stats.unload(ana.id);
    await chars.stats.load(ana.id);
    expect(chars.stats.value(ana.id, 'max_hp')).toBe(120);
    // Character scope (the default): the alt has its own list, but shares the wardrobe.
    expect((await api.collection.progress(alt.id))[0]!.items).toEqual([]);
    expect(await api.collection.wardrobe(alt.id)).toEqual({ owned: [8], worn: [] });
    expect((await api.collection.wardrobe(other.id)).owned).toEqual([]);

    // Account scope: one list for the account's characters.
    await ts.server.settings.set('items', { collectionScope: 'account' });
    await chars.stats.load(alt.id);
    expect((await api.collection.progress(ana.id))[0]!.items).toEqual([]);
    expect(chars.stats.value(ana.id, 'max_hp')).toBe(100);
    expect(completed(ana.id)).toBe(false);
    expect(await api.collection.collect(alt.id, 'slimes', 11)).toEqual({ completed: false });
    expect((await api.collection.progress(ana.id))[0]!.items).toEqual([11]);
    expect(await failure(api.collection.collect(ana.id, 'slimes', 11))).toBe('already_collected');
    expect((await api.collection.progress(other.id))[0]!.items).toEqual([]);
    // The alt's hand-in that rolls back leaves Ana's list and stats alone too.
    await expect(
      ts.server.db.transaction(async (tx) => {
        await api.collection.collect(alt.id, 'slimes', 8, { tx });
        throw new Error('the bag was busy');
      }),
    ).rejects.toThrow('the bag was busy');
    await api.collection.reload(alt.id);
    for (const id of [ana.id, alt.id]) {
      expect((await api.collection.progress(id))[0]!.items).toEqual([11]);
      expect(chars.stats.value(id, 'max_hp')).toBe(100);
      expect(completed(id)).toBe(false);
    }
    // The alt completes the category: the bonus is on every loaded character of the account.
    await ts.server.db.transaction((tx) => api.collection.collect(alt.id, 'slimes', 8, { tx }));
    await api.collection.reload(alt.id);
    for (const id of [ana.id, alt.id]) {
      expect(chars.stats.value(id, 'max_hp')).toBe(120);
      expect(completed(id)).toBe(true);
    }
    expect(completed(other.id)).toBe(false);
    // Back to character scope: Ana's own list is still there; the alt's is empty.
    await ts.server.settings.set('items', { collectionScope: 'character' });
    expect(chars.stats.value(ana.id, 'max_hp')).toBe(120);
    expect(chars.stats.value(alt.id, 'max_hp')).toBe(100);
    expect(completed(alt.id)).toBe(false);
    // Nothing is kept for a character that left while its list was being read.
    await chars.stats.unload(alt.id);
    ctx.events.emit(standardEvents.characterLeftWorld, { characterId: alt.id, reason: 'logout' });
    await ts.server.settings.set('items', { collectionScope: 'account' });
    await api.collection.load(alt.id);
    expect(completed(alt.id)).toBe(false);
  });

  it('wears costumes from the shared wardrobe over equipment, looks only', async () => {
    await start(ALL);
    const ana = await newCharacter('fi@example.com', 'Fion');
    const alt = await newCharacter('', 'Fia', ana.cookie);
    const look = async (id: number) => (await looks!.build(id)) as Record<string, { part: string }>;
    expect((await look(ana.id)).hat?.part).toBe('lpc.hat.helmet');
    expect(await failure(api.collection.wearCostume(ana.id, 8, true))).toBe('not_owned');
    expect(await failure(api.collection.addToWardrobe(ana.id, 1))).toBe('not_costume');
    await api.collection.addToWardrobe(ana.id, 8);
    expect(await failure(api.collection.addToWardrobe(alt.id, 8))).toBe('already_owned');
    expect(await failure(api.collection.wearCostume(ana.id, 11, true))).toBe('not_costume');
    expect(await api.collection.wearCostume(ana.id, 8, true)).toEqual([8]);
    expect((await look(ana.id)).hat?.part).toBe('lpc.hat.wizard');
    // Any character of the account wears it as a look; it carries no stats.
    await chars.stats.load(alt.id);
    const before = chars.stats.value(alt.id, 'str');
    expect(await api.collection.wearCostume(alt.id, 8, true)).toEqual([8]);
    expect((await look(alt.id)).hat?.part).toBe('lpc.hat.wizard');
    expect(chars.stats.value(alt.id, 'str')).toBe(before);
    // A costume on the same layer takes the other's place; an empty part hides the layer.
    await api.collection.addToWardrobe(ana.id, 10);
    expect(await api.collection.wearCostume(ana.id, 10, true)).toEqual([10]);
    expect((await look(ana.id)).hat).toBeUndefined();
    // A costume worn in an inventory slot draws too.
    equip(ana.id, 'costume_top', 9);
    expect((await look(ana.id)).torso?.part).toBe('lpc.torso.robe');
    expect(await api.collection.wearCostume(ana.id, 10, false)).toEqual([]);
    expect((await look(ana.id)).hat?.part).toBe('lpc.hat.helmet');
    expect(await api.collection.wardrobe(ana.id)).toEqual({ owned: [8, 10], worn: [] });
    expect(await api.collection.wardrobe(alt.id)).toEqual({ owned: [8, 10], worn: [8] });
  });

  it('drops a character and an account from its tables when they are purged', async () => {
    await start(ALL);
    const ana = await newCharacter('gu@example.com', 'Gunn');
    const accountId = await chars.service.accountOf(ana.id);
    // Another player with rows in every table, which no purge of Gunn's may touch.
    const bo = await newCharacter('hu@example.com', 'Hugo');
    const boAccount = await chars.service.accountOf(bo.id);
    for (const id of [ana.id, bo.id]) {
      await api.collection.collect(id, 'slimes', 8);
      await api.collection.wearCostume(id, 8, true);
    }
    await ts.server.settings.set('items', { collectionScope: 'account' });
    for (const id of [ana.id, bo.id]) await api.collection.collect(id, 'slimes', 11);
    const count = async (table: string, column: string, id: number) =>
      (
        await ts.server.db.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM ${table} WHERE ${column} = $1`,
          [id],
        )
      )[0]!.n;
    const left = async (characterId: number, account: number) => [
      await count('items_collected', 'character_id', characterId),
      await count('items_wardrobe_worn', 'character_id', characterId),
      await count('items_account_collected', 'account_id', account),
      await count('items_wardrobe', 'account_id', account),
    ];
    expect(await left(ana.id, accountId)).toEqual([1, 1, 1, 1]);
    await ctx.events.emitAndWait(standardEvents.characterPurged, {
      characterId: ana.id,
      accountId,
    });
    expect(await left(ana.id, accountId)).toEqual([0, 0, 1, 1]);
    await ctx.events.emitAndWait(standardEvents.accountPurged, { accountId });
    expect(await left(ana.id, accountId)).toEqual([0, 0, 0, 0]);
    expect(await left(bo.id, boAccount)).toEqual([1, 1, 1, 1]);
  });

  it('runs without combat, classes and paperdoll: names it cannot check are left alone', async () => {
    await start([accounts, characters, items, probe], false);
    const c = ts.server.content;
    await c.saveDraft(
      itemDefs,
      parse(itemDefs, {
        id: 20,
        kind: 'equipment',
        equip_type: 'weapon',
        weapon_type: 'scythe',
        jobs: [3],
      }),
      { author: 'test' },
    );
    const result = await c.publish({ author: 'test' });
    expect(result.ok).toBe(true);
    expect(result.issues.map((i) => `${i.severity} ${i.key}: ${i.message}`)).toEqual([
      'warning 20: classes is not enabled: no one meets the job requirement',
    ]);
    const { id } = await newCharacter('ha@example.com', 'Hana');
    equip(id, 'weapon', 20);
    expect(chars.equipment.weapon(id)).toBe('scythe');
    // Without classes no job limits the weapon types.
    expect(api.requirementOf(api.item(20)!)).toEqual({
      all: [{ condition: 'classes.job', params: { jobs: [3], descendants: true } }],
    });
    expect(looks).toBeUndefined();
    expect(await api.look(id)).toBeUndefined();
    await api.collection.addToWardrobe(id, 8);
    expect(await api.collection.wearCostume(id, 8, true)).toEqual([8]);
    expect(await api.look(id)).toEqual({ hat: { part: 'lpc.hat.wizard' } });
  });
});
