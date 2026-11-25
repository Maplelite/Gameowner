import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContext, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { objectSets, tilesets } from '@mmorpg/module-core-world';
import { itemDefs } from '@mmorpg/module-items';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { openSection } from '../support/editor.js';
import { ApiError } from '../../packages/editor/src/api.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * Edit in Painter, and what Painter saves (p34, Painter's requests R3 and R4): a tileset and an
 * object set open in Painter from the Assets tab and the tileset editor, and every list a
 * Painter save touches reads again in place, while an editor already open on a row is never
 * overwritten. "Painter saves" is done as Painter does it: the picture into the library, the
 * row as a draft, then Painter's message from a tab of Painter's address.
 */

const root = resolve(import.meta.dirname, '../..');
const DEMO_TILES = resolve(root, 'packages/client-web/public/assets/lpc-tiles/demo.png');
const DEMO_OBJECTS = resolve(root, 'packages/client-web/public/assets/lpc-objects/demo-objects');
const TILES = resolve(root, 'assets/lpc-packs/lpc-base-assets/tiles');
const DESIGNER = 'painter-user@example.com';
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
const a = { author: 'test' };
/** What the editor says when a save is refused because the row changed since it was read. */
const CONFLICT = new ApiError(409, { error: 'conflict' }).message;

/** The oak of the demo object atlas, as an object of a set. */
function oakOf(): Record<string, unknown> {
  const meta = JSON.parse(readFileSync(`${DEMO_OBJECTS}.json`, 'utf8')) as {
    objects: Record<string, { label: string; kind: string; sprite: unknown; foot: unknown }>;
  };
  const oak = meta.objects.oak!;
  return { id: 'oak', label: oak.label, kind: oak.kind, sprite: oak.sprite, foot: oak.foot };
}

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  expect((await ts.server.content.publish(a)).issues).toEqual([]);
  await signUp(ts, DESIGNER);
  await ts.server.executeCommand('accounts.role', { email: DESIGNER, role: 'designer' });
  // A tileset and an object set before the editor opens.
  const meadow = (await ts.server.assets.put(readFileSync(DEMO_TILES), 'image/png')).hash;
  await ts.server.content.saveDraft(
    tilesets,
    tilesets.schema.parse({ key: 'meadow', image: meadow, columns: 8, rows: 8, cell_px: 32 }),
    a,
  );
  const atlas = readFileSync(`${DEMO_OBJECTS}.png`);
  const meta = JSON.parse(readFileSync(`${DEMO_OBJECTS}.json`, 'utf8')) as {
    width: number;
    height: number;
  };
  const objectsPicture = (await ts.server.assets.put(atlas, 'image/png')).hash;
  await ts.server.content.saveDraft(
    objectSets,
    objectSets.schema.parse({
      key: 'woods',
      image: objectsPicture,
      width: meta.width,
      height: meta.height,
      objects: [oakOf()],
    }),
    a,
  );
  // A named picture in the library (for Make tileset), and an item for the Items tab.
  await ts.server.assets.put(readFileSync(resolve(TILES, 'grassalt.png')), 'image/png', {
    name: 'grass-picture',
    tags: [],
  });
  await ts.server.content.saveDraft(
    itemDefs,
    itemDefs.schema.parse({ id: 9001, kind: 'equipment', equip_type: 'weapon' }),
    a,
  );
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

/** A context whose Painter tabs load a plain page (Painter itself is not under test). */
async function context(
  viewport = { width: 1440, height: 900 },
  painter?: false,
): Promise<{ ctx: BrowserContext; page: Page; errors: string[] }> {
  const ctx = await browser.newContext({ viewport });
  await ctx.route('**/painter/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Painter</title>' }),
  );
  if (painter === false) {
    // The server's own answer, with Painter not served to this account.
    await ctx.route('**/api/editor/access', async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as Record<string, unknown>;
      await route.fulfill({ response: res, json: { ...body, painter: false } });
    });
  }
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(app.url);
  await page.getByLabel('Email').fill(DESIGNER);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.getByRole('navigation', { name: 'Sections' }).waitFor();
  return { ctx, page, errors };
}

