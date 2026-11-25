import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { itemDefs } from '@mmorpg/module-items';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUpWithTwoStep, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

/**
 * One form for every kind of row (P5, block p5a): OK, Cancel and Apply (greyed with no
 * changes), the leave question before a form with changes is replaced or closed or the page
 * left, Delete with the rows that still name the row, and a conflict's choice of theirs or
 * mine; on Crafting and Enhancement, at every size.
 */

const root = resolve(import.meta.dirname, '../..');
const EMAIL = 'form-admin@example.com';
const ORE = 9001;
const BAR = 9002;
const CHARM = 9003;
/** A profession made before the tests, with no name: the list reads "Profession 801". */
const OTHER = 801;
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
  // Three materials, and a profession (801) every test can open.
  const a = { author: 'test' };
  for (const id of [ORE, BAR, CHARM]) {
    await ts.server.content.saveDraft(
      itemDefs,
      itemDefs.schema.parse({ id, kind: 'material', max_stack: 50, value: 10 }),
      a,
    );
  }
  const profession = ts.server.content.typeOf('crafting.profession')!.def;
  await ts.server.content.saveDraft(
    profession,
    profession.schema.parse({ id: OTHER, kind: 'crafting' }) as never,
    a,
  );
  code = (await signUpWithTwoStep(ts, EMAIL)).code;
  await ts.server.executeCommand('accounts.role', { email: EMAIL, role: 'admin' });
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

async function open(
  viewport = { width: 1440, height: 900 },
): Promise<{ page: Page; errors: string[] }> {
  // A page of its own context: a page from browser.newPage() closes without its beforeunload.
  const page = await (await browser.newContext({ viewport })).newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(app.url);
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByLabel('Authenticator code').fill(code());
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('navigation', { name: 'Sections' }).waitFor();
  return { page, errors };
}

const api = (path: string) => new URL(`/api/editor${path}`, app.url).href;
type Stored = { row: Record<string, unknown>; revision: number };
const get = async (page: Page, type: string, key: string | number) =>
  page.request.get(api(`/content/${type}/${key}`));
const stored = async (page: Page, type: string, key: string | number) =>
  (await (await get(page, type, key)).json()) as Stored;
const put = async (
  page: Page,
  type: string,
  key: string | number,
  row: unknown,
  revision: number,
) => {
  const res = await page.request.put(api(`/content/${type}/${key}`), { data: { row, revision } });
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as Stored;
};
const button = (scope: Locator | Page, name: string) =>
  scope.getByRole('button', { name, exact: true });
const leaveDialog = (page: Page) => page.getByRole('alertdialog', { name: 'Discard changes?' });

/** Opens Crafting on a group. */
async function crafting(page: Page, group: RegExp) {
  await openSection(page, 'Crafting');
  const list = page.getByRole('region', { name: 'Crafting' });
  await list
    .getByRole('navigation', { name: 'Crafting groups' })
    .getByRole('button', { name: group })
    .click();
  return list;
}

/** The open profession form, by its name in the list. */
async function openProfession(page: Page, name: string) {
  const list = page.getByRole('region', { name: 'Crafting' });
  await list.locator('tbody tr', { hasText: name }).first().click();
}
/** The text the Text table holds for a key (English). */
async function textOf(page: Page, key: string): Promise<string | undefined> {
  const res = await page.request.get(api('/strings?locale=en'));
  const body = (await res.json()) as {
    rows: { key: string; text?: string; texts?: Record<string, string> }[];
  };
  const row = body.rows.find((r) => r.key === key);
  return row?.text ?? row?.texts?.en;
}

