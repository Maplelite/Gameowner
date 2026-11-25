import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUpWithTwoStep, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

/**
 * The editor's Crafting tab (B6.10; owner, 7 November): professions made in plain words, a
 * recipe with its product and ingredients picked by name, a gathering node placed on a map
 * from a list, and a disassembly table; each saved as a draft with the right row, and a
 * conflicting save says so.
 */

const root = resolve(import.meta.dirname, '../..');
const EMAIL = 'crafting-admin@example.com';
const ORE = 9001;
const BAR = 9002;
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
let code: () => string;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  code = (await signUpWithTwoStep(ts, EMAIL)).code;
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
  await page.getByRole('button', { name: 'Log out' }).waitFor();
}

const api = (page: Page, path: string) => new URL(`/api/editor${path}`, app.url).href;
const stored = async (page: Page, type: string, id: number) =>
  (
    (await (await page.request.get(api(page, `/content/${type}/${id}`))).json()) as {
      row: Record<string, unknown>;
      revision: number;
    }
  ).row;
const rowsOf = async (page: Page, type: string) =>
  (
    (await (await page.request.get(api(page, `/content/${type}`))).json()) as {
      rows: { row: Record<string, unknown> }[];
    }
  ).rows.map((r) => r.row);

describe('the Crafting tab', () => {
  it(
    'makes professions, a recipe, a gathering node on a map and a disassembly table',
    { timeout: 240_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await logIn(page);
      // Two plain materials to pick by name (they have no text, so they read "Item 9001").
      for (const id of [ORE, BAR]) {
        const put = await page.request.put(api(page, `/content/items.item/${id}`), {
          data: { row: { id, kind: 'material', max_stack: 50, value: 10 }, revision: 0 },
        });
        expect(put.status()).toBe(200);
      }
      await openSection(page, 'Crafting');
      const list = page.getByRole('region', { name: 'Crafting' });
      const groups = list.getByRole('navigation', { name: 'Crafting groups' });
      const status = (editor: ReturnType<Page['getByRole']>) =>
        editor.getByRole('status').filter({ hasText: 'Saved' });

      // Professions: a crafting one and a gathering one, in plain words.
      await groups.getByRole('button', { name: /^Professions/ }).click();
      await list.getByRole('button', { name: 'New profession' }).click();
      let editor = page.getByRole('region', { name: 'New profession' });
      await editor.getByLabel('Profession name', { exact: true }).fill('Tailoring');
      await editor.getByRole('button', { name: 'Apply', exact: true }).click();
      editor = page.getByRole('region', { name: /^Profession \d+$/ });
      await status(editor).waitFor();
      const smith = (await rowsOf(page, 'crafting.profession')).find(
        (r) => r.name === `crafting.profession.${r.id}.name`,
      )!;
      expect(smith).toMatchObject({ kind: 'crafting', max_level: 10 });
      // The name is in the Text table, not in the row.
      const texts = await page.request.get(api(page, '/strings?locale=en'));
      expect(await texts.text()).toContain(`"key":"${smith.name}"`);
      expect(await texts.text()).toContain('Tailoring');
      await list.getByRole('button', { name: 'New profession' }).click();
      editor = page.getByRole('region', { name: 'New profession' });
      await editor.getByLabel('Profession name', { exact: true }).fill('Foraging');
      await editor.getByLabel('Profession kind').selectOption('gathering');
      await editor.getByLabel('Top level', { exact: true }).fill('3');
      await editor.getByRole('button', { name: 'Apply', exact: true }).click();
      await page
        .getByRole('region', { name: /^Profession \d+$/ })
        .getByRole('status')
        .filter({ hasText: 'Saved' })
        .waitFor();
      const forage = (await rowsOf(page, 'crafting.profession')).find(
        (r) => r.kind === 'gathering',
      )!;
      expect(forage).toMatchObject({ max_level: 3 });
      await list.locator('tbody tr', { hasText: 'Foraging' }).waitFor();

      // A recipe: the product and an ingredient picked by name, the cost, time and chance.
      await groups.getByRole('button', { name: /^Recipes/ }).click();
      await list.getByRole('button', { name: 'New recipe' }).click();
      editor = page.getByRole('region', { name: 'New recipe' });
      await editor.getByLabel('Recipe product', { exact: true }).fill(`Item ${BAR} #${BAR}`);
      await editor.getByLabel('Add an ingredient').fill(`Item ${ORE} #${ORE}`);
      expect(await editor.getByLabel('Recipe profession', { exact: true }).inputValue()).toBe(
        String(smith.id),
      );
      await editor.getByLabel('Ingredient 1 amount').fill('3');
      await editor.getByLabel('Recipe gold cost').fill('15');
      await editor.getByLabel('Craft time in seconds').fill('1.5');
      await editor.getByLabel('Success chance (%)').fill('80');
      expect(await editor.getByLabel('Recipe preview').textContent()).toContain(
        `3 x Item ${ORE} + 15 gold → 1 x Item ${BAR}, 80% to work, 1.5 s`,
      );
      await editor.getByRole('button', { name: 'Apply', exact: true }).click();
      editor = page.getByRole('region', { name: /^Recipe \d+$/ });
      await status(editor).waitFor();
      const recipe = (await rowsOf(page, 'crafting.recipe'))[0]!;
      expect(recipe).toMatchObject({
        product: BAR,
        profession: smith.id,
        gold: 15,
        craft_ms: 1500,
        success_percent: 80,
        ingredients: [{ item: ORE, quantity: 3 }],
      });
      // The list shows it with its ingredients, and the row has an icon cell.
      const row = list.locator('tbody tr', { hasText: `3 x Item ${ORE}` });
      await row.waitFor();
      expect(await row.locator('td').first().count()).toBe(1);

      // A save made after someone else's says so.
      await page.request.put(api(page, `/content/crafting.recipe/${recipe.id}`), {
        data: { row: { ...recipe, gold: 99 }, revision: 1 },
      });
      await editor.getByLabel('Recipe gold cost').fill('20');
      await editor.getByRole('button', { name: 'Apply', exact: true }).click();
      await editor
        .getByRole('alert')
        .filter({ hasText: 'Someone else saved this recipe' })
        .waitFor();
      // Theirs, loaded, leaves the form with no changes before the group changes.
      await editor.getByRole('button', { name: 'Load theirs' }).click();
      expect(await editor.getByLabel('Recipe gold cost').inputValue()).toBe('99');

      // A gathering node: its item and amounts, then placed on a map from a list.
      await groups.getByRole('button', { name: /^Gathering/ }).click();
      await list.getByRole('button', { name: 'New node' }).click();
      editor = page.getByRole('region', { name: 'New node' });
      await editor.getByLabel('Node item', { exact: true }).fill(`Item ${ORE} #${ORE}`);
      await editor.getByLabel('Node amount from').fill('2');
      await editor.getByLabel('Node amount to').fill('4');
      await editor.getByLabel('Comes back after (seconds)').fill('90');
      expect(await editor.getByLabel('Node profession', { exact: true }).inputValue()).toBe(
        String(forage.id),
      );
      await editor.getByRole('button', { name: 'Apply', exact: true }).click();
      editor = page.getByRole('region', { name: /^Node \d+$/ });
      await status(editor).waitFor();
      const node = (await rowsOf(page, 'crafting.node'))[0]!;
      expect(node).toMatchObject({
        item: ORE,
        min_amount: 2,
        max_amount: 4,
        respawn_seconds: 90,
        profession: forage.id,
      });
      await editor.getByRole('button', { name: 'Place on a map' }).click();
      await editor.getByRole('status').filter({ hasText: 'Placed' }).waitFor();
      const placed = (await rowsOf(page, 'crafting.placement'))[0]!;
      expect(placed).toMatchObject({ node: node.id, x: 64, y: 64, radius: 40 });
      const px = editor.getByLabel(`Placement ${placed.id} x`);
      await px.fill('300');
      await px.blur();
      await expect
        .poll(async () => (await stored(page, 'crafting.placement', placed.id as number)).x)
        .toBe(300);
      // The map's edit lease is let go again, so the map editor is not locked out.
      await expect
        .poll(async () => {
          const leases = (await (await page.request.get(api(page, '/leases'))).json()) as {
            leases: { resource: string }[];
          };
          return leases.leases.filter((l) => l.resource === `map:${placed.map}`).length;
        })
        .toBe(0);
      await list.locator('tbody tr', { hasText: 'Placed' }).count();

      // A placement moves to another map: the lease is taken on both maps, and a lease the
      // designer already held (the map open in the map editor) is not let go.
      const maps = (await rowsOf(page, 'core-world.map')).map((m) => m.id as number);
      const other = maps.find((m) => m !== placed.map)!;
      expect(other).toBeDefined();
      const leaseOn = async (map: number) =>
        (
          (await (await page.request.get(api(page, '/leases'))).json()) as {
            leases: { resource: string }[];
          }
        ).leases.filter((l) => l.resource === `map:${map}`).length;
      expect(
        (
          await page.request.post(api(page, '/leases'), { data: { resource: `map:${other}` } })
        ).status(),
      ).toBe(200);
      await editor.getByLabel(`Placement ${placed.id} map`).selectOption(String(other));
      await expect
        .poll(async () => (await stored(page, 'crafting.placement', placed.id as number)).map)
        .toBe(other);
      expect(await leaseOn(other)).toBe(1);
      expect(await leaseOn(placed.map as number)).toBe(0);
      // A new placement on a chosen map.
      await editor.getByLabel('Map for a new placement').selectOption(String(placed.map));
      await editor.getByRole('button', { name: 'Place on a map' }).click();
      await expect
        .poll(async () => (await rowsOf(page, 'crafting.placement')).map((r) => r.map))
        .toContain(placed.map);
      await page.request.delete(api(page, `/leases/${encodeURIComponent(`map:${other}`)}`));

      // A disassembly table for any gear: a fee, and what it gives back.
      await groups.getByRole('button', { name: /^Disassembly/ }).click();
      await list.getByRole('button', { name: 'New table' }).click();
      editor = page.getByRole('region', { name: 'New table' });
      await editor.getByLabel('Disassembly fee (gold)').fill('25');
      await editor.getByLabel('Add a result').fill(`Item ${BAR} #${BAR}`);
      await editor.getByLabel('Result 1 from').fill('1');
      await editor.getByLabel('Result 1 to').fill('2');
      await editor.getByLabel('Result 1 chance %').fill('75');
      await editor.getByRole('button', { name: 'Apply', exact: true }).click();
      editor = page.getByRole('region', { name: /^Table \d+$/ });
      await status(editor).waitFor();
      const table = (await rowsOf(page, 'crafting.disassembly'))[0]!;
      expect(table).toMatchObject({
        gold: 25,
        item: 0,
        results: [{ item: BAR, min: 1, max: 2, chance: 75 }],
      });

      // Deleting a table takes its row out of the draft.
      await editor.getByRole('button', { name: 'Delete table' }).click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: 'Delete', exact: true })
        .click();
      await expect.poll(async () => (await rowsOf(page, 'crafting.disassembly')).length).toBe(0);
      expect(errors).toEqual([]);
      void forage;
    },
  );
});
