import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';
import { openSection, keepSidePanel3d } from '../support/editor.js';

/**
 * The editor screens B5.10 added so a class and a hunting ground can be made without leaving
 * it, one by one with their edge cases (tests/e2e/m5.test.ts uses them all together): the
 * Spawner tool (a click, a drag, the map's edge, a refused count, Shift-click removes), a
 * monster's stats and drops (the drops are its loot table, made on save), a skill's job and
 * the statuses it puts on, and a job's own list of skills.
 */

const root = resolve(import.meta.dirname, '../..');
const EMAIL = 'builder@example.com';
/** The opening's small guardhouse map, with no monsters of its own. */
const MAP = 11;
const SNAIL = 101;
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  await signUp(ts, EMAIL);
  await ts.server.executeCommand('accounts.role', { email: EMAIL, role: 'publisher' });
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

async function open(): Promise<{ page: Page; errors: string[] }> {
  const page = await (
    await browser.newContext({ viewport: { width: 1500, height: 950 } })
  ).newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await keepSidePanel3d(page);
  await page.goto(app.url);
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.getByRole('button', { name: 'Log out' }).waitFor();
  return { page, errors };
}

// A draft row, read loosely: the checks name the fields they care about.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
const rows = async (type: string) =>
  (await ts.server.content.draftRows(type)).map((r) => r.row as Row);

