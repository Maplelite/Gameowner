import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId, type ModuleContext } from '@mmorpg/sdk';
import { resourceDefs, statDefs, type CharactersApi } from '@mmorpg/module-characters';
import { jobs } from '@mmorpg/module-classes';
import { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { SkillsApi } from '@mmorpg/module-skills';
import type { StatusEffectsApi } from '@mmorpg/module-status-effects';
import { launchBrowser, startApp, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

/**
 * Skill levels say what each level does (E19, owner: "adding skill levels dont allow you to add
 * do anything at skill levels, damage increase? Mob increase? Buff increase?"). In the editor's
 * Skills tab: an attack of 10 levels whose damage (120 percent, 10 more a level) and monsters
 * hit (1, one more a level, six at most) are filled down the Levels table, and a buff whose
 * amount and length grow each level, saved and published; the table stays inside the
 * Database window at its sizes. In the game: the skill window shows each level's numbers at
 * level 1, 2 and 10, and on the server the level 10 attack hits more monsters harder and the
 * level 10 buff is bigger and longer than at level 1.
 *
 * Two skills, not one: a skill's effects go on whoever it hits, so a buff on its caster is a
 * skill aimed at the caster, which hits no monster.
 */

const root = resolve(import.meta.dirname, '../..');
const EMAIL = 'levels-designer@example.com';
const SOON = { timeout: 15_000 };
let ts: TestServer;
let browser: Browser;
let editorApp: { url: string; close(): Promise<void> };
let gameApp: { url: string; close(): Promise<void> };
let probeCtx: ModuleContext;
let apis: {
  chars: CharactersApi;
  skills: SkillsApi;
  combat: CombatApi;
  world: WorldApi;
  statuses: StatusEffectsApi;
};
/** Every hit on the server: who struck whom, for how much. */
const hits: { source: EntityId | null; target: EntityId; amount: number }[] = [];
const errors: string[] = [];

const probe = defineModule({
  manifest: {
    id: 'skill-levels-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      characters: '^0.1.0',
      skills: '^0.1.0',
      combat: '^0.1.0',
      'core-world': '^0.1.0',
      'status-effects': '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.entityDamaged, (e) => {
      hits.push({ source: e.source, target: e.target, amount: e.amount });
    });
  },
  start(c) {
    probeCtx = c;
    apis = {
      chars: c.modules.api<CharactersApi>('characters')!,
      skills: c.modules.api<SkillsApi>('skills')!,
      combat: c.modules.api<CombatApi>('combat')!,
      world: c.modules.api<WorldApi>('core-world')!,
      statuses: c.modules.api<StatusEffectsApi>('status-effects')!,
    };
  },
});

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  // The stats, HP and job a character needs (as the skill window's test has them), and bare
  // hands that deal 10 at 100 percent every time, so a level's damage is exact.
  const a = { author: 'test' };
  const c = ts.server.content;
  for (const st of [
    { key: 'str', label: 'Strength', kind: 'base', default_value: 5, display_group: 'main' },
    { key: 'max_hp', label: 'Max HP', kind: 'base', default_value: 100, display_group: 'combat' },
    { key: 'max_mp', kind: 'base', default_value: 50 },
  ]) {
    await c.saveDraft(statDefs, statDefs.schema.parse(st), a);
  }
  await c.saveDraft(
    resourceDefs,
    resourceDefs.schema.parse({ key: 'hp', label: 'HP', max_stat: 'max_hp', color: '#e5484d' }),
    a,
  );
  await c.saveDraft(jobs, jobs.schema.parse({ id: 0, name: 'Beginner', tier: 0 }), a);
  for (const { row } of await c.draftRows(weaponTypes.id)) {
    await c.saveDraft(
      weaponTypes,
      weaponTypes.schema.parse({ ...(row as object), damage_max: '10', damage_min: '10' }),
      a,
    );
  }
  await c.saveDraft(
    weaponTypes,
    weaponTypes.schema.parse({
      key: 'bare_hands',
      hands: 0,
      damage_max: '10',
      damage_min: '10',
      mastery_percent: 100,
    }),
    a,
  );
  expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
  await ts.server.settings.set('combat', {
    critRate: 0,
    knockback: 0,
    flinchMs: 0,
    blinkMs: 0,
    reviveBlinkMs: 0,
  });
  await signUp(ts, EMAIL);
  for (const role of ['designer', 'publisher']) {
    await ts.server.executeCommand('accounts.role', { email: EMAIL, role });
  }
  [browser, editorApp, gameApp] = await Promise.all([
    launchBrowser(),
    startApp('editor', ts.server.url()),
    startClientWeb(ts.server.url()),
  ]);
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await editorApp?.close();
  await gameApp?.close();
  await ts?.server.stop();
});