/** Painter's message, from a tab of Painter's address in the same browser. */
async function tell(ctx: BrowserContext, contentType: string, key: string, revision: number) {
  const tab = await ctx.newPage();
  await tab.goto(`${app.url}/painter/`);
  await tab.evaluate(
    ([c, k, r]) =>
      new BroadcastChannel('kichicreator').postMessage({
        type: 'content-saved',
        contentType: c,
        key: k,
        revision: r,
        from: 'painter',
      }),
    [contentType, key, revision] as const,
  );
  await tab.close();
}

/** A picture into the library, as Painter puts it there. */
async function picture(file: string, name: string): Promise<string> {
  const put = await ts.server.assets.put(readFileSync(file), 'image/png', {
    name,
    tags: ['painter'],
  });
  return put.hash;
}

/** Painter saves a tileset: its picture, the row, then its message. */
async function painterTileset(ctx: BrowserContext, key: string, file: string, n: number) {
  const image = await picture(file, `painter-${key}`);
  const saved = await ts.server.content.saveDraft(
    tilesets,
    tilesets.schema.parse({ key, image, columns: n, rows: n, cell_px: 32 }),
    a,
  );
  await tell(ctx, 'core-world.tileset', key, saved.revision);
}

/** The new tab an Edit in Painter button opens, and the row it asks Painter for. */
async function opens(ctx: BrowserContext, button: Locator): Promise<string | null> {
  const [tab] = await Promise.all([ctx.waitForEvent('page'), button.click()]);
  await tab.waitForLoadState();
  const url = new URL(tab.url());
  expect(url.pathname).toBe('/painter/');
  await tab.close();
  return url.searchParams.get('open');
}

