import { afterEach, describe, expect, it } from 'vitest';
import { defineModule, standardEvents, type ContentRow, type ModuleContext } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { type CharactersApi } from '@mmorpg/module-characters';
import classes, { jobs, type ClassesApi } from '@mmorpg/module-classes';
import combat from '@mmorpg/module-combat';
import world from '@mmorpg/module-core-world';
import movement from '@mmorpg/module-movement';
import skills, { skillDefs, type SkillsApi, type SkillWindow } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

let ts: TestServer;
let ctx: ModuleContext;
let api: SkillsApi;
let chars: CharactersApi;
const learnedEvents: { characterId: number; skillId: number; level: number }[] = [];

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { skills: '^0.1.0', characters: '^0.1.0' },
    optional: { classes: '^0.1.0' },
  },
  register(c) {
    c.events.on(standardEvents.skillLearned, (e) => void learnedEvents.push(e));
  },
  start(c) {
    ctx = c;
    api = c.modules.api<SkillsApi>('skills')!;
    chars = c.modules.api<CharactersApi>('characters')!;
  },
});

const skill = (row: Partial<ContentRow<typeof skillDefs>> & { id: number }) =>
  skillDefs.schema.parse(row);

const SKILLS = [
  skill({ id: 1, name: 'skill.slash', job: 0, max_level: 3 }),
  skill({
    id: 2,
    name: 'skill.power',
    job: 1,
    max_level: 5,
    required_level: 10,
    prerequisites: [{ skill: 1, level: 1 }],
    levels: [{ damage_percent: 150, mp_cost: 5 }, { damage_percent: 170 }],
  }),
  skill({ id: 3, name: 'skill.tome', job: 0, book: true, max_level: 2 }),
  skill({ id: 4, name: 'skill.bolt', job: 2 }),
];

async function start(withClasses: boolean) {
  await resetDatabase();
  learnedEvents.length = 0;
  const base = [accounts, characters, world, movement, combat, skills, probe];
  ts = testServer(withClasses ? [...base.slice(0, 2), classes, ...base.slice(2)] : base);
  await ts.server.start();
  const a = { author: 'test' };
  const c = ts.server.content;
  if (withClasses) {
    for (const j of [
      jobs.schema.parse({ id: 0, tier: 0, sp_per_level: 1, sp_on_advance: 0 }),
      jobs.schema.parse({
        id: 1,
        tier: 1,
        parent: 0,
        advance_level: 10,
        advance_mode: 'quest',
        requirement: { condition: 'characters.level', params: { min: 10 } },
        sp_per_level: 3,
        sp_on_advance: 1,
      }),
      jobs.schema.parse({
        id: 2,
        tier: 1,
        parent: 0,
        advance_level: 10,
        advance_mode: 'quest',
        requirement: { condition: 'characters.level', params: { min: 10 } },
      }),
    ]) {
      await c.saveDraft(jobs, j, a);
    }
  }
  for (const s of withClasses ? SKILLS : SKILLS.filter((s) => s.job === 0))
    await c.saveDraft(skillDefs, s, a);
  expect((await c.publish(a)).issues).toEqual([]);
  await ts.server.settings.set('characters', { expFormula: '100', levelCap: 50 });
  const cookie = await signUp(ts, 'pat@example.com');
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: 'Pat' }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  return { cookie, id: character.id };
}

/** Sets the window's setting for unlearned skills (B5.4e) and reads it again now. */
async function showUnlearned(value: 'hide' | 'raisable' | 'all') {
  await ts.server.settings.set('skills', { showUnlearned: value });
  await api.reloadSettings();
}

afterEach(async () => {
  await ts.server.stop();
});