const url = (path: string) => new URL(`/api/editor${path}`, editorApp.url).href;

interface SkillRow {
  max_level: number;
  levels: Record<string, number>[];
  effects: { type: string; params: Record<string, unknown> }[];
}
const draft = async (page: Page, id: number) =>
  ((await (await page.request.get(url(`/content/skills.skill/${id}`))).json()) as { row: SkillRow })
    .row;

/** Fills a column of the Levels table with the Fill helper. */
async function fill(
  section: Locator,
  column: string,
  o: { start: number; change: number; stop?: number },
) {
  await section.getByRole('button', { name: `Fill ${column}`, exact: true }).click();
  const helper = section.getByRole('group', { name: 'Fill a column' });
  await helper.getByLabel('Fill level 1', { exact: true }).fill(String(o.start));
  await helper.getByLabel('Fill change per level', { exact: true }).fill(String(o.change));
  if (o.stop !== undefined) {
    await helper.getByLabel('Fill stop at', { exact: true }).fill(String(o.stop));
  }
  await helper.getByRole('button', { name: 'Fill the column' }).click();
  await helper.waitFor({ state: 'detached' });
}

/** The Levels section sits inside the skill editor, which never scrolls sideways. */
async function fits(page: Page, editor: Locator, what: string) {
  const section = editor.getByRole('group', { name: 'Levels' });
  await section.scrollIntoViewIfNeeded();
  const m = await editor.evaluate((el) => {
    const panel = el.getBoundingClientRect();
    const levels = el.querySelector('.levels-section')!.getBoundingClientRect();
    const wrap = el.querySelector('.level-table-wrap')!;
    const box = wrap.getBoundingClientRect();
    return {
      panel: { left: panel.left, right: panel.right },
      levels: { left: levels.left, right: levels.right },
      wrap: { left: box.left, right: box.right },
      wide: el.scrollWidth - el.clientWidth,
      tableScrolls: wrap.scrollWidth > wrap.clientWidth,
      window: (globalThis as unknown as { innerWidth: number }).innerWidth,
    };
  });
  expect(m.wide, `${what}: the skill editor does not scroll sideways`).toBeLessThanOrEqual(1);
  expect(m.levels.left, `${what}: Levels starts inside the editor`).toBeGreaterThanOrEqual(
    m.panel.left - 0.5,
  );
  expect(m.levels.right, `${what}: Levels ends inside the editor`).toBeLessThanOrEqual(
    m.panel.right + 0.5,
  );
  expect(m.wrap.right, `${what}: the table ends inside Levels`).toBeLessThanOrEqual(
    m.levels.right + 0.5,
  );
  expect(m.panel.right, `${what}: the editor is on the screen`).toBeLessThanOrEqual(m.window);
  return m;
}

let BLADE = 0;
let SHOUT = 0;
let BUFF = '';

