import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { itemDefs } from '@mmorpg/module-items';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, signUpWithTwoStep, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

/**
 * The editor's Items tab (owner, 7 November): the equipment, use and etc lists with icons,
 * stats and info; an item opened and its stat changed; and the item creator making a use
 * item with a name, a description and an icon picked from a cell of the game's item sheet.
 */

const root = resolve(import.meta.dirname, '../..');
const EMAIL = 'items-admin@example.com';
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
let code: () => string;
let adminCookie: string;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  ({ code, cookie: adminCookie } = await signUpWithTwoStep(ts, EMAIL));
  await ts.server.executeCommand('accounts.role', { email: EMAIL, role: 'admin' });
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

async function logIn(page: Page) {
  await page.goto(app.url);
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByLabel('Authenticator code').fill(code());
  await page.getByRole('button', { name: 'Log in' }).click();
  // In at every screen size (on a phone, Log out is under the menu bar's More).
  await page.getByRole('navigation', { name: 'Sections' }).waitFor();
}

/** The opening's creation choices, as opening-trials.test.ts makes its characters. */
const OPENING_LOOK = {
  body: 'male',
  head: 'human',
  skin: 'skin-light',
  hair: 'hair-plain',
  hair_colour: 'hair-chestnut',
  shirt: 'shirt-blue',
  legs: 'pants',
  feet: 'shoes',
};

const itemRow = async (page: Page, id: number) =>
  (
    (await (
      await page.request.get(new URL(`/api/editor/content/items.item/${id}`, app.url).href)
    ).json()) as {
      row: Record<string, unknown> & { stats: { stat: string; base: number }[] };
    }
  ).row;

