import { SHORE_SPAWN } from '../src/parts/shore.js';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type ModuleContext } from '@mmorpg/sdk';
import {
  creationOptions,
  startingKits,
  statDefs,
  type CharactersApi,
} from '@mmorpg/module-characters';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { expTable, jobs } from '@mmorpg/module-classes';
import { weaponTypes } from '@mmorpg/module-combat';
import { maps } from '@mmorpg/module-core-world';
import { slotDefs } from '@mmorpg/module-inventory';
import { ammoTypes, grades, itemDefs } from '@mmorpg/module-items';
import { skillDefs, type SkillsApi } from '@mmorpg/module-skills';
import {
  BANDS,
  BASE_MINIMUMS,
  BASES,
  EXP_TABLE,
  EXP_TO_40,
  FIVE_STATS,
  ITEMS,
  JOBS,
  KINDS,
  MAPS,
  PARTS,
  ROLL_TOTAL,
  STAT_MINIMUM,
  TIER_PERCENT,
  TIERS,
  WARNING_MS,
  WEAPONS,
  Writer,
  monsterSkillId,
  type OpeningApi,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

// Each test builds the whole game's content: slow on a shared CI machine (release check, 19 November).
// A seed of the whole world and a publish take about a minute together on this machine.
vi.setConfig({ testTimeout: 120_000 });

/**
 * The opening's foundations (G1) on the server: the seed builds the game on an empty
 * database only when its switch is on, publishes clean and adds nothing the second time;
 * the stats, AP and levels follow the numbers of the design; a new character is a Beginner
 * at Tidewick's spawn with its club and its swing; the kit, weapon types and grades are
 * what the done-when lists.
 */

const root = resolve(import.meta.dirname, '../../..');
let ts: TestServer | undefined;
let ctx: ModuleContext;

const probe = defineModule({
  manifest: {
    id: 'opening-probe',
    version: '1.0.0',
    layer: 'social',
    requires: {
      characters: '^0.1.0',
      inventory: '^0.1.0',
      opening: '^0.1.0',
      skills: '^0.1.0',
    },
  },
  start(c) {
    ctx = c;
  },
});

afterEach(async () => {
  await ts?.server.stop();
  ts = undefined;
});

/** A server with every enabled module on an empty database; `opening` turns the seed on. */
async function boot(opening: boolean): Promise<TestServer> {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  if (opening) await ts.server.settings.set('opening', { seed: true });
  return ts;
}

const errorsOf = (issues: { severity: string }[]) => issues.filter((i) => i.severity === 'error');
const chars = () => ctx.modules.api<CharactersApi>('characters')!;

/** One choice of each paperdoll sample category, as the creation screen sends them. */
const LOOK = {
  body: 'male',
  head: 'human',
  skin: 'skin-light',
  hair: 'hair-plain',
  hair_colour: 'hair-chestnut',
  shirt: 'shirt-blue',
  legs: 'pants',
  feet: 'shoes',
};

let names = 0;
async function newCharacter(t: TestServer, appearance: Record<string, string> = LOOK) {
  const cookie = await signUp(t, `o${++names}@example.com`);
  const res = await fetch(t.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: `Drifter${names}`, appearance }),
  });
  const body = (await res.json()) as { character?: { id: number } };
  if (!body.character) throw new Error(`no character: ${res.status} ${JSON.stringify(body)}`);
  return body.character.id;
}