describe('skill levels from the editor to the game (E19)', () => {
  it(
    'makes a 10-level attack and a growing buff in the Levels table, saves and publishes them',
    { timeout: 240_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      page.on('pageerror', (e) => errors.push(`editor: ${e.message}`));
      await page.goto(editorApp.url);
      await page.getByLabel('Email').fill(EMAIL);
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByRole('button', { name: 'Log in', exact: true }).click();
      await page.getByRole('navigation', { name: 'Sections' }).waitFor();
      await openSection(page, 'Skills');
      const list = page.getByRole('region', { name: 'Skills' });

      // ---- Rising Blade: damage and monsters hit grow each level ----
      await list.getByRole('button', { name: 'New skill' }).click();
      let editor = page.getByRole('region', { name: 'Skill creator' });
      await editor.getByLabel('Skill name', { exact: true }).fill('Rising Blade');
      await editor.getByLabel('Skill range', { exact: true }).fill('100');
      BLADE = Number(/#(\d+)/.exec(await editor.locator('header .muted').innerText())![1]);
      const levels = editor.getByRole('group', { name: 'Levels' });
      // One row until the skill has more levels; the Text table's plain names head the columns.
      await levels
        .locator('th[data-column="max_targets"]')
        .filter({ hasText: 'Monsters hit' })
        .waitFor();
      expect(await levels.locator('tbody tr').count()).toBe(1);
      for (const name of [
        'Damage (%)',
        'Hits',
        'Range',
        'MP cost',
        'Cooldown (s)',
        'Cast time (s)',
      ]) {
        await levels.locator('thead th').filter({ hasText: name }).first().waitFor();
      }
      await levels.getByLabel('Skill levels', { exact: true }).fill('10');
      await expect.poll(() => levels.locator('tbody tr').count()).toBe(10);
      // Empty cells show what they keep, grey: the skill's own 100 percent and 1 monster.
      const cell = (column: string, level: number) =>
        levels.getByLabel(`${column}, level ${level}`, { exact: true });
      expect(await cell('Damage (%)', 7).getAttribute('placeholder')).toBe('100');
      expect(await cell('Monsters hit', 1).getAttribute('placeholder')).toBe('1');
      await fill(levels, 'Damage (%)', { start: 120, change: 10 });
      await fill(levels, 'Monsters hit', { start: 1, change: 1, stop: 6 });
      expect(await cell('Damage (%)', 1).inputValue()).toBe('120');
      expect(await cell('Damage (%)', 10).inputValue()).toBe('210');
      expect(await cell('Monsters hit', 6).inputValue()).toBe('6');
      // Levels 7 to 10 keep six from level 6: empty, with 6 in grey.
      expect(await cell('Monsters hit', 8).inputValue()).toBe('');
      expect(await cell('Monsters hit', 8).getAttribute('placeholder')).toBe('6');
      // A cell typed by hand, and the cooldown in seconds (kept in milliseconds).
      await cell('Cooldown (s)', 1).fill('1.5');
      await cell('Cooldown (s)', 1).fill('');
      // "Add a column" offers the other numbers a cast reads, by plain name.
      const offered = await levels.getByLabel('Add a column').locator('option').allInnerTexts();
      expect(offered).toEqual(expect.arrayContaining(['Pierce', 'Charges', 'Jumps', 'Recovery']));
      expect(offered).not.toContain('Damage (%)');
      await levels.getByLabel('Add a column').selectOption({ label: 'Pierce' });
      await levels.locator('th[data-column="pierce"]').waitFor();
      await levels.getByRole('button', { name: 'Remove Pierce' }).click();
      await levels.locator('th[data-column="pierce"]').waitFor({ state: 'detached' });

      // Many columns scroll inside the table, never the page, at the Database's sizes.
      const first = await fits(page, editor, '1440 wide, default panel');
      expect(first.tableScrolls).toBe(true);
      await editor.getByRole('button', { name: 'Create skill' }).click();
      editor = page.getByRole('region', { name: `Skill ${BLADE}` });
      await editor.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      const blade = await draft(page, BLADE);
      expect(blade.max_level).toBe(10);
      // Only set cells are saved: from level 7 on the rows hold only the damage.
      expect(blade.levels).toEqual([
        { damage_percent: 120, max_targets: 1 },
        { damage_percent: 130, max_targets: 2 },
        { damage_percent: 140, max_targets: 3 },
        { damage_percent: 150, max_targets: 4 },
        { damage_percent: 160, max_targets: 5 },
        { damage_percent: 170, max_targets: 6 },
        { damage_percent: 180 },
        { damage_percent: 190 },
        { damage_percent: 200 },
        { damage_percent: 210 },
      ]);
      // The panel at its narrowest and widest, and a smaller and a bigger screen.
      const handle = page.getByRole('separator', { name: 'Resize the skill editor' });
      await handle.focus();
      await page.keyboard.press('Home');
      await fits(page, editor, 'narrowest panel');
      await page.keyboard.press('End');
      await fits(page, editor, 'widest panel');
      await page.keyboard.press('Enter');
      for (const size of [
        { width: 1280, height: 720 },
        { width: 1920, height: 1080 },
      ]) {
        await page.setViewportSize(size);
        await fits(page, editor, `${size.width} wide`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await editor.getByRole('button', { name: 'Close' }).click();

      // ---- Battle Shout: a buff whose amount and length grow each level ----
      await list.getByRole('button', { name: 'New skill' }).click();
      editor = page.getByRole('region', { name: 'Skill creator' });
      await editor.getByLabel('Skill name', { exact: true }).fill('Battle Shout');
      SHOUT = Number(/#(\d+)/.exec(await editor.locator('header .muted').innerText())![1]);
      BUFF = `skill_${SHOUT}_buff`;
      await editor.getByRole('button', { name: 'Add a buff' }).click();
      await editor.getByLabel(`${BUFF} stat 1 name`, { exact: true }).selectOption('str');
      await editor.getByLabel(`${BUFF} stat 1 amount`, { exact: true }).fill('10');
      const shoutLevels = editor.getByRole('group', { name: 'Levels' });
      await shoutLevels.getByLabel('Skill levels', { exact: true }).fill('10');
      // The buff's columns are there as soon as the skill puts it on, under its name.
      const amount = `Buff amount (%) of ${BUFF}`;
      const length = `Buff length (s) of ${BUFF}`;
      expect(
        await shoutLevels
          .getByLabel(`${amount}, level 1`, { exact: true })
          .getAttribute('placeholder'),
      ).toBe('100');
      expect(
        await shoutLevels
          .getByLabel(`${length}, level 1`, { exact: true })
          .getAttribute('placeholder'),
      ).toBe('30');
      await fill(shoutLevels, amount, { start: 100, change: 10 });
      await fill(shoutLevels, length, { start: 30, change: 2 });
      // The status says so, and "What it does" shows the level's numbers.
      expect(await editor.getByLabel(`${BUFF} length changes per level`).isChecked()).toBe(true);
      expect(await editor.getByLabel(`${BUFF} amount changes per level`).isChecked()).toBe(true);
      const preview = editor.locator(`[data-preview="modifiers-${BUFF}"]`);
      await preview.filter({ hasText: `${BUFF}: +10 str for 30 s` }).waitFor(SOON);
      await editor.getByLabel('Preview skill level', { exact: true }).fill('10');
      await preview.filter({ hasText: `${BUFF}: +19 str for 48 s` }).waitFor(SOON);
      await fits(page, editor, 'the buff');
      await editor.getByRole('button', { name: 'Create skill' }).click();
      editor = page.getByRole('region', { name: `Skill ${SHOUT}` });
      await editor.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      const shout = await draft(page, SHOUT);
      expect(shout.effects).toEqual([
        {
          type: 'status-effects.apply',
          params: { status: BUFF, duration_ms: '@buff_ms', potency: '@buff_percent' },
        },
      ]);
      expect(shout.levels).toHaveLength(10);
      expect(shout.levels[0]).toEqual({ buff_percent: 100, buff_ms: 30_000 });
      expect(shout.levels[9]).toEqual({ buff_percent: 190, buff_ms: 48_000 });

      // Opened again, the table reads what was saved.
      await editor.getByRole('button', { name: 'Close' }).click();
      await list.locator(`tr[data-skill="${BLADE}"]`).click();
      editor = page.getByRole('region', { name: `Skill ${BLADE}` });
      expect(await editor.getByLabel('Damage (%), level 5', { exact: true }).inputValue()).toBe(
        '160',
      );

      // ---- Publish ----
      await page.getByRole('button', { name: 'Publish', exact: true }).first().click();
      await page.getByLabel('Publish note').fill('skill levels');
      await page.locator('.publish-form').getByRole('button', { name: 'Publish' }).click();
      await page
        .getByRole('status')
        .filter({ hasText: /Published version \d+/ })
        .waitFor(SOON);
      expect(errors).toEqual([]);
      await page.close();
    },
  );

  it(
    'in the game: the skill window shows each level’s numbers, and level 10 hits more monsters harder and buffs more and longer',
    { timeout: 240_000 },
    async () => {
      expect(BLADE && SHOUT, 'the editor test made the skills').toBeTruthy();
      const low = await join('low@example.com', 'Lowly');
      const high = await join('high@example.com', 'Highly');
      for (const who of [low, high]) await apis.skills.grant(who.id, 0, 30);
      for (const id of [BLADE, SHOUT]) await apis.skills.learn(low.id, id);
      for (const id of [BLADE, SHOUT]) {
        for (let i = 0; i < 10; i++) await apis.skills.learn(high.id, id);
      }

      // ---- The window at level 1: this level's numbers, the highest's, and the next ----
      let card = await cardOf(low.page, BLADE);
      expect(await card.locator('.card-current').textContent()).toContain('Current level 1');
      expect(await card.locator('.card-current').textContent()).toContain('Damage (%)120');
      expect(await card.locator('.card-current').textContent()).toContain('Monsters hit1');
      expect(await card.locator('.card-max').textContent()).toContain('Damage (%)210');
      expect(await card.locator('.card-max').textContent()).toContain('Monsters hit6');
      let tip = await low.page
        .locator(`#skills-window .skill-row[data-skill="${BLADE}"]`)
        .getAttribute('data-tip');
      expect(tip).toContain('Next level (2)');
      expect(tip).toContain('Damage (%): 120 → 130');
      expect(tip).toContain('Monsters hit: 1 → 2');
      card = await cardOf(low.page, SHOUT);
      expect(await card.locator('.card-current').textContent()).toContain('Buff amount (%)100');
      expect(await card.locator('.card-current').textContent()).toContain('Buff length30 s');
      expect(await card.locator('.card-max').textContent()).toContain('Buff length48 s');
      tip = await low.page
        .locator(`#skills-window .skill-row[data-skill="${SHOUT}"]`)
        .getAttribute('data-tip');
      expect(tip).toContain('Buff amount (%): 100 → 110');
      expect(tip).toContain('Buff length: 30 s → 32 s');

      // ---- The window at level 10 ----
      card = await cardOf(high.page, BLADE);
      expect(await card.locator('.card-current').textContent()).toContain('Current level 10');
      expect(await card.locator('.card-current').textContent()).toContain('Damage (%)210');
      expect(await card.locator('.card-current').textContent()).toContain('Monsters hit6');
      tip = await high.page
        .locator(`#skills-window .skill-row[data-skill="${BLADE}"]`)
        .getAttribute('data-tip');
      expect(tip).toContain('Highest level reached');
      card = await cardOf(high.page, SHOUT);
      expect(await card.locator('.card-current').textContent()).toContain('Buff amount (%)190');
      expect(await card.locator('.card-current').textContent()).toContain('Buff length48 s');

      // ---- On the server: level 1 against level 10 ----
      const lowBlade = await strike(low, BLADE);
      const highBlade = await strike(high, BLADE);
      expect(lowBlade).toEqual({ hit: 1, damage: [12] });
      expect(highBlade).toEqual({ hit: 6, damage: [21] });
      const lowShout = await shout(low);
      const highShout = await shout(high);
      expect(lowShout.str).toBe(10);
      expect(highShout.str).toBe(19);
      expect(lowShout.ms).toBeGreaterThan(28_000);
      expect(lowShout.ms).toBeLessThanOrEqual(30_000);
      expect(highShout.ms).toBeGreaterThan(46_000);
      expect(highShout.ms).toBeLessThanOrEqual(48_000);

      // ---- Raised in the window: level 2's numbers, at once ----
      const row = low.page.locator(`#skills-window .skill-row[data-skill="${BLADE}"]`);
      await row.locator('.skill-learn').click();
      await expect.poll(() => row.getAttribute('data-level'), SOON).toBe('2');
      card = await cardOf(low.page, BLADE);
      expect(await card.locator('.card-current').textContent()).toContain('Damage (%)130');
      expect(await card.locator('.card-current').textContent()).toContain('Monsters hit2');
      expect(await strike(low, BLADE)).toEqual({ hit: 2, damage: [13] });
      expect(errors).toEqual([]);
    },
  );
});

interface Player {
  page: Page;
  id: number;
  entity: EntityId;
}

/** Signs up in the game, makes a character and plays it. */
async function join(email: string, name: string): Promise<Player> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(gameApp.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await page.getByLabel('I accept the terms of service and the privacy policy').click();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await row.getByRole('button', { name: 'Play' }).click();
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  const id = await page.evaluate(
    () =>
      (
        globalThis as unknown as {
          mmorpgDebug: { game: { getState(): { world: { characterId: number } } } };
        }
      ).mmorpgDebug.game.getState().world.characterId,
  );
  let entity: EntityId | undefined;
  await expect
    .poll(() => {
      entity = probeCtx.connections.list().find((c) => c.session.characterId === id)?.view?.entity;
      return entity;
    }, SOON)
    .toBeDefined();
  return { page, id, entity: entity! };
}

/** Opens the skill window (K) and the card of a skill; the window is read afresh. */
async function cardOf(page: Page, skill: number): Promise<Locator> {
  const win = page.locator('#skills-window');
  if (await win.count()) {
    await win.locator('button[title="Close"]').click();
    await win.waitFor({ state: 'detached' });
  }
  await page.keyboard.press('KeyK');
  await win.waitFor(SOON);
  const row = win.locator(`.skill-row[data-skill="${skill}"]`);
  await row.waitFor(SOON);
  const card = page.locator(`#skill-card[data-skill="${skill}"]`);
  if (!(await card.count())) await row.locator('.skill-name').click();
  await card.waitFor(SOON);
  return card;
}

/**
 * Eight monsters in a tight ring just right of the player, nearer than anything else on the
 * map; one cast of the skill facing them: how many it hit and the damage each took.
 */
async function strike(who: Player, skill: number): Promise<{ hit: number; damage: number[] }> {
  const { world, combat } = apis;
  const at = world.position(who.entity)!;
  const space = world.spaceOf(who.entity)!;
  const pack = Array.from({ length: 8 }, (_, i) => {
    const angle = (i / 8) * Math.PI * 2;
    const e = world.spawn(space.id, {
      x: at.x + 20 + Math.cos(angle) * 6,
      y: at.y + Math.sin(angle) * 6,
    });
    combat.add(e, { kind: 'monster', maxHp: 100_000, radius: 12 });
    return e;
  });
  await new Promise((r) => setTimeout(r, 100));
  hits.length = 0;
  expect(await apis.skills.cast(who.id, skill, { facing: 0 })).toEqual({ ok: true });
  const mine = hits.filter((h) => h.source === who.entity);
  // Only the pack was hit: nothing else on the map took a monster's place.
  expect(mine.every((h) => pack.includes(h.target))).toBe(true);
  const lost = pack.map((m) => 100_000 - combat.health(m)!.hp).filter((d) => d > 0);
  for (const m of pack) {
    combat.remove(m);
    world.remove(m);
  }
  return { hit: lost.length, damage: [...new Set(lost)] };
}

/** One cast of Battle Shout: the strength it gave and the time its buff has left. */
async function shout(who: Player): Promise<{ str: number; ms: number }> {
  const { chars, statuses } = apis;
  const before = chars.stats.value(who.id, 'str');
  expect(await apis.skills.cast(who.id, SHOUT, { facing: 0 })).toEqual({ ok: true });
  let ms = 0;
  await expect
    .poll(() => {
      ms = statuses.list(who.entity).find((s) => s.key === BUFF)?.remainingMs ?? 0;
      return ms;
    }, SOON)
    .toBeGreaterThan(0);
  return { str: chars.stats.value(who.id, 'str') - before, ms };
}
