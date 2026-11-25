import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { enhancementSettingsSchema } from '@mmorpg/module-enhancement';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUpWithTwoStep, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

/**
 * The editor's Enhancement tab (B6.5): the family builder makes a scroll family with its
 * items, the odds preview shows the numbers the server rolls (with and without a luck item),
 * a slot table and a support item save, a second editor's save shows as a conflict, and the
 * item editor shows the scroll slots its gear gets.
 */

const root = resolve(import.meta.dirname, '../..');
const EMAIL = 'enhancement-admin@example.com';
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
const rowOf = async <T>(page: Page, type: string, key: string | number) =>
  (
    (await (await page.request.get(api(page, `/content/${type}/${key}`))).json()) as {
      row: T;
      revision: number;
    }
  ).row;

describe('the Enhancement tab', () => {
  it(
    'builds a family, previews its odds, saves slots and a support item, and shows slots on gear',
    { timeout: 240_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await logIn(page);

      // A piece of gear of the sample game, and the kind it is.
      const items = (await (await page.request.get(api(page, '/content/items.item'))).json()) as {
        rows: { row: { id: number; kind: string; equip_type: string; tier: number } }[];
      };
      const gear = items.rows
        .map((r) => r.row)
        .find((r) => r.kind === 'equipment' && r.equip_type)!;
      expect(gear.tier).toBe(0);

      await openSection(page, 'Enhancement');
      const parts = page.getByRole('navigation', { name: 'Enhancement parts' });

      // The family builder: a lesser, intermediate, greater, master and risk scroll.
      const list = page.getByRole('region', { name: 'Scroll families' });
      await list.getByRole('button', { name: 'Family builder' }).click();
      const builder = page.getByRole('region', { name: 'Family builder' });
      await builder.getByLabel('Family name', { exact: true }).fill('Blade power');
      await builder.getByLabel('Builder gear: ' + gear.equip_type).check();
      await builder.getByRole('button', { name: 'Build the family' }).click();
      await list.locator('tr[data-family]', { hasText: 'Blade power' }).waitFor();
      const tiers = page.getByRole('table', { name: 'Tiers' });
      await tiers.locator('tbody tr').first().waitFor();
      expect(await tiers.locator('tbody tr').count()).toBe(5);

      const mid = await rowOf<{
        success: number;
        destroy: number;
        item: number;
        fits: string[];
        gains: { tier: number; gain: number }[];
      }>(page, 'enhancement.scroll', 'blade_power_intermediate');
      expect(mid).toMatchObject({ success: 60, destroy: 0, fits: [gear.equip_type] });
      expect(mid.gains[0]).toEqual({ tier: 0, gain: 2 });
      const risk = await rowOf<{ success: number; destroy: number }>(
        page,
        'enhancement.scroll',
        'blade_power_risk',
      );
      expect(risk).toMatchObject({ success: 10, destroy: 50 });
      // Its scroll item was made, a consumable with a name in the Text table.
      const scrollItem = await rowOf<{ kind: string; name: string }>(page, 'items.item', mid.item);
      expect(scrollItem.kind).toBe('consumable');
      expect(scrollItem.name).toBe(`items.item.${mid.item}.name`);

      // The preview: odds by level, the risk scroll's destroy chance, and a level step.
      const riskBefore = await rowOf(page, 'enhancement.scroll', 'blade_power_risk');
      await tiers.locator('tr[data-scroll="blade_power_risk"]').click();
      const editor = page.getByRole('region', { name: 'Scroll blade_power_risk' });
      const odds = editor.getByRole('table', { name: 'Odds by level' });
      const level0 = odds.locator('tr[data-level="0"]');
      await level0.waitFor();
      const cells = async (row: typeof level0) =>
        (await row.locator('td').allTextContents()).map((t) => t.trim());
      expect(await cells(level0)).toEqual(['+0', '10%', '90%', '50%', '45%', '+7', 'a slot']);
      await editor.getByLabel('Success lost per level', { exact: true }).fill('2');
      await editor.getByLabel('Destroy gained per level', { exact: true }).fill('10');
      expect(await cells(odds.locator('tr[data-level="3"]'))).toEqual([
        '+3',
        '4%',
        '96%',
        '80%',
        '76.8%',
        '+7',
        'a slot',
      ]);
      // Gear of a higher tier gains more (the highest tier at or below the gear's).
      await editor.getByLabel('Preview gear tier', { exact: true }).fill('2');
      expect((await cells(level0))[5]).toBe('+21');
      // The fields were typed in: Cancel asks first, and Discard changes leaves the row as stored.
      await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
      await page
        .getByRole('alertdialog', { name: 'Discard changes?' })
        .getByRole('button', { name: 'Discard changes' })
        .click();
      await editor.waitFor({ state: 'detached' });
      expect(await rowOf(page, 'enhancement.scroll', 'blade_power_risk')).toEqual(riskBefore);

      // Slots: a table for the gear's kind, 7 slots from tier 0; the overview shows them.
      await parts.getByRole('button', { name: 'Slots' }).click();
      const slotList = page.getByRole('region', { name: 'Slot tables' });
      await slotList.getByRole('button', { name: 'New slot table' }).click();
      const slotForm = page.getByRole('region', { name: 'New slot table' });
      await slotForm.getByLabel('Row key', { exact: true }).fill('gear');
      await slotForm.getByLabel('Slot gear: ' + gear.equip_type).check();
      await slotForm.getByLabel('Slots 1 tier', { exact: true }).fill('0');
      await slotForm.getByLabel('Slots 1 count', { exact: true }).fill('7');
      await slotForm.getByRole('button', { name: 'Apply', exact: true }).click();
      await page
        .getByRole('region', { name: 'Slot table gear' })
        .getByRole('status')
        .filter({ hasText: 'Saved' })
        .waitFor();
      expect(await rowOf(page, 'enhancement.slots', 'gear')).toMatchObject({
        equip_types: [gear.equip_type],
        by_tier: [{ tier: 0, slots: 7 }],
      });
      const byKind = page.getByRole('table', { name: 'Slots by kind' });
      const kindRow = byKind.locator(`tr[data-kind="${gear.equip_type}"]`);
      await kindRow.waitFor();
      expect((await kindRow.locator('td').allTextContents())[1]).toBe('7');

      // Support items: a luck charm.
      await parts.getByRole('button', { name: 'Support items' }).click();
      const supports = page.getByRole('region', { name: 'Support items' });
      await supports.getByRole('button', { name: 'New support item' }).click();
      const form = page.getByRole('region', { name: 'New support item' });
      await form.getByLabel('Row key', { exact: true }).fill('luck_charm');
      await form.getByLabel('Support kind', { exact: true }).selectOption('luck');
      await form.getByLabel('Luck points added', { exact: true }).fill('10');
      await form.getByRole('button', { name: 'Apply', exact: true }).click();
      await page
        .getByRole('region', { name: 'Support item luck_charm' })
        .getByRole('status')
        .filter({ hasText: 'Saved' })
        .waitFor();
      expect(await rowOf(page, 'enhancement.support', 'luck_charm')).toMatchObject({
        kind: 'luck',
        amount: 10,
      });
      await supports.locator('tr[data-support="luck_charm"]').waitFor();

      // The preview counts the luck charm in.
      await parts.getByRole('button', { name: 'Scroll families' }).click();
      await list.locator('tr[data-family]', { hasText: 'Blade power' }).click();
      await page
        .getByRole('table', { name: 'Tiers' })
        .locator('tr[data-scroll="blade_power_intermediate"]')
        .click();
      const mid2 = page.getByRole('region', { name: 'Scroll blade_power_intermediate' });
      const odds2 = mid2.getByRole('table', { name: 'Odds by level' });
      expect(await cells(odds2.locator('tr[data-level="0"]'))).toEqual([
        '+0',
        '60%',
        '40%',
        '0%',
        '0%',
        '+2',
        'a slot',
      ]);
      await mid2.getByLabel('Preview with luck_charm').check();
      expect((await cells(odds2.locator('tr[data-level="0"]')))[1]).toBe('70%');
      // Only the preview was touched: Cancel closes at once, with no question.
      await mid2.getByRole('button', { name: 'Cancel', exact: true }).click();
      await mid2.waitFor({ state: 'detached' });
      expect(await page.getByRole('alertdialog').count()).toBe(0);

      // A second editor saves the charm; saving from the stale form shows the conflict.
      await parts.getByRole('button', { name: 'Support items' }).click();
      await supports.locator('tr[data-support="luck_charm"]').click();
      const stale = page.getByRole('region', { name: 'Support item luck_charm' });
      await stale.getByLabel('Luck points added', { exact: true }).waitFor();
      const current = (await (
        await page.request.get(api(page, '/content/enhancement.support/luck_charm'))
      ).json()) as {
        row: Record<string, unknown>;
        revision: number;
      };
      const put = await page.request.put(api(page, '/content/enhancement.support/luck_charm'), {
        data: { row: { ...current.row, amount: 15 }, revision: current.revision },
      });
      expect(put.ok()).toBe(true);
      await stale.getByLabel('Luck points added', { exact: true }).fill('20');
      await stale.getByRole('button', { name: 'Apply', exact: true }).click();
      await stale.getByRole('alert').filter({ hasText: 'Someone else saved' }).waitFor();
      expect(
        (await rowOf<{ amount: number }>(page, 'enhancement.support', 'luck_charm')).amount,
      ).toBe(15);

      // The item editor shows the slots its gear gets, and the scrolls that fit it.
      await openSection(page, 'Items');
      await page.locator(`tr[data-item="${gear.id}"]`).click();
      const item = page.getByRole('region', { name: `Item ${gear.id}` });
      const line = item.getByLabel('Scroll slots', { exact: true });
      await line.filter({ hasText: 'Scroll slots: 7' }).waitFor();
      expect(await line.innerText()).toContain('Scroll slots: 7 (from the Enhancement tab)');
      expect(await line.innerText()).toContain('blade_power_intermediate');
      await item.getByLabel('Gear tier', { exact: true }).fill('2');
      expect(await line.innerText()).toContain('Scroll slots: 7');

      expect(errors).toEqual([]);
      await page.close();
    },
  );

  it(
    'gives an NPC the scroll smith role from the NPCs tab and saves the scroll settings',
    { timeout: 120_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await logIn(page);

      await openSection(page, 'NPCs');
      await page.getByRole('button', { name: 'New NPC' }).click();
      const creator = page.getByRole('region', { name: 'NPC creator' });
      await creator.getByLabel('NPC name', { exact: true }).fill('Test Scrollwright');
      await creator.locator('#npc-add-scroll-role').click();
      // The button goes once the role is on.
      await creator.locator('#npc-add-scroll-role').waitFor({ state: 'detached' });
      await creator.getByRole('button', { name: 'Create NPC' }).click();
      await page.getByRole('region', { name: /^NPC \d+$/ }).waitFor();
      const npcs = (await (await page.request.get(api(page, '/content/npcs.npc'))).json()) as {
        rows: { row: { roles: { role: string }[] } }[];
      };
      const smiths = npcs.rows.filter((r) => r.row.roles.some((x) => x.role === 'enhancement'));
      // The opening's three smiths (Tidewick and each capital) and the new one.
      expect(smiths.length).toBe(4);

      // Every field of a scroll, a slot table and a support item is kept (the options the owner
      // wants): the keep-the-slot failure and the level cap save, and so do the helper kinds.
      const put = async (type: string, key: string, patch: Record<string, unknown>) => {
        const cur = (await (
          await page.request.get(api(page, `/content/${type}/${key}`))
        ).json()) as {
          row: Record<string, unknown>;
          revision: number;
        };
        const r = await page.request.put(api(page, `/content/${type}/${key}`), {
          data: { row: { ...cur.row, ...patch }, revision: cur.revision },
        });
        expect(r.ok()).toBe(true);
      };
      await openSection(page, 'Enhancement');
      const first = (await (
        await page.request.get(api(page, '/content/enhancement.scroll'))
      ).json()) as {
        rows: { row: { key: string } }[];
      };
      const key = first.rows[0]!.row.key;
      await put('enhancement.scroll', key, { on_fail: 'keep', max_level: 4 });
      expect(
        await rowOf<{ on_fail: string; max_level: number }>(page, 'enhancement.scroll', key),
      ).toMatchObject({ on_fail: 'keep', max_level: 4 });

      // The menu button setting is in the Settings screen, off by default, and saves.
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      const groups = page.getByRole('navigation', { name: 'Settings groups' });
      await groups.getByRole('button', { name: 'enhancement', exact: true }).click();
      const form = page.getByRole('region', { name: 'enhancement settings' });
      const menu = form.locator('[id="field-menuButton"]');
      await menu.waitFor();
      expect(await menu.isChecked()).toBe(false);
      await menu.check();
      await form.getByRole('button', { name: 'Save enhancement' }).click();
      await form.getByRole('status').filter({ hasText: 'Saved. In effect now.' }).waitFor();
      expect(await ts.server.settings.get('enhancement', enhancementSettingsSchema)).toMatchObject({
        menuButton: true,
        enabled: true,
        worn: true,
      });

      expect(errors).toEqual([]);
      await page.close();
    },
  );
});