describe('the seed', () => {
  it('writes nothing unless switched on: a test game keeps the starter field alone', async () => {
    const t = await boot(false);
    expect(await t.server.seed()).toContain('opening');
    expect((await t.server.content.drafts(maps)).map((d) => d.row.id)).toEqual([1]);
    expect(await t.server.content.drafts(jobs)).toEqual([]);
  });

  it(
    'builds the foundations on an empty database, publishes clean, and adds nothing twice',
    { timeout: 90_000 },
    async () => {
      const t = await boot(true);
      expect(await t.server.seedIfEmpty()).toBeGreaterThan(0);
      // No warnings: the whole foundation is consistent.
      expect(t.logs.filter((l) => l.msg === 'the seeded content has warnings')).toEqual([]);
      const snap = ctx.content.snapshot();

      // Five stats, rolled and allocatable; the rest derive from them.
      for (const key of FIVE_STATS) {
        expect(snap.get(statDefs, key)).toMatchObject({
          kind: 'base',
          ap_cost: 1,
          min: STAT_MINIMUM,
          roll_min: STAT_MINIMUM,
        });
      }
      for (const key of ['max_hp', 'max_mp', 'hp_regen', 'defense', 'accuracy', 'crit_rate']) {
        expect(snap.get(statDefs, key)!.kind).toBe('derived');
      }

      // The Beginner, with 5 AP a level and a club.
      expect(snap.get(jobs, JOBS.beginner)).toMatchObject({
        tier: 0,
        parent: null,
        ap_per_level: 5,
        weapons: ['club', 'sword', 'mace', 'spear', 'bow', 'wand'],
      });

      // The EXP table to level 199 (Classic's), as designed.
      const exp = [...snap.all(expTable).values()].sort((a, b) => a.level - b.level);
      expect(exp.map((r) => r.exp)).toEqual([...EXP_TABLE]);
      expect(exp).toHaveLength(199);
      expect(EXP_TABLE.slice(0, 39).reduce((a, b) => a + b, 0)).toBe(EXP_TO_40);

      // A weapon type for every weapon of the five bases, plus the hands.
      const types = new Set([...snap.all(weaponTypes).values()].map((w) => w.key));
      for (const list of Object.values(BASES)) for (const key of list) expect(types).toContain(key);
      expect(types).toContain('bare_hands');
      expect(snap.get(weaponTypes, 'crossbow')!.ammo).toBe('bolt');
      expect(snap.get(weaponTypes, 'wand')!.kind).toBe('magic');
      expect(WEAPONS).toHaveLength(17);

      // The magic weapon equip type, the engine part ammo type and the grade colours.
      expect(snap.get(slotDefs, 'weapon')!.accepts).toEqual([
        'weapon',
        'two_handed',
        'magic_weapon',
      ]);
      expect(snap.get(ammoTypes, 'engine_part')).toMatchObject({ enabled: true });
      expect([...snap.all(grades).values()].map((g) => g.key)).toEqual(
        expect.arrayContaining(['normal', 'magic', 'rare', 'epic', 'legendary']),
      );

      // Tidewick's spot, the club, and a kit that starts a character there.
      expect(snap.get(maps, MAPS.tidewick)).toMatchObject({ name: 'opening.map.tidewick' });
      expect(snap.get(itemDefs, ITEMS.driftwoodClub)).toMatchObject({ weapon_type: 'club' });
      expect(snap.get(startingKits, 'default')).toMatchObject({
        map_id: MAPS.shore,
        ...SHORE_SPAWN,
      });

      // Seeding again (a restart) writes nothing, and nothing new is published.
      expect(await t.server.seedIfEmpty()).toBeUndefined();
      const before = (await t.server.content.drafts(skillDefs)).length;
      const mapsBefore = (await t.server.content.drafts(maps)).length;
      await t.server.seed();
      expect((await t.server.content.drafts(skillDefs)).length).toBe(before);
      expect((await t.server.content.drafts(maps)).length).toBe(mapsBefore);
    },
  );

  it('leaves out the rows of a module that is off instead of failing', async () => {
    const seen: string[] = [];
    const fake = {
      id: 'opening',
      modules: { has: (id: string) => id !== 'items' },
      content: {
        drafts: async () => [],
        snapshot: () => ({ all: () => new Map() }),
        saveDraft: async (def: { id: string }) => void seen.push(def.id),
        writeDrafts: async (rows: { def: { id: string } }[]) =>
          void seen.push(...rows.map((r) => r.def.id)),
      },
    } as unknown as ModuleContext;
    const w = new Writer(fake);
    await w.saveAll([
      [grades, { key: 'normal' }],
      [statDefs, { key: 'might', kind: 'base' }],
    ]);
    await w.flush();
    expect(seen).toEqual(['characters.stat-def']);
    expect({ written: w.written, skipped: w.skipped }).toEqual({ written: 1, skipped: 1 });
    expect(PARTS.length).toBeGreaterThan(0);
  });
});