describe('the shared form (P5, p5a)', () => {
  it('applies, asks before leaving, closes with OK, keeps theirs or mine, and deletes after asking', async () => {
    const { page, errors } = await open();
    const list = await crafting(page, /^Professions/);

    // A new profession: OK, Cancel and Apply, Apply on, no Delete; applied, it is saved.
    await button(list, 'New profession').click();
    let form = page.getByRole('region', { name: 'New profession' });
    for (const b of ['OK', 'Cancel', 'Apply']) await button(form, b).waitFor();
    expect(await button(form, 'Apply').isEnabled()).toBe(true);
    expect(await button(form, 'Delete profession').count()).toBe(0);
    await form.getByLabel('Profession name', { exact: true }).fill('Tailoring');
    await button(form, 'Apply').click();
    form = page.getByRole('region', { name: /^Profession \d+$/ });
    await form
      .getByRole('status')
      .filter({ hasText: 'Saved. Publish to put it in the game.' })
      .waitFor();
    const id = Number((await form.getAttribute('aria-label'))!.split(' ')[1]);
    await expect.poll(() => button(form, 'Apply').isEnabled()).toBe(false);
    await button(form, 'Delete profession').waitFor();
    const nameKey = String((await stored(page, 'crafting.profession', id)).row.name);

    // A change not applied: Cancel asks, Keep editing keeps it.
    const nameBox = form.getByLabel('Profession name', { exact: true });
    await nameBox.fill('Tailoring II');
    expect(await button(form, 'Apply').isEnabled()).toBe(true);
    await button(form, 'Cancel').click();
    await leaveDialog(page).getByText('Your changes to Tailoring are not applied yet.').waitFor();
    await button(leaveDialog(page), 'Keep editing').click();
    await leaveDialog(page).waitFor({ state: 'detached' });
    expect(await nameBox.inputValue()).toBe('Tailoring II');
    // Another profession picked in the list asks too; Discard changes opens it.
    const other = OTHER;
    await list.locator(`tbody tr[data-crafting="${other}"]`).waitFor();
    await list.locator(`tbody tr[data-crafting="${other}"]`).click();
    await leaveDialog(page).waitFor();
    await button(leaveDialog(page), 'Discard changes').click();
    await page.getByRole('region', { name: `Profession ${other}` }).waitFor();
    expect(await textOf(page, nameKey)).toBe('Tailoring');

    // OK applies and closes; the list says so and shows the new name.
    await openProfession(page, 'Tailoring');
    form = page.getByRole('region', { name: `Profession ${id}` });
    await form.getByLabel('Profession name', { exact: true }).fill('Weaving');
    await button(form, 'OK').click();
    await form.waitFor({ state: 'detached' });
    await list
      .getByRole('status')
      .filter({ hasText: 'Saved Weaving. Publish to put it in the game.' })
      .waitFor();
    await list.locator(`tbody tr[data-crafting="${id}"]`, { hasText: 'Weaving' }).waitFor();

    // New, with changes: Apply changes applies them, then opens the new form.
    await openProfession(page, 'Weaving');
    form = page.getByRole('region', { name: `Profession ${id}` });
    await form.getByLabel('Top level', { exact: true }).fill('7');
    await button(list, 'New profession').click();
    await button(leaveDialog(page), 'Apply changes').click();
    await page.getByRole('region', { name: 'New profession' }).waitFor();
    expect((await stored(page, 'crafting.profession', id)).row.max_level).toBe(7);

    // A conflict: Load theirs takes their row; Keep mine applies mine over theirs.
    await openProfession(page, 'Weaving');
    form = page.getByRole('region', { name: `Profession ${id}` });
    const top = form.getByLabel('Top level', { exact: true });
    await top.fill('8');
    let theirs = await stored(page, 'crafting.profession', id);
    await put(page, 'crafting.profession', id, { ...theirs.row, max_level: 5 }, theirs.revision);
    await button(form, 'Apply').click();
    await form
      .getByRole('alert')
      .filter({ hasText: 'Someone else saved this profession since you opened it.' })
      .waitFor();
    await button(form, 'Load theirs').click();
    expect(await top.inputValue()).toBe('5');
    await expect.poll(() => button(form, 'Apply').isEnabled()).toBe(false);
    await top.fill('9');
    theirs = await stored(page, 'crafting.profession', id);
    await put(page, 'crafting.profession', id, { ...theirs.row, max_level: 6 }, theirs.revision);
    await button(form, 'Apply').click();
    await button(form, 'Keep mine').click();
    await expect
      .poll(async () => (await stored(page, 'crafting.profession', id)).row.max_level)
      .toBe(9);

    // Delete asks first, with the rows that still name it.
    const recipe = 802;
    await put(
      page,
      'crafting.recipe',
      recipe,
      { id: recipe, profession: id, product: BAR, ingredients: [{ item: ORE, quantity: 1 }] },
      0,
    );
    await button(form, 'Delete profession').click();
    const ask = page.getByRole('alertdialog', { name: 'Delete profession Weaving?' });
    await ask.getByText('1 row still names it').waitFor();
    await ask.getByText(`crafting.recipe ${recipe}`).waitFor();
    await button(ask, 'Keep it').click();
    await ask.waitFor({ state: 'detached' });
    expect((await get(page, 'crafting.profession', id)).status()).toBe(200);
    await button(form, 'Delete profession').click();
    await button(ask, 'Delete').click();
    await form.waitFor({ state: 'detached' });
    await list
      .getByRole('status')
      .filter({ hasText: 'Deleted Weaving. Publish to take it out of the game.' })
      .waitFor();
    expect((await stored(page, 'crafting.profession', id)).row).toBeNull();
    expect(errors).toEqual([]);
    await page.close();
  }, 240_000);

  it('asks before the page is left with changes, and not after they are applied', async () => {
    const { page } = await open();
    await crafting(page, /^Professions/);
    await openProfession(page, 'Profession 801');
    const form = page.getByRole('region', { name: 'Profession 801' });
    // Typed with the keys: the browser asks before leaving only after a person's gesture.
    await form.getByLabel('Top level', { exact: true }).click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('41');
    await expect.poll(() => button(form, 'Apply').isEnabled()).toBe(true);
    const asked: string[] = [];
    page.on('dialog', (d) => {
      asked.push(d.type());
      void d.dismiss();
    });
    await page.close({ runBeforeUnload: true });
    await expect.poll(() => asked).toEqual(['beforeunload']);

    const second = await open();
    await crafting(second.page, /^Professions/);
    await openProfession(second.page, 'Profession 801');
    const again = second.page.getByRole('region', { name: 'Profession 801' });
    await again.getByLabel('Top level', { exact: true }).fill('4');
    await button(again, 'Apply').click();
    await expect.poll(() => button(again, 'Apply').isEnabled()).toBe(false);
    const none: string[] = [];
    second.page.on('dialog', (d) => {
      none.push(d.type());
      void d.dismiss();
    });
    await second.page.close({ runBeforeUnload: true });
    expect(none).toEqual([]);
  }, 120_000);

  it('opens a row of each of the seven kinds with no changes: Apply is greyed', async () => {
    const { page, errors } = await open();
    await put(page, 'crafting.recipe', 811, { id: 811, profession: 801, product: BAR }, 0);
    await put(page, 'crafting.node', 812, { id: 812, profession: 801, item: ORE }, 0);
    await put(page, 'crafting.disassembly', 813, { id: 813, gold: 5 }, 0);
    await put(
      page,
      'enhancement.scroll',
      'test_scroll',
      {
        key: 'test_scroll',
        family: 'testfam',
        item: CHARM,
        stat: 'str',
        fits: ['weapon'],
        gains: [{ tier: 0, gain: 1 }],
      },
      0,
    );
    await put(
      page,
      'enhancement.slots',
      'test_slots',
      { key: 'test_slots', equip_types: ['weapon'], by_tier: [{ tier: 0, slots: 3 }] },
      0,
    );
    await put(
      page,
      'enhancement.support',
      'test_support',
      { key: 'test_support', item: ORE, kind: 'protect' },
      0,
    );
    const greyed = async (region: string) => {
      const form = page.getByRole('region', { name: region });
      await form.waitFor();
      await expect.poll(() => button(form, 'Apply').isEnabled(), { message: region }).toBe(false);
    };
    for (const [group, rowId, region] of [
      [/^Recipes/, 811, 'Recipe 811'],
      [/^Professions/, 801, 'Profession 801'],
      [/^Gathering/, 812, 'Node 812'],
      [/^Disassembly/, 813, 'Table 813'],
    ] as const) {
      const list = await crafting(page, group);
      await list.locator(`tbody tr[data-crafting="${rowId}"]`).click();
      await greyed(region);
    }
    await openSection(page, 'Enhancement');
    const parts = page.getByRole('navigation', { name: 'Enhancement parts' });
    await page.locator('tr[data-family="testfam/str"]').click();
    await page.locator('tr[data-scroll="test_scroll"]').click();
    await greyed('Scroll test_scroll');
    await parts.getByRole('button', { name: 'Slots' }).click();
    await page.locator('tr[data-slots="test_slots"]').click();
    await greyed('Slot table test_slots');
    await parts.getByRole('button', { name: 'Support items' }).click();
    await page.locator('tr[data-support="test_support"]').click();
    await greyed('Support item test_support');
    expect(errors).toEqual([]);
    await page.close();
  }, 120_000);
});