describe('the class and hunting ground screens (B5.10)', () => {
  it(
    'the Spawner tool places, edits and removes spawners, keeping them inside the map',
    { timeout: 180_000 },
    async () => {
      const { page, errors } = await open();
      await page.getByRole('button', { name: 'Maps', exact: true }).click();
      await page.locator(`[data-map-row="${MAP}"]`).click();
      const canvas = page.getByTestId('map-canvas');
      await canvas.waitFor({ timeout: 30_000 });
      const box = (await canvas.boundingBox())!;
      const view = await page.evaluate(
        () =>
          (
            globalThis as unknown as {
              mapEditorDebug: { view: { x: number; y: number; zoom: number } };
            }
          ).mapEditorDebug.view,
      );
      const tile = (tx: number, ty: number) => ({
        x: box.x + (tx * 32 + 16 - view.x) * view.zoom,
        y: box.y + (ty * 32 + 16 - view.y) * view.zoom,
      });
      const here = async () => (await rows('mobs.spawner')).filter((r) => r.map === MAP);
      expect(await here()).toEqual([]);

      await page.getByLabel('Monster to spawn').selectOption(String(SNAIL));
      // A click at the map's corner: an area of 3 by 3 tiles round the tile, cut at the edge.
      const corner = tile(0, 0);
      await page.mouse.click(corner.x, corner.y);
      await expect.poll(async () => (await here()).length).toBe(1);
      expect((await here())[0]).toMatchObject({
        mob: SNAIL,
        x: 0,
        y: 0,
        width: 64,
        height: 64,
        count: 3,
        respawn_ms: 7000,
      });
      // A drag over the far corner's tiles.
      const a = tile(13, 9);
      const b = tile(15, 11);
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps: 6 });
      await page.mouse.up();
      await expect.poll(async () => (await here()).length).toBe(2);
      const far = (await here()).find((r) => r.x > 0)!;
      expect(far).toMatchObject({ x: 13 * 32, y: 9 * 32, width: 3 * 32, height: 3 * 32 });

      // Its own line: how many at a time and how fast. Zero at a time is refused (the field
      // goes back to the saved number); five and 2.5 seconds are saved.
      const count = page.getByLabel(`Spawner ${far.id} count`, { exact: true });
      await count.fill('0');
      await count.press('Tab');
      await page.waitForTimeout(500);
      expect((await here()).find((r) => r.id === far.id)!.count).toBe(3);
      expect(await count.inputValue()).toBe('3');
      // The answers to spawner saves come late, as on a slow line or a busy machine: the
      // server has the row, the editor not yet its answer. A second edit made meanwhile keeps
      // the first, and a removal right after them waits for both and is not refused for an
      // old revision.
      const late: Promise<void>[] = [];
      await page.route('**/content/mobs.spawner/*', async (route) => {
        if (route.request().method() !== 'PUT') return route.continue();
        const answer = await route.fetch();
        const held = new Promise<void>((done) => setTimeout(done, 1500)).then(() =>
          route.fulfill({ response: answer }),
        );
        late.push(held);
        await held;
      });
      await count.fill('5');
      await count.press('Tab');
      const seconds = page.getByLabel(`Spawner ${far.id} respawn seconds`, { exact: true });
      await seconds.fill('2.5');
      await seconds.press('Tab');
      await expect
        .poll(async () => (await here()).find((r) => r.id === far.id), { timeout: 15_000 })
        .toMatchObject({ count: 5, respawn_ms: 2500 });

      // Shift-click inside an area removes that spawner and no other, at once after the edits.
      expect(late.length).toBeGreaterThan(0);
      await page.keyboard.down('Shift');
      const inside = tile(14, 10);
      await page.mouse.click(inside.x, inside.y);
      await page.keyboard.up('Shift');
      await expect.poll(async () => (await here()).length, { timeout: 15_000 }).toBe(1);
      await Promise.all(late);
      await page.unroute('**/content/mobs.spawner/*');
      expect(await page.locator('.map-message.error').count()).toBe(0);
      expect((await here())[0]!.id).not.toBe(far.id);
      // The remove button of the list line does the same.
      await expect.poll(() => page.locator('li[data-spawner]').count()).toBe(1);
      await page
        .getByRole('list', { name: 'Spawners' })
        .locator('li[data-spawner]')
        .getByRole('button', { name: 'Remove' })
        .click();
      await expect.poll(async () => (await here()).length).toBe(0);
      expect(errors).toEqual([]);
      await page.context().close();
    },
  );

  it(
    'a monster’s stats and drops are edited on its own screen and kept in its loot table',
    { timeout: 180_000 },
    async () => {
      const { page, errors } = await open();
      await openSection(page, 'Monsters');
      const list = page.getByRole('region', { name: 'Monsters' });
      await list.getByRole('button', { name: 'New monster' }).click();
      const creator = page.getByRole('region', { name: 'Monster creator' });
      await creator.getByLabel('Monster name', { exact: true }).fill('Test Gnat');
      // Two drops and a stat; the first drop is taken away again before saving.
      await creator.getByLabel('Add a drop').selectOption('5001');
      await creator.getByLabel('Add a drop').selectOption('5002');
      await creator.getByLabel('Drop 1 chance %').fill('250');
      // A chance is held to 100.
      expect(await creator.getByLabel('Drop 1 chance %').inputValue()).toBe('100');
      await creator.locator('[data-drop="0"]').getByRole('button', { name: 'Remove' }).click();
      await creator.getByLabel('Drop 1 chance %').fill('35');
      await creator.getByLabel('Drop 1 most').fill('3');
      expect(await creator.getByLabel('Drop 1 least').inputValue()).toBe('1');
      await creator.getByLabel('Add a monster stat').selectOption('defense');
      await creator.getByLabel('Add a monster stat').selectOption('accuracy');
      await creator.getByRole('group', { name: 'Monster stat 1' }).getByRole('button').click();
      await creator.getByRole('button', { name: 'Create monster' }).click();
      const saved = page.getByRole('region', { name: /^Monster \d+$/ });
      await saved.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      const id = Number((await saved.getAttribute('aria-label'))!.replace('Monster ', ''));
      const mob = (await rows('mobs.mob')).find((r) => r.id === id)!;
      expect(mob).toMatchObject({
        loot_table: `mob_${id}`,
        stats: [{ stat: 'accuracy', value: 0 }],
      });
      const table = (await rows('loot.table')).find((r) => r.key === `mob_${id}`)!;
      expect(table.entries).toMatchObject([{ item: 5002, chance: 35, min: 1, max: 3 }]);

      // Opened again: the drops are read back; one more drop and gold change the same table.
      await saved.getByRole('button', { name: 'Close' }).click();
      await list.getByLabel('Find a monster').fill('Test Gnat');
      await list.locator(`tr[data-mob="${id}"]`).click();
      const again = page.getByRole('region', { name: `Monster ${id}` });
      await expect.poll(() => again.getByLabel('Drop 1 chance %').inputValue()).toBe('35');
      await again.getByLabel('Add a drop').selectOption('5003');
      await again.getByLabel('Gold chance %').fill('60');
      await again.getByLabel('Gold most').fill('9');
      await again.getByRole('button', { name: 'Save monster' }).click();
      await again.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      const grown = (await rows('loot.table')).find((r) => r.key === `mob_${id}`)!;
      expect(grown).toMatchObject({ gold_chance: 60, gold_max: 9 });
      expect(grown.entries.map((e: { item: number }) => e.item)).toEqual([5002, 5003]);

      // "Nothing" takes the table off the monster and keeps the table, for others to use.
      await again.getByLabel('Monster loot table').selectOption('');
      await again.getByRole('button', { name: 'Save monster' }).click();
      await again.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      expect((await rows('mobs.mob')).find((r) => r.id === id)!.loot_table).toBe('');
      expect((await rows('loot.table')).some((r) => r.key === `mob_${id}`)).toBe(true);

      // A monster that shares another's table says so.
      await again.getByLabel('Monster loot table').selectOption(`mob_${id}`);
      await again.getByRole('button', { name: 'Save monster' }).click();
      await again.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      await list.getByRole('button', { name: 'New monster' }).click();
      const second = page.getByRole('region', { name: 'Monster creator' });
      await second.getByLabel('Monster loot table').selectOption(`mob_${id}`);
      await expect.poll(() => second.getByText('other monster(s) use this table').count()).toBe(1);
      expect(errors).toEqual([]);
      await page.context().close();
    },
  );

  it(
    'a skill picks its job and its statuses; a status taken off before saving is never made',
    { timeout: 180_000 },
    async () => {
      const { page, errors } = await open();
      await openSection(page, 'Skills');
      const list = page.getByRole('region', { name: 'Skills' });
      await list.getByRole('button', { name: 'New skill' }).click();
      const creator = page.getByRole('region', { name: 'Skill creator' });
      const id = Number(/#(\d+)/.exec(await creator.locator('header .muted').innerText())![1]);
      await creator.getByLabel('Skill name', { exact: true }).fill('Test Ward');
      await creator.getByLabel('Skill job', { exact: true }).selectOption('1');
      await creator.getByRole('button', { name: 'Add a buff' }).click();
      const key = `skill_${id}_buff`;
      // A buff is on the caster; its stat can be added to and taken away again.
      expect(await creator.getByLabel('Skill target', { exact: true }).inputValue()).toBe('self');
      await creator.getByLabel(`${key} stat 1 name`, { exact: true }).selectOption('vigor');
      await creator.getByRole('button', { name: `Add a stat to ${key}` }).click();
      await creator.getByRole('button', { name: 'Remove stat' }).last().click();
      await creator
        .locator('[data-preview^="modifiers"]')
        .filter({ hasText: `${key}: +10 vigor for 30 s` })
        .waitFor();
      // Taken off before saving: the skill has no effect and no status is made.
      await creator.getByRole('button', { name: `Take ${key} off this skill` }).click();
      await creator.getByText('This skill puts no status on anyone.').waitFor();
      await creator.getByRole('button', { name: 'Create skill' }).click();
      const saved = page.getByRole('region', { name: /^Skill \d+$/ });
      await saved.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      const row = (await rows('skills.skill')).find((r) => r.id === id)!;
      expect(row).toMatchObject({ job: 1, effects: [] });
      expect((await rows('status-effects.status')).some((r) => r.key === key)).toBe(false);

      // Added again and saved: the status is made with a name from the skill's.
      await saved.getByRole('button', { name: 'Add a damage over time' }).click();
      const dot = `skill_${id}_dot`;
      await saved.getByLabel(`${dot} damage per tick`, { exact: true }).fill('4');
      await saved.getByRole('button', { name: 'Save skill' }).click();
      await saved.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      const made = (await rows('status-effects.status')).find((r) => r.key === dot)!;
      expect(made).toMatchObject({ category: 'damage_over_time', tick_damage: 4 });
      expect(made.name).toBe(`status-effects.status.${dot}.name`);
      // The damage line: an enemy skill's percent shows 100 until it is set.
      expect(await saved.getByLabel('Skill damage percent', { exact: true }).inputValue()).toBe(
        '100',
      );
      expect(errors).toEqual([]);
      await page.context().close();
    },
  );

  it('a job lists its skills, takes one out and adds it back', { timeout: 180_000 }, async () => {
    const { page, errors } = await open();
    await openSection(page, 'Classes');
    await page.getByRole('button', { name: 'Job 1', exact: true }).click();
    const mine = page.getByRole('region', { name: 'Skills of this job' });
    const lines = mine.locator('li[data-skill]');
    await expect.poll(() => lines.count()).toBeGreaterThan(2);
    const had = (await rows('skills.skill')).filter((r) => r.job === 1).length;
    expect(await lines.count()).toBe(had);
    const first = Number(await lines.first().getAttribute('data-skill'));
    await lines.first().getByRole('button', { name: 'Take out of this job' }).click();
    await expect.poll(() => lines.count()).toBe(had - 1);
    expect((await rows('skills.skill')).find((r) => r.id === first)!.job).toBe(0);
    await mine.getByLabel('Add a skill to this job').selectOption(String(first));
    await expect.poll(() => lines.count()).toBe(had);
    expect((await rows('skills.skill')).find((r) => r.id === first)!.job).toBe(1);
    expect(errors).toEqual([]);
    await page.context().close();
  });
});