describe('the Items tab', () => {
  it(
    'lists items with icons and stats, edits one, and makes a new use item',
    { timeout: 180_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await logIn(page);
      await openSection(page, 'Items');

      // Equipment: rows with an icon, a name and their stats.
      const list = page.getByRole('region', { name: 'Items' });
      const rows = list.locator('table.items-table tbody tr');
      await rows.first().waitFor();
      expect(await rows.count()).toBeGreaterThan(3);
      expect(await rows.first().locator('.item-icon').count()).toBe(1);
      expect(await rows.filter({ hasText: /[a-z_]+ \d+/ }).count()).toBeGreaterThan(0);

      // Opened, a stat raised and saved: the draft has it.
      const first = rows.filter({ hasText: /[a-z_]+ \d+/ }).first();
      const id = Number(await first.getAttribute('data-item'));
      await first.click();
      const editor = page.getByRole('region', { name: `Item ${id}` });
      const amount = editor.getByLabel('Stat 1 amount', { exact: true });
      const before = Number(await amount.inputValue());
      await amount.fill(String(before + 5));
      await editor.getByRole('button', { name: 'Save item' }).click();
      await editor.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      expect((await itemRow(page, id)).stats[0]!.base).toBe(before + 5);

      // Use: the creator makes a tonic with a name, a description and a sheet cell for its icon.
      await list
        .getByRole('navigation', { name: 'Item groups' })
        .getByRole('button', { name: /^Use/ })
        .click();
      await list.getByRole('button', { name: 'New item' }).click();
      const creator = page.getByRole('region', { name: 'Item creator' });
      await creator.getByLabel('Item name', { exact: true }).fill('Berry Tonic');
      await creator.getByLabel('Item description', { exact: true }).fill('Restores a little HP.');
      expect(await creator.getByLabel('Item kind', { exact: true }).inputValue()).toBe(
        'consumable',
      );
      await creator
        .getByLabel('Game item sheet')
        .click({ position: { x: 2 * 32 + 6, y: 3 * 32 + 6 } });
      await creator.getByLabel('Item price', { exact: true }).fill('12');
      await creator.getByRole('button', { name: 'Create item' }).click();
      const made = page.getByRole('region', { name: /^Item \d+$/ });
      await made.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      const newRow = list.locator('tbody tr', { hasText: 'Berry Tonic' });
      await newRow.waitFor();
      const newId = Number(await newRow.getAttribute('data-item'));
      const saved = await itemRow(page, newId);
      expect(saved).toMatchObject({
        kind: 'consumable',
        value: 12,
        icon: 'assets/lpc-items/items.png#64,96,32',
        name: `items.item.${newId}.name`,
        description: `items.item.${newId}.description`,
      });
      expect(await newRow.locator('.item-icon').count()).toBe(1);
      expect(errors).toEqual([]);
      await page.close();
    },
  );

  it(
    'finds art for an item by name among the whole LPC set, previews it and wears it',
    { timeout: 180_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await logIn(page);
      await openSection(page, 'Items');
      const list = page.getByRole('region', { name: 'Items' });
      const rows = list.locator('table.items-table tbody tr');
      await rows.first().waitFor();
      // An equipment item: it has a look when worn.
      const first = rows.filter({ hasText: /[a-z_]+ \d+/ }).first();
      const id = Number(await first.getAttribute('data-item'));
      await first.click();
      const editor = page.getByRole('region', { name: `Item ${id}` });
      await editor.getByRole('button', { name: 'Find art to add' }).click();
      const finder = editor.getByRole('region', { name: 'Find art for the look' });
      // By kind and name, among thousands of parts.
      await finder.getByLabel('Part kind', { exact: true }).selectOption('backpack');
      await finder.getByLabel('Search parts', { exact: true }).fill('backpack');
      const results = finder.getByRole('list', { name: 'Part results' });
      await results.getByRole('button').first().waitFor({ timeout: 30_000 });
      const chosen = (await results.getByRole('button').first().locator('code').textContent())!;
      expect(chosen).toMatch(/^lpc\.male\..*backpack/);
      // An item's look names its art for whoever wears it.
      const neutral = chosen.replace(/^lpc\.male\./, 'lpc.{body}.');
      await results.getByRole('button').first().click();
      // The part on a bare character, facing four ways.
      for (const d of ['down', 'left', 'up', 'right']) {
        await expect
          .poll(() => finder.getByLabel(`Preview ${d}`).getAttribute('data-drawn'), {
            timeout: 30_000,
          })
          .toContain(`${chosen}|`);
      }
      await finder.getByRole('button', { name: 'Use this part' }).click();
      // It is now in the item's look, on its own layer.
      const layers = editor.getByLabel(/^Look \d+ layer$/);
      const parts = editor.getByLabel(/^Look \d+ part$/);
      expect(
        await parts.evaluateAll((els) => els.map((e) => (e as unknown as { value: string }).value)),
      ).toContain(neutral);
      expect(
        await layers.evaluateAll((els) =>
          els.map((e) => (e as unknown as { value: string }).value),
        ),
      ).toContain('backpack');
      await editor.getByRole('button', { name: 'Save item' }).click();
      await editor.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      expect((await itemRow(page, id)).look).toEqual(
        expect.arrayContaining([expect.objectContaining({ layer: 'backpack', part: neutral })]),
      );
      expect(errors).toEqual([]);
      await page.close();
    },
  );

  it(
    'says when copies players hold keep their stats, after a save and at publish (E22a)',
    { timeout: 180_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await logIn(page);
      // Two published equipment items with stats, not changed by the tests before.
      const listed = (await (
        await page.request.get(new URL('/api/editor/content/items.item', app.url).href)
      ).json()) as {
        rows: { row: { id: number; kind: string; stats: unknown[] }; status: string }[];
      };
      // Not in a starting kit: a new character gets those as it is made.
      const kits = (await (
        await page.request.get(new URL('/api/editor/content/characters.starting-kit', app.url).href)
      ).json()) as { rows: { row: { items: { item: string }[] } }[] };
      const kitItems = new Set(kits.rows.flatMap((k) => k.row.items.map((i) => Number(i.item))));
      const candidates = listed.rows
        .filter((r) => r.status === 'same' && r.row.kind === 'equipment' && r.row.stats.length > 0)
        .map((r) => r.row.id)
        .filter((id) => !kitItems.has(id));
      // A player holding 2 of the first and 1 of the second.
      const cookie = await signUp(ts, 'holder@example.com');
      const res = await fetch(ts.server.url('/api/characters'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        // The opening's creation choices, as opening-trials.test.ts makes its characters.
        body: JSON.stringify({
          name: 'Holder',
          appearance: OPENING_LOOK,
        }),
      });
      const made = (await res.json()) as { character: { id: number } };
      expect(res.status, JSON.stringify(made)).toBe(201);
      const { character } = made;
      const [first, second] = candidates;
      expect(first).toBeDefined();
      expect(second).toBeDefined();
      await ts.server.executeCommand('inventory.give', {
        character: character.id,
        item: first,
        quantity: 2,
      });
      await ts.server.executeCommand('inventory.give', {
        character: character.id,
        item: second,
        quantity: 1,
      });

      await openSection(page, 'Items');
      const list = page.getByRole('region', { name: 'Items' });
      await list.locator(`tbody tr[data-item="${first}"]`).click();
      const editor = page.getByRole('region', { name: `Item ${first}` });
      const note = editor.getByRole('note', { name: 'Copies keep their stats' });
      await expect.poll(() => note.textContent()).toContain('Players hold 2 copies now.');
      const noteBox = (await note.boundingBox())!;
      const editorBox = (await editor.boundingBox())!;
      expect(noteBox.x).toBeGreaterThanOrEqual(editorBox.x);
      expect(noteBox.x + noteBox.width).toBeLessThanOrEqual(editorBox.x + editorBox.width + 0.5);
      // Its stat raised and saved: the copies held keep the old stats, and it says so.
      const amount = editor.getByLabel('Stat 1 amount', { exact: true });
      await amount.fill(String(Number(await amount.inputValue()) + 5));
      await editor.getByRole('button', { name: 'Save item' }).click();
      const status = editor.getByRole('status');
      await expect
        .poll(() => status.textContent())
        .toContain('Players hold 2 copies of this item, which keep their stats');

      // The second: only its price changed, which every copy reads: nothing about copies.
      await list.locator(`tbody tr[data-item="${second}"]`).click();
      const other = page.getByRole('region', { name: `Item ${second}` });
      const price = other.getByLabel('Item price', { exact: true });
      await price.fill(String(Number((await price.inputValue()) || 0) + 7));
      // The count the save asks for this item, registered just before Save (the one asked
      // when the item opened is answered already: its note shows the count).
      await expect
        .poll(() => other.getByRole('note', { name: 'Copies keep their stats' }).textContent())
        .toContain('Players hold 1 copy now.');
      const counted = page.waitForResponse((r) =>
        r.url().includes(`/api/inventory/copies?items=${second}`),
      );
      await other.getByRole('button', { name: 'Save item' }).click();
      await (await counted).finished();
      // It stays the bare sentence once the count is in.
      for (let i = 0; i < 10; i++) {
        expect(await other.getByRole('status').textContent()).toBe(
          'Saved. Publish to put it in the game.',
        );
        await page.waitForTimeout(100);
      }

      // At publish, in the top bar and in the Publish section: the first item's line only.
      await page.getByRole('button', { name: 'Publish to live game' }).click();
      const dialog = page.getByRole('dialog', { name: 'Publish to live game' });
      const held = dialog.getByRole('list', { name: 'Copies players hold' });
      await held.waitFor();
      expect(await held.textContent()).toContain(`(#${first}): 2 copies keep their stats.`);
      // The item's own name, as the Items list shows it.
      const shownName = (
        await list.locator(`tbody tr[data-item="${first}"] td:nth-child(2) b`).textContent()
      )?.trim();
      expect(shownName).toBeTruthy();
      expect(await held.textContent()).toContain(`${shownName} (#${first})`);
      expect(await held.textContent()).not.toContain(`Item ${first} (#${first})`);
      expect(await held.textContent()).not.toContain(`(#${second})`);
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await openSection(page, 'Publish');
      const inPanel = page.getByRole('list', { name: 'Copies players hold' });
      await inPanel.waitFor();
      expect(await inPanel.textContent()).toContain(`(#${first}): 2 copies keep their stats.`);
      expect(await inPanel.textContent()).not.toContain(`(#${second})`);
      expect(errors).toEqual([]);
      await page.close();
    },
  );

  it(
    'keeps Confirm and Cancel on a phone with many copies lines in the publish dialog (E22a)',
    { timeout: 180_000 },
    async () => {
      // Seven more items held and changed (what binding means turned the other way, which held
      // copies keep): the dialog shows five lines and counts the rest.
      const listed = (await (
        await fetch(ts.server.url('/api/editor/content/items.item'), {
          headers: { cookie: adminCookie },
        })
      ).json()) as {
        rows: { row: { id: number; kind: string; stats: unknown[] }; status: string }[];
      };
      const kits = (await (
        await fetch(ts.server.url('/api/editor/content/characters.starting-kit'), {
          headers: { cookie: adminCookie },
        })
      ).json()) as { rows: { row: { items: { item: string }[] } }[] };
      const kitItems = new Set(kits.rows.flatMap((k) => k.row.items.map((i) => Number(i.item))));
      const seven = listed.rows
        .filter((r) => r.status === 'same')
        .map((r) => r.row.id)
        .filter((id) => !kitItems.has(id))
        .slice(0, 7);
      expect(seven).toHaveLength(7);
      const cookie = await signUp(ts, 'holder2@example.com');
      const res = await fetch(ts.server.url('/api/characters'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ name: 'Holdtwo', appearance: OPENING_LOOK }),
      });
      const { character } = (await res.json()) as { character: { id: number } };
      for (const id of seven) {
        await ts.server.executeCommand('inventory.give', { character: character.id, item: id });
        const live = ts.server.content.snapshot().get(itemDefs, id)!;
        await ts.server.content.saveDraft(
          itemDefs,
          { ...live, bind_to: live.bind_to === 'account' ? 'character' : 'account' },
          { author: 'test' },
        );
      }
      const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await logIn(page);
      await page.getByRole('button', { name: 'Publish to live game' }).click();
      const dialog = page.getByRole('dialog', { name: 'Publish to live game' });
      await dialog.getByRole('list', { name: 'Copies players hold' }).waitFor();
      expect(
        await dialog.getByRole('list', { name: 'Copies players hold' }).locator('li').count(),
      ).toBe(5);
      expect(await dialog.textContent()).toMatch(/and \d+ more \(see the Publish section\)/);
      for (const name of ['Confirm publish', 'Cancel']) {
        const b = (await dialog.getByRole('button', { name }).boundingBox())!;
        expect(b.x, name).toBeGreaterThanOrEqual(0);
        expect(b.y, name).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width, name).toBeLessThanOrEqual(320);
        expect(b.y + b.height, name).toBeLessThanOrEqual(568);
      }
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      expect(errors).toEqual([]);
      await page.close();
    },
  );

  it(
    'lists what would break the game and opens each in Content',
    { timeout: 120_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await logIn(page);
      await page
        .getByRole('navigation', { name: 'Sections' })
        .getByRole('button', { name: 'Warnings', exact: true })
        .click();
      const panel = page.getByRole('region', { name: 'Warnings' });
      // The design checks find the etc items with no icon of their own.
      const noIcon = panel.locator('li.check', { hasText: 'has no icon' }).first();
      await noIcon.waitFor({ timeout: 30_000 });
      expect(Number(await panel.locator('[data-count="check"]').textContent())).toBeGreaterThan(0);
      // Filtered to errors only, the design checks go.
      await panel.getByLabel('Design checks').uncheck();
      expect(await panel.locator('li.check').count()).toBe(0);
      await panel.getByLabel('Design checks').check();
      // Open takes it to Content with the row's form.
      const what = (await noIcon.locator('.warn-what .muted').textContent())!.replace(/\D/g, '');
      await noIcon.getByRole('button', { name: 'Open' }).click();
      await page.getByRole('region', { name: 'Rows' }).waitFor();
      await page.locator(`#field-id`).waitFor();
      expect(await page.locator('#field-id').inputValue()).toBe(what);
      expect(errors).toEqual([]);
      await page.close();
    },
  );

  it(
    'lists monsters with art, edits one, makes a new one and opens its drops',
    { timeout: 120_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await logIn(page);
      await openSection(page, 'Monsters');
      const list = page.getByRole('region', { name: 'Monsters' });
      const rows = list.locator('table.items-table tbody tr');
      await rows.first().waitFor();
      expect(await rows.count()).toBeGreaterThan(5);
      // A sheet monster's picture is drawn from its sheet.
      await list.locator('tbody .item-icon:not(.empty)').first().waitFor();

      // Speed changed and saved.
      const first = rows.first();
      const id = Number(await first.getAttribute('data-mob'));
      await first.click();
      const editor = page.getByRole('region', { name: `Monster ${id}` });
      await editor.getByLabel('Monster speed', { exact: true }).fill('123');
      await editor.getByRole('button', { name: 'Save monster' }).click();
      await editor.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      const row = async (key: number) =>
        (
          (await (
            await page.request.get(new URL(`/api/editor/content/mobs.mob/${key}`, app.url).href)
          ).json()) as { row: Record<string, unknown> }
        ).row;
      expect((await row(id)).speed).toBe(123);
      await editor.getByRole('button', { name: 'Close' }).click();

      // The creator: a name, a sheet picked from the pictures, stats.
      await list.getByRole('button', { name: 'New monster' }).click();
      const creator = page.getByRole('region', { name: 'Monster creator' });
      await creator.getByLabel('Monster name', { exact: true }).fill('Mire Slime');
      await creator.getByRole('option', { name: 'slime', exact: true }).click();
      await creator.getByLabel('Monster level', { exact: true }).fill('7');
      await creator.getByLabel('Monster hp', { exact: true }).fill('240');
      await creator.getByRole('button', { name: 'Create monster' }).click();
      const made = list.locator('tbody tr', { hasText: 'Mire Slime' });
      await made.waitFor();
      const newId = Number(await made.getAttribute('data-mob'));
      expect(await row(newId)).toMatchObject({
        sprite: 'sheet:slime',
        level: 7,
        hp: 240,
        name: `mobs.mob.${newId}.name`,
      });

      // A monster that drops something opens its loot table in Content.
      const dropper = rows
        .filter({ hasNot: page.locator('td.muted', { hasText: /^nothing$/ }) })
        .first();
      await dropper.click();
      const open = page.getByRole('region', { name: /^Monster \d+$/ });
      const table = await open.getByLabel('Monster loot table', { exact: true }).inputValue();
      await open.getByRole('button', { name: 'Edit the drops' }).click();
      await page.getByRole('region', { name: 'Rows' }).waitFor();
      await page.locator('#field-key').waitFor();
      expect(await page.locator('#field-key').inputValue()).toBe(table);
      expect(errors).toEqual([]);
      await page.close();
    },
  );

  it("edits an NPC and a shop's wares", { timeout: 120_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await logIn(page);
    const api = async (path: string) =>
      (await (await page.request.get(new URL(`/api/editor${path}`, app.url).href)).json()) as {
        row: Record<string, unknown>;
        rows: { row: Record<string, unknown> }[];
      };

    // NPCs: listed with pictures and roles; the greeting changed and saved.
    await openSection(page, 'NPCs');
    const npcs = page.getByRole('region', { name: 'NPCs' });
    const first = npcs.locator('tbody tr').first();
    await first.waitFor();
    const npc = Number(await first.getAttribute('data-npc'));
    await first.click();
    const editor = page.getByRole('region', { name: `NPC ${npc}` });
    await editor.getByLabel('NPC greeting', { exact: true }).fill('Fair winds, traveller.');
    await editor.getByRole('button', { name: 'Save NPC' }).click();
    await editor.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
    // The greeting keeps its string key; its text is what changed (reopened, it shows).
    const key = String((await api(`/content/npcs.npc/${npc}`)).row.greeting);
    expect(key).not.toBe('');
    await editor.getByRole('button', { name: 'Close' }).click();
    await first.click();
    expect(
      await page
        .getByRole('region', { name: `NPC ${npc}` })
        .getByLabel('NPC greeting', { exact: true })
        .inputValue(),
    ).toBe('Fair winds, traveller.');

    // Shops: a new shop, named, with an item added and its price changed.
    await openSection(page, 'Shops');
    const shops = page.getByRole('region', { name: 'Shops' });
    await shops.locator('tbody tr').first().waitFor();
    await shops.getByRole('button', { name: 'New shop' }).click();
    const shopEditor = page.getByRole('region', { name: /^Shop \d+$/ });
    const shopId = Number(/\d+$/.exec((await shopEditor.getAttribute('aria-label'))!)![0]);
    await shopEditor.getByLabel('Shop name', { exact: true }).fill('Dockside Stall');
    await shopEditor.getByRole('button', { name: 'Save name' }).click();
    await shopEditor.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
    const items = (await api('/content/items.item')).rows;
    const pick = items[0]!.row.id as number;
    const add = shopEditor.getByLabel('Add an item to the shop', { exact: true });
    const option = await page
      .locator(`#shop-items option[value$="#${pick}"]`)
      .getAttribute('value');
    await add.fill(option!);
    await shopEditor.getByRole('button', { name: 'Add', exact: true }).click();
    const ware = shopEditor.locator('tr[data-entry]');
    await ware.first().waitFor();
    await ware.first().getByRole('spinbutton').fill('77');
    await ware.first().getByRole('spinbutton').blur();
    await expect
      .poll(async () =>
        (await api('/content/shops.entry')).rows
          .map((r) => r.row)
          .filter((r) => r.shop === shopId)
          .map((r) => [r.item, r.price]),
      )
      .toEqual([[pick, 77]]);
    expect(errors).toEqual([]);
    await page.close();
  });

  it('builds a quest step by step', { timeout: 120_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await logIn(page);
    await openSection(page, 'Quests');
    const list = page.getByRole('region', { name: 'Quests' });
    await list.locator('tbody tr').first().waitFor();
    await list.getByRole('button', { name: 'New quest' }).click();
    const b = page.getByRole('region', { name: 'Quest builder' });
    await b.getByLabel('Quest name', { exact: true }).fill('Slime Trouble');
    await b.getByLabel('Quest level', { exact: true }).fill('3');
    const giver = b.getByLabel('Quest giver', { exact: true });
    const npc = await giver.locator('option').nth(1).getAttribute('value');
    await giver.selectOption(npc!);
    await b.getByRole('button', { name: 'Add an objective' }).click();
    const monster = b.getByLabel('Step 1 objective 1 monster', { exact: true });
    const mob = await monster.locator('option').nth(1).getAttribute('value');
    await monster.selectOption(mob!);
    await b.getByLabel('Step 1 objective 1 count', { exact: true }).fill('5');
    await b.getByLabel('Quest turn-in', { exact: true }).selectOption(npc!);
    await b.getByLabel('Reward gold', { exact: true }).fill('50');
    await b.getByRole('button', { name: 'Create quest' }).click();
    // Saved, the builder becomes the quest's own editor.
    await page
      .getByRole('region', { name: /^Quest \d+$/ })
      .getByRole('status')
      .filter({ hasText: 'Saved' })
      .waitFor();
    const made = list.locator('tbody tr', { hasText: 'Slime Trouble' });
    await made.waitFor();
    const id = Number(await made.getAttribute('data-quest'));
    const row = (
      (await (
        await page.request.get(new URL(`/api/editor/content/quests.quest/${id}`, app.url).href)
      ).json()) as { row: Record<string, unknown> }
    ).row;
    expect(row).toMatchObject({
      level: 3,
      giver: Number(npc),
      turn_in: Number(npc),
      steps: [{ objectives: [{ kind: 'kill', mob: Number(mob), count: 5 }] }],
      rewards: { gold: 50 },
    });
    expect(errors).toEqual([]);
    await page.close();
  });

  it(
    'sets when an item expires, what it is bound to and that it is one of a kind (B6.3b)',
    { timeout: 120_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await logIn(page);
      await openSection(page, 'Items');
      const list = page.getByRole('region', { name: 'Items' });
      await list
        .getByRole('navigation', { name: 'Item groups' })
        .getByRole('button', { name: /^Etc/ })
        .click();
      await list.getByRole('button', { name: 'New item' }).click();
      const creator = page.getByRole('region', { name: 'Item creator' });
      await creator.getByLabel('Item name', { exact: true }).fill('Festival Pass');
      // Expires after 3 days: the seconds are stored.
      await creator.getByLabel('Item expires', { exact: true }).selectOption('after');
      await creator.getByLabel('Item expires after unit', { exact: true }).selectOption('days');
      await creator.getByLabel('Item expires after', { exact: true }).fill('3');
      // Bound to the account when picked up; one of a kind.
      await creator.getByLabel('Item bound', { exact: true }).selectOption('account');
      await creator.getByLabel('Item one of a kind', { exact: true }).check();
      await creator.getByRole('button', { name: 'Create item' }).click();
      const made = page.getByRole('region', { name: /^Item \d+$/ });
      await made.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      const row = list.locator('tbody tr', { hasText: 'Festival Pass' });
      await row.waitFor();
      const id = Number(await row.getAttribute('data-item'));
      expect(await itemRow(page, id)).toMatchObject({
        expires_after_s: 3 * 86_400,
        expires_at: '',
        bound_on_pickup: true,
        bound_on_equip: false,
        bind_to: 'account',
        // Bound on pickup turns trading off, as the game's check asks.
        tradable: false,
        auctionable: false,
        one_of_a_kind: true,
      });
      // The list tags it.
      expect(await row.locator('.item-tag').allTextContents()).toEqual([
        'Expires',
        'One of a kind',
        'Account bound',
      ]);

      // Reopened, the options read back; a date replaces the time, and Never clears both.
      await row.click();
      const editor = page.getByRole('region', { name: `Item ${id}` });
      expect(await editor.getByLabel('Item expires', { exact: true }).inputValue()).toBe('after');
      expect(await editor.getByLabel('Item expires after', { exact: true }).inputValue()).toBe('3');
      expect(await editor.getByLabel('Item expires after unit', { exact: true }).inputValue()).toBe(
        'days',
      );
      await editor.getByLabel('Item expires', { exact: true }).selectOption('at');
      await editor.getByLabel('Item expires at', { exact: true }).fill('2031-05-04T09:30');
      await editor.getByRole('button', { name: 'Save item' }).click();
      await editor.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      const dated = await itemRow(page, id);
      expect(dated.expires_after_s).toBe(0);
      expect(new Date(String(dated.expires_at)).getFullYear()).toBe(2031);
      await editor.getByLabel('Item expires', { exact: true }).selectOption('never');
      await editor.getByLabel('Item bound', { exact: true }).selectOption('none');
      await editor.getByLabel('Item one of a kind', { exact: true }).uncheck();
      await editor.getByRole('button', { name: 'Save item' }).click();
      await editor.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      expect(await itemRow(page, id)).toMatchObject({
        expires_after_s: 0,
        expires_at: '',
        bound_on_pickup: false,
        one_of_a_kind: false,
        // Not bound again: the item can be sold again (paid items stay tradable).
        tradable: true,
        auctionable: true,
      });
      expect(errors).toEqual([]);
      await page.close();
    },
  );

  it(
    'lists tokens with their icon, cap and source, makes one and changes its cap (B6.3b)',
    { timeout: 120_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await logIn(page);
      const put = async (type: string, key: string | number, row: Record<string, unknown>) =>
        (
          await page.request.put(new URL(`/api/editor/content/${type}/${key}`, app.url).href, {
            data: { row, revision: 0 },
          })
        ).ok();
      const tokenRow = async (key: string) =>
        (
          (await (
            await page.request.get(new URL(`/api/editor/content/items.token/${key}`, app.url).href)
          ).json()) as { row: Record<string, unknown> }
        ).row;
      // An item that gives honor, so the token's list says where it comes from.
      expect(
        await put('items.use', 'honor_chest', {
          key: 'honor_chest',
          effects: [{ type: 'inventory.token', params: { token: 'honor', amount: 50 } }],
        }),
      ).toBe(true);
      expect(
        await put('items.item', 9301, {
          id: 9301,
          name: '',
          kind: 'consumable',
          use: 'honor_chest',
        }),
      ).toBe(true);

      await openSection(page, 'Tokens');
      const tokens = page.getByRole('region', { name: 'Tokens' });
      await tokens.getByRole('button', { name: 'New token' }).waitFor();
      await tokens.getByRole('button', { name: 'New token' }).click();
      const creator = page.getByRole('region', { name: 'Token creator' });
      await creator.getByLabel('Token name', { exact: true }).fill('Honor');
      await creator.getByLabel('Token source', { exact: true }).fill('Won in battles');
      await creator.getByLabel('Token cap', { exact: true }).fill('5000');
      await creator
        .getByLabel('Game item sheet')
        .click({ position: { x: 2 * 32 + 6, y: 3 * 32 + 6 } });
      await creator.getByRole('button', { name: 'Create token' }).click();
      const made = page.getByRole('region', { name: 'Token honor' });
      await made.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      expect(await tokenRow('honor')).toMatchObject({
        key: 'honor',
        cap: 5000,
        icon: 'assets/lpc-items/items.png#64,96,32',
        name: 'items.token.honor.name',
        source: 'items.token.honor.source',
      });

      // The list: icon, cap and where it comes from (the words, and the item that gives it).
      const row = tokens.locator('tbody tr[data-token="honor"]');
      await row.waitFor();
      expect(await row.locator('.item-icon').count()).toBe(1);
      expect(await row.locator('[data-cap]').getAttribute('data-cap')).toBe('5000');
      expect(await row.textContent()).toContain('Won in battles');
      expect(await row.textContent()).toContain('Item 9301 (item)');

      // A second token with no cap says so; a repeated key is refused before saving.
      await made.getByRole('button', { name: 'Close' }).click();
      await tokens.getByRole('button', { name: 'New token' }).click();
      const again = page.getByRole('region', { name: 'Token creator' });
      await again.getByLabel('Token name', { exact: true }).fill('Honor');
      await again.getByRole('alert').filter({ hasText: 'exists already' }).waitFor();
      await again.getByLabel('Token name', { exact: true }).fill('Event Coins');
      await again.getByRole('button', { name: 'Create token' }).click();
      await page
        .getByRole('region', { name: 'Token event_coins' })
        .getByRole('status')
        .filter({ hasText: 'Saved' })
        .waitFor();
      expect(await tokens.locator('tbody tr[data-token="event_coins"]').textContent()).toContain(
        'No cap',
      );

      // The cap changed on an opened token, and a stale save is refused with a plain message.
      await row.click();
      const editor = page.getByRole('region', { name: 'Token honor' });
      await editor.getByLabel('Token cap', { exact: true }).fill('9000');
      await page.request.put(new URL('/api/editor/content/items.token/honor', app.url).href, {
        data: { row: { ...(await tokenRow('honor')), cap: 7000 }, revision: 1 },
      });
      await editor.getByRole('button', { name: 'Save token' }).click();
      await editor.getByRole('alert').filter({ hasText: 'Someone else saved' }).waitFor();
      expect((await tokenRow('honor')).cap).toBe(7000);
      expect(errors).toEqual([]);
      await page.close();
    },
  );
});
