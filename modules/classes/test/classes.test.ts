import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineModule, standardEvents, z, type ContentRow } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { statDefs, type CharactersApi } from '@mmorpg/module-characters';
import classes, { apGains, expTable, growth, jobs, type ClassesApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

let ts: TestServer;
let chars: CharactersApi;
let api: ClassesApi;
const advanced: { characterId: number; jobId: number; tier: number }[] = [];
/** Quests the stand-in quest module counts as done, by character. */
const questsDone = new Map<number, Set<number>>();

/**
 * Stands in for quests and skills: a quest-completed condition for advancement
 * requirements, and a listener for class.advanced as skills would have.
 */
const world = defineModule({
  manifest: {
    id: 'stand-in',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { characters: '^0.1.0', classes: '^0.1.0' },
  },
  register(ctx) {
    ctx.conditions.register({
      name: 'test.quest-done',
      params: z.object({ quest: z.number().int() }),
      check: (_e, p, c) => questsDone.get(c.data?.characterId as number)?.has(p.quest) ?? false,
    });
    ctx.events.on(standardEvents.classAdvanced, (e) => void advanced.push(e));
  },
  start(ctx) {
    chars = ctx.modules.api<CharactersApi>('characters')!;
    api = ctx.modules.api<ClassesApi>('classes')!;
  },
});

const stat = (key: string, over: Partial<ContentRow<typeof statDefs>> = {}) =>
  statDefs.schema.parse({ key, kind: 'base', ...over });
const job = (row: Partial<ContentRow<typeof jobs>> & { id: number; tier: number }) =>
  jobs.schema.parse(row);
const range = (jobId: number, s: string, min: number, max: number) => ({
  key: `${jobId}.${s}`,
  job: jobId,
  stat: s,
  min,
  max,
});

/**
 * A small sample: the beginner (0) becomes a Warrior (1) automatically at level 10 and a
 * Knight (2) by quest at 30, or a Berserker (3) by trial; a Magician line exists too.
 */
const JOBS = [
  job({ id: 0, tier: 0, name: 'job.beginner', ap_per_level: 5 }),
  job({ id: 1, tier: 1, parent: 0, name: 'job.warrior', primary_stat: 'str', ap_per_level: 5 }),
  job({
    id: 2,
    tier: 2,
    parent: 1,
    advance_mode: 'quest',
    requirement: { condition: 'test.quest-done', params: { quest: 7 } },
  }),
  job({
    id: 3,
    tier: 2,
    parent: 1,
    advance_mode: 'trial',
    requirement: { condition: 'test.quest-done', params: { quest: 8 } },
  }),
];

async function publish(rows: {
  jobs?: ContentRow<typeof jobs>[];
  growth?: ContentRow<typeof growth>[];
  apGains?: ContentRow<typeof apGains>[];
  exp?: ContentRow<typeof expTable>[];
  stats?: ContentRow<typeof statDefs>[];
}) {
  const author = { author: 'test' };
  const c = ts.server.content;
  for (const r of rows.stats ?? []) await c.saveDraft(statDefs, r, author);
  for (const r of rows.jobs ?? []) await c.saveDraft(jobs, r, author);
  for (const r of rows.growth ?? []) await c.saveDraft(growth, r, author);
  for (const r of rows.apGains ?? []) await c.saveDraft(apGains, r, author);
  for (const r of rows.exp ?? []) await c.saveDraft(expTable, r, author);
  return c.publish(author);
}

beforeEach(async () => {
  await resetDatabase();
  advanced.length = 0;
  questsDone.clear();
  ts = testServer([accounts, characters, classes, world]);
  await ts.server.start();
  await ts.server.settings.set('characters', { expFormula: '100' });
  const result = await publish({
    stats: [
      stat('str', { default_value: 4, ap_cost: 1 }),
      stat('hp_base', { default_value: 50, ap_cost: 1 }),
    ],
    jobs: JOBS,
    growth: [range(0, 'hp_base', 10, 14), range(1, 'hp_base', 20, 24), range(1, 'str', 1, 1)],
    apGains: [range(0, 'hp_base', 8, 12), range(1, 'hp_base', 18, 20)],
  });
  expect(result.issues).toEqual([]);
});

afterEach(async () => {
  await ts.server.stop();
});

let n = 0;
async function newCharacter(): Promise<{ id: number; cookie: string }> {
  const cookie = await signUp(ts, `c${++n}@example.com`);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: `Hero${n}` }),
  });
  return { id: ((await res.json()) as { character: { id: number } }).character.id, cookie };
}

