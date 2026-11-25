import { afterEach, describe, expect, it } from 'vitest';
import {
  defineModule,
  standardEvents,
  type ContentRow,
  type ModuleContext,
  type ModuleDefinition,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { type CharactersApi } from '@mmorpg/module-characters';
import classes, { jobs, type ClassesApi } from '@mmorpg/module-classes';
import combat from '@mmorpg/module-combat';
import world from '@mmorpg/module-core-world';
import movement from '@mmorpg/module-movement';
import skills, { skillDefs, type SkillsApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

let ts: TestServer;
let ctx: ModuleContext;
let api: SkillsApi;
let chars: CharactersApi;
const rolls: { characterId: number; skillId: number; from: number; to: number; raised: boolean }[] =
  [];

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { skills: '^0.1.0', characters: '^0.1.0' },
    optional: { classes: '^0.1.0' },
  },
  register(c) {
    c.events.on(standardEvents.skillMasterRolled, (e) => void rolls.push(e));
  },
  start(c) {
    ctx = c;
    api = c.modules.api<SkillsApi>('skills')!;
    chars = c.modules.api<CharactersApi>('characters')!;
  },
});

const skill = (row: Partial<ContentRow<typeof skillDefs>> & { id: number }) =>
  skillDefs.schema.parse(row);

/** Test content with the classic numbers (the engine has none of its own). */
const BOOK_20 = { to: 20, successPercent: 70, requiredSkillLevel: 5 };
const BOOK_30 = { to: 30, successPercent: 50, requiredSkillLevel: 15 };
/** Rolls are random() * 100 and pass below the chance. */
const roll = (percent: number) => ({ random: () => percent / 100 });
const noRoll = {
  random: () => {
    throw new Error('rolled');
  },
};

/** Skills of the last job (job 1 with classes, job 0 without). */
function content(lastJob: number) {
  return [
    // A last-job skill: master level 10 of 30.
    skill({ id: 9, name: 'skill.final', job: lastJob, max_level: 30, master_level: 10 }),
    // Locked until a book or a quest opens it.
    skill({ id: 10, name: 'skill.locked', job: lastJob, max_level: 10, master_level: 0 }),
    // No master level: points go to the maximum.
    skill({ id: 11, name: 'skill.plain', job: 0, max_level: 3 }),
    // Taught by its skill book, free, up to its master level.
    skill({ id: 13, name: 'skill.tome', job: 0, book: true, max_level: 3, master_level: 1 }),
  ];
}

let modules: ModuleDefinition[] = [];

async function start(withClasses: boolean) {
  await resetDatabase();
  rolls.length = 0;
  const base = [accounts, characters, world, movement, combat, skills, probe];
  modules = withClasses ? [...base.slice(0, 2), classes, ...base.slice(2)] : base;
  ts = testServer(modules);
  await ts.server.start();
  const a = { author: 'test' };
  const c = ts.server.content;
  if (withClasses) {
    const advance = {
      advance_level: 10,
      advance_mode: 'quest' as const,
      requirement: { condition: 'characters.level', params: { min: 10 } },
    };
    await c.saveDraft(jobs, jobs.schema.parse({ id: 0, tier: 0 }), a);
    await c.saveDraft(jobs, jobs.schema.parse({ id: 1, tier: 1, parent: 0, ...advance }), a);
    await c.saveDraft(jobs, jobs.schema.parse({ id: 2, tier: 1, parent: 0, ...advance }), a);
    await c.saveDraft(skillDefs, skill({ id: 12, job: 2, max_level: 30, master_level: 10 }), a);
  }
  for (const s of content(withClasses ? 1 : 0)) await c.saveDraft(skillDefs, s, a);
  expect((await c.publish(a)).issues).toEqual([]);
  await ts.server.settings.set('characters', { expFormula: '100', levelCap: 50 });
  return newCharacter('pat@example.com', 'Pat');
}

