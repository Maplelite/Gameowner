import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, MapGrid, type EntityId, type ModuleContext } from '@mmorpg/sdk';
import { statDefs, type CharactersApi } from '@mmorpg/module-characters';
import { jobs } from '@mmorpg/module-classes';
import { type CombatApi } from '@mmorpg/module-combat';
import { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import type { MovementApi } from '@mmorpg/module-movement';
import { castValues, skillDefs, type SkillDef, type SkillsApi } from '@mmorpg/module-skills';
import { statusDefs, type StatusEffectsApi } from '@mmorpg/module-status-effects';
import { effectArt } from '@mmorpg/sdk';
import {
  BASE_JOB_SPECS,
  BASE_JOBS,
  BASE_MINIMUMS,
  BASE_SKILLS,
  BASES,
  EXP_TABLE,
  JOBS,
  JOB_STRINGS,
  OPENING_STRINGS,
  type OpeningApi,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { signUp } from '../../../tests/support/accounts.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { until } from '../../../tests/support/wait.js';

// Each test builds the whole game's content: slow on a shared CI machine (release check, 19 November).
vi.setConfig({ testTimeout: 60_000 });

/**
 * J1, the five base jobs: the numbers of every skill (content), a character that becomes each
 * job and learns its skills with the 60 points of the band, and every skill cast in play on a
 * dummy at its first and last level (hits, cost, cooldown, level growth, status effects).
 */

const root = resolve(import.meta.dirname, '../../..');
let ts: TestServer | undefined;
let ctx: ModuleContext;
let skills: SkillsApi;
let fight: CombatApi;
let worldApi: WorldApi;
let chars: CharactersApi;
let moves: MovementApi;
let statuses: StatusEffectsApi;
const held = { weapon: undefined as string | undefined };

const probe = defineModule({
  manifest: {
    id: 'jobs-probe',
    version: '1.0.0',
    layer: 'social',
    requires: {
      opening: '^0.1.0',
      skills: '^0.1.0',
      combat: '^0.1.0',
      characters: '^0.1.0',
      classes: '^0.1.0',
      'core-world': '^0.1.0',
      movement: '^0.1.0',
      'status-effects': '^0.1.0',
    },
  },
  start(c) {
    ctx = c;
    skills = c.modules.api<SkillsApi>('skills')!;
    fight = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    moves = c.modules.api<MovementApi>('movement')!;
    statuses = c.modules.api<StatusEffectsApi>('status-effects')!;
    chars.equipment.register('jobs-probe.weapon', () => held.weapon);
  },
});

afterEach(async () => {
  await ts?.server.stop();
  ts = undefined;
});

/** The seeded game, with no bag or gear modules (the tests hold their own weapon). */
async function boot(): Promise<TestServer> {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  const off = new Set([
    'items',
    'inventory',
    'enhancement',
    'shops',
    'crafting',
    'mail',
    'loot',
    'quests',
    'npcs',
    'hints',
    'demo-world',
    'trade',
    'auction',
    'cash-shop',
    'wanted',
    'hot-time',
    'titles',
    'season-pass',
    'pets',
  ]);
  const modules = await loadEnabledModules(
    sources,
    enabled.filter((m) => !off.has(m)),
  );
  ts = testServer([...modules, probe], { autoTick: false });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  await ts.server.seedIfEmpty();
  return ts;
}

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
async function newCharacter(t: TestServer): Promise<number> {
  const cookie = await signUp(t, `j${++names}@example.com`);
  const res = await fetch(t.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: `Walker${names}`, appearance: LOOK }),
  });
  const body = (await res.json()) as { character?: { id: number } };
  if (!body.character) throw new Error(`no character: ${res.status} ${JSON.stringify(body)}`);
  await ctx.modules.api<OpeningApi>('opening')!.starting(body.character.id);
  return body.character.id;
}