describe('Edit in Painter', () => {
  it('opens a tileset and an object set in Painter, and only where Painter is served', async () => {
    const { ctx, page, errors } = await context();
    await openSection(page, 'Assets');
    const meadow = page.locator('li[data-tileset="meadow"]');
    expect(await opens(ctx, meadow.getByRole('button', { name: 'Edit in Painter' }))).toBe(
      'core-world.tileset:meadow',
    );
    const woods = page.locator('li[data-object-set="woods"]');
    expect(await opens(ctx, woods.getByRole('button', { name: 'Edit in Painter' }))).toBe(
      'core-world.object-set:woods',
    );
    // The tileset editor's header, for a saved tileset.
    await meadow.getByRole('button', { name: 'meadow' }).click();
    const header = page.locator('.tileset-editor header');
    expect(await opens(ctx, header.getByRole('button', { name: 'Edit in Painter' }))).toBe(
      'core-world.tileset:meadow',
    );
    await header.getByRole('button', { name: 'Back' }).click();
    // A tileset made from a picture and not saved yet has no row for Painter.
    await page.getByRole('button', { name: 'Make tileset' }).first().click();
    await page.locator('.tileset-editor').waitFor();
    expect(
      await page
        .locator('.tileset-editor')
        .getByRole('button', { name: 'Edit in Painter' })
        .count(),
    ).toBe(0);
    expect(errors).toEqual([]);
    await ctx.close();

    // Painter not served to this account: no button anywhere.
    const off = await context(undefined, false);
    await openSection(off.page, 'Assets');
    await off.page.locator('li[data-tileset="meadow"]').waitFor();
    await off.page.locator('li[data-object-set="woods"]').waitFor();
    expect(await off.page.getByRole('button', { name: 'Edit in Painter' }).count()).toBe(0);
    expect(off.errors).toEqual([]);
    await off.ctx.close();
  }, 120_000);

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    it(`fits at ${viewport.width}x${viewport.height}: whole on the screen, in its panel, on no other control`, async () => {
      const { ctx, page, errors } = await context(viewport);
      await openSection(page, 'Assets');
      await page.locator('li[data-tileset="meadow"]').waitFor();
      const rows = [
        page.locator('li[data-tileset="meadow"]'),
        page.locator('li[data-object-set="woods"]'),
      ];
      const check = async (holder: Locator) => {
        const button = holder.getByRole('button', { name: 'Edit in Painter' });
        // There first, so the check cannot pass on none (the header's waits for the revision).
        await button.waitFor();
        expect(await button.count()).toBe(1);
        await button.scrollIntoViewIfNeeded();
        const fit = await button.evaluate((el) => {
          // The page's own objects, typed here (the tests have no DOM types).
          interface Box {
            left: number;
            top: number;
            right: number;
            bottom: number;
          }
          interface Node {
            parentElement: Node | null;
            getBoundingClientRect(): Box;
            querySelectorAll(s: string): ArrayLike<Node>;
          }
          const g = globalThis as unknown as {
            innerWidth: number;
            innerHeight: number;
            document: { body: Node };
            getComputedStyle(n: Node): { overflowX: string; overflowY: string };
          };
          const b = el as unknown as Node;
          const r = b.getBoundingClientRect();
          let panel: Node | null = b.parentElement;
          while (panel && panel !== g.document.body) {
            const st = g.getComputedStyle(panel);
            if (/(auto|scroll)/.test(st.overflowY + st.overflowX)) break;
            panel = panel.parentElement;
          }
          const p = (panel ?? g.document.body).getBoundingClientRect();
          const inside = (o: Box) =>
            r.left >= o.left - 0.5 &&
            r.top >= o.top - 0.5 &&
            r.right <= o.right + 0.5 &&
            r.bottom <= o.bottom + 0.5;
          const others = Array.from(b.parentElement!.querySelectorAll('button, a, input')).filter(
            (e) => e !== b,
          );
          const hits = others.filter((e) => {
            const o = e.getBoundingClientRect();
            return (
              Math.min(r.right, o.right) - Math.max(r.left, o.left) > 0.5 &&
              Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top) > 0.5
            );
          });
          return {
            screen: inside({ left: 0, top: 0, right: g.innerWidth, bottom: g.innerHeight }),
            panel: inside(p),
            hits: hits.length,
          };
        });
        expect(fit).toEqual({ screen: true, panel: true, hits: 0 });
      };
      for (const row of rows) await check(row);
      await page
        .locator('li[data-tileset="meadow"]')
        .getByRole('button', { name: 'meadow' })
        .click();
      await check(page.locator('.tileset-editor header .actions'));
      expect(errors).toEqual([]);
      await ctx.close();
    }, 120_000);
  }

  it('the map editor offers the tileset and object set Painter saved, without leaving the map', async () => {
    const { ctx, page, errors } = await context();
    await openSection(page, 'Maps');
    await page.locator('[data-map-row="1"]').click();
    await page.getByTestId('map-canvas').waitFor({ timeout: 30_000 });
    await painterTileset(ctx, 'ruins', resolve(TILES, 'castlefloors.png'), 10);
    // An object set grove with one object, a pine.
    const atlas = await picture(`${DEMO_OBJECTS}.png`, 'painter-grove');
    const meta = JSON.parse(readFileSync(`${DEMO_OBJECTS}.json`, 'utf8')) as {
      width: number;
      height: number;
    };
    const grove = await ts.server.content.saveDraft(
      objectSets,
      objectSets.schema.parse({
        key: 'grove',
        image: atlas,
        width: meta.width,
        height: meta.height,
        objects: [{ ...oakOf(), id: 'pine', label: 'Pine' }],
      }),
      a,
    );
    await tell(ctx, 'core-world.object-set', 'grove', grove.revision);
    await page
      .getByRole('tablist', { name: 'Tilesets' })
      .getByRole('tab', { name: 'ruins' })
      .waitFor();
    // The grove set's objects are in the picker: search finds them across every set.
    await page.getByLabel('Find an object').fill('Pine');
    await page
      .getByRole('listbox', { name: 'Objects' })
      .getByRole('option', { name: 'Pine' })
      .waitFor();
    expect(errors).toEqual([]);
    await ctx.close();
  }, 120_000);

  it('the Assets tab reloads, and an object set editor open on woods is never overwritten', async () => {
    const { ctx, page, errors } = await context();
    await openSection(page, 'Assets');
    const woods = page.locator('li[data-object-set="woods"]');
    await woods.getByRole('button', { name: 'woods' }).click();
    const editor = page.locator('.set-editor');
    await editor.waitFor();
    await painterTileset(ctx, 'dirt', resolve(TILES, 'dirt.png'), 3);
    await page.locator('li[data-tileset="dirt"]').waitFor();
    await page.locator('li.asset-card[data-asset="painter-dirt"]').waitFor();
    // Painter saves woods again, with a second object, from the revision it read.
    const [read] = (await ts.server.content.drafts(objectSets)).filter(
      (r) => r.row.key === 'woods',
    );
    const again = await ts.server.content.saveDraft(
      objectSets,
      { ...read!.row, objects: [...read!.row.objects, { ...read!.row.objects[0]!, id: 'oak2' }] },
      { ...a, expectedRevision: read!.revision },
    );
    await tell(ctx, 'core-world.object-set', 'woods', again.revision);
    await woods.getByText('2 objects').waitFor();
    // The editor still open on woods saves what it read: refused, not an overwrite.
    await editor.getByRole('button', { name: 'Save object set' }).click();
    // Refused as a revision conflict: the editor says what the editor's API says for a 409.
    const said = editor.locator(':scope > span.muted');
    await expect.poll(async () => (await said.textContent())?.trim()).toBeTruthy();
    expect((await said.textContent())?.trim()).toBe(CONFLICT);
    const [now] = (await ts.server.content.drafts(objectSets)).filter((r) => r.row.key === 'woods');
    expect(now!.row.objects).toHaveLength(2);
    expect(errors).toEqual([]);
    await ctx.close();
  }, 120_000);

  it('Items, the icon picker, the object creator and the Content tab reload', async () => {
    const { ctx, page, errors } = await context();
    await openSection(page, 'Items');
    const first = page.locator('tr[data-item]').first();
    await first.waitFor();
    const id = Number(await first.getAttribute('data-item'));
    await first.click();
    const itemEditor = page.getByRole('region', { name: `Item ${id}` });
    await itemEditor
      .getByRole('navigation', { name: 'Icon source' })
      .getByRole('button', { name: 'Your images' })
      .click();
    // Painter gives the item an icon.
    const cup = await picture(resolve(TILES, 'cup.png'), 'painter-cup');
    const live = (await ts.server.content.drafts(itemDefs)).find((r) => r.row.id === id)!;
    const saved = await ts.server.content.saveDraft(itemDefs, { ...live.row, icon: cup }, a);
    await tell(ctx, 'items.item', String(id), saved.revision);
    await expect
      .poll(() => page.locator(`tr[data-item="${id}"] img.item-icon`).getAttribute('src'))
      .toContain(cup);
    await itemEditor
      .getByRole('listbox', { name: 'Your images' })
      .getByRole('option', { name: 'painter-cup' })
      .waitFor();

    // The object creator's pictures.
    await openSection(page, 'Object creator');
    await page.locator('li[data-source-name]').first().waitFor();
    // Painter saves a tileset: the picture, the row, then its message with the row's revision.
    await painterTileset(ctx, 'barrel', resolve(TILES, 'barrel.png'), 2);
    await page.locator('li[data-source-name="painter-barrel"]').waitFor();

    // The Content tab showing tilesets.
    await openSection(page, 'Content');
    await page
      .getByRole('navigation', { name: 'Content types' })
      .getByRole('button', { name: 'tileset', exact: true })
      .click();
    await page.locator('tr[data-key="meadow"]').waitFor();
    await painterTileset(ctx, 'grass2', resolve(TILES, 'grass.png'), 3);
    await page.locator('tr[data-key="grass2"]').waitFor();
    expect(errors).toEqual([]);
    await ctx.close();
  }, 120_000);

  it('a reload that answers after another type is picked never shows its rows there', async () => {
    const { ctx, page, errors } = await context();
    await openSection(page, 'Content');
    const types = page.getByRole('navigation', { name: 'Content types' });
    await types.getByRole('button', { name: 'tileset', exact: true }).click();
    await page.locator('tr[data-key="meadow"]').waitFor();
    // The tilesets' reload Painter's save asks for is held until another type is shown.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let asked!: () => void;
    const reloading = new Promise<void>((r) => (asked = r));
    await page.route('**/api/editor/content/core-world.tileset', async (route) => {
      asked();
      await held;
      await route.continue();
    });
    await painterTileset(ctx, 'late', resolve(TILES, 'grass.png'), 3);
    await reloading;
    await types.getByRole('button', { name: 'item', exact: true }).click();
    await page.locator('tr[data-key="9001"]').waitFor();
    // Now the late answer arrives, and the page has had frames to show it.
    const answered = page.waitForResponse('**/api/editor/content/core-world.tileset');
    release();
    await (await answered).finished();
    await page.evaluate(
      'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done))))',
    );
    expect(await page.locator('.rows-head h2').textContent()).toBe('items.item');
    expect(await page.locator('tr[data-key="meadow"]').count()).toBe(0);
    expect(await page.locator('tr[data-key="late"]').count()).toBe(0);
    expect(await page.locator('tr[data-key="9001"]').count()).toBe(1);
    expect(errors).toEqual([]);
    await ctx.close();
  }, 120_000);
});