describe('skills (B5.4)', () => {
  it('points from one tier cannot be spent on another', async () => {
    const { id } = await start(true);
    // Levels 1 to 4 as a beginner: one point each into tier 0.
    await chars.progress.give(id, 300);
    await expect.poll(() => api.points(id)).toEqual({ 0: 3 });
    for (let i = 1; i <= 3; i++) expect((await api.learn(id, 1)).level).toBe(i);
    await expect(api.learn(id, 1)).rejects.toMatchObject({ code: 'max_level' });
    expect(await api.points(id)).toEqual({ 0: 0 });

    // Level 10, a Warrior: the advancement gives a point in tier 1.
    await chars.progress.setLevel(id, 10);
    await ctx.modules.api<ClassesApi>('classes')!.service.advance(id, 1);
    await expect.poll(() => api.points(id)).toEqual({ 0: 0, 1: 1 });
    await api.grant(id, 1, 4);
    // A tier-0 skill is not paid from tier 1's five points.
    await chars.progress.setLevel(id, 9);
    await expect(api.learn(id, 2)).rejects.toMatchObject({ code: 'level_too_low' });
    await chars.progress.setLevel(id, 10);
    expect(await api.learn(id, 2)).toEqual({ level: 1, points: { 0: 0, 1: 4 } });
    await expect(api.learn(id, 3)).rejects.toMatchObject({ code: 'book_only' });
    // Tier 0 is empty while tier 1 has points: still refused.
    const extra = skillDefs.schema.parse({ id: 5, job: 0, max_level: 2 });
    await ts.server.content.saveDraft(skillDefs, extra, { author: 'test' });
    await ts.server.content.publish({ author: 'test' });
    await expect(api.learn(id, 5)).rejects.toMatchObject({ code: 'not_enough_points' });
    expect(await api.points(id)).toEqual({ 0: 0, 1: 4 });

    // A Warrior cannot learn a Magician skill; a book teaches its skill free, a level a use.
    await expect(api.learn(id, 4)).rejects.toMatchObject({ code: 'wrong_job' });
    expect((await api.learn(id, 3, { fromBook: true })).level).toBe(1);
    expect((await api.learn(id, 3, { fromBook: true })).level).toBe(2);
    await expect(api.learn(id, 3, { fromBook: true })).rejects.toMatchObject({ code: 'max_level' });
    expect(learnedEvents.map((e) => [e.skillId, e.level])).toEqual([
      [1, 1],
      [1, 2],
      [1, 3],
      [2, 1],
      [3, 1],
      [3, 2],
    ]);
  });

  it('a prerequisite must be learned first; the skill window lists points and skills', async () => {
    const { id, cookie } = await start(true);
    await chars.progress.setLevel(id, 10);
    await ctx.modules.api<ClassesApi>('classes')!.service.advance(id, 1);
    await expect.poll(() => api.points(id)).toEqual({ 1: 1 });
    await expect(api.learn(id, 2)).rejects.toMatchObject({ code: 'prerequisite' });
    const post = (path: string, body: unknown) =>
      fetch(ts.server.url(path), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify(body),
      });
    const refused = await post(`/api/skills/${id}/learn`, { skill: 2 });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ messageKey: 'skills.error.prerequisite' });
    await api.grant(id, 0, 1);
    expect((await post(`/api/skills/${id}/learn`, { skill: 1 })).status).toBe(200);
    expect((await post(`/api/skills/${id}/learn`, { skill: 2 })).status).toBe(200);
    // Every skill of the Warrior's jobs, with its level, master level and maximum; not the
    // Magician's skill 4.
    const view = await fetch(ts.server.url(`/api/skills/${id}`), { headers: { cookie } });
    expect(await view.json()).toEqual({
      points: { 0: 0, 1: 0 },
      skills: [
        { skill: 1, level: 1, master: 3, max: 3 },
        { skill: 2, level: 1, master: 5, max: 5 },
        { skill: 3, level: 0, master: 2, max: 2 },
      ],
    });
    // Someone else's character is not found.
    const other = await signUp(ts, 'sam@example.com');
    expect(
      (await fetch(ts.server.url(`/api/skills/${id}`), { headers: { cookie: other } })).status,
    ).toBe(404);
  });

  it('the skill window has a tab per job with its points, why a level is refused and the next level (B6.12)', async () => {
    const { id, cookie } = await start(true);
    await showUnlearned('all');
    const window = async () => {
      const res = await fetch(ts.server.url(`/api/skills/${id}/window`), { headers: { cookie } });
      expect(res.status).toBe(200);
      return (await res.json()) as SkillWindow;
    };
    await chars.progress.setLevel(id, 10);
    await ctx.modules.api<ClassesApi>('classes')!.service.advance(id, 1);
    await expect.poll(() => api.points(id)).toEqual({ 1: 1 });
    await api.grant(id, 0, 2);

    // The Beginner's tab first, the Warrior's after it, each with its own tier's points.
    let view = await window();
    expect(view.level).toBe(10);
    expect(view.tabs.map((t) => [t.job, t.tier, t.points])).toEqual([
      [0, 0, 2],
      [1, 1, 1],
    ]);
    const slash = view.tabs[0]!.skills.find((s) => s.skill === 1)!;
    expect(slash).toMatchObject({
      level: 0,
      max: 3,
      spPerLevel: 1,
      blocked: null,
      next: { level: 1 },
    });
    // The tome is a book skill: points never buy it. Skill 4 is the Magician's: not listed.
    expect(view.tabs[0]!.skills.find((s) => s.skill === 3)).toMatchObject({
      book: true,
      blocked: 'book_only',
    });
    expect(view.tabs.flatMap((t) => t.skills).some((s) => s.skill === 4)).toBe(false);
    // Power needs Slash first: refused for it, with the prerequisite shown unmet.
    const power = () => view.tabs[1]!.skills.find((s) => s.skill === 2)!;
    expect(power()).toMatchObject({
      blocked: 'prerequisite',
      prerequisites: [{ skill: 1, level: 1, met: false }],
      level: 0,
      requiredLevel: 10,
    });
    // What the first and the second level of Power change.
    expect(power().next).toEqual({
      level: 1,
      changes: [
        { key: 'damage_percent', from: null, to: 150 },
        { key: 'mp_cost', from: null, to: 5 },
      ],
    });

    await api.learn(id, 1);
    view = await window();
    expect(view.tabs[0]!.points).toBe(1);
    expect(power()).toMatchObject({ blocked: null, prerequisites: [{ met: true }] });
    await api.learn(id, 2);
    view = await window();
    expect(power()).toMatchObject({ level: 1, blocked: 'not_enough_points' });
    expect(power().next).toEqual({
      level: 2,
      changes: [{ key: 'damage_percent', from: 150, to: 170 }],
    });

    // At the highest level: nothing is next.
    await api.grant(id, 0, 1);
    await api.learn(id, 1);
    await api.learn(id, 1);
    view = await window();
    expect(view.tabs[0]!.skills.find((s) => s.skill === 1)).toMatchObject({
      level: 3,
      blocked: 'max_level',
      next: null,
    });

    // A level too low for a skill shows as that.
    await chars.progress.setLevel(id, 5);
    view = await window();
    expect(power().blocked).toBe('level_too_low');

    // Someone else's character is not found.
    const other = await signUp(ts, 'sam@example.com');
    expect(
      (await fetch(ts.server.url(`/api/skills/${id}/window`), { headers: { cookie: other } }))
        .status,
    ).toBe(404);
  });

  it('without classes the skill window is one tab', async () => {
    const { id, cookie } = await start(false);
    await showUnlearned('all');
    await api.grant(id, 0, 1);
    const res = await fetch(ts.server.url(`/api/skills/${id}/window`), { headers: { cookie } });
    const view = (await res.json()) as SkillWindow;
    expect(view.tabs.map((t) => [t.job, t.points, t.skills.length])).toEqual([[0, 1, 2]]);
  });

  it('an SP reset gives each tier back exactly what it paid, and keeps book levels and master levels (B3.3b)', async () => {
    const { id } = await start(true);
    const resets: unknown[] = [];
    ctx.events.on(standardEvents.skillPointsReset, (e) => void resets.push(e));
    await chars.progress.setLevel(id, 10);
    await api.grant(id, 0, 3);
    for (let i = 0; i < 3; i++) await api.learn(id, 1);
    await ctx.modules.api<ClassesApi>('classes')!.service.advance(id, 1);
    await expect.poll(() => api.points(id)).toEqual({ 0: 0, 1: 1 });
    await api.grant(id, 1, 4);
    await api.learn(id, 2);
    await api.learn(id, 2);
    // Skill 6 starts at master level 2 of 4; a mastery book raises it to 4 (B5.4d).
    const master = skillDefs.schema.parse({ id: 6, job: 0, max_level: 4, master_level: 2 });
    await ts.server.content.saveDraft(skillDefs, master, { author: 'test' });
    // The price changes later: the reset gives back what was paid, not today's price.
    await ts.server.content.saveDraft(
      skillDefs,
      { ...SKILLS[0]!, sp_per_level: 2 },
      { author: 'test' },
    );
    await ts.server.content.publish({ author: 'test' });
    await api.grant(id, 0, 4);
    await api.learn(id, 6);
    await api.learn(id, 6);
    await expect(api.learn(id, 6)).rejects.toMatchObject({ code: 'master_level' });
    const book = { to: 4, successPercent: 100, requiredSkillLevel: 2 };
    expect(await api.raiseMasterLevel(id, 6, book)).toMatchObject({ outcome: 'raised' });
    // A book's levels are free, and stay.
    await api.learn(id, 3, { fromBook: true });
    await api.setHotbar(id, 0, { kind: 'skill', ref: 2 });
    expect(await api.points(id)).toEqual({ 0: 2, 1: 3 });
    expect(Object.fromEntries(await api.learned(id))).toEqual({ 1: 3, 2: 2, 3: 1, 6: 2 });
    await api.levels(id); // in memory, as for a character in the world

    await ctx.effects.run([{ type: 'skills.reset-sp' }], {
      source: null,
      target: null,
      data: { characterId: id },
    });
    // Tier 0 paid 3 + 2, tier 1 paid 2: each gets its own back.
    expect(await api.points(id)).toEqual({ 0: 7, 1: 5 });
    expect(Object.fromEntries(await api.learned(id))).toEqual({ 3: 1 });
    expect(Object.fromEntries(api.knownLevels(id)!)).toEqual({ 3: 1 });
    // The rows stay at level 0 with their master levels (books are not refunded); the job stays.
    const rows = await ts.server.db.query<{
      skill_id: number;
      level: number;
      master_level: number | null;
    }>(
      `SELECT skill_id, level, master_level FROM character_skills
       WHERE character_id = $1 ORDER BY skill_id`,
      [id],
    );
    expect(rows.map((r) => [r.skill_id, r.level, r.master_level])).toEqual([
      [1, 0, null],
      [2, 0, null],
      [3, 1, null],
      [6, 0, 4],
    ]);
    expect(await api.masterLevel(id, 6)).toBe(4);
    expect((await chars.stats.state(id)).jobId).toBe(1);
    expect(resets).toEqual([{ characterId: id, points: 7, skills: [1, 2, 6] }]);
    // The hotbar keeps its slot; casting a skill no longer learned is refused.
    expect(await api.hotbar(id)).toEqual([{ slot: 0, kind: 'skill', ref: 2 }]);
    // Points buy the levels back, up to the master level the book raised.
    for (let i = 1; i <= 4; i++) expect((await api.learn(id, 6)).level).toBe(i);
    await expect(api.learn(id, 6)).rejects.toMatchObject({ code: 'max_level' });
    // A reset with nothing bought refuses, so a scroll is not used up for nothing.
    await ctx.effects.run([{ type: 'skills.reset-sp' }], {
      source: null,
      target: null,
      data: { characterId: id },
    });
    await expect(api.resetSp(id)).rejects.toMatchObject({ code: 'nothing_to_reset' });
    expect(
      await ts.server.commands.execute('skills.reset-sp', { id }, { kind: 'console', roles: [] }),
    ).toEqual({ ok: false, error: 'There are no skill points to give back.' });
  });

  it('nothing passes the master level: not free skills, books, nor levels from before the ledger', async () => {
    const { id } = await start(false);
    const c = ts.server.content;
    const a = { author: 'test' };
    // Free to learn (no points), and one learned before B3.3b kept what it spent.
    await c.saveDraft(
      skillDefs,
      skill({ id: 7, name: 'skill.free', job: 0, max_level: 4, master_level: 2, sp_per_level: 0 }),
      a,
    );
    await c.saveDraft(skillDefs, skill({ id: 8, job: 0, max_level: 4, master_level: 2 }), a);
    await c.publish(a);
    await api.learn(id, 7);
    await api.learn(id, 7);
    await expect(api.learn(id, 7)).rejects.toMatchObject({
      code: 'master_level',
      params: { master: 2, max: 4 },
    });
    await ts.server.db.query(
      'INSERT INTO character_skills (character_id, skill_id, level) VALUES ($1, 8, 2)',
      [id],
    );
    await api.grant(id, 0, 5);
    await expect(api.learn(id, 8)).rejects.toMatchObject({ code: 'master_level' });
    // A skill book's free level stops there too.
    await expect(api.learn(id, 8, { fromBook: true })).rejects.toMatchObject({
      code: 'master_level',
    });
    expect(await api.points(id)).toEqual({ 0: 5 });
    // A mastery book opens one more level, and points buy it.
    await api.raiseMasterLevel(id, 8, { to: 3, successPercent: 100, requiredSkillLevel: 2 });
    expect((await api.learn(id, 8)).level).toBe(3);
    await expect(api.learn(id, 8)).rejects.toMatchObject({ code: 'master_level' });
    expect(await api.points(id)).toEqual({ 0: 4 });
    // The old levels have no ledger: a reset gives back only the one bought since.
    expect((await api.resetSp(id)).refunded).toBe(1);
    expect(Object.fromEntries(await api.learned(id))).toEqual({ 7: 2, 8: 2 });
    expect(await api.masterLevel(id, 8)).toBe(3);
  });

  it('without classes there is one tier, with the settings points per level', async () => {
    const { id } = await start(false);
    await chars.progress.give(id, 200);
    await expect.poll(() => api.points(id)).toEqual({ 0: 6 });
    expect((await api.learn(id, 1)).points).toEqual({ 0: 5 });
  });

  describe('the skill window like MapleStory classic (B5.4e)', () => {
    const view = async (cookie: string, id: number) =>
      (await (
        await fetch(ts.server.url(`/api/skills/${id}/window`), { headers: { cookie } })
      ).json()) as SkillWindow;
    const ids = (w: SkillWindow, job: number) =>
      w.tabs.find((t) => t.job === job)?.skills.map((x) => x.skill);

    it('hides skills not learned by default; the setting shows the raisable ones or all of them', async () => {
      const { id, cookie } = await start(true);
      await chars.progress.setLevel(id, 10);
      await ctx.modules.api<ClassesApi>('classes')!.service.advance(id, 1);
      await api.grant(id, 0, 1);
      // Hide (the default): nothing is learned, so the tabs are empty.
      let w = await view(cookie, id);
      expect(w.tabs.map((t) => [t.job, t.skills.length])).toEqual([
        [0, 0],
        [1, 0],
      ]);
      // Raisable: Slash can be bought now; Power waits for Slash, the tome is a book's.
      await showUnlearned('raisable');
      w = await view(cookie, id);
      expect(ids(w, 0)).toEqual([1]);
      expect(ids(w, 1)).toEqual([]);
      // All: every skill of the two jobs, the book skill too; the Magician's skill 4 never.
      await showUnlearned('all');
      w = await view(cookie, id);
      expect(ids(w, 0)).toEqual([1, 3]);
      expect(ids(w, 1)).toEqual([2]);
      // Learning shows it again with the setting back on hide.
      await showUnlearned('hide');
      await api.learn(id, 1);
      w = await view(cookie, id);
      expect(ids(w, 0)).toEqual([1]);
      expect(ids(w, 1)).toEqual([]);
    });

    it('shows a skill learned from the start at level 0 for its job, apart from its points (B5.4f)', async () => {
      // Owner, 9 November: "Skill should have learned check box", "Not at level 1, level 0",
      // "Learned isnt dependant on skill points", "Raisable also shouldn't depend on skill points".
      const { id, cookie } = await start(true);
      const c = ts.server.content;
      await c.saveDraft(skillDefs, skill({ id: 20, job: 0, max_level: 3, learned: true }), {
        author: 'test',
      });
      await c.saveDraft(skillDefs, skill({ id: 21, job: 1, max_level: 3, learned: true }), {
        author: 'test',
      });
      expect((await c.publish({ author: 'test' })).issues).toEqual([]);
      // Hide (the default) and no points: the Beginner's learned skill is there, at level 0;
      // the Warrior's waits for the job.
      let w = await view(cookie, id);
      const mine = w.tabs.find((t) => t.job === 0)!.skills.find((x) => x.skill === 20)!;
      expect(mine).toMatchObject({ learned: true, level: 0, blocked: 'not_enough_points' });
      expect(w.tabs.find((t) => t.job === 1)).toBeUndefined();
      // Reaching the job brings its learned skill, still with no points to spend.
      await chars.progress.setLevel(id, 10);
      await ctx.modules.api<ClassesApi>('classes')!.service.advance(id, 1);
      w = await view(cookie, id);
      expect(w.tabs.find((t) => t.job === 1)!.skills.find((x) => x.skill === 21)).toMatchObject({
        learned: true,
        level: 0,
      });
      // Raisable shows a skill that could take a point, whether or not one is there now.
      await showUnlearned('raisable');
      w = await view(cookie, id);
      expect(ids(w, 0)).toContain(1);
      // A point raises the learned skill from 0 to 1.
      await api.grant(id, 0, 1);
      expect((await api.learn(id, 20)).level).toBe(1);
      await showUnlearned('hide');
    });

    it('refuses a book or a lend-only skill learned from the start', async () => {
      await start(true);
      const c = ts.server.content;
      await c.saveDraft(skillDefs, skill({ id: 22, job: 0, book: true, learned: true }), {
        author: 'test',
      });
      const r = await c.publish({ author: 'test' });
      expect(r.issues.some((i) => /learned from the start/.test(i.message))).toBe(true);
      await c.deleteDraft(skillDefs, '22', 'test');
    });

    it('sends the current and the maximum level numbers, as the level table has them', async () => {
      const { id, cookie } = await start(true);
      await showUnlearned('all');
      await chars.progress.setLevel(id, 10);
      await ctx.modules.api<ClassesApi>('classes')!.service.advance(id, 1);
      await api.grant(id, 1, 5);
      await api.grant(id, 0, 1);
      await api.learn(id, 1);
      await api.learn(id, 2);
      await api.learn(id, 2);
      const power = (await view(cookie, id)).tabs[1]!.skills.find((x) => x.skill === 2)!;
      // Level 2 of 5: the second row, with the first row's mp_cost filled down.
      expect(power.current).toEqual({ level: 2, values: { damage_percent: 170, mp_cost: 5 } });
      expect(power.maxLevel).toEqual({ level: 5, values: { damage_percent: 170, mp_cost: 5 } });
      // Not learned: no current numbers.
      const tome = (await view(cookie, id)).tabs[0]!.skills.find((x) => x.skill === 3)!;
      expect(tome.current).toBeNull();
    });

    it('a skill only a trial lends shows only while lent, under its own job, and not as learned', async () => {
      const { id, cookie } = await start(true);
      // Skill 9 belongs to the Warrior (job 1) but only a trial lends it.
      await ts.server.content.saveDraft(
        skillDefs,
        skill({ id: 9, name: 'skill.trial', job: 1, book: true, lend_only: true, max_level: 1 }),
        { author: 'test' },
      );
      expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
      await showUnlearned('all');
      // A Beginner not lent it: nothing, even with "show all".
      let w = await view(cookie, id);
      expect(w.tabs.map((t) => t.job)).toEqual([0]);
      expect(w.tabs.flatMap((t) => t.skills).some((x) => x.skill === 9)).toBe(false);
      // Lent: a tab of the Warrior's job appears with the skill at level 1, in any setting.
      await showUnlearned('hide');
      await api.lend(id, [9]);
      w = await view(cookie, id);
      expect(w.tabs.map((t) => t.job)).toEqual([0, 1]);
      expect(ids(w, 0)).toEqual([]);
      expect(w.tabs[1]!.skills).toMatchObject([{ skill: 9, level: 1, blocked: 'book_only' }]);
      // Taken back: gone again.
      await api.unlend(id);
      w = await view(cookie, id);
      expect(w.tabs.map((t) => t.job)).toEqual([0]);
      // A Warrior is not shown it unlent either, under "show all".
      await ctx.modules.api<ClassesApi>('classes')!.service.setJob(id, 1);
      await showUnlearned('all');
      expect(ids(await view(cookie, id), 1)).toEqual([2]);
    });
  });
});
