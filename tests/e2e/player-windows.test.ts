import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import { resourceDefs, statDefs, type CharactersApi } from '@mmorpg/module-characters';
import { jobs, type ClassesApi } from '@mmorpg/module-classes';
import { itemDefs } from '@mmorpg/module-items';
import { skillDefs, type SkillsApi } from '@mmorpg/module-skills';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * B6.12's done-when in the browser: the stats window spends AP (with the minimum a job asks
 * shown, and a reset where the game sets a price), the skills window has a tab for each job
 * of the lineage, learns skills with their prerequisites shown and puts a skill on the
 * skill bar (a drag on a computer, two taps on a phone), and an item's tooltip compares it
 * with the worn piece. The storage window has its own test (inventory).
 */

const root = resolve(import.meta.dirname, '../..');
const SOON = { timeout: 10_000 };
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];

let apis: { chars: CharactersApi; skills: SkillsApi; classes: ClassesApi };
const probe = defineModule({
  manifest: {
    id: 'windows-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { characters: '^0.1.0', skills: '^0.1.0', classes: '^0.1.0' },
  },
  start(c) {
    apis = {
      chars: c.modules.api<CharactersApi>('characters')!,
      skills: c.modules.api<SkillsApi>('skills')!,
      classes: c.modules.api<ClassesApi>('classes')!,
    };
  },
});

const SLASH = 9001;
const POWER = 9002;
const WARRIOR_CRY = 9003;
const OLD_SWORD = 9101;
const NEW_SWORD = 9102;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  // The skill window lists skills not learned yet only when the game says so (B5.4e).
  await ts.server.settings.set('skills', { showUnlearned: 'all' });
  const a = { author: 'test' };
  const c = ts.server.content;
  for (const s of [
    {
      key: 'str',
      label: 'Strength',
      kind: 'base',
      default_value: 5,
      ap_cost: 1,
      display_group: 'main',
    },
    {
      key: 'dex',
      label: 'Dexterity',
      kind: 'base',
      default_value: 5,
      ap_cost: 2,
      display_group: 'main',
    },
    { key: 'attack', label: 'Attack', kind: 'base', display_group: 'gear' },
    { key: 'max_hp', label: 'Max HP', kind: 'base', default_value: 100, display_group: 'combat' },
    { key: 'max_mp', kind: 'base', default_value: 50 },
  ]) {
    await c.saveDraft(statDefs, statDefs.schema.parse(s), a);
  }
  await c.saveDraft(
    resourceDefs,
    resourceDefs.schema.parse({ key: 'hp', label: 'HP', max_stat: 'max_hp', color: '#e5484d' }),
    a,
  );
  await c.saveDraft(jobs, jobs.schema.parse({ id: 0, name: 'Beginner', tier: 0 }), a);
  await c.saveDraft(
    jobs,
    jobs.schema.parse({
      id: 1,
      name: 'Warrior',
      tier: 1,
      parent: 0,
      advance_level: 10,
      advance_mode: 'quest',
      requirement: { condition: 'characters.level', params: { min: 10 } },
      stat_minimums: { str: 20 },
    }),
    a,
  );
  const skill = (row: Record<string, unknown>) =>
    c.saveDraft(skillDefs, skillDefs.schema.parse(row), a);
  await skill({
    id: SLASH,
    name: 'Slash',
    description: 'A wide cut.',
    job: 0,
    max_level: 3,
    levels: [{ damage_percent: 100, mp_cost: 3 }, { damage_percent: 120 }, { damage_percent: 140 }],
  });
  await skill({
    id: POWER,
    name: 'Power Strike',
    job: 0,
    max_level: 2,
    prerequisites: [{ skill: SLASH, level: 1 }],
    levels: [{ damage_percent: 200 }],
  });
  await skill({
    id: WARRIOR_CRY,
    name: 'War Cry',
    job: 1,
    max_level: 2,
    levels: [{ duration_ms: 5000 }],
  });
  const sword = (id: number, attack: number) =>
    c.saveDraft(
      itemDefs,
      itemDefs.schema.parse({
        id,
        name: `Sword ${id}`,
        kind: 'equipment',
        equip_type: 'weapon',
        stats: [
          { stat: 'attack', base: attack, variance: 0 },
          { stat: 'str', base: id === OLD_SWORD ? 3 : 0, variance: 0 },
        ],
        look: [{ layer: 'weapon_main', part: 'lpc.{body}.weapon_sword_longsword.longsword' }],
      }),
      a,
    );
  await sword(OLD_SWORD, 10);
  await sword(NEW_SWORD, 15);
  expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