describe('a new character', () => {
  it(
    'starts a Beginner at Tidewick with its club and its swing on key 1',
    { timeout: 90_000 },
    async () => {
      const t = await boot(true);
      await t.server.seedIfEmpty();
      const id = await newCharacter(t);
      await ctx.modules.api<OpeningApi>('opening')!.starting(id);

      const state = await chars().stats.state(id);
      expect(state.jobId).toBe(JOBS.beginner);
      const [row] = await t.server.db.query<{
        map_id: number;
        x: number;
        y: number;
        level: number;
      }>('SELECT map_id, x, y, level FROM characters WHERE id = $1', [id]);
      // Newcomers wake on the shore below Tidewick (owner, 20 November).
      expect(row).toMatchObject({ map_id: MAPS.shore, level: 1 });
      expect(Number(row!.x)).toBe(SHORE_SPAWN.x);
      expect(Number(row!.y)).toBe(SHORE_SPAWN.y);

      const skills = ctx.modules.api<SkillsApi>('skills')!;
      // No starter skill: a Beginner fights with the basic attack (owner, 15 November).
      expect([...(await skills.learned(id)).keys()]).toEqual([]);
      expect(await skills.hotbar(id)).toEqual([
        expect.objectContaining({ slot: 1, kind: 'item', ref: ITEMS.petalTonic }),
        expect.objectContaining({ slot: 2, kind: 'item', ref: ITEMS.dewdropTonic }),
      ]);
    },
  );

  it('rolls five stats of 4 to 9 that add up to the dice total', { timeout: 90_000 }, async () => {
    const t = await boot(true);
    await t.server.seedIfEmpty();
    for (let i = 0; i < 4; i++) {
      const id = await newCharacter(t);
      await chars().stats.load(id);
      const values = FIVE_STATS.map((k) => chars().stats.value(id, k));
      for (const v of values) {
        expect(v).toBeGreaterThanOrEqual(STAT_MINIMUM);
        expect(v).toBeLessThanOrEqual(9);
      }
      expect(values.reduce((a, b) => a + b, 0)).toBe(ROLL_TOTAL);
    }
  });

  it(
    'follows the EXP table level by level, earns 5 AP a level and spends it',
    { timeout: 90_000 },
    async () => {
      const t = await boot(true);
      await t.server.seedIfEmpty();
      const id = await newCharacter(t);
      const progress = chars().progress;
      await chars().stats.load(id);
      // One EXP short of the table's number: still level 1. One more: level 2.
      expect(await progress.give(id, EXP_TABLE[0]! - 1)).toMatchObject({ level: 1 });
      expect(await progress.give(id, 1)).toMatchObject({
        level: 2,
        exp: 0,
        expToNext: EXP_TABLE[1],
      });
      // A big gift crosses several levels, and the 8th level costs what the table says.
      const need = EXP_TABLE.slice(1, 7).reduce((a, b) => a + b, 0);
      expect(await progress.give(id, need)).toMatchObject({
        level: 8,
        exp: 0,
        expToNext: EXP_TABLE[7],
      });
      // 7 level-ups from 1 to 8 gave 5 AP each (classes grants them one level at a time).
      await expect.poll(async () => (await chars().stats.state(id)).ap).toBe(35);
      // Beyond the table the formula takes over: level 41 asks for what the curve says.
      await progress.setLevel(id, 41);
      expect((await progress.progress(id)).expToNext).toBe(EXP_TABLE[40]);
      await progress.setLevel(id, 8);

      const before = chars().stats.value(id, 'might');
      const ap = (await chars().stats.state(id)).ap;
      expect(await chars().stats.allocate(id, 'might', 3)).toEqual({
        ap: ap - 3,
        base: before + 3,
      });
      // The derived stats follow: Vigor raises max HP by 12 a point.
      const hp = chars().stats.value(id, 'max_hp');
      await chars().stats.allocate(id, 'vigor', 2);
      expect(chars().stats.value(id, 'max_hp')).toBe(hp + 24);
    },
  );
});

describe('the creation screen and the practice weapons', () => {
  const PRACTICE_ITEMS = [
    [ITEMS.practiceSword, 'weapon-sword'],
    [ITEMS.practiceMace, 'weapon-mace'],
    [ITEMS.practiceSpear, 'weapon-spear'],
    [ITEMS.practiceBow, 'weapon-bow'],
    [ITEMS.practiceWand, 'weapon-wand'],
  ] as const;

  it('publishes the creation options with a fresh opening seed', { timeout: 90_000 }, async () => {
    const t = await boot(true);
    await t.server.seedIfEmpty();
    const options = [...ctx.content.snapshot().all(creationOptions).values()];
    const categories = new Set(options.map((o) => o.category));
    for (const c of ['body', 'skin', 'hair', 'hair_colour', 'shirt', 'legs', 'feet', 'weapon']) {
      expect(categories).toContain(c);
    }
    const res = await fetch(t.server.url('/api/characters/creation'));
    const body = (await res.json()) as { options: { key: string }[] };
    // Creation offers its own; races, more skins, hair and colours come from the shop's tickets.
    expect(body.options.length).toBe(options.filter((o) => o.at_creation).length);
    expect(body.options.map((o) => o.key)).toContain('weapon-wand');
    expect(body.options.map((o) => o.key)).not.toContain('race-orc');
  });

  it(
    'gives a new character a practice weapon of each base and lets it wear each',
    { timeout: 120_000 },
    async () => {
      const t = await boot(true);
      await t.server.seedIfEmpty();
      const inventory = ctx.modules.api<InventoryApi>('inventory')!;
      // The default pick is the club in hand, the five practice weapons in the bag.
      const first = await newCharacter(t);
      await ctx.modules.api<OpeningApi>('opening')!.starting(first);
      await chars().stats.load(first);
      await expect
        .poll(async () => (await inventory.worn(first)).weapon?.itemId, { timeout: 15_000 })
        .toBe(ITEMS.driftwoodClub);
      for (const [item] of PRACTICE_ITEMS) {
        await expect.poll(() => inventory.count(first, item), { timeout: 15_000 }).toBe(1);
      }
      // Each can be put on by a Beginner, one after the other.
      for (const [item] of PRACTICE_ITEMS) {
        const held = (await inventory.contents(first)).find((i) => i.itemId === item)!;
        await inventory.equip(first, held.tab, held.slot, undefined, { reason: 'test' });
        expect((await inventory.worn(first)).weapon?.itemId).toBe(item);
      }
      // The weapon picked on the creation screen is the one worn at the start.
      for (const [item, option] of PRACTICE_ITEMS) {
        const id = await newCharacter(t, { ...LOOK, weapon: option });
        await expect
          .poll(async () => (await inventory.worn(id)).weapon?.itemId, { timeout: 15_000 })
          .toBe(item);
        expect(await inventory.count(id, ITEMS.driftwoodClub)).toBe(1);
      }
    },
  );
});