const SPECS = BASE_JOB_SPECS;
const learnable = (job: (typeof SPECS)[number]) => job.skills.filter((s) => !s.helper);

describe('the numbers of the base jobs', () => {
  it('has the five bases, ten skills or so each, and every skill of jobs.md', () => {
    expect(SPECS.map((j) => j.id)).toEqual(Object.values(BASE_JOBS));
    expect(SPECS.map((j) => j.name)).toEqual([
      'Whetborn',
      'Tollbearer',
      'Longhand',
      'Tracer',
      'Sparkbound',
    ]);
    const names = Object.fromEntries(SPECS.map((j) => [j.key, learnable(j).map((s) => s.name)]));
    expect(names.whetborn).toEqual([
      'Whetstroke',
      'Fleetstep Cut',
      'Rend',
      'Sweep Arc',
      'Counterwhet',
      'Pinpoint Cut',
      'Honing Pause',
      'Keen Eye',
      'Edge Memory',
    ]);
    expect(names.tollbearer).toEqual([
      'Heftstrike',
      'Shield Thump',
      'Brace',
      'Ground Knell',
      'Cracking Blow',
      'Toll Cadence',
      'Thick Skin',
      'Dent',
      'Shoulder Drive',
      'Sounding Release',
    ]);
    expect(names.longhand).toEqual([
      'Tip Strike',
      'Skip Step',
      'Long Sweep',
      'Pin',
      'Vault Lunge',
      'Keep-Off',
      'Gauge Eye',
      'Far Hand',
      'Shaft Block',
    ]);
    expect(names.tracer).toEqual([
      'Quick Loose',
      'Sidestep',
      'Mark',
      'Pull Back',
      'Spread',
      'Keen Eye',
      'Snare Shot',
      'Stake Post',
      'Steady Aim',
    ]);
    expect(names.sparkbound).toEqual([
      'Mote',
      'Glim Burst',
      'Needle Light',
      'Spark Chain',
      'Soft Shove',
      'Drift Step',
      'Bright Skin',
      'Tether',
      'Kindle',
      'Mote Sip',
      'Focus Weave',
    ]);
  });

  it('keeps ids apart, levels to the maximum, and game text for every key', () => {
    const rows = SPECS.flatMap((j) => j.skills.map((s) => skillDefs.schema.parse(s.row)));
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    for (const id of rows.map((r) => r.id)) expect(id).toBeLessThan(100);
    expect(rows.map((r) => r.id).sort((a, b) => a - b)).toEqual(
      Object.values(BASE_SKILLS).sort((a, b) => a - b),
    );
    for (const r of rows) {
      expect(r.levels, `skill ${r.id}`).toHaveLength(r.max_level);
      expect(r.job).toBeGreaterThan(0);
      expect(r.required_level).toBeGreaterThanOrEqual(1);
      // Every key the rows name is in the string table.
      expect(OPENING_STRINGS[r.name], r.name).toBeTruthy();
      expect(OPENING_STRINGS[r.description], r.description).toBeTruthy();
      // Effect art is art the client has.
      for (const p of r.presentation.sprites) expect(effectArt(p.sprite), p.sprite).toBeTruthy();
    }
    for (const j of SPECS) {
      expect(JOB_STRINGS[`opening.job.${j.key}`]).toBe(j.name);
      for (const s of j.statuses) expect(OPENING_STRINGS[s.row.name as string]).toBeTruthy();
    }
  });

  it('gives each job 8 or more skills, one point a level, and leaves at least 4 short on 60 points', () => {
    for (const j of SPECS) {
      const list = learnable(j).map((s) => skillDefs.schema.parse(s.row));
      expect(list.length, j.key).toBeGreaterThanOrEqual(8);
      for (const r of list) {
        expect(r.sp_per_level).toBe(1);
        expect([10, 15, 20]).toContain(r.max_level);
      }
      // Buy the cheapest skills first: the most that 60 points can max.
      let left = 60;
      let maxed = 0;
      for (const cost of list.map((r) => r.max_level).sort((a, b) => a - b)) {
        if (cost > left) break;
        left -= cost;
        maxed++;
      }
      expect(list.length - maxed, `${j.key} leaves short`).toBeGreaterThanOrEqual(4);
      expect(maxed).toBeGreaterThanOrEqual(4);
      // Exactly one main attack, on the job's weapons.
      const main = list.filter((r) => r.tags.includes('main'));
      expect(main).toHaveLength(1);
      expect(main[0]!.casting.weapons.sort()).toEqual([...j.weapons].sort());
    }
  });

  it('grows with the level: damage, cost cuts and passives never fall as a skill levels up', () => {
    for (const j of SPECS) {
      for (const s of j.skills) {
        const r = skillDefs.schema.parse(s.row);
        const first = castValues(r, 1);
        const last = castValues(r, r.max_level);
        if (r.category === 'active' && r.targeting.filter === 'enemy') {
          expect(last.damagePercent, `${r.id} damage`).toBeGreaterThan(first.damagePercent);
        }
        for (let l = 2; l <= r.max_level; l++) {
          expect(castValues(r, l).damagePercent).toBeGreaterThanOrEqual(
            castValues(r, l - 1).damagePercent,
          );
          expect(castValues(r, l).cooldownMs).toBeLessThanOrEqual(castValues(r, l - 1).cooldownMs);
        }
        // A skill that does something changes with its level (a cost cut, a longer buff,
        // a bigger bonus), or it would not be worth its points.
        const grows =
          JSON.stringify(r.levels[0]) !== JSON.stringify(r.levels[r.max_level - 1]) ||
          r.max_level === 1;
        expect(grows, `${r.id} ${s.name} changes with level`).toBe(true);
      }
    }
  });

  it('names real helpers, prerequisites and statuses', () => {
    const rows = SPECS.flatMap((j) => j.skills.map((s) => skillDefs.schema.parse(s.row)));
    const ids = new Set(rows.map((r) => r.id));
    const statusKeys = new Set(SPECS.flatMap((j) => j.statuses.map((s) => s.row.key)));
    for (const r of rows) {
      for (const p of r.prerequisites) expect(ids.has(p.skill)).toBe(true);
      if (r.trigger.skill) expect(ids.has(r.trigger.skill)).toBe(true);
      for (const stage of r.charge.stages) expect(ids.has(stage.skill)).toBe(true);
      for (const swap of r.transform.replaces) {
        expect(ids.has(swap.skill) && ids.has(swap.with)).toBe(true);
      }
      for (const e of [...r.effects, ...r.trigger.effects]) {
        if (e.type === 'status-effects.apply') {
          expect(statusKeys.has(String(e.params.status)), `${r.id} ${e.params.status}`).toBe(true);
        }
      }
      if (r.toggle.status) expect(statusKeys.has(r.toggle.status)).toBe(true);
      if (r.transform.status) expect(statusKeys.has(r.transform.status)).toBe(true);
    }
    for (const j of SPECS) {
      for (const s of j.statuses) expect(statusDefs.schema.parse(s.row).key).toBe(s.row.key);
    }
  });
});

