import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import { resourceDefs, statDefs, type CharactersApi } from '@mmorpg/module-characters';
import { jobs, type ClassesApi } from '@mmorpg/module-classes';
import { skillDefs, type SkillsApi } from '@mmorpg/module-skills';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * B5.4e in the browser, on a computer and on a phone: the skill window has a tab for each job
 * the character reached with only that job's skills, hides what is not learned (the game's
 * setting), shows a skill a trial lends only while it is lent, keeps its size with a list that
 * scrolls (wheel and finger), and opens a skill's card with the current and the highest level's
 * numbers, where a phone puts the skill on the bar.
 */

const root = resolve(import.meta.dirname, '../..');
const art = resolve(root, 'docs/art');
const SOON = { timeout: 10_000 };
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let apis: { chars: CharactersApi; skills: SkillsApi; classes: ClassesApi };
const probe = defineModule({
  manifest: {
    id: 'skill-window-e2e-probe',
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
const WARRIOR_CRY = 9003;
const TRIAL = 9004;
/** Twenty more Beginner skills, 9100 to 9119. */
const MANY = Array.from({ length: 20 }, (_, i) => 9100 + i);

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  const a = { author: 'test' };
  const c = ts.server.content;
  for (const s of [
    { key: 'str', label: 'Strength', kind: 'base', default_value: 5, display_group: 'main' },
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
  for (const id of MANY) {
    await skill({ id, name: `Drill number ${id}`, job: 0, max_level: 2, levels: [{ hits: 1 }] });
  }
  await skill({
    id: WARRIOR_CRY,
    name: 'War Cry',
    job: 1,
    max_level: 2,
    levels: [{ duration_ms: 5000 }],
  });
  await skill({
    id: TRIAL,
    name: 'Gate Dash Of The Long Named Trial',
    job: 1,
    book: true,
    lend_only: true,
    master_level: 0,
  });
  expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
  await mkdir(art, { recursive: true });
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

async function setting(value: 'hide' | 'raisable' | 'all') {
  await ts.server.settings.set('skills', { showUnlearned: value });
  await apis.skills.reloadSettings();
}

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

const PHONE: BrowserContextOptions = {
  viewport: { width: 844, height: 390 },
  isMobile: true,
  hasTouch: true,
};

/** The skill ids shown in the open tab, in order. */
const shown = (win: Locator) =>
  win
    .locator('.skill-row')
    .evaluateAll((rows) => rows.map((r) => Number(r.getAttribute('data-skill'))));
const box = async (l: Locator) => (await l.boundingBox())!;

/** Opens the window from the keyboard (a computer) or the menu (a phone). */
async function openWindow(page: Page, phone: boolean): Promise<Locator> {
  const win = page.locator('#skills-window');
  if (await win.count()) return win;
  if (phone) {
    await page.locator('#menu-button').tap();
    await page.locator('#menu-equipment').tap();
    await page.locator('#equipment-skills').tap();
  } else {
    await page.keyboard.press('KeyK');
  }
  await win.waitFor(SOON);
  return win;
}

async function closeWindow(page: Page, phone: boolean) {
  const win = page.locator('#skills-window');
  if (!(await win.count())) return;
  const close = win.getByRole('button', { name: 'Close' });
  await (phone ? close.tap() : close.click());
  await win.waitFor({ state: 'detached' });
}

describe('the skill window like MapleStory classic (B5.4e)', () => {
  it(
    'on a computer: tabs per job, unlearned hidden, a lent skill under its job, a fixed size with a scrolling list, a card with the numbers',
    { timeout: 240_000 },
    async () => {
      const { page, id } = await join('tabs@example.com', 'Tabby');
      await setting('hide');
      const win = await openWindow(page, false);
      // Hidden by default: nothing learned, so the Beginner's tab is empty.
      await expect.poll(() => win.locator('.skills-tab').count(), SOON).toBe(1);
      expect(await win.locator('.skill-row').count()).toBe(0);
      await closeWindow(page, false);
      await apis.skills.grant(id, 0, 3);
      await apis.skills.learn(id, SLASH);
      await openWindow(page, false);
      await expect.poll(() => shown(win), SOON).toEqual([SLASH]);

      // "Show all": the Beginner sees all of the Beginner's skills and none of the Warrior's.
      await setting('all');
      await closeWindow(page, false);
      await openWindow(page, false);
      await expect.poll(() => win.locator('.skill-row').count(), SOON).toBe(21);
      const rows = await shown(win);
      expect(rows).toContain(SLASH);
      expect(rows).not.toContain(WARRIOR_CRY);
      expect(rows).not.toContain(TRIAL);

      // Names whole and an icon box on each row.
      const first = win.locator(`.skill-row[data-skill="${MANY[0]}"] .skill-name`);
      expect(await first.textContent()).toBe(`Drill number ${MANY[0]}`);

      // The size stays: the same window with one row or with twenty, and the list scrolls.
      const full = await box(win);
      const list = win.locator('#skills-list');
      const metrics = () =>
        list.evaluate((el) => ({
          top: el.scrollTop,
          client: el.clientHeight,
          all: el.scrollHeight,
        }));
      const m = await metrics();
      expect(m.all).toBeGreaterThan(m.client * 3);
      expect(m.client).toBeLessThan(300);
      const lastRow = win.locator(`.skill-row[data-skill="${MANY.at(-1)}"]`);
      expect((await box(lastRow)).y).toBeGreaterThan(full.y + full.height - 20);
      const where = await box(list);
      await page.mouse.move(where.x + 100, where.y + 100);
      await page.mouse.wheel(0, 5000);
      await expect
        .poll(async () => (await metrics()).top, SOON)
        .toBeGreaterThan(m.all - m.client - 5);
      const after = await box(lastRow);
      expect(after.y + after.height).toBeLessThanOrEqual(where.y + where.height + 1);
      expect(await box(win)).toEqual(full);
      await page.screenshot({ path: resolve(art, 'b5.4e-skills-pc-list.png') });
      await list.evaluate((el) => (el.scrollTop = 0));

      // The card: a click opens it with the description and both levels' numbers.
      const slash = win.locator(`.skill-row[data-skill="${SLASH}"]`);
      await slash.locator('.skill-name').click();
      const card = page.locator('#skill-card');
      await card.waitFor(SOON);
      expect(await card.locator('.card-name').textContent()).toBe('Slash');
      expect(await card.locator('.card-about').textContent()).toBe('A wide cut.');
      expect(await card.locator('.card-current').textContent()).toContain('Current level 1');
      expect(await card.locator('.card-current').textContent()).toContain('Damage (%)100');
      expect(await card.locator('.card-max').textContent()).toContain('Max level 3');
      expect(await card.locator('.card-max').textContent()).toContain('Damage (%)140');
      await page.screenshot({ path: resolve(art, 'b5.4e-skills-pc-card.png') });
      // A skill not learned yet says so and shows no current numbers.
      await win.locator(`.skill-row[data-skill="${MANY[0]}"] .skill-name`).click();
      expect(await card.locator('.card-name').textContent()).toBe(`Drill number ${MANY[0]}`);
      expect(await card.locator('.card-current').textContent()).toBe('Not learned');
      expect(await card.locator('.card-bar').count()).toBe(0);
      // Pressing the row again hides the card; so does its X.
      await win.locator(`.skill-row[data-skill="${MANY[0]}"] .skill-name`).click();
      await card.waitFor({ state: 'detached' });
      await slash.locator('.skill-name').click();
      await card.locator('.card-close').click();
      await card.waitFor({ state: 'detached' });
      // A computer's card has no bar button (B5.9k): the row is dragged onto the skill bar.
      await slash.locator('.skill-name').click();
      await card.waitFor(SOON);
      expect(await card.locator('.card-bar').count()).toBe(0);
      await slash.locator('.skill-name').click();
      await card.waitFor({ state: 'detached' });
      const slot2 = page.locator('#skill-bar .hud-slot[data-slot="2"]');
      await slash.dragTo(slot2);
      await expect.poll(() => slot2.getAttribute('data-ref'), SOON).toBe(String(SLASH));
      await closeWindow(page, false);

      // The first job: a second tab with that job's skills only.
      await setting('hide');
      await apis.classes.service.setJob(id, 1);
      await apis.skills.grant(id, 1, 2);
      await apis.skills.learn(id, WARRIOR_CRY);
      await openWindow(page, false);
      const tabs = win.locator('.skills-tab');
      await expect.poll(() => tabs.count(), SOON).toBe(2);
      expect(await tabs.nth(1).textContent()).toBe('Warrior');
      await tabs.nth(1).click();
      await expect.poll(() => shown(win), SOON).toEqual([WARRIOR_CRY]);
      await tabs.nth(0).click();
      expect(await shown(win)).toEqual([SLASH]);

      // A skill a trial lends shows under its job's tab while lent, and is gone after.
      await closeWindow(page, false);
      await apis.skills.lend(id, [TRIAL]);
      await openWindow(page, false);
      await tabs.nth(1).click();
      await expect.poll(() => shown(win), SOON).toEqual([WARRIOR_CRY, TRIAL]);
      const trialName = win.locator(`.skill-row[data-skill="${TRIAL}"] .skill-name`);
      expect(await trialName.textContent()).toBe('Gate Dash Of The Long Named Trial');
      await closeWindow(page, false);
      await apis.skills.unlend(id);
      await openWindow(page, false);
      await tabs.nth(1).click();
      await expect.poll(() => shown(win), SOON).toEqual([WARRIOR_CRY]);
      expect(errors).toEqual([]);
      await page.context().close();
    },
  );

  it(
    'on a phone: the list scrolls with a finger, a tap opens the card, and the card puts the skill on the bar',
    { timeout: 240_000 },
    async () => {
      const { page, id } = await join('phone@example.com', 'Phoebe', PHONE);
      await setting('all');
      await apis.skills.grant(id, 0, 2);
      await apis.skills.learn(id, SLASH);
      const win = await openWindow(page, true);
      await expect.poll(() => win.locator('.skill-row').count(), SOON).toBe(21);
      const view = page.viewportSize()!;
      const frame = await box(win);
      expect(frame.y).toBeGreaterThanOrEqual(0);
      expect(frame.y + frame.height).toBeLessThanOrEqual(view.height + 0.5);
      // The tabs and points stay put; the list is a box of its own that a finger scrolls.
      const list = win.locator('#skills-list');
      const metrics = () =>
        list.evaluate((el) => ({
          top: el.scrollTop,
          client: el.clientHeight,
          all: el.scrollHeight,
        }));
      const m = await metrics();
      expect(m.all).toBeGreaterThan(m.client * 3);
      const tabsBefore = await box(win.locator('.skills-tab').first());
      const where = await box(list);
      const cdp = await page.context().newCDPSession(page);
      // A finger drags up the list, again and again, until the last row is reached.
      const x = Math.round(where.x + where.width / 2);
      const y = Math.round(where.y + where.height - 10);
      for (let swipe = 0; swipe < 12; swipe++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        for (let step = 1; step <= 8; step++) {
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [{ x, y: y - step * 12 }],
          });
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      }
      await expect
        .poll(async () => (await metrics()).top, SOON)
        .toBeGreaterThan(m.all - m.client - 5);
      expect(await box(win.locator('.skills-tab').first())).toEqual(tabsBefore);
      expect(await box(win)).toEqual(frame);
      await page.screenshot({ path: resolve(art, 'b5.4e-skills-phone-list.png') });
      await list.evaluate((el) => (el.scrollTop = 0));

      // A tap opens the card in place of the list, with the numbers and Put on the skill bar.
      const slash = win.locator(`.skill-row[data-skill="${SLASH}"]`);
      await slash.locator('.skill-name').tap();
      const card = page.locator('#skill-card');
      await card.waitFor(SOON);
      expect(await card.locator('.card-about').textContent()).toBe('A wide cut.');
      expect(await card.locator('.card-current').textContent()).toContain('Damage (%)100');
      expect(await card.locator('.card-max').textContent()).toContain('Damage (%)140');
      // One button puts it on the bar (B5.9k): no slot numbers on the card.
      expect(await card.locator('.skills-slot').count()).toBe(0);
      expect(await card.locator('.card-bar').count()).toBe(1);
      await page.screenshot({ path: resolve(art, 'b5.4e-skills-phone-card.png') });
      // It opens the bar menu in the window's place; bar 1's fourth button is slot 3.
      await card.locator('.card-bar').tap();
      const menu = page.locator('#bar-menu');
      await menu.waitFor(SOON);
      await win.waitFor({ state: 'detached' });
      const button = menu.locator('.bar-menu-bar[data-bar="0"] .bar-menu-button').nth(3);
      expect(await button.getAttribute('data-slot')).toBe('3');
      await button.tap();
      await expect
        .poll(
          () => page.locator('#touch .touch-slot[data-index="3"]').getAttribute('data-ref'),
          SOON,
        )
        .toBe(String(SLASH));
      // Closed, the skills window is back at its list.
      await page.locator('#bar-menu-close').tap();
      await menu.waitFor({ state: 'detached' });
      await win.waitFor(SOON);
      await slash.waitFor(SOON);
      expect(await card.count()).toBe(0);
      await closeWindow(page, true);
      expect(errors).toEqual([]);
      await page.context().close();
    },
  );
});