async function newCharacter(email: string, name: string) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  return { cookie, id: character.id };
}

/** Level 10 and the last job, with points in its tier. */
async function lastJob(id: number, points: number) {
  await chars.progress.setLevel(id, 10);
  await ctx.modules.api<ClassesApi>('classes')!.service.advance(id, 1);
  await expect.poll(() => api.points(id)).toEqual({ 1: 1 });
  await api.grant(id, 1, points - 1);
}

async function learnTo(id: number, skillId: number, level: number) {
  for (let i = (await api.learned(id)).get(skillId) ?? 0; i < level; i++) {
    await api.learn(id, skillId);
  }
}

const log = (id: number) =>
  ts.server.db.query<Record<string, unknown>>(
    `SELECT skill_id, level, from_master, to_master, success_percent, required_level, roll,
       raised, source
     FROM character_skill_master_log WHERE character_id = $1 ORDER BY id`,
    [id],
  );

afterEach(async () => {
  await ts.server.stop();
});

describe('master levels (B5.4d)', () => {
  it('a last-job skill starts capped at 10; a failed then a successful book raise it to 20, and points fill it to 20', async () => {
    const { id, cookie } = await start(true);
    await lastJob(id, 41);
    expect(await api.masterLevel(id, 9)).toBe(10);
    for (let i = 1; i <= 10; i++) expect((await api.learn(id, 9)).level).toBe(i);
    // Points stop at the cap and are kept.
    await expect(api.learn(id, 9)).rejects.toMatchObject({
      code: 'master_level',
      params: { master: 10, max: 30 },
    });
    expect(await api.points(id)).toEqual({ 1: 31 });
    const learn = await fetch(ts.server.url(`/api/skills/${id}/learn`), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ skill: 9 }),
    });
    expect(learn.status).toBe(409);
    expect(await learn.json()).toEqual({
      error: 'master_level',
      messageKey: 'skills.error.master_level',
      params: { master: 10, max: 30 },
    });

    // The 20 book fails (a roll of 75 against 70): the cap stays, the book is used up.
    expect(await api.raiseMasterLevel(id, 9, BOOK_20, { ...roll(75), source: 'item:500' })).toEqual(
      { outcome: 'failed', from: 10, master: 10, level: 10, max: 30 },
    );
    expect(await api.masterLevel(id, 9)).toBe(10);
    await expect(api.learn(id, 9)).rejects.toMatchObject({ code: 'master_level' });
    // The next one works (50 against 70).
    expect(await api.raiseMasterLevel(id, 9, BOOK_20, { ...roll(50), source: 'item:500' })).toEqual(
      { outcome: 'raised', from: 10, master: 20, level: 10, max: 30 },
    );
    // A raise changes no level.
    expect((await api.learned(id)).get(9)).toBe(10);
    for (let i = 11; i <= 20; i++) expect((await api.learn(id, 9)).level).toBe(i);
    await expect(api.learn(id, 9)).rejects.toMatchObject({
      code: 'master_level',
      params: { master: 20, max: 30 },
    });
    expect(await api.points(id)).toEqual({ 1: 21 });

    // The skill window shows level, master level and maximum.
    const view = await fetch(ts.server.url(`/api/skills/${id}`), { headers: { cookie } });
    expect(await view.json()).toEqual({
      points: { 1: 21 },
      skills: [
        { skill: 9, level: 20, master: 20, max: 30 },
        { skill: 10, level: 0, master: 0, max: 10 },
        { skill: 11, level: 0, master: 3, max: 3 },
        { skill: 13, level: 0, master: 1, max: 3 },
      ],
    });
    // Both rolls are logged and announced.
    const attempt = {
      skill_id: 9,
      level: 10,
      from_master: 10,
      to_master: 20,
      success_percent: 70,
      required_level: 5,
      source: 'item:500',
    };
    expect(await log(id)).toEqual([
      { ...attempt, roll: 75, raised: false },
      { ...attempt, roll: 50, raised: true },
    ]);
    expect(rolls).toEqual([
      { characterId: id, skillId: 9, from: 10, to: 20, raised: false },
      { characterId: id, skillId: 9, from: 10, to: 20, raised: true },
    ]);
  });

  it('refusals come before the roll: nothing is rolled, logged or changed', async () => {
    const { id } = await start(true);
    await lastJob(id, 60);
    await learnTo(id, 9, 4);
    // The 20 book needs skill level 5.
    await expect(api.raiseMasterLevel(id, 9, BOOK_20, noRoll)).rejects.toMatchObject({
      code: 'skill_level_too_low',
      params: { level: 5 },
    });
    await learnTo(id, 9, 10);
    // The 30 book needs level 15, so it cannot be used while the cap is 10.
    await expect(api.raiseMasterLevel(id, 9, BOOK_30, noRoll)).rejects.toMatchObject({
      code: 'skill_level_too_low',
      params: { level: 15 },
    });
    expect(await api.masterLevel(id, 9)).toBe(10);
    expect(await log(id)).toEqual([]);
    await api.raiseMasterLevel(id, 9, BOOK_20, roll(0));
    await learnTo(id, 9, 14);
    await expect(api.raiseMasterLevel(id, 9, BOOK_30, noRoll)).rejects.toMatchObject({
      code: 'skill_level_too_low',
    });
    await learnTo(id, 9, 15);
    // A roll of exactly the chance fails; below it works.
    expect(await api.raiseMasterLevel(id, 9, BOOK_30, roll(50))).toMatchObject({
      outcome: 'failed',
      master: 20,
    });
    expect(await api.raiseMasterLevel(id, 9, BOOK_30, roll(25))).toMatchObject({
      outcome: 'raised',
      from: 20,
      master: 30,
    });
    await learnTo(id, 9, 30);
    await expect(api.learn(id, 9)).rejects.toMatchObject({
      code: 'max_level',
      params: { max: 30 },
    });
    // At the cap already, past the maximum, another job's skill, no such skill.
    await expect(api.raiseMasterLevel(id, 9, BOOK_20, noRoll)).rejects.toMatchObject({
      code: 'master_level_reached',
      params: { master: 30 },
    });
    const at = (to: number) => ({ to, successPercent: 100, requiredSkillLevel: 0 });
    await expect(api.raiseMasterLevel(id, 10, at(11), noRoll)).rejects.toMatchObject({
      code: 'target_too_high',
      params: { max: 10 },
    });
    await expect(api.raiseMasterLevel(id, 12, BOOK_20, noRoll)).rejects.toMatchObject({
      code: 'wrong_job',
    });
    await expect(api.raiseMasterLevel(id, 999, BOOK_20, noRoll)).rejects.toMatchObject({
      code: 'unknown_skill',
    });
    // A rule that makes no sense is the caller's mistake.
    for (const bad of [
      { ...BOOK_20, successPercent: 101 },
      { ...BOOK_20, successPercent: Number.NaN },
      { ...BOOK_20, to: 2.5 },
      { ...BOOK_20, requiredSkillLevel: -1 },
    ]) {
      await expect(api.raiseMasterLevel(id, 10, bad, noRoll)).rejects.toThrow(RangeError);
    }
    expect((await log(id)).map((r) => [r.to_master, r.raised])).toEqual([
      [20, true],
      [30, false],
      [30, true],
    ]);
    expect(rolls).toHaveLength(3);
  });

  it('two books used at once raise the master level once', async () => {
    const { id } = await start(true);
    await lastJob(id, 20);
    await learnTo(id, 9, 10);
    const both = await Promise.allSettled([
      api.raiseMasterLevel(id, 9, BOOK_20, roll(0)),
      api.raiseMasterLevel(id, 9, BOOK_20, roll(0)),
    ]);
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(both.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { code: 'master_level_reached', params: { master: 20 } },
    });
    expect(await api.masterLevel(id, 9)).toBe(20);
    expect(await log(id)).toHaveLength(1);
    // Two that both fail are two rolls: each book is used up.
    await learnTo(id, 9, 15);
    const failing = await Promise.all([
      api.raiseMasterLevel(id, 9, BOOK_30, roll(99)),
      api.raiseMasterLevel(id, 9, BOOK_30, roll(99)),
    ]);
    expect(failing.map((r) => r.outcome)).toEqual(['failed', 'failed']);
    expect(await log(id)).toHaveLength(3);
  });

  it('a locked skill waits for a book or a quest, then points buy it (without classes)', async () => {
    const { id } = await start(false);
    await api.grant(id, 0, 5);
    await expect(api.learn(id, 10)).rejects.toMatchObject({
      code: 'master_level',
      params: { master: 0, max: 10 },
    });
    expect(await api.points(id)).toEqual({ 0: 5 });
    expect((await api.view(id)).find((s) => s.skill === 10)).toEqual({
      skill: 10,
      level: 0,
      master: 0,
      max: 10,
    });
    // A quest reward opens it: the effect, sure and with no level needed.
    const unlock = [{ type: 'skills.raise-master-level', params: { skill: 10, to: 10 } }];
    const use = { source: null, target: null, data: { characterId: id, source: 'quest:7' } };
    expect(await ctx.effects.run(unlock, use)).toEqual({
      applied: ['skills.raise-master-level'],
      skipped: [],
    });
    expect(await api.masterLevel(id, 10)).toBe(10);
    // Opened, but not learned: no level to cast or put on the hotbar.
    expect((await api.learned(id)).has(10)).toBe(false);
    await expect(api.setHotbar(id, 0, { kind: 'skill', ref: 10 })).rejects.toMatchObject({
      code: 'not_learned',
    });
    expect((await api.view(id)).find((s) => s.skill === 10)).toMatchObject({
      level: 0,
      master: 10,
    });
    expect((await api.learn(id, 10)).level).toBe(1);
    expect(await log(id)).toEqual([
      {
        skill_id: 10,
        level: 0,
        from_master: 0,
        to_master: 10,
        success_percent: 100,
        required_level: 0,
        roll: expect.any(Number),
        raised: true,
        source: 'quest:7',
      },
    ]);
    // A refusal throws, so the item that ran it is kept; no character is a mistake.
    await expect(ctx.effects.run(unlock, use)).rejects.toMatchObject({
      code: 'master_level_reached',
    });
    await expect(ctx.effects.run(unlock, { source: null, target: null })).rejects.toThrow(
      'skills.raise-master-level needs data.characterId',
    );
    // An invalid book is skipped, as any effect with bad params.
    const bad = [
      { type: 'skills.raise-master-level', params: { skill: 10, to: 10, success_percent: 150 } },
    ];
    expect(await ctx.effects.run(bad, use)).toEqual({
      applied: [],
      skipped: ['skills.raise-master-level'],
    });

    // A skill book teaches its skill a level a use, free, up to its master level.
    const teach = [{ type: 'skills.teach', params: { skill: 13 } }];
    await ctx.effects.run(teach, use);
    expect((await api.learned(id)).get(13)).toBe(1);
    await expect(ctx.effects.run(teach, use)).rejects.toMatchObject({ code: 'master_level' });
    await expect(api.learn(id, 13)).rejects.toMatchObject({ code: 'book_only' });

    // Staff raise one by command, sure unless they give a chance.
    const gm = { kind: 'console' as const, roles: [] };
    expect(
      await ts.server.commands.execute('skills.raise-master-level', { id, skill: 9, to: 20 }, gm),
    ).toEqual({ ok: true, output: 'raised skill 9 to master level 20 (level 0 of 30)' });
    expect(
      await ts.server.commands.execute('skills.raise-master-level', { id, skill: 9, to: 20 }, gm),
    ).toEqual({ ok: false, error: 'That skill already has master level 20.' });
    expect(
      await ts.server.commands.execute(
        'skills.raise-master-level',
        { id, skill: 9, to: 30, success_percent: 0 },
        gm,
      ),
    ).toEqual({ ok: true, output: 'the roll failed: skill 9 stays at master level 20' });
    expect(
      await ts.server.commands.execute(
        'skills.raise-master-level',
        { id, skill: 9, to: 30, required_level: 15 },
        gm,
      ),
    ).toEqual({ ok: false, error: 'That needs the skill at level 15 first.' });
    expect((await log(id)).map((r) => r.source)).toEqual(['quest:7', 'command', 'command']);
    expect(await api.points(id)).toEqual({ 0: 4 });
  });

  it('a mastery book item runs the effect: a refusal keeps the book, a failed or good roll uses it up', async () => {
    const { id } = await start(false);
    await api.grant(id, 0, 10);
    await learnTo(id, 9, 4);
    const use = { source: null, target: null, data: { characterId: id, source: 'item:500' } };
    // The classic 20 book, as an item lists it.
    const book = (success_percent: number) => [
      {
        type: 'skills.raise-master-level',
        params: { skill: 9, to: 20, success_percent, required_level: 5 },
      },
    ];
    // Level 4 of the 5 it needs: refused (it throws), so items keep the book.
    await expect(ctx.effects.run(book(100), use)).rejects.toMatchObject({
      code: 'skill_level_too_low',
      params: { level: 5 },
    });
    expect(await log(id)).toEqual([]);
    await learnTo(id, 9, 5);
    // A roll that fails returns as applied: the book is used up, and the cap stays.
    expect(await ctx.effects.run(book(0), use)).toEqual({
      applied: ['skills.raise-master-level'],
      skipped: [],
    });
    expect(await api.masterLevel(id, 9)).toBe(10);
    expect(await ctx.effects.run(book(100), use)).toEqual({
      applied: ['skills.raise-master-level'],
      skipped: [],
    });
    expect(await api.masterLevel(id, 9)).toBe(20);
    expect(
      (await log(id)).map((r) => [r.level, r.required_level, r.success_percent, r.raised]),
    ).toEqual([
      [5, 5, 0, false],
      [5, 5, 100, true],
    ]);
    expect(rolls.map((r) => r.raised)).toEqual([false, true]);
  });

  it('the master level stays through a restart, an SP reset and content edits; a purge removes it', async () => {
    const { id } = await start(false);
    await api.grant(id, 0, 60);
    await learnTo(id, 9, 10);
    await api.raiseMasterLevel(id, 9, BOOK_20, roll(0));
    await learnTo(id, 9, 15);

    // Leaving the world drops the levels from memory; a restart drops everything.
    await api.levels(id);
    api.forget(id);
    await ts.server.stop();
    ts = testServer(modules);
    await ts.server.start();
    expect((await api.view(id)).find((s) => s.skill === 9)).toEqual({
      skill: 9,
      level: 15,
      master: 20,
      max: 30,
    });
    expect((await api.levels(id)).get(9)).toBe(15);

    // An SP reset gives the points back and keeps the cap: books are not refunded.
    expect((await api.resetSp(id)).refunded).toBe(15);
    expect(await api.masterLevel(id, 9)).toBe(20);
    // Another 20 book now fails two checks (the cap is there, level 0 is below 5): it says
    // the cap is there already.
    await expect(api.raiseMasterLevel(id, 9, BOOK_20, noRoll)).rejects.toMatchObject({
      code: 'master_level_reached',
      params: { master: 20 },
    });
    // The level the 30 book needs is gone with them, so it is refused (the book is kept).
    await expect(api.raiseMasterLevel(id, 9, BOOK_30, noRoll)).rejects.toMatchObject({
      code: 'skill_level_too_low',
    });
    await learnTo(id, 9, 20);
    await expect(api.learn(id, 9)).rejects.toMatchObject({ code: 'master_level' });

    // A character that never raised it follows the content's starting cap; a raised one
    // keeps its own, but never falls below the starting cap.
    const bo = (await newCharacter('bo@example.com', 'Bodo')).id;
    await api.grant(bo, 0, 20);
    await learnTo(bo, 9, 8);
    const edit = async (master_level: number) => {
      const row = skill({ id: 9, name: 'skill.final', job: 0, max_level: 30, master_level });
      await ts.server.content.saveDraft(skillDefs, row, { author: 'test' });
      expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
    };
    await edit(15);
    expect([await api.masterLevel(id, 9), await api.masterLevel(bo, 9)]).toEqual([20, 15]);
    await edit(25);
    expect([await api.masterLevel(id, 9), await api.masterLevel(bo, 9)]).toEqual([25, 25]);
    // Lowered below what Bodo has: he keeps his levels and buys no more.
    await edit(5);
    expect([await api.masterLevel(id, 9), await api.masterLevel(bo, 9)]).toEqual([20, 8]);
    await expect(api.learn(bo, 9)).rejects.toMatchObject({
      code: 'master_level',
      params: { master: 8 },
    });
    // An SP reset takes his levels but not that cap: the points buy all 8 back.
    expect((await api.resetSp(bo)).refunded).toBe(8);
    expect(await api.masterLevel(bo, 9)).toBe(8);
    await learnTo(bo, 9, 8);
    await expect(api.learn(bo, 9)).rejects.toMatchObject({ code: 'master_level' });
    // The kept cap still follows the content up.
    await edit(12);
    expect(await api.masterLevel(bo, 9)).toBe(12);
    await edit(5);

    // A purged character's rows go, the log too; Bodo's stay.
    await api.purge(id);
    for (const table of ['character_skills', 'character_skill_master_log']) {
      const [n] = await ts.server.db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM ${table} WHERE character_id = $1`,
        [id],
      );
      expect(n!.n).toBe(0);
    }
    expect(await api.masterLevel(bo, 9)).toBe(8);
  });

  it('a database from before master levels upgrades, and its rows keep working (the migrations)', async () => {
    const { id } = await start(false);
    const c = ts.server.content;
    const a = { author: 'test' };
    await c.saveDraft(skillDefs, skill({ id: 20, job: 0 }), a);
    await c.saveDraft(skillDefs, skill({ id: 21, job: 0 }), a);
    await c.saveDraft(skillDefs, skill({ id: 23, job: 0 }), a);
    expect((await c.publish(a)).issues).toEqual([]);
    // Back to the database as B3.3b left it: no master level column or log, and every skill
    // saved at schema version 3. Skill 20 had max 2 and 2 levels only a book opened; 21 none;
    // 23 is a book skill whose book taught its 1 level and its 1 master level.
    const db = ts.server.db;
    await db.query('DROP TABLE character_skill_master_log');
    await db.query('ALTER TABLE character_skills DROP COLUMN master_level');
    await db.query(
      `UPDATE skills_defs SET schema_version = 3,
         max_level = CASE WHEN id IN (20, 21) THEN 2 WHEN id = 23 THEN 1 ELSE max_level END,
         master_level = CASE WHEN id = 20 THEN 2 WHEN id = 23 THEN 1 ELSE 0 END,
         book = (book OR id = 23)`,
    );
    await db.query('ALTER TABLE skills_defs ALTER COLUMN master_level SET NOT NULL');
    await db.query(
      "UPDATE core_content_version_schemas SET schema_version = 3 WHERE content_type = 'skills.skill'",
    );
    await db.query(
      "DELETE FROM core_migrations WHERE module_id = 'skills' AND migration_id = '0005_master_levels'",
    );
    // A character from then: two levels bought with points and one a book gave.
    await db.query(
      `INSERT INTO character_skills (character_id, skill_id, level, book_levels)
       VALUES ($1, 20, 3, 1), ($1, 21, 2, 0)`,
      [id],
    );
    await db.query(
      `INSERT INTO character_skill_spent (character_id, skill_id, tier, levels, points)
       VALUES ($1, 20, 0, 2, 2), ($1, 21, 0, 2, 2)`,
      [id],
    );

    // The new server migrates the database; stored content is read through the content
    // type's migration and never rewritten.
    await ts.server.stop();
    ts = testServer(modules);
    await ts.server.start();
    expect(api.skill(20)).toMatchObject({ max_level: 4, master_level: 2 });
    expect(api.skill(21)).toMatchObject({ max_level: 2, master_level: null });
    expect(api.skill(23)).toMatchObject({ max_level: 2, master_level: null, book: true });
    const [stored] = await ts.server.db.query<{ schema_version: number; max_level: number }>(
      'SELECT schema_version, max_level FROM skills_defs WHERE id = 20 AND content_version_id = 0',
    );
    expect(stored).toEqual({ schema_version: 3, max_level: 2 });
    // Points fill what they could then: the cap plus the book's level.
    expect((await api.view(id)).filter((s) => s.skill >= 20)).toEqual([
      { skill: 20, level: 3, master: 3, max: 4 },
      { skill: 21, level: 2, master: 2, max: 2 },
      { skill: 23, level: 0, master: 2, max: 2 },
    ]);
    await api.grant(id, 0, 5);
    await expect(api.learn(id, 20)).rejects.toMatchObject({
      code: 'master_level',
      params: { master: 3, max: 4 },
    });
    await expect(api.learn(id, 21)).rejects.toMatchObject({ code: 'max_level' });
    // An SP reset gives back the two bought levels; the book's stays, and they buy back.
    expect((await api.resetSp(id)).refunded).toBe(4);
    expect(Object.fromEntries(await api.learned(id))).toEqual({ 20: 1 });
    await learnTo(id, 20, 3);
    await expect(api.learn(id, 20)).rejects.toMatchObject({ code: 'master_level' });
    // A mastery book raises it as for anyone.
    await api.raiseMasterLevel(id, 20, { to: 4, successPercent: 100, requiredSkillLevel: 3 });
    expect((await api.learn(id, 20)).level).toBe(4);
    // The book skill's book still teaches both its levels, as it did then.
    expect((await api.learn(id, 23, { fromBook: true })).level).toBe(1);
    expect((await api.learn(id, 23, { fromBook: true })).level).toBe(2);
    await expect(api.learn(id, 23, { fromBook: true })).rejects.toMatchObject({
      code: 'max_level',
    });

    // A starting cap above the maximum does not publish.
    const after = ts.server.content;
    await after.saveDraft(skillDefs, skill({ id: 22, job: 0, max_level: 30, master_level: 31 }), a);
    expect((await after.publish(a)).issues).toEqual([
      expect.objectContaining({
        severity: 'error',
        message: 'master_level (the starting cap, 31) is above max_level (30)',
      }),
    ]);
  });

  it('without skills a mastery book has no handler, so items keep it', async () => {
    await resetDatabase();
    let effects: ModuleContext['effects'] | undefined;
    const bare = defineModule({
      manifest: { id: 'bare-probe', version: '1.0.0', layer: 'gameplay' },
      start(c) {
        effects = c.effects;
      },
    });
    ts = testServer([accounts, characters, world, movement, combat, bare]);
    await ts.server.start();
    expect(effects!.hasEffect('skills.raise-master-level')).toBe(false);
    expect(
      await effects!.run([{ type: 'skills.raise-master-level', params: { skill: 9, to: 20 } }], {
        source: null,
        target: null,
        data: { characterId: 1 },
      }),
    ).toEqual({ applied: [], skipped: ['skills.raise-master-level'] });
  });
});