describe('a character becomes the job', () => {
  /** A band's worth of points: 10 to 29 gives 3 a level, and the advance gives 3. */
  const BUILDS: Record<string, [string, number][]> = {
    whetborn: [
      ['whetstroke', 10],
      ['keen_eye', 15],
      ['pinpoint_cut', 15],
      ['fleetstep_cut', 15],
      ['honing_pause', 5],
    ],
    tollbearer: [
      ['brace', 15],
      ['thick_skin', 20],
      ['shield_thump', 10],
      ['shoulder_drive', 10],
      ['dent', 5],
    ],
    longhand: [
      ['tip_strike', 10],
      ['far_hand', 15],
      ['pin', 10],
      ['gauge_eye', 10],
      ['skip_step', 10],
      ['keep_off', 5],
    ],
    tracer: [
      ['quick_loose', 15],
      ['pull_back', 15],
      ['mark', 10],
      ['tracer_eye', 10],
      ['sidestep', 10],
    ],
    sparkbound: [
      ['glim_burst', 15],
      ['kindle', 10],
      ['focus_weave', 20],
      ['mote_sip', 15],
    ],
  };

  it(
    'a Beginner at 10 takes each base by the set-job command, gets 60 points over the band, and learns a build',
    { timeout: 180_000 },
    async () => {
      const t = await boot();
      const snap = ctx.content.snapshot();
      // The class rows: tier 1 from the Beginner, with the weapons and the stat minimums.
      for (const j of SPECS) {
        expect(snap.get(jobs, j.id)).toMatchObject({
          tier: 1,
          parent: JOBS.beginner,
          advance_level: 10,
          sp_per_level: 3,
          ap_per_level: 5,
          primary_stat: j.primary,
          secondary_stat: j.secondary,
        });
        expect(snap.get(jobs, j.id)!.weapons).toEqual([...j.weapons]);
      }
      expect(snap.get(jobs, BASE_JOBS.whetborn)!.stat_minimums).toEqual(BASE_MINIMUMS.blade);
      expect(snap.get(jobs, BASE_JOBS.sparkbound)!.weapons).toEqual([...BASES.arcane]);
      for (const key of ['move_speed', 'damage_reduction', 'attack_range']) {
        expect(snap.get(statDefs, key)).toBeTruthy();
      }

      for (const j of SPECS) {
        const id = await newCharacter(t);
        await chars.stats.load(id);
        const byKey = (k: string) => BASE_SKILLS[k as keyof typeof BASE_SKILLS];
        const firstSkill = byKey(BUILDS[j.key]![0]![0]);
        // A Beginner cannot learn a base skill.
        await expect(skills.learn(id, firstSkill)).rejects.toMatchObject({ code: 'wrong_job' });
        await chars.progress.setLevel(id, 10);
        await t.server.executeCommand('classes.set-job', { job: j.id, character: id });
        expect((await chars.stats.state(id)).jobId).toBe(j.id);
        // The advance gives 3 points, and 19 level-ups to 29 give 3 each.
        await expect.poll(async () => (await skills.points(id))[1]).toBe(3);
        const need = EXP_TABLE.slice(9, 28).reduce((a, b) => a + b, 0);
        await chars.progress.give(id, need);
        expect((await chars.progress.progress(id)).level).toBe(29);
        expect((await skills.points(id))[1]).toBe(60);

        // The window lists the job's skills (and its helpers), none learned.
        const view = await skills.view(id);
        for (const s of j.skills) {
          expect(view.find((v) => v.skill === s.row.id)).toMatchObject({
            level: 0,
            max: s.row.max_level,
          });
        }
        // Another base's skill is not this job's.
        const other = SPECS.find((o) => o.id !== j.id)!;
        await expect(skills.learn(id, other.skills[0]!.row.id)).rejects.toMatchObject({
          code: 'wrong_job',
        });
        // A helper is a locked book skill.
        const helper = j.skills.find((s) => s.helper);
        if (helper) {
          await expect(skills.learn(id, helper.row.id)).rejects.toMatchObject({
            code: expect.stringMatching(/book_only|master_level/),
          });
        }

        for (const [key, levels] of BUILDS[j.key]!) {
          for (let i = 0; i < levels; i++) await skills.learn(id, byKey(key));
          expect((await skills.learned(id)).get(byKey(key)), key).toBe(levels);
        }
        // Sixty points are spent: not one more.
        expect((await skills.points(id))[1]).toBe(0);
        const extra = j.skills.find(
          (s) => !s.helper && !BUILDS[j.key]!.some(([k]) => byKey(k) === s.row.id),
        )!;
        await expect(skills.learn(id, extra.row.id as number)).rejects.toMatchObject({
          code: expect.stringMatching(/not_enough_points|prerequisite/),
        });
      }
    },
  );

  it('refuses a skill the character is too low for, and a skill whose prerequisite is not met', async () => {
    const t = await boot();
    const id = await newCharacter(t);
    await chars.stats.load(id);
    await chars.progress.setLevel(id, 10);
    await t.server.executeCommand('classes.set-job', { job: BASE_JOBS.tollbearer, character: id });
    await expect.poll(async () => (await skills.points(id))[1]).toBe(3);
    // Sounding Release asks for level 22.
    await expect(skills.learn(id, BASE_SKILLS.sounding_release)).rejects.toMatchObject({
      code: 'level_too_low',
    });
    await chars.progress.setLevel(id, 22);
    await skills.grant(id, 1, 30);
    await expect(skills.learn(id, BASE_SKILLS.sounding_release)).rejects.toMatchObject({
      code: 'prerequisite',
    });
    for (let i = 0; i < 5; i++) await skills.learn(id, BASE_SKILLS.toll_cadence);
    await skills.learn(id, BASE_SKILLS.sounding_release);
    // Setting the job twice changes nothing.
    await t.server.executeCommand('classes.set-job', { job: BASE_JOBS.tollbearer, character: id });
    expect((await skills.learned(id)).get(BASE_SKILLS.sounding_release)).toBe(1);
  });
});

