import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase, withClient } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';
import { keepSidePanel3d } from '../support/editor.js';

/**
 * B6.9b's done-when in the browser: an NPC placed on the map editor's canvas gets a talk built
 * in the event editor (two pages; a question whose choice sets a switch and opens a shop),
 * is published, and plays in a test play started from the editor. NPCs and events are placed,
 * moved and removed on the canvas and open with a double click; switches and common events
 * are managed in their own lists.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let editorApp: { url: string; close(): Promise<void> };
let gameApp: { url: string; close(): Promise<void> };
const DESIGNER = 'dee@example.com';
let cookie: string;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), {
    autoTick: true,
    serverRole: 'test',
  });
  await ts.server.start();
  await ts.server.seed();
  cookie = await signUp(ts, DESIGNER);
  for (const role of ['designer', 'publisher']) {
    await ts.server.executeCommand('accounts.role', { email: DESIGNER, role });
  }
  // The shop the talk opens is published content (a test play reads shops as published).
  const save = (type: string, key: number, row: Record<string, unknown>) =>
    api('PUT', `/content/${type}/${key}`, { row, revision: 0 });
  await api('PUT', '/strings/en/shop.vera.name', { text: 'Vera’s Goods' });
  await api('PUT', '/strings/en/item.potion.name', { text: 'Red Potion' });
  await save('items.item', 1, {
    id: 1,
    name: 'item.potion.name',
    kind: 'material',
    max_stack: 100,
    value: 20,
  });
  await save('shops.shop', 1, { id: 1, name: 'shop.vera.name' });
  await save('shops.entry', 1, { id: 1, shop: 1, item: 1, price: 50, sort: 1 });
  expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
  [browser, editorApp, gameApp] = await Promise.all([
    launchBrowser(),
    startApp('editor', ts.server.url()),
    startApp('client-web', ts.server.url()),
  ]);
  await ts.server.settings.set('editor', { playUrl: gameApp.url });
  await mkdir(dir, { recursive: true });
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await editorApp?.close();
  await gameApp?.close();
  await ts?.server.stop();
});

/** What the routes answer: read field by field in these checks. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/** A content row as the routes give it: the fields these checks read. */
interface Row {
  id: number;
  [field: string]: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** The editor's routes, as the designer's session. */
async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(ts.server.url(`/api/editor${path}`), {
    method,
    headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  expect(res.status, `${method} ${path}: ${text}`).toBe(200);
  return JSON.parse(text) as Json;
}

/** The rows of a content type in the drafts, with the field values asked for. */
const rowsOf = async (type: string, where = '') =>
  ((await api('GET', `/content/${type}${where}`)).rows as { row: Row }[]).map((r) => r.row);

describe('the event and dialogue editor (B6.9b)', () => {
  it(
    'builds an NPC talk with a choice, a switch and a shop, and plays it in a test play',
    { timeout: 420_000 },
    async () => {
      const errors: string[] = [];
      const context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
      const page = await context.newPage();
      // The map is clicked far across: the 3D view stays in the side panel.
      await keepSidePanel3d(page);
      page.on('pageerror', (e) => errors.push(`editor: ${e.message}`));
      await page.goto(editorApp.url);
      await page.getByLabel('Email').fill(DESIGNER);
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByRole('button', { name: 'Log in', exact: true }).click();

      // ---- Switches, variables and common events have their own lists.
      await page.getByRole('button', { name: 'Events', exact: true }).click();
      await page.getByRole('button', { name: 'Switches', exact: true }).click();
      await page.getByRole('button', { name: 'New switch' }).click();
      const switchName = page.getByLabel('Switch 1 name', { exact: true });
      await switchName.fill('Met Vera');
      await switchName.blur();
      await expect
        .poll(async () => (await rowsOf('events.switch')).map((r) => r.name))
        .toEqual(['Met Vera']);
      // A switch named (saved) and then deleted goes, with no "someone else changed" alert.
      const switches = page.locator('section.defs');
      await page.getByRole('button', { name: 'New switch' }).click();
      const spareName = page.getByLabel('Switch 2 name', { exact: true });
      await spareName.fill('Spare');
      await spareName.blur();
      await expect
        .poll(async () => (await rowsOf('events.switch')).map((r) => r.name))
        .toEqual(['Met Vera', 'Spare']);
      const spare = switches.locator('tr[data-id="2"]');
      await spare.getByRole('button', { name: 'Delete', exact: true }).click();
      await spare.getByRole('button', { name: 'Confirm delete', exact: true }).click();
      await expect
        .poll(async () => ({
          drafts: (await rowsOf('events.switch')).map((r) => r.name),
          alerts: await switches.getByRole('alert').allTextContents(),
        }))
        .toEqual({ drafts: ['Met Vera'], alerts: [] });
      await expect.poll(() => switches.locator('tr[data-id="2"]').count()).toBe(0);
      await page.getByRole('button', { name: 'Variables', exact: true }).click();
      await page.getByRole('button', { name: 'New variable' }).click();
      await page.getByLabel('Variable 1 Starts at', { exact: true }).fill('3');
      await page.getByLabel('Variable 1 Starts at', { exact: true }).blur();
      await expect
        .poll(async () => (await rowsOf('events.variable')).map((r) => r.initial))
        .toEqual([3]);
      // Changed and deleted at once (Delete takes the focus, so the change saves first): the
      // delete waits for that save and goes at the revision it returned.
      await page.getByRole('button', { name: 'New variable' }).click();
      await page.getByLabel('Variable 2 Starts at', { exact: true }).fill('5');
      const spareVariable = page.locator('section.defs tr[data-id="2"]');
      await spareVariable.getByRole('button', { name: 'Delete', exact: true }).click();
      await spareVariable.getByRole('button', { name: 'Confirm delete', exact: true }).click();
      await expect
        .poll(async () => ({
          drafts: (await rowsOf('events.variable')).map((r) => r.initial),
          alerts: await page.locator('section.defs').getByRole('alert').allTextContents(),
        }))
        .toEqual({ drafts: [3], alerts: [] });
      await page.getByRole('button', { name: 'Common events', exact: true }).click();
      await page.getByRole('button', { name: 'New common event' }).click();
      await page.getByRole('region', { name: 'Common event 1' }).waitFor();
      await page.getByLabel('Common event name').fill('Greeting');
      await page
        .getByRole('region', { name: 'Common event 1' })
        .getByRole('button', { name: 'Insert', exact: true })
        .click();
      await page
        .getByRole('dialog', { name: 'Insert command' })
        .locator('[data-command="events.comment"]')
        .click();
      await page
        .getByRole('dialog', { name: 'Edit Comment' })
        .getByRole('button', { name: 'OK' })
        .click();
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect
        .poll(async () => (await rowsOf('events.common')).map((r) => [r.name, r.commands.length]))
        .toEqual([['Greeting', 1]]);

      // ---- A map, with grass.
      await page.getByRole('button', { name: 'Maps', exact: true }).click();
      await page
        .getByRole('complementary', { name: 'Map list' })
        .getByRole('button', { name: 'New map' })
        .click();
      await page.getByLabel('Id', { exact: true }).fill('7');
      await page.getByLabel('Name').fill('Vera’s square');
      await page.getByLabel('Width (tiles)').fill('20');
      await page.getByLabel('Height (tiles)').fill('16');
      await page.getByRole('button', { name: 'Create and open' }).click();
      const canvas = page.getByTestId('map-canvas');
      await canvas.waitFor({ timeout: 30_000 });
      const box = (await canvas.boundingBox())!;
      const at = (tx: number, ty: number) => ({
        x: box.x + (tx + 1) * 32 + 16,
        y: box.y + (ty + 1) * 32 + 16,
      });
      const tool = (name: string) =>
        page
          .getByRole('radiogroup', { name: 'Tool' })
          .getByRole('radio', { name, exact: true })
          .click();
      await page
        .getByRole('listbox', { name: 'Tiles' })
        .getByRole('option', { name: 'grass', exact: true })
        .click();
      await tool('Fill');
      await page.mouse.click(at(0, 0).x, at(0, 0).y);

      // ---- An NPC on the canvas: placed, moved, removed, placed again.
      await tool('NPC');
      await page.getByLabel('New NPC name').fill('Vera');
      await page.getByRole('button', { name: 'Make NPC' }).click();
      await expect
        .poll(async () => (await rowsOf('npcs.npc')).map((r) => r.name))
        .toEqual(['npcs.npc.1.name']);
      await page
        .getByRole('listbox', { name: 'NPCs' })
        .getByRole('option')
        .filter({ hasText: '#1' })
        .first()
        .click();
      const placements = () => rowsOf('npcs.placement', '?map=7');
      await page.mouse.click(at(5, 8).x, at(5, 8).y);
      await expect
        .poll(async () => (await placements()).map((p) => [p.x, p.y]))
        .toEqual([[176, 272]]);
      // Drag it three tiles to the east: the saved spot follows.
      await page.mouse.move(at(5, 8).x, at(5, 8).y);
      await page.mouse.down();
      await page.mouse.move(at(8, 8).x, at(8, 8).y, { steps: 12 });
      await page.mouse.up();
      await expect
        .poll(async () => (await placements()).map((p) => [p.x, p.y]))
        .toEqual([[272, 272]]);
      // Shift-click takes it away.
      await page.keyboard.down('Shift');
      await page.mouse.click(at(8, 8).x, at(8, 8).y);
      await page.keyboard.up('Shift');
      await expect.poll(async () => (await placements()).length).toBe(0);
      await page.mouse.click(at(5, 8).x, at(5, 8).y);
      await expect.poll(async () => (await placements()).length).toBe(1);

      // ---- An event on the canvas: placed, opened with a double click, removed.
      await tool('Event');
      await page.mouse.click(at(12, 4).x, at(12, 4).y);
      await expect.poll(async () => (await rowsOf('events.event', '?map=7')).length).toBe(1);
      await expect.poll(async () => (await rowsOf('events.page')).length).toBe(1);
      await page.mouse.dblclick(at(12, 4).x, at(12, 4).y);
      const editor = page.getByRole('dialog', { name: 'Event editor' });
      await editor.waitFor();
      await editor.getByRole('button', { name: 'Close' }).click();
      await page.keyboard.down('Shift');
      await page.mouse.click(at(12, 4).x, at(12, 4).y);
      await page.keyboard.up('Shift');
      await expect.poll(async () => (await rowsOf('events.event', '?map=7')).length).toBe(0);
      // Its page went with it.
      await expect.poll(async () => (await rowsOf('events.page')).length).toBe(0);

      // ---- The NPC's form, and a talk event made at its spot.
      await tool('NPC');
      await page.mouse.dblclick(at(5, 8).x, at(5, 8).y);
      const form = page.getByRole('dialog', { name: 'NPC form' });
      await form.waitFor();
      await form.getByRole('button', { name: 'New talk event' }).click();
      await editor.waitFor();
      const event = (await rowsOf('events.event', '?map=7'))[0]!;
      expect([event.x, event.y]).toEqual([176, 272]);
      expect((await placements())[0]!.event).toBe(event.id);
      await page.getByRole('dialog', { name: 'NPC form' }).waitFor({ state: 'detached' });

      // ---- Page 1: a greeting, a question; one choice sets the switch and opens the shop.
      const insert = async (command: string, fill: () => Promise<void>) => {
        await editor.getByRole('button', { name: 'Insert', exact: true }).click();
        await page
          .getByRole('dialog', { name: 'Insert command' })
          .locator(`[data-command="${command}"]`)
          .click();
        await fill();
      };
      const ok = (name: string) =>
        page.getByRole('dialog', { name }).getByRole('button', { name: 'OK', exact: true }).click();
      const atEnd = () => editor.locator('.cmd-line.end-line').click();
      const line = (n: number) => editor.locator(`.cmd-line[data-line="${n}"]`).click();

      await atEnd();
      await insert('events.show-text', async () => {
        const dialog = page.getByRole('dialog', { name: 'Edit Show Text' });
        await dialog.getByLabel('Page 1').fill('Hello, traveller.');
        await dialog
          .locator('.dialog-text')
          .getByRole('button', { name: 'Use a string key' })
          .click();
        // The key is shown beside the text, and the text is in the string table.
        await dialog.locator('.dialog-key code').waitFor();
        expect(await dialog.locator('.dialog-key code').textContent()).toMatch(
          /^events\.text\.page\d+\.1$/,
        );
        // The preview shows the dialogue box with the text a player will read.
        await expect
          .poll(() => dialog.getByLabel('Dialogue box preview').textContent())
          .toContain('Hello, traveller.');
        await ok('Edit Show Text');
      });
      await atEnd();
      await insert('events.choices', async () => {
        const dialog = page.getByRole('dialog', { name: 'Edit Choices' });
        await dialog.getByLabel('Question').fill('What do you need?');
        await dialog.getByLabel('Choice 1').fill('Show me your wares');
        await dialog.getByLabel('Choice 2').fill('Goodbye');
        await expect
          .poll(() => dialog.getByLabel('Dialogue box preview').textContent())
          .toContain('Goodbye');
        await ok('Edit Choices');
      });
      // Choices show one branch each, indented.
      await expect
        .poll(() => editor.locator('.cmd-line[data-command="events.when"]').count())
        .toBe(2);
      // Into the first branch (before the second "when"): the switch, then the shop.
      await line(3);
      await insert('events.control-switch', async () => {
        await page
          .getByRole('dialog', { name: 'Edit Control Switch' })
          .getByLabel('id', { exact: true })
          .selectOption('1');
        await ok('Edit Control Switch');
      });
      await line(4);
      await insert('shops.open', async () => {
        await page
          .getByRole('dialog', { name: 'Edit Open' })
          .getByLabel('shop', { exact: true })
          .selectOption('1');
        await ok('Edit Open');
      });
      // The second branch says goodbye.
      await line(6);
      await insert('events.show-text', async () => {
        await page
          .getByRole('dialog', { name: 'Edit Show Text' })
          .getByLabel('Page 1')
          .fill('Come again.');
        await ok('Edit Show Text');
      });
      const lines = await editor
        .locator('.cmd-line[data-command]')
        .evaluateAll((els) =>
          els.map((e) => [
            e.getAttribute('data-command'),
            (e as unknown as { style: { paddingLeft: string } }).style.paddingLeft,
          ]),
        );
      expect(lines.map((l) => l[0])).toEqual([
        'events.show-text',
        'events.choices',
        'events.when',
        'events.control-switch',
        'shops.open',
        'events.when',
        'events.show-text',
        'events.end',
      ]);
      // Indented one level inside the branches.
      expect(lines[3]![1]).toBe('28px');
      expect(lines[2]![1]).toBe('8px');
      await writeFile(resolve(dir, 'event-editor.png'), await page.screenshot());

      // ---- Page 2: once the switch is on, a different greeting; only an NPC runs it.
      await editor.getByRole('button', { name: 'New page' }).click();
      await editor.getByRole('tab', { name: /Page 2/ }).waitFor();
      await editor.getByLabel('Switch is on', { exact: true }).selectOption('1');
      await editor.getByLabel('Trigger', { exact: true }).selectOption('none');
      await atEnd();
      await insert('events.show-text', async () => {
        await page
          .getByRole('dialog', { name: 'Edit Show Text' })
          .getByLabel('Page 1')
          .fill('Good to see you again.');
        await ok('Edit Show Text');
      });
      await editor.getByRole('button', { name: 'Save', exact: true }).click();
      await page.locator('.event-editor[data-unsaved="false"]').waitFor();

      // Pages: copy, delete and reorder. A copy takes the next number; reordering swaps numbers.
      const switchOn = editor.getByLabel('Switch is on', { exact: true });
      await editor.getByRole('button', { name: 'Copy page' }).click();
      await editor.getByRole('tab', { name: /Page 3/ }).waitFor();
      expect(await switchOn.inputValue()).toBe('1');
      await editor.getByRole('button', { name: 'Delete page' }).click();
      await editor.getByRole('tab', { name: /Page 3/ }).waitFor({ state: 'detached' });
      await editor.getByRole('button', { name: 'Page earlier' }).click();
      // The page that waits on the switch is now page 1, and the greeting page is 2.
      expect(await switchOn.inputValue()).toBe('1');
      expect(await editor.getByRole('tab', { selected: true }).getAttribute('data-page')).toBe('1');
      await editor.getByRole('button', { name: 'Page later' }).click();
      expect(await editor.getByRole('tab', { selected: true }).getAttribute('data-page')).toBe('2');
      await editor.getByRole('button', { name: 'Save', exact: true }).click();
      await page.locator('.event-editor[data-unsaved="false"]').waitFor();

      const pages = (await rowsOf('events.page', `?event=${event.id}`)).sort(
        (a, b) => a.page - b.page,
      );
      const first = pages[0]!;
      expect(pages.map((p) => [p.page, p.trigger, p.conditions.switch])).toEqual([
        [1, 'none', null],
        [2, 'none', 1],
      ]);
      expect(
        first.commands.map((c: { command: string; indent?: number }) => [c.command, c.indent ?? 0]),
      ).toEqual([
        ['events.show-text', 0],
        ['events.choices', 0],
        ['events.when', 0],
        ['events.control-switch', 1],
        ['shops.open', 1],
        ['events.when', 0],
        ['events.show-text', 1],
        ['events.end', 0],
      ]);
      expect(first.commands[3].params).toMatchObject({ id: 1, state: 'on' });
      expect(first.commands[4].params).toEqual({ shop: 1 });
      // The greeting is a string key with its text in the string table.
      const key = first.commands[0].params.pages[0] as string;
      expect(key).toMatch(/^events\.text\.page\d+\.1$/);
      const table = (await api('GET', '/strings?locale=en')).rows as {
        key: string;
        text: string;
        usedBy: string[];
      }[];
      expect(table.find((r) => r.key === key)).toMatchObject({
        text: 'Hello, traveller.',
        usedBy: [`events.page/${first.id}`],
      });

      // The check shows nothing wrong, and the switch is used by page 2.
      await editor.getByRole('button', { name: 'Check' }).click();
      await editor.getByText('The check found no problems with this event.').waitFor();
      const used = (await api('GET', '/usage/events.switch/1')) as unknown as {
        uses: { type: string }[];
      };
      expect(used.uses.map((u) => u.type)).toContain('events.page');

      // ---- Publish what was built.
      const published = await ts.server.content.publish({ author: DESIGNER });
      expect(published.issues.filter((i) => i.severity === 'error')).toEqual([]);

      // ---- A test run at the event's tile: the game opens in a tab of its own.
      const opened = context.waitForEvent('page');
      await editor.getByRole('button', { name: 'Test run' }).click();
      const game = await opened;
      game.on('pageerror', (e) => errors.push(`game: ${e.message}`));
      await editor.locator('[data-test-play]').waitFor({ timeout: 30_000 });
      const hud = game.locator('#world');
      await hud.waitFor({ timeout: 60_000 });
      await expect.poll(() => hud.getAttribute('data-map'), { timeout: 15_000 }).toBe('7');

      const talk = async () => {
        await game.locator('#npc-talk').waitFor({ timeout: 20_000 });
        await game.keyboard.press('KeyE');
        await game.locator('#dialogue').waitFor({ timeout: 10_000 });
      };
      const words = () => game.locator('#dialogue-text').textContent();
      await talk();
      expect(await game.locator('#dialogue-name').textContent()).toBe('Vera');
      await expect.poll(words).toBe('Hello, traveller.');
      await game.getByRole('button', { name: 'Next' }).click();
      await expect.poll(words).toBe('What do you need?');
      expect(await game.locator('.dialogue-choice').allTextContents()).toEqual([
        'Show me your wares',
        'Goodbye',
      ]);
      await game.locator('.dialogue-choice[data-choice="0"]').click();
      await game.locator('#shop').waitFor({ timeout: 10_000 });
      expect(await game.locator('#shop-title').textContent()).toBe('Vera’s Goods');
      await writeFile(resolve(dir, 'event-editor-play.png'), await game.screenshot());
      // The choice also set the switch: the character's own value is saved.
      await expect
        .poll(
          async () =>
            (
              await withClient((db) =>
                db.query(
                  "SELECT value FROM events_state_player WHERE kind = 's' AND id = 1 AND character_id IN (SELECT id FROM characters WHERE test_play)",
                ),
              )
            ).rows.map((r) => r.value),
          { timeout: 10_000 },
        )
        .toEqual([1]);
      await game.locator('#shop-close').click();
      await game.locator('#shop').waitFor({ state: 'detached' });
      // With the switch on, the second page greets.
      await talk();
      await expect.poll(words).toBe('Good to see you again.');

      await editor.getByRole('button', { name: 'Stop test play' }).click();
      expect(errors).toEqual([]);
    },
  );
});