/** Signs up, makes a character and plays it; on a touch screen every button is tapped. */
async function join(
  email: string,
  name: string,
  options: BrowserContextOptions = { viewport: { width: 1280, height: 720 } },
): Promise<{ page: Page; id: number }> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  const press = (l: Locator) => (options.hasTouch ? l.tap() : l.click());
  await page.goto(client.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await press(page.getByRole('button', { name: 'New here? Create an account' }));
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await press(page.getByLabel('I accept the terms of service and the privacy policy'));
  await press(page.getByRole('button', { name: 'Create account', exact: true }));
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await press(page.getByRole('button', { name: 'Create', exact: true }));
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await press(row.getByRole('button', { name: 'Play' }));
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  const id = await page.evaluate(
    () =>
      (
        globalThis as unknown as {
          mmorpgDebug: { game: { getState(): { world: { characterId: number } } } };
        }
      ).mmorpgDebug.game.getState().world.characterId,
  );
  return { page, id };
}

const inView = async (page: Page, selector: string) => {
  const box = await page.locator(selector).boundingBox();
  const size = page.viewportSize()!;
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(size.width + 0.5);
  expect(box!.y + box!.height).toBeLessThanOrEqual(size.height + 0.5);
};

/**
 * The character window reads cleanly: no raw text key (a dotted lower-case id), its title
 * not under the menu bar (the topmost thing at the title is the window), and every label
 * and value inside the window's box.
 */
async function expectCharacterWindowTidy(page: Page): Promise<void> {
  const r = (await page.evaluate(`(() => {
    const win = document.querySelector('#stats-window');
    const box = win.getBoundingClientRect();
    const texts = [win.textContent ?? ''];
    for (const el of win.querySelectorAll('[title], [data-tip], [aria-label]')) {
      for (const a of ['title', 'data-tip', 'aria-label']) texts.push(el.getAttribute(a) ?? '');
    }
    const title = win.querySelector('strong').getBoundingClientRect();
    const top = document.elementFromPoint(title.x + title.width / 2, title.y + title.height / 2);
    const bar = document.querySelector('#menu-bar')?.getBoundingClientRect();
    const outside = [
      ...win.querySelectorAll('.stat-row > *, #stats-name, #stats-level, #stats-gold, #stats-exp'),
    ]
      .filter((el) => {
        const b = el.getBoundingClientRect();
        return (
          b.left < box.left - 0.5 ||
          b.right > box.right + 0.5 ||
          b.top < box.top ||
          b.bottom > box.bottom + 0.5
        );
      })
      .map((el) => el.textContent);
    return {
      texts,
      titleFree: !!top && win.contains(top),
      belowBar: !bar || title.top >= bar.bottom,
      outside,
      rows: win.querySelectorAll('.stat-row').length,
    };
})()`)) as {
    texts: string[];
    titleFree: boolean;
    belowBar: boolean;
    outside: string[];
    rows: number;
  };
  expect(r.rows).toBeGreaterThan(0);
  for (const text of r.texts) expect(text).not.toMatch(/\b[a-z][a-z0-9_]*(\.[a-z0-9_]+)+\b/);
  expect(r.titleFree).toBe(true);
  expect(r.belowBar).toBe(true);
  expect(r.outside).toEqual([]);
}