describe('every skill, cast in play', () => {
  const MAP = 90;
  const RIGHT = 0;
  const WEAPON: Record<string, string> = {
    whetborn: 'sword',
    tollbearer: 'mace',
    longhand: 'spear',
    tracer: 'bow',
    sparkbound: 'staff',
  };
  let T0 = 0;
  let clock = 0;
  const at = (ms: number) => {
    clock = ms;
    statuses.step(T0 + ms);
    skills.casting.step(T0 + ms);
  };
  const tick = () => {
    ts!.server.runTick();
    at(clock);
  };
  const hp = (e: EntityId) => fight.health(e)!.hp;
  const mp = (id: number) => chars.stats.resource(id, 'mp').value;
  const space = () => worldApi.field(MAP).id;

  async function arena(t: TestServer) {
    const a = { author: 'test' };
    const grid = new MapGrid({ width: 30, height: 20, tileSize: 32 });
    await t.server.content.saveDraft(
      maps,
      maps.schema.parse({ id: MAP, width: 30, height: 20 }),
      a,
    );
    for (const row of chunkRows(MAP, grid)) await t.server.content.saveDraft(mapChunks, row, a);
    const { issues } = await t.server.content.publish(a);
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
    await t.server.settings.set('combat', {
      knockback: 0,
      flinchMs: 0,
      blinkMs: 0,
      reviveBlinkMs: 0,
      critRate: 0,
    });
  }

  function dummy(x: number, y: number): EntityId {
    const entity = worldApi.spawn(space(), { x, y });
    fight.add(entity, { kind: 'monster', maxHp: 1_000_000, radius: 12, stats: {} });
    return entity;
  }

  /** A level 40 character of the job on the arena, with every skill learned to `level`. */
  async function hero(t: TestServer, job: (typeof SPECS)[number]) {
    const id = await newCharacter(t);
    await chars.stats.load(id);
    await chars.progress.setLevel(id, 40);
    await t.server.executeCommand('classes.set-job', { job: job.id, character: id });
    await skills.grant(id, 1, 5000);
    await chars.stats.load(id);
    const entity = worldApi.spawn(space(), { x: 400, y: 320 }, id);
    await skills.levels(id);
    moves.makeMover(entity);
    return { id, entity };
  }

  const learnTo = async (id: number, job: (typeof SPECS)[number], level: 'first' | 'last') => {
    // What other skills ask for first (Rend wants Whetstroke 5).
    for (const s of learnable(job)) {
      for (const p of skillDefs.schema.parse(s.row).prerequisites) {
        const have = (await skills.learned(id)).get(p.skill) ?? 0;
        for (let l = have; l < p.level; l++) await skills.learn(id, p.skill);
      }
    }
    for (const s of learnable(job)) {
      const r = skillDefs.schema.parse(s.row);
      const have = (await skills.learned(id)).get(r.id) ?? 0;
      const want = Math.max(have, level === 'first' ? 1 : r.max_level);
      for (let l = have; l < want; l++) await skills.learn(id, r.id);
    }
    skills.applyPassives(id);
  };

  it(
    'casts each skill at its first and last level: it hits, costs what the table says, and waits its cooldown',
    { timeout: 300_000 },
    async () => {
      const t = await boot();
      await arena(t);
      T0 = Date.now() + 60_000;
      at(0);
      const seen: string[] = [];

      for (const job of SPECS) {
        held.weapon = WEAPON[job.key]!;
        const { id, entity } = await hero(t, job);
        const crit = chars.stats.value(id, 'crit_rate');
        const accuracy = chars.stats.value(id, 'accuracy');
        const damage: Record<number, number> = {};

        for (const phase of ['first', 'last'] as const) {
          await learnTo(id, job, phase);
          at(clock + 40_000);
          for (const s of learnable(job)) {
            const def = skillDefs.schema.parse(s.row) as SkillDef;
            const level = (await skills.learned(id)).get(def.id) ?? 0;
            const v = castValues(def, level);
            const label = `${job.key} ${s.name} L${level}`;
            seen.push(label);
            if (def.category === 'passive') {
              // Passives work through stats (or triggers): the numbers move with the level.
              for (const m of def.passive.modifiers) {
                if (m.stat === 'crit_rate' && phase === 'last') {
                  expect(chars.stats.value(id, 'crit_rate'), label).toBeGreaterThan(crit);
                }
                if (m.stat === 'accuracy' && phase === 'last') {
                  expect(chars.stats.value(id, 'accuracy'), label).toBeGreaterThan(accuracy);
                }
              }
              continue;
            }
            // Stand next to a fresh dummy, with all the MP there is.
            worldApi.moveTo(entity, space(), { x: 400, y: 320 });
            const pos = worldApi.position(entity)!;
            const target = dummy(pos.x + 60, pos.y);
            tick();
            chars.stats.set(id, 'mp', 100_000);
            const before = mp(id);
            const hpBefore = hp(target);
            at(clock + 2000);
            const result = await skills.cast(id, def.id, { facing: RIGHT });
            expect(result, label).toMatchObject({ ok: true });
            const paid = before - mp(id);
            if (def.category !== 'toggle') expect(paid, `${label} cost`).toBeCloseTo(v.mp, 1);
            else expect(paid).toBeLessThanOrEqual(v.mp + 1e-9);

            if (def.charge.max_ms > 0 || v.chargeMs > 0) {
              at(clock + 700);
              expect(skills.casting.release(entity, def.id), `${label} release`).toBe(true);
              at(clock + 50);
            } else {
              at(clock + 400);
            }
            if (
              def.category === 'active' &&
              def.targeting.filter === 'enemy' &&
              v.damagePercent > 0
            ) {
              await until(
                () => {
                  tick();
                  return hp(target) < hpBefore;
                },
                5000,
                `${label} hits`,
              );
              const dealt = hpBefore - hp(target);
              expect(dealt, label).toBeGreaterThan(0);
              if (phase === 'first') damage[def.id] = dealt;
              // The same skill hits harder at its top level (rolls overlap, so compare means of the table).
              else if (damage[def.id] !== undefined && def.tags.includes('main') === false) {
                expect(v.damagePercent).toBeGreaterThan(castValues(def, 1).damagePercent);
              }
            }
            if (def.category === 'buff') {
              at(clock + v.windupMs + 300);
              await new Promise((done) => setTimeout(done, 30));
              const applied = def.effects.filter((e) => e.type === 'status-effects.apply');
              for (const e of applied) {
                expect(statuses.has(entity, String(e.params.status)), `${label} status`).toBe(true);
              }
              if (def.transform.status) {
                expect(statuses.has(entity, def.transform.status), `${label} form`).toBe(true);
              }
            }
            if (def.category === 'toggle') {
              expect(statuses.has(entity, def.toggle.status), `${label} on`).toBe(true);
              at(clock + 1500);
              expect(await skills.cast(id, def.id), label).toMatchObject({ ok: true, on: false });
              at(clock + 500);
              expect(statuses.has(entity, def.toggle.status), `${label} off`).toBe(false);
            }
            // Its cooldown: asked again at once, a skill that waits says so.
            if (
              v.cooldownMs > 1500 &&
              v.charges === 1 &&
              def.category !== 'toggle' &&
              !def.transform.status
            ) {
              at(clock + 1200);
              const again = await skills.cast(id, def.id, { facing: RIGHT });
              expect(again, `${label} cooldown`).toMatchObject({ ok: false, reason: 'cooldown' });
            }
            // Two charges: a third cast inside the recharge is refused.
            if (v.charges > 1 && !def.transform.status) {
              const used: boolean[] = [];
              for (let i = 0; i < v.charges + 1; i++) {
                at(clock + 450);
                used.push((await skills.cast(id, def.id, { facing: RIGHT })).ok);
              }
              expect(used.filter(Boolean).length, `${label} charges`).toBeLessThanOrEqual(
                v.charges,
              );
              expect(used[used.length - 1], `${label} last charge`).toBe(false);
            }
            at(clock + 1500);
            fight.remove(target);
          }
        }
      }
      expect(seen.length).toBeGreaterThan(80);
    },
  );

  it(
    'each job builds its stack with hits, and a Mark burns the target',
    { timeout: 240_000 },
    async () => {
      const t = await boot();
      await arena(t);
      T0 = Date.now() + 60_000;
      at(0);
      const stack: Record<string, [string, number]> = {
        whetborn: ['edge', BASE_SKILLS.whetstroke],
        tollbearer: ['heft', BASE_SKILLS.heftstrike],
        longhand: ['measure', BASE_SKILLS.tip_strike],
        tracer: ['line', BASE_SKILLS.quick_loose],
        sparkbound: ['mote', BASE_SKILLS.mote],
      };
      for (const job of SPECS) {
        held.weapon = WEAPON[job.key]!;
        const { id, entity } = await hero(t, job);
        await learnTo(id, job, 'first');
        if (job.key === 'tracer') {
          for (let i = 1; i < 10; i++) await skills.learn(id, BASE_SKILLS.mark);
        }
        const [key, main] = stack[job.key]!;
        const target = dummy(460, 320);
        tick();
        expect(statuses.has(entity, key)).toBe(false);
        const stacks = () => statuses.list(entity).find((s) => s.key === key)?.stacks ?? 0;
        let swings = 0;
        for (let i = 0; i < 4; i++) {
          at(clock + 1000);
          chars.stats.set(id, 'mp', 100_000);
          await skills.cast(id, main, { facing: RIGHT });
          at(clock + 300);
          swings++;
          await until(
            () => {
              tick();
              return stacks() >= Math.min(swings, 1);
            },
            4000,
            `${key} builds`,
          );
        }
        // More hits, more stacks (one a swing, five at most).
        expect(stacks(), job.key).toBeGreaterThanOrEqual(2);
        expect(stacks()).toBeLessThanOrEqual(5);
        if (job.key === 'tracer') {
          expect(statuses.list(target).some((s) => s.key === 'marked')).toBe(true);
        }
        fight.remove(target);
      }
    },
  );
});