type Box = { x: number; y: number; width: number; height: number };
const inside = (b: Box, w: number, h: number) =>
  b.x >= 0 && b.y >= 0 && b.x + b.width <= w + 0.5 && b.y + b.height <= h + 0.5;
const overlap = (a: Box, b: Box) =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0.5 &&
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0.5;
const within = (a: Box, b: Box) =>
  a.x >= b.x - 0.5 &&
  a.y >= b.y - 0.5 &&
  a.x + a.width <= b.x + b.width + 0.5 &&
  a.y + a.height <= b.y + b.height + 0.5;

describe('the shared form at every size', () => {
  for (const [n, size] of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1024, height: 768 },
    { width: 1440, height: 900 },
  ].entries()) {
    it(`keeps its buttons and the leave question on the screen at ${size.width}x${size.height}`, async () => {
      const { page, errors } = await open(size);
      await crafting(page, /^Professions/);
      await openProfession(page, 'Profession 801');
      const form = page.getByRole('region', { name: 'Profession 801' });
      const top = form.getByLabel('Top level', { exact: true });
      // A value of its own at each size, so it is a change whatever the last size left.
      await top.fill(String(60 + n));
      const boxes: Box[] = [];
      for (const name of ['OK', 'Cancel', 'Apply', 'Delete profession']) {
        const b = button(form, name);
        await b.scrollIntoViewIfNeeded();
        const box = (await b.boundingBox())!;
        const frame = (await form.boundingBox())!;
        expect(inside(box, size.width, size.height), `${name} on the screen`).toBe(true);
        expect(within(box, frame), `${name} inside the form ${JSON.stringify([box, frame])}`).toBe(
          true,
        );
        boxes.push(box);
      }
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          expect(overlap(boxes[i]!, boxes[j]!), `buttons ${i} and ${j}`).toBe(false);
        }
      }
      await button(form, 'Apply').click();
      const status = form.getByRole('status').filter({ hasText: 'Saved.' });
      await status.waitFor();
      await status.scrollIntoViewIfNeeded();
      const said = (await status.boundingBox())!;
      for (const name of ['OK', 'Cancel', 'Apply', 'Delete profession']) {
        expect(overlap(said, (await button(form, name).boundingBox())!), name).toBe(false);
      }
      await top.fill(String(70 + n));
      await button(form, 'Cancel').click();
      const dialog = leaveDialog(page);
      await dialog.waitFor();
      expect(inside((await dialog.boundingBox())!, size.width, size.height)).toBe(true);
      const three: Box[] = [];
      for (const name of ['Apply changes', 'Discard changes', 'Keep editing']) {
        const box = (await button(dialog, name).boundingBox())!;
        expect(inside(box, size.width, size.height), name).toBe(true);
        three.push(box);
      }
      for (let i = 0; i < 3; i++) {
        for (let j = i + 1; j < 3; j++) expect(overlap(three[i]!, three[j]!)).toBe(false);
      }
      await button(dialog, 'Discard changes').click();
      expect(errors).toEqual([]);
      await page.close();
    }, 90_000);
  }
});