/** Gives EXP and waits for classes to finish the level-ups it heard. */
async function levelTo(id: number, level: number) {
  const now = (await chars.progress.progress(id)).level;
  await chars.progress.give(id, (level - now) * 100);
  await expect
    .poll(async () => (await chars.stats.state(id)).ap, { timeout: 5000 })
    .toBe((level - 1) * 5);
}

describe('classes', () => {
  it('rolls the job growth and grants AP on each level-up', async () => {
    const { id } = await newCharacter();
    await levelTo(id, 4);
    const hp = (await chars.stats.load(id)).getBase('hp_base');
    // Three levels as a beginner: 10 to 14 each.
    expect(hp).toBeGreaterThanOrEqual(50 + 30);
    expect(hp).toBeLessThanOrEqual(50 + 42);
    expect((await chars.stats.state(id)).ap).toBe(15);
  });

  it('tells characters which jobs a job grew from, for the class bars it inherits (B5.12)', async () => {
    await newCharacter();
    expect(api.service.lineageIds(2)).toEqual([2, 1, 0]);
    expect(api.service.lineageIds(0)).toEqual([0]);
    expect(api.service.lineageIds(99)).toEqual([]);
  });

  it('advances automatically at level 10 when there is one next job, then grows as that job', async () => {
    const { id } = await newCharacter();
    await levelTo(id, 10);
    await expect.poll(() => advanced).toEqual([{ characterId: id, jobId: 1, tier: 1 }]);
    expect((await chars.stats.state(id)).jobId).toBe(1);
    expect(api.service.job(1)).toMatchObject({ name: 'job.warrior', primary_stat: 'str' });
    expect(await chars.service.get(id)).toMatchObject({ jobId: 1 });
    const str = (await chars.stats.load(id)).getBase('str');
    await levelTo(id, 12);
    // As a warrior, each level adds 1 STR.
    expect((await chars.stats.load(id)).getBase('str')).toBe(str + 2);
  });

  it('adds the job’s one-time stats when a character takes it, once', async () => {
    await publish({
      jobs: [
        ...JOBS.filter((j) => j.id !== 1),
        { ...JOBS.find((j) => j.id === 1)!, advance_stats: [{ stat: 'hp_base', amount: 260 }] },
      ],
    });
    const { id } = await newCharacter();
    const before = (await chars.stats.load(id)).getBase('hp_base');
    await api.service.setJob(id, 1);
    expect((await chars.stats.load(id)).getBase('hp_base')).toBe(before + 260);
    // Set again: nothing changes, so nothing is added twice.
    await api.service.setJob(id, 1);
    expect((await chars.stats.load(id)).getBase('hp_base')).toBe(before + 260);
  });

  it('advances by quest or trial only when the requirement is met, and at the level', async () => {
    const { id, cookie } = await newCharacter();
    await levelTo(id, 10);
    await expect.poll(() => advanced.length).toBe(1);
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(ts.server.url(`/api/classes/${id}${path}`), {
        method,
        headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    expect((await call('GET', '/advancement')).body.options).toEqual([
      {
        jobId: 2,
        name: '',
        tier: 2,
        level: 30,
        mode: 'quest',
        statMinimums: {},
        blocked: ['level_too_low', 'requirement_unmet'],
      },
      {
        jobId: 3,
        name: '',
        tier: 2,
        level: 30,
        mode: 'trial',
        statMinimums: {},
        blocked: ['level_too_low', 'requirement_unmet'],
      },
    ]);
    expect(await call('POST', '/advance', { jobId: 2 })).toMatchObject({
      status: 409,
      body: { error: 'level_too_low', params: { level: 30 } },
    });
    await levelTo(id, 30);
    // Two jobs branch from here, so nothing happens on its own.
    expect(advanced).toHaveLength(1);
    expect(await call('POST', '/advance', { jobId: 2 })).toMatchObject({
      status: 409,
      body: { error: 'requirement_unmet' },
    });
    questsDone.set(id, new Set([7]));
    expect(await call('POST', '/advance', { jobId: 0 })).toMatchObject({
      body: { error: 'not_next_tier' },
    });
    expect(await call('POST', '/advance', { jobId: 2 })).toEqual({
      status: 200,
      body: { jobId: 2, tier: 2 },
    });
    expect(advanced.at(-1)).toEqual({ characterId: id, jobId: 2, tier: 2 });
    // Another account cannot advance this character.
    const other = await signUp(ts, 'other@example.com');
    const res = await fetch(ts.server.url(`/api/classes/${id}/advancement`), {
      headers: { cookie: other },
    });
    expect(res.status).toBe(404);
  });

  it('picks the class at level 10 only with its base stat minimums, for good (B3.3b)', async () => {
    // The only first job is automatic at 10, but needs 35 STR: it is not taken on its own.
    const warrior = job({ id: 1, tier: 1, parent: 0, stat_minimums: { str: 35 } });
    expect((await publish({ jobs: [warrior] })).issues).toEqual([]);
    const { id, cookie } = await newCharacter();
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(ts.server.url(`/api/classes/${id}${path}`), {
        method,
        headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    await levelTo(id, 10);
    expect(advanced).toEqual([]);
    // A second first job, as at a job teacher: a Magician needs 20 INT.
    expect(
      (
        await publish({
          stats: [stat('int', { default_value: 4, ap_cost: 1 })],
          jobs: [job({ id: 5, tier: 1, parent: 0, stat_minimums: { int: 20 } })],
        })
      ).issues,
    ).toEqual([]);
    expect((await call('GET', '/advancement')).body.options).toMatchObject([
      { jobId: 1, statMinimums: { str: 35 }, blocked: ['stats_too_low'] },
      { jobId: 5, statMinimums: { int: 20 }, blocked: ['stats_too_low'] },
    ]);
    expect(await call('POST', '/advance', { jobId: 1 })).toEqual({
      status: 409,
      body: {
        error: 'stats_too_low',
        messageKey: 'classes.error.stats_too_low',
        params: { stat: 'str', min: 35 },
      },
    });
    // Gear and buffs do not count: only the base value.
    chars.stats.addModifier(id, { source: 'buff', stat: 'str', stage: 'flat', value: 100 });
    expect((await call('POST', '/advance', { jobId: 1 })).body.error).toBe('stats_too_low');
    await chars.stats.raiseBase(id, 'str', 31);
    expect((await call('GET', '/advancement')).body.options).toMatchObject([
      { jobId: 1, blocked: [] },
      { jobId: 5, blocked: ['stats_too_low'] },
    ]);
    expect(await call('POST', '/advance', { jobId: 1 })).toEqual({
      status: 200,
      body: { jobId: 1, tier: 1 },
    });
    // The choice is permanent: another first job is no longer the next step, and a reset of
    // the stats it was picked with leaves the job.
    expect((await call('POST', '/advance', { jobId: 5 })).body.error).toBe('not_next_tier');
    await chars.stats.allocate(id, 'str', 3);
    await chars.stats.resetAp(id);
    expect((await chars.stats.state(id)).jobId).toBe(1);
  });

  it('refuses a stat minimum on a stat that is not a base stat', async () => {
    const result = await publish({
      jobs: [job({ id: 1, tier: 1, parent: 0, stat_minimums: { luck: 10 } })],
    });
    expect(result.issues.map((i) => i.message)).toEqual(['stat minimum: luck is not a base stat']);
  });

  it('sets the AP gain per job, falling back to the parent job', async () => {
    const { id } = await newCharacter();
    await levelTo(id, 3);
    const before = (await chars.stats.load(id)).getBase('hp_base');
    const { base } = await chars.stats.allocate(id, 'hp_base', 1);
    expect(base - before).toBeGreaterThanOrEqual(8);
    expect(base - before).toBeLessThanOrEqual(12);
    // STR has no row: the stat's own gain of 1.
    expect((await chars.stats.allocate(id, 'str', 1)).base).toBe(5);
  });

  it('uses the EXP table for the levels it covers and the formula for the rest', async () => {
    expect((await publish({ exp: [{ level: 1, exp: 40 }] })).issues).toEqual([]);
    expect(await chars.progress.expToNext(1)).toBe(40);
    expect(await chars.progress.expToNext(2)).toBe(100);
  });

  it('checks jobs at publish: job 0, parents, tiers, requirements and referenced stats', async () => {
    await ts.server.content.deleteDraft(jobs, 0, 'test');
    const result = await publish({
      jobs: [
        job({ id: 9, tier: 2, parent: 0 }),
        job({ id: 10, tier: 1, parent: 1, advance_mode: 'quest' }),
        job({
          id: 11,
          tier: 3,
          parent: 2,
          requirement: { condition: 'no.such' },
          advance_mode: 'trial',
        }),
      ],
      growth: [range(1, 'luck', 1, 2)],
      apGains: [range(42, 'str', 1, 1)],
    });
    const messages = result.issues.map((i) => i.message);
    expect(messages).toEqual(
      expect.arrayContaining([
        'job 0 is missing: new characters start as job 0, the base class',
        'unknown parent job 0',
        'tier must be 2',
        'a quest advancement needs a requirement',
        'luck is not a base stat',
        'unknown job 42',
      ]),
    );
    expect(messages.some((m) => /requirement: .*no\.such/.test(m))).toBe(true);
  });

  it('answers job and tier conditions for other modules', async () => {
    const { id } = await newCharacter();
    await chars.stats.load(id);
    const check = (condition: string, params: unknown) =>
      ts.server.conditions.evaluate({ condition, params }, null, { data: { characterId: id } });
    expect(check('classes.tier', { min: 1 })).toBe(false);
    expect(check('characters.level', { min: 1, max: 5 })).toBe(true);
    await levelTo(id, 10);
    await expect.poll(() => advanced.length).toBe(1);
    expect(check('classes.tier', { min: 1 })).toBe(true);
    expect(check('classes.job', { jobs: [0] })).toBe(true); // a warrior branches from job 0
    expect(check('classes.job', { jobs: [0], descendants: false })).toBe(false);
    expect(check('characters.level', { min: 11 })).toBe(false);
  });
});

describe('the class panel preview (B4.7b)', () => {
  it('lives a job level by level from the drafts, for designers only', async () => {
    const player = await signUp(ts, 'pia@example.com');
    const dee = await signUp(ts, 'dee@example.com');
    await ts.server.executeCommand('accounts.role', { email: 'dee@example.com', role: 'designer' });
    // Unpublished: warriors gain 2 STR a level, and level 2 needs 250 EXP.
    const author = { author: 'test' };
    await ts.server.content.saveDraft(growth, range(1, 'str', 2, 2), author);
    await ts.server.content.saveDraft(expTable, { level: 2, exp: 250 }, author);
    const preview = (cookie: string, body: unknown) =>
      fetch(ts.server.url('/api/classes/preview'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify(body),
      });
    expect((await preview(player, { job: 2, toLevel: 32 })).status).toBe(403);
    expect((await preview(dee, { job: 99 })).status).toBe(404);
    const res = await preview(dee, { job: 2, toLevel: 32 });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      lineage: { id: number; at: number }[];
      stats: string[];
      levels: {
        level: number;
        job: number;
        expToNext: number;
        totalExp: number;
        ap: number;
        stats: Record<string, { min: number; avg: number; max: number }>;
      }[];
    };
    // Beginner from 1, warrior at 10 (tier 1's level), knight at 30 (tier 2's).
    expect(body.lineage.map((j) => [j.id, j.at])).toEqual([
      [0, 1],
      [1, 10],
      [2, 30],
    ]);
    expect(body.stats).toEqual(['hp_base', 'str']);
    const at = (level: number) => body.levels.find((l) => l.level === level)!;
    expect(body.levels).toHaveLength(32);
    expect([at(9).job, at(10).job, at(29).job, at(30).job]).toEqual([0, 1, 1, 2]);
    expect(at(2).expToNext).toBe(250);
    expect(at(3).totalExp).toBe(350);
    // Nine beginner level-ups of 10 to 14 HP base from 50.
    expect(at(10).stats.hp_base).toEqual({ min: 140, avg: 158, max: 176 });
    expect(at(10).stats.str).toEqual({ min: 4, avg: 4, max: 4 });
    // Then twenty warrior level-ups: 20 to 24 HP base and the draft's 2 STR each.
    expect(at(30).stats.hp_base).toEqual({ min: 540, avg: 598, max: 656 });
    expect(at(30).stats.str).toEqual({ min: 44, avg: 44, max: 44 });
    expect(at(30).ap).toBe(145);
  });
});