describe('player windows in the browser (B6.12)', () => {
  it(
    'a computer spends AP with the minimum shown and resets, learns skills by job, drags one to the bar and compares gear',
    { timeout: 240_000 },
    async () => {
      const { page, id } = await join('ana@example.com', 'Ana');
      await apis.chars.progress.grantAp(id, 6);
      await page
        .locator('canvas')
        .first()
        .click({ position: { x: 640, y: 500 } });

      // The stats window: C opens it; the AP to spend and the stats show.
      await page.keyboard.press('KeyC');
      const stats = page.locator('#stats-window');
      await stats.waitFor(SOON);
      await expect.poll(() => stats.locator('#stats-ap').getAttribute('data-ap'), SOON).toBe('6');
      const str = stats.locator('.stat-row[data-stat="str"]');
      expect(await str.getAttribute('data-value')).toBe('5');
      // The Warrior needs 20 Strength: a calm info mark with the words in its tip, not red
      // (this character is not a Warrior).
      const needs = str.locator('.stat-needs');
      await needs.waitFor(SOON);
      expect(await needs.getAttribute('data-min')).toBe('20');
      expect(await needs.getAttribute('data-short')).toBe('false');
      expect(await needs.getAttribute('title')).toMatch(/^Warrior needs 20 \S/);
      expect(await needs.textContent()).toBe('i');
      await expectCharacterWindowTidy(page);
      // Dexterity costs 2 AP a point, and is not given a minimum.
      expect(await stats.locator('.stat-row[data-stat="dex"] .stat-needs').count()).toBe(0);

      await str.locator('.stat-add').click();
      await expect.poll(() => str.getAttribute('data-value'), SOON).toBe('6');
      await expect.poll(() => stats.locator('#stats-ap').getAttribute('data-ap'), SOON).toBe('5');
      await str.locator('.stat-add-many').click();
      await expect.poll(() => str.getAttribute('data-value'), SOON).toBe('11');
      await expect.poll(() => stats.locator('#stats-ap').getAttribute('data-ap'), SOON).toBe('0');
      // No AP left: the buttons wait, and the server was not asked.
      expect(await str.locator('.stat-add').isDisabled()).toBe(true);
      expect(apis.chars.stats.value(id, 'str')).toBe(11);

      // The game has no reset in the window until it sets a price.
      expect(await stats.locator('#stats-reset').count()).toBe(0);
      await ts.server.settings.set('characters', { windowResetGold: 40 });
      await page.keyboard.press('KeyC');
      await stats.waitFor({ state: 'detached' });
      await page.keyboard.press('KeyC');
      const reset = stats.locator('#stats-reset');
      await reset.waitFor(SOON);
      expect(await reset.textContent()).toContain('40');
      // Without the gold: asked twice, refused, and the note says why.
      await reset.click();
      await reset.click();
      await expect
        .poll(() => stats.locator('#stats-note').textContent(), SOON)
        .toContain('40 gold');
      expect(apis.chars.stats.value(id, 'str')).toBe(11);
      await apis.chars.gold.change(id, 100, 'test');
      await reset.click();
      await reset.click();
      await expect.poll(() => str.getAttribute('data-value'), SOON).toBe('5');
      await expect.poll(() => stats.locator('#stats-ap').getAttribute('data-ap'), SOON).toBe('6');
      expect(await apis.chars.gold.balance(id)).toBe(60);
      await page.keyboard.press('KeyC');

      // The skills window: a Warrior has a tab for the Beginner and one for the Warrior.
      await apis.classes.service.setJob(id, 1);
      await apis.skills.grant(id, 0, 2);
      await apis.skills.grant(id, 1, 1);
      await page.keyboard.press('KeyK');
      const skills = page.locator('#skills-window');
      await skills.waitFor(SOON);
      const tabs = skills.locator('.skills-tab');
      await expect.poll(() => tabs.count(), SOON).toBe(2);
      expect(await tabs.nth(0).textContent()).toBe('Beginner');
      expect(await tabs.nth(1).textContent()).toBe('Warrior');
      // Opens on the newest job; the points shown are that tab's.
      expect(await tabs.nth(1).getAttribute('aria-selected')).toBe('true');
      // The advancement gave one point to its tier, and the grant one more.
      expect(await skills.locator('#skills-points').getAttribute('data-points')).toBe('2');
      await tabs.nth(0).click();
      expect(await skills.locator('#skills-points').getAttribute('data-points')).toBe('2');

      const slash = skills.locator(`.skill-row[data-skill="${SLASH}"]`);
      const power = skills.locator(`.skill-row[data-skill="${POWER}"]`);
      // Power Strike needs Slash first: its button waits and the prerequisite is shown unmet.
      expect(await power.locator('.skill-learn').isDisabled()).toBe(true);
      expect(await power.locator('.skill-prereq').getAttribute('data-met')).toBe('false');
      expect(await power.locator('.skill-prereq').textContent()).toContain('Slash');
      // The tooltip says what the next level does.
      const tip = (await slash.getAttribute('data-tip'))!;
      expect(tip).toContain('A wide cut.');
      expect(tip).toContain('Next level (1)');
      expect(tip).toContain('Damage (%): - → 100');

      await slash.locator('.skill-learn').click();
      await expect.poll(() => slash.getAttribute('data-level'), SOON).toBe('1');
      expect(await skills.locator('#skills-points').getAttribute('data-points')).toBe('1');
      expect(await power.locator('.skill-prereq').getAttribute('data-met')).toBe('true');
      expect(await slash.getAttribute('data-tip')).toContain('Damage (%): 100 → 120');
      await power.locator('.skill-learn').click();
      await expect.poll(() => power.getAttribute('data-level'), SOON).toBe('1');
      // Out of points: the other levels wait and the server refuses nothing it was not sent.
      expect(await slash.locator('.skill-learn').isDisabled()).toBe(true);
      expect(await apis.skills.points(id)).toEqual({ 0: 0, 1: 2 });

      // Dragged onto the skill bar's second slot.
      const slot1 = page.locator('#skill-bar .hud-slot[data-slot="1"]');
      await slash.dragTo(slot1);
      await expect.poll(() => slot1.getAttribute('data-kind'), SOON).toBe('skill');
      expect(await slot1.getAttribute('data-ref')).toBe(String(SLASH));
      // A learned skill can be dragged; one not learned yet cannot.
      expect(await power.getAttribute('draggable')).toBe('true');
      await tabs.nth(1).click();
      const cry = skills.locator(`.skill-row[data-skill="${WARRIOR_CRY}"]`);
      expect(await cry.getAttribute('draggable')).toBe('false');
      expect(await cry.getAttribute('data-level')).toBe('0');
      await tabs.nth(0).click();
      // A computer's card has no bar button (B5.9k): the row is dragged onto its slot.
      await power.click();
      await skills.locator('#skill-card').waitFor(SOON);
      expect(await skills.locator('#skill-card .card-bar').count()).toBe(0);
      expect(await skills.locator('#skills-slots').count()).toBe(0);
      const slot3 = page.locator('#skill-bar .hud-slot[data-slot="3"]');
      await power.dragTo(slot3);
      await expect.poll(() => slot3.getAttribute('data-ref'), SOON).toBe(String(POWER));
      await page.keyboard.press('KeyK');

      // Item tooltips: the new sword against the worn one.
      await ts.server.executeCommand('inventory.give', {
        character: id,
        item: OLD_SWORD,
        quantity: 1,
      });
      await ts.server.executeCommand('inventory.give', {
        character: id,
        item: NEW_SWORD,
        quantity: 1,
      });
      await page.keyboard.press('KeyI');
      const bag = page.locator('#inventory-bag');
      await bag.locator('[role="tab"][data-tab="equipment"]').click();
      const oldSword = bag.locator(`[data-bag="equipment"][data-item="${OLD_SWORD}"]`);
      await oldSword.waitFor(SOON);
      await oldSword.dblclick();
      const newSword = bag.locator(`[data-bag="equipment"][data-item="${NEW_SWORD}"]`);
      await expect.poll(() => bag.locator(`[data-item="${OLD_SWORD}"]`).count(), SOON).toBe(0);
      // The worn sword has no one to compare with; the new one shows the change in each stat.
      await newSword.waitFor(SOON);
      await newSword.hover();
      const hover = page.locator('#item-tip');
      await hover.waitFor(SOON);
      const lines = await hover.locator('div').allTextContents();
      expect(lines).toContain('Sword 9102');
      expect(lines).toContain('Attack 15 (+5)');
      expect(lines).toContain('Strength 0 (-3)');
      expect(lines.some((l) => l.includes('Sword 9101'))).toBe(true);
      expect(await hover.locator('[data-tone="up"]').count()).toBe(1);
      expect(await hover.locator('[data-tone="down"]').count()).toBe(1);
      expect(await newSword.getAttribute('data-tip')).toContain('Attack 15 (+5)');
      expect(errors).toEqual([]);
      await page.context().close();
    },
  );

  it(
    'a phone spends AP and learns a skill with its buttons, and puts it on the ring with two taps',
    { timeout: 240_000 },
    async () => {
      const { page, id } = await join('bea@example.com', 'Bea', {
        viewport: { width: 844, height: 390 },
        isMobile: true,
        hasTouch: true,
      });
      await apis.chars.progress.grantAp(id, 3);
      await apis.skills.grant(id, 0, 1);

      await page.locator('#menu-button').tap();
      await page.locator('#menu-equipment').tap();
      await page.locator('#equipment-stats').tap();
      await page.locator('#inventory-equipment').waitFor({ state: 'detached' });
      const stats = page.locator('#stats-window');
      await stats.waitFor(SOON);
      await inView(page, '#stats-window');
      await expect.poll(() => stats.locator('#stats-ap').getAttribute('data-ap'), SOON).toBe('3');
      const str = stats.locator('.stat-row[data-stat="str"]');
      await str.locator('.stat-add').tap();
      await expect.poll(() => str.getAttribute('data-value'), SOON).toBe('6');
      await expect.poll(() => stats.locator('#stats-ap').getAttribute('data-ap'), SOON).toBe('2');
      await stats.getByRole('button', { name: 'Close' }).tap();
      await stats.waitFor({ state: 'detached' });

      await page.locator('#menu-button').tap();
      await page.locator('#menu-equipment').tap();
      await page.locator('#equipment-skills').tap();
      const skills = page.locator('#skills-window');
      await skills.waitFor(SOON);
      await inView(page, '#skills-window');
      // The Beginner has one tab.
      await expect.poll(() => skills.locator('.skills-tab').count(), SOON).toBe(1);
      const slash = skills.locator(`.skill-row[data-skill="${SLASH}"]`);
      await slash.locator('.skill-learn').tap();
      await expect.poll(() => slash.getAttribute('data-level'), SOON).toBe('1');
      // Tap the skill, then Put on the skill bar: the bar menu shows the three bars of five
      // (B5.9k), and a tap on bar 1's third button puts it there.
      await slash.locator('.skill-name').tap();
      expect(await skills.locator('#skills-slots').count()).toBe(0);
      await skills.locator('#skill-card .card-bar').tap();
      const menu = page.locator('#bar-menu');
      await menu.waitFor(SOON);
      await skills.waitFor({ state: 'detached' });
      expect(await menu.locator('.bar-menu-bar').count()).toBe(3);
      expect(await menu.locator('.bar-menu-button').count()).toBe(15);
      const button = menu.locator('.bar-menu-bar[data-bar="0"] .bar-menu-button').nth(2);
      expect(await button.getAttribute('data-slot')).toBe('2');
      await button.tap();
      await expect.poll(() => button.getAttribute('data-ref'), SOON).toBe(String(SLASH));
      await page.locator('#bar-menu-close').tap();
      await menu.waitFor({ state: 'detached' });
      await expect
        .poll(
          () => page.locator('#touch .touch-slot[data-index="2"]').getAttribute('data-ref'),
          SOON,
        )
        .toBe(String(SLASH));
      expect(errors).toEqual([]);
      await page.context().close();
    },
  );
});