describe('the weapon types and the monster kit', () => {
  it('has the damage formula of each type and publishes with no formula error', async () => {
    const t = await boot(true);
    await t.server.seedIfEmpty();
    const snap = ctx.content.snapshot();
    // The club takes the best of four stats; the others the job's main and second stat.
    expect(snap.get(weaponTypes, 'club')!.damage_max).toContain('max(');
    expect(snap.get(weaponTypes, 'sword')!.damage_max).toBe(
      'a.stat(attack) * (1 + (a.stat(primary) * 1.8 + a.stat(secondary)) / 100)',
    );
    expect(snap.get(weaponTypes, 'wand')!.damage_max).toContain('a.stat(magic_attack)');
    expect(errorsOf((await t.server.content.publish({ author: 'test' })).issues)).toEqual([]);
  });

  it('writes a skill for every kind, band and tier, with warnings by band', async () => {
    const t = await boot(true);
    await t.server.seedIfEmpty();
    const snap = ctx.content.snapshot();
    expect(KINDS.map((k) => k.key)).toEqual(
      expect.arrayContaining([
        'lunge',
        'charge',
        'slam',
        'cleave',
        'throw',
        'spit',
        'bolt',
        'beam',
        'ring',
        'boulder',
        'call',
      ]),
    );
    // The kit's ids are 9000 on; Hollowbough's own attacks (G6) are 8200 on.
    const kit = [...snap.all(skillDefs).values()].filter(
      (s) => s.job === JOBS.monsters && s.id >= 9000,
    );
    expect(kit).toHaveLength(KINDS.length * BANDS.length * TIERS.length);
    expect(new Set(kit.map((s) => s.id)).size).toBe(kit.length);

    for (const band of BANDS) {
      // A warned skill shows its shape for the band's time: 1.4, 1.2, 1.0 and 0.8 s.
      for (const kind of ['charge', 'slam', 'cleave', 'beam', 'ring', 'boulder']) {
        const s = snap.get(skillDefs, monsterSkillId(kind, band))!;
        expect(s.spawn.kind).toBe('zone');
        expect(s.spawn.delay_ms).toBe(WARNING_MS[band]);
        expect(s.tags).toContain('warned');
      }
      // The unwarned ones hit at once or fly.
      for (const kind of ['lunge', 'throw', 'spit', 'bolt']) {
        const s = snap.get(skillDefs, monsterSkillId(kind, band))!;
        expect(s.spawn.delay_ms).toBe(0);
        expect(s.tags).toContain('unwarned');
      }
      // The tiers scale the basic hit: 0.6, 1, 1.8 and 2.5.
      for (const tier of TIERS) {
        expect(snap.get(skillDefs, monsterSkillId('slam', band, tier))!.damage.percent).toBe(
          TIER_PERCENT[tier],
        );
      }
    }
    expect(WARNING_MS).toEqual({ 1: 1400, 2: 1200, 3: 1000, 4: 800 });
    expect(TIER_PERCENT).toEqual({ light: 60, normal: 100, heavy: 180, boss: 250 });
    // The roots, sleeps and poison the kit applies exist as statuses.
    expect(snap.get(skillDefs, monsterSkillId('spit', 2))!.effects[0]!.params).toEqual({
      status: 'm_poison_2',
    });
    expect(() => monsterSkillId('nope', 1)).toThrow();
  });

  it('keeps the ten stat minimums of the five bases', () => {
    const minimums = Object.values(BASE_MINIMUMS).flatMap((m) => Object.values(m));
    expect(minimums).toHaveLength(10);
    for (const base of Object.keys(BASES)) {
      const m = BASE_MINIMUMS[base as keyof typeof BASES];
      expect(Object.keys(m)).toHaveLength(2);
      for (const stat of Object.keys(m)) expect(FIVE_STATS).toContain(stat);
    }
  });
});
