import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * The map editor on a touch screen (owner, 19 November: "It should feel responsive, im
 * primarily using an iPad pro 13inch and Samsung galaxy s25 ultra"; "Landscape"; "needing to
 * zoom, access tools quickly and better organization"). With a map open the map has the
 * screen: the menu bars step aside, one slim bar, the tool groups in a rail, zoom buttons on the
 * map, the tiles and what is placed in a panel from the right. Every control, menu and panel is
 * wholly on the screen and none overlaps another, in landscape and portrait on both devices;
 * two fingers zoom, one finger paints, the hand button makes one finger move the map.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
const ADMIN = 'touch-maker@example.com';

const DEVICES = [
  { name: 'Galaxy S25 Ultra, landscape', width: 891, height: 412 },
  { name: 'Galaxy S25 Ultra, portrait', width: 412, height: 891 },
  { name: 'iPad Pro 13, landscape', width: 1376, height: 1032 },
  { name: 'iPad Pro 13, portrait', width: 1032, height: 1376 },
];

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  ts = testServer(
    await loadEnabledModules(sources, await readModulesFile(resolve(root, 'modules.json'))),
  );
  await ts.server.start();
  await ts.server.seed();
  const cookie = await signUp(ts, ADMIN);
  await ts.server.executeCommand('accounts.role', { email: ADMIN, role: 'admin' });
  // An object set from the repository's packs, for the object picker and Scatter.
  const call = async (method: string, path: string, body: unknown) => {
    const res = await fetch(ts.server.url(`/api/editor${path}`), {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(res.status, `${method} ${path}: ${await res.clone().text()}`).toBe(200);
    return (await res.json()) as Record<string, unknown>;
  };
  const dir = resolve(root, 'packages/client-web/public/assets/lpc-objects');
  const atlas = JSON.parse(readFileSync(resolve(dir, 'demo-objects.json'), 'utf8')) as {
    width: number;
    height: number;
    objects: Record<string, { label: string; kind: string; sprite: unknown; foot: unknown }>;
  };
  const { asset } = (await call('POST', '/assets', {
    name: 'Objects',
    data: readFileSync(resolve(dir, 'demo-objects.png')).toString('base64'),
  })) as { asset: { hash: string } };
  await call('PUT', '/content/core-world.object-set/props', {
    row: {
      key: 'props',
      name: 'Props',
      image: asset.hash,
      width: atlas.width,
      height: atlas.height,
      objects: ['chest', 'chest-open'].map((id) => {
        const o = atlas.objects[id]!;
        return { id, label: o.label, kind: o.kind, sprite: o.sprite, foot: o.foot };
      }),
    },
    revision: 0,
  });
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
  const warm = await browser.newPage();
  await warm.goto(app.url, { timeout: 120_000 });
  await warm.getByLabel('Email').waitFor({ timeout: 120_000 });
  await warm.close();
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

async function openMap(size: { width: number; height: number }): Promise<Page> {
  const context = await browser.newContext({
    viewport: size,
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(app.url);
  await page.getByLabel('Email').fill(ADMIN);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.getByRole('navigation', { name: 'Sections' }).waitFor();
  await page.locator('.map-tree .map-open').first().click();
  await page.getByTestId('map-canvas').waitFor();
  return page;
}

/** Picks what to work on in the rail (owner, 19 November): its tools come with it. */
async function workOn(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: /^Working on:/ }).click();
  await page
    .getByRole('radiogroup', { name: 'Work on' })
    .getByRole('radio', { name, exact: true })
    .click();
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
const inside = (b: Box, w: number, h: number) =>
  b.x >= -0.5 && b.y >= -0.5 && b.x + b.width <= w + 0.5 && b.y + b.height <= h + 0.5;
const overlap = (a: Box, b: Box) =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0.5 &&
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0.5;

/** The visible buttons under `scope`, with their names and boxes. */
async function buttons(scope: Locator): Promise<{ name: string; box: Box }[]> {
  const out: { name: string; box: Box }[] = [];
  const all = scope.locator('button');
  for (let i = 0; i < (await all.count()); i++) {
    const el = all.nth(i);
    if (!(await el.isVisible())) continue;
    const name = (await el.getAttribute('aria-label')) ?? (await el.innerText()).trim();
    out.push({ name, box: (await el.boundingBox())! });
  }
  return out;
}

/** Every control is on the screen and no two overlap. */
function expectClear(list: { name: string; box: Box }[], size: { width: number; height: number }) {
  for (const c of list) expect(inside(c.box, size.width, size.height), c.name).toBe(true);
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++)
      expect(overlap(list[i]!.box, list[j]!.box), `${list[i]!.name} / ${list[j]!.name}`).toBe(
        false,
      );
}

const zoomOf = async (page: Page) =>
  Number(await page.getByTestId('map-canvas').getAttribute('data-zoom'));

/** Sends touch pointer events to the canvas: fingers down at `from`, moved to `to`, lifted. */
async function fingers(
  page: Page,
  from: [number, number][],
  to: [number, number][],
): Promise<void> {
  await page.getByTestId('map-canvas').evaluate(
    (el, { from, to }) => {
      // Browser code: the test files are typed without the DOM's pointer events.
      const Pointer = (
        globalThis as unknown as { PointerEvent: new (t: string, o: object) => Event }
      ).PointerEvent;
      const send = (type: string, id: number, [x, y]: [number, number]) =>
        el.dispatchEvent(
          new Pointer(type, {
            pointerId: id + 10,
            pointerType: 'touch',
            isPrimary: id === 0,
            clientX: x,
            clientY: y,
            button: 0,
            buttons: type === 'pointerup' ? 0 : 1,
            bubbles: true,
          }),
        );
      from.forEach((p, i) => send('pointerdown', i, p));
      for (let s = 1; s <= 5; s++)
        from.forEach((p, i) =>
          send('pointermove', i, [
            p[0] + ((to[i]![0] - p[0]) * s) / 5,
            p[1] + ((to[i]![1] - p[1]) * s) / 5,
          ]),
        );
      to.forEach((p, i) => send('pointerup', i, p));
    },
    { from, to },
  );
}

describe('the map editor on a touch screen', () => {
  for (const size of DEVICES) {
    it(`gives the map the screen, with every control clear (${size.name})`, async () => {
      const page = await openMap(size);
      // The menu bars and the map list step aside while a map is open.
      await expect.poll(() => page.locator('header.menubar').isVisible()).toBe(false);
      expect(await page.getByRole('navigation', { name: 'Sections' }).isVisible()).toBe(false);
      expect(await page.locator('.map-tree').isVisible()).toBe(false);
      // The map has most of the screen.
      const canvas = (await page.getByTestId('map-canvas').boundingBox())!;
      expect(canvas.width * canvas.height).toBeGreaterThan(size.width * size.height * 0.6);

      // The bar, the rail and the zoom buttons (the panels scroll, so only their own box counts).
      const editor = page.locator('.map-editor');
      const controls = [
        ...(await buttons(editor.locator('.map-bar'))),
        ...(await buttons(editor.locator('.map-rail'))),
        ...(await buttons(editor.locator('.map-zoom'))),
        ...(await buttons(editor.locator('.map-layers'))),
      ];
      expect(controls.length).toBeGreaterThanOrEqual(14);
      expectClear(controls, size);

      // Each tool group's tools, the ⋯ menu, and both panels: on the screen, nothing overlapping.
      for (const [layer, group] of [
        ['Ground', 'Paint'],
        ['Walls, cliffs and roofs', 'Shape'],
        ['Objects', 'Place'],
      ] as const) {
        await workOn(page, layer);
        await page.locator('.rail-button', { hasText: group }).click();
        const flyout = page.getByRole('radiogroup', { name: `${group} tools` });
        await flyout.waitFor();
        expectClear(await buttons(flyout), size);
        await page.locator('.rail-button', { hasText: group }).click();
        await expect.poll(() => flyout.count()).toBe(0);
      }
      await page.getByRole('button', { name: 'More map actions' }).click();
      const menu = page.locator('.map-bar-menu');
      expectClear(await buttons(menu), size);
      for (const name of ['Copy', 'Paste', 'Map properties', 'Play from here', 'Publish', 'Off'])
        expect(await menu.getByRole(name === 'Off' ? 'radio' : 'button', { name }).count()).toBe(1);
      await page.getByRole('button', { name: 'More map actions' }).click();
      for (const [name, panel] of [
        ['Tiles and brush', '.map-tools'],
        ['On this map', '.map-side'],
      ] as const) {
        const toggle = page.locator('.map-bar').getByRole('button', { name, exact: true });
        if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
        const box = (await page.locator(`.map-editor > ${panel}`).boundingBox())!;
        expect(inside(box, size.width, size.height), name).toBe(true);
        // The buttons on the map stay clear of the open panel, and its fields stay inside it.
        expectClear(
          [
            ...(await buttons(editor.locator('.map-zoom'))),
            ...(await buttons(editor.locator('.map-layers'))),
            { name: `${name} panel`, box },
          ],
          size,
        );
        for (const f of await buttons(page.locator(`.map-editor > ${panel}`)))
          expect(f.box.x + f.box.width <= box.x + box.width + 1, `${name}: ${f.name}`).toBe(true);
        await toggle.click();
        await expect.poll(() => page.locator(`.map-editor > ${panel}`).isVisible()).toBe(false);
      }

      // Back to maps brings the menu bars back.
      await page.getByRole('button', { name: 'Back to maps' }).click();
      await expect.poll(() => page.locator('header.menubar').isVisible()).toBe(true);
      await page.context().close();
    }, 120_000);
  }

  it('zooms with two fingers and the buttons, paints with one, and moves with the hand', async () => {
    const page = await openMap(DEVICES[0]!);
    const c = (await page.getByTestId('map-canvas').boundingBox())!;
    const mx = c.x + c.width / 2;
    const my = c.y + c.height / 2;
    const start = await zoomOf(page);

    // Two fingers spread apart: zoom in, and nothing is painted.
    await fingers(
      page,
      [
        [mx - 40, my],
        [mx + 40, my],
      ],
      [
        [mx - 100, my],
        [mx + 100, my],
      ],
    );
    await expect.poll(() => zoomOf(page)).toBeGreaterThan(start * 1.5);
    expect(await page.getByRole('button', { name: 'Undo' }).isDisabled()).toBe(true);

    // The buttons zoom out and fit the whole map.
    const before = await zoomOf(page);
    await page.getByRole('button', { name: 'Zoom out' }).click();
    await expect.poll(() => zoomOf(page)).toBeLessThan(before);
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await page.getByRole('button', { name: 'Fit the map' }).click();
    await expect.poll(() => zoomOf(page)).toBeLessThan(before);

    // The hand: one finger moves the map and paints nothing.
    await page.getByRole('button', { name: 'Move the map with one finger' }).click();
    await fingers(page, [[mx, my]], [[mx + 80, my + 40]]);
    expect(await page.getByRole('button', { name: 'Undo' }).isDisabled()).toBe(true);
    await page.getByRole('button', { name: 'Move the map with one finger' }).click();

    // One finger paints with the brush.
    await fingers(page, [[mx, my]], [[mx + 60, my]]);
    await expect.poll(() => page.getByRole('button', { name: 'Undo' }).isDisabled()).toBe(false);
    await page.context().close();
  }, 120_000);

  it('finds, stars and remembers NPCs to place, its section first', async () => {
    const page = await openMap(DEVICES[2]!);
    // Working on NPCs picks the NPC tool: it is the layer's place tool.
    await workOn(page, 'NPCs');
    // The NPC tool opens the panel with its picker at the top.
    const panel = page.locator('.map-editor > .map-tools');
    await expect.poll(() => panel.isVisible()).toBe(true);
    const first = await panel.evaluate((el) =>
      [...el.children]
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
        .find((c) => c.getBoundingClientRect().height > 0 && c.tagName === 'SECTION')
        ?.getAttribute('aria-label'),
    );
    expect(first).toBe('NPCs');
    for (const name of ['Baker Rowan', 'Guard Ilse']) {
      await page.getByLabel('New NPC name').fill(name);
      await page.getByRole('button', { name: 'Make NPC' }).click();
      await page.getByRole('option', { name }).waitFor();
    }
    const list = page.getByRole('listbox', { name: 'NPCs' });
    // Search narrows the list.
    await page.getByLabel('Find an NPC').fill('guard');
    await expect
      .poll(() => list.getByRole('option').allInnerTexts())
      .toEqual([expect.stringContaining('Guard Ilse')]);
    await page.getByLabel('Find an NPC').fill('');
    // A star keeps one in Favourites; a pick puts one in Recent.
    await page.getByRole('button', { name: 'Favourite Baker Rowan' }).click();
    await page
      .getByRole('radiogroup', { name: 'Show NPCs' })
      .getByRole('radio', { name: 'Favourites' })
      .click();
    await expect.poll(() => list.getByRole('option').count()).toBe(1);
    expect(await list.getByRole('option').innerText()).toContain('Baker Rowan');
    await page
      .getByRole('radiogroup', { name: 'Show NPCs' })
      .getByRole('radio', { name: 'All' })
      .click();
    await list.getByRole('option', { name: 'Guard Ilse' }).click();
    await page
      .getByRole('radiogroup', { name: 'Show NPCs' })
      .getByRole('radio', { name: 'Recent' })
      .click();
    await expect.poll(() => list.getByRole('option').count()).toBe(1);
    expect(await list.getByRole('option').innerText()).toContain('Guard Ilse');

    // Placed with a tap, taken away with a tap while Remove is on (no Shift key on a tablet).
    await page.getByRole('button', { name: 'On this map' }).first().click();
    const placed = page.locator('li[data-thing="NPC"]');
    const c = (await page.getByTestId('map-canvas').boundingBox())!;
    const at: [number, number] = [c.x + c.width / 3, c.y + c.height / 2];
    await fingers(page, [at], [at]);
    await expect.poll(() => placed.count()).toBe(1);
    // A double tap opens its form.
    await fingers(page, [at], [at]);
    await fingers(page, [at], [at]);
    const form = page.getByRole('dialog').filter({ hasText: 'Guard Ilse' });
    await expect.poll(() => form.count()).toBe(1);
    await form
      .getByRole('button', { name: /^(Close|Cancel)$/ })
      .first()
      .click();
    await expect.poll(() => form.count()).toBe(0);
    // A long press opens its menu: copy it elsewhere, move it, delete the copy.
    const hold = async ([x, y]: [number, number]) => {
      await page.getByTestId('map-canvas').evaluate(
        (el, { x, y }) => {
          const Pointer = (
            globalThis as unknown as { PointerEvent: new (t: string, o: object) => Event }
          ).PointerEvent;
          el.dispatchEvent(
            new Pointer('pointerdown', {
              pointerId: 50,
              pointerType: 'touch',
              clientX: x,
              clientY: y,
              bubbles: true,
            }),
          );
        },
        { x, y },
      );
      await page.waitForTimeout(700);
      await page.getByTestId('map-canvas').evaluate(
        (el, { x, y }) => {
          const Pointer = (
            globalThis as unknown as { PointerEvent: new (t: string, o: object) => Event }
          ).PointerEvent;
          el.dispatchEvent(
            new Pointer('pointerup', {
              pointerId: 50,
              pointerType: 'touch',
              clientX: x,
              clientY: y,
              bubbles: true,
            }),
          );
        },
        { x, y },
      );
    };
    const menu = page.getByRole('menu', { name: 'NPC menu' });
    await hold(at);
    await menu.waitFor();
    expect(await menu.getByRole('menuitem').allInnerTexts()).toEqual([
      'Edit',
      'Move',
      'Copy',
      'Delete',
      'Cancel',
    ]);
    const box = (await menu.boundingBox())!;
    expect(inside(box, DEVICES[2]!.width, DEVICES[2]!.height)).toBe(true);
    await menu.getByRole('menuitem', { name: 'Copy' }).click();
    const there: [number, number] = [at[0] + 120, at[1] + 60];
    await fingers(page, [there], [there]);
    await expect.poll(() => placed.count()).toBe(2);
    await hold(there);
    await menu.getByRole('menuitem', { name: 'Delete' }).click();
    await expect.poll(() => placed.count()).toBe(1);
    await page.getByRole('button', { name: 'Remove instead of place' }).click();
    await fingers(page, [at], [at]);
    await expect.poll(() => placed.count()).toBe(0);
    await page.context().close();
  }, 120_000);

  it('builds a cliff, a slope up it, a wall and an arch with one tool', async () => {
    const page = await openMap(DEVICES[2]!);
    await page.getByRole('button', { name: 'Fit the map' }).click();
    await workOn(page, 'Walls, cliffs and roofs');
    await page.locator('.rail-button', { hasText: 'Shape' }).click();
    await page.getByRole('radio', { name: /Build/ }).click();
    const c = (await page.getByTestId('map-canvas').boundingBox())!;
    const zoom = await zoomOf(page);
    // The screen point of the middle of a tile (the view starts at the map's corner when fitted).
    const view = await page.getByTestId('map-canvas').evaluate((el) => el.getBoundingClientRect());
    const status = page.locator('.map-status');
    const heightAt = async () => Number(/height (\d+)/.exec(await status.innerText())?.[1] ?? -1);
    const mid = { x: c.x + c.width / 2, y: c.y + c.height / 2 };
    const tile = 32 * zoom;
    void view;
    /** The height under a screen point, as the status line reads it on hover. */
    const heightUnder = async (x: number, y: number) => {
      // The status line changes when the pointer enters a tile: come in from the next one,
      // with the same pointer events the taps use.
      await page.getByTestId('map-canvas').evaluate(
        (el, { x, y, tile }) => {
          const Pointer = (
            globalThis as unknown as { PointerEvent: new (t: string, o: object) => Event }
          ).PointerEvent;
          for (const px of [x - tile, x])
            el.dispatchEvent(
              new Pointer('pointermove', {
                pointerId: 99,
                pointerType: 'touch',
                clientX: px,
                clientY: y,
                bubbles: true,
              }),
            );
        },
        { x, y, tile },
      );
      await page.waitForTimeout(50);
      return heightAt();
    };

    // A cliff: drag a rectangle; it rises one level (32).
    await page.getByRole('radio', { name: 'Cliff' }).click();
    const ground = await heightUnder(mid.x, mid.y);
    await fingers(page, [[mid.x - tile * 3, mid.y - tile * 3]], [[mid.x, mid.y]]);
    await expect.poll(() => heightUnder(mid.x, mid.y)).toBe(ground + 32);

    // A wall: a straight line beside it, two levels high (dragged a little off the row).
    await page.getByRole('radio', { name: 'Wall' }).click();
    await page.getByLabel('Wall height').fill('2');
    const spot = { x: mid.x + tile * 5, y: mid.y + tile * 3 };
    const wallGround = await heightUnder(spot.x, spot.y);
    await fingers(page, [[mid.x + tile * 3, spot.y]], [[mid.x + tile * 8, spot.y + tile * 0.6]]);
    await expect.poll(() => heightUnder(spot.x, spot.y)).toBe(wallGround + 64);

    // An arch: a tap on the wall opens it back to the ground.
    await page.getByRole('radio', { name: 'Arch' }).click();
    // Without its roof, so the status line reads the ground (a roof reads its own height).
    await page.getByLabel(/Roofed/).uncheck();
    await fingers(page, [[spot.x, spot.y]], [[spot.x, spot.y]]);
    await expect.poll(() => heightUnder(spot.x, spot.y)).toBe(wallGround);

    // A slope: from the low ground up onto the cliff, walkable.
    await page.getByRole('radio', { name: 'Slope' }).click();
    const x = mid.x - tile * 1.5;
    await fingers(page, [[x, mid.y + tile * 3]], [[x, mid.y - tile]]);
    await heightUnder(x, mid.y + tile);
    await expect.poll(() => status.innerText()).toContain('(ramp)');
    await page.context().close();
  }, 120_000);

  it('scatters ticked objects over an area, and takes them away again', async () => {
    const page = await openMap(DEVICES[2]!);
    await workOn(page, 'Objects');
    await page.locator('.rail-button', { hasText: 'Place' }).click();
    await page.getByRole('radio', { name: /Scatter/ }).click();
    const objects = page.getByRole('listbox', { name: 'Objects' });
    await page
      .getByRole('radiogroup', { name: 'Show objects' })
      .getByRole('radio', { name: 'All' })
      .click();
    for (const o of await objects.getByRole('option').all()) await o.click();
    await expect.poll(() => objects.locator('[aria-selected="true"]').count()).toBe(2);
    await page.getByRole('radio', { name: 'dense' }).click();
    await page.getByRole('button', { name: 'Tiles and brush', exact: true }).click();
    const c = (await page.getByTestId('map-canvas').boundingBox())!;
    await fingers(
      page,
      [[c.x + c.width * 0.3, c.y + c.height * 0.3]],
      [[c.x + c.width * 0.5, c.y + c.height * 0.5]],
    );
    await page.getByRole('button', { name: 'Tiles and brush', exact: true }).click();
    const undo = page.getByRole('button', { name: /Take the last scatter away \((\d+)\)/ });
    await undo.waitFor();
    const made = Number(/\((\d+)\)/.exec(await undo.innerText())![1]);
    expect(made).toBeGreaterThan(4);
    await page.getByRole('button', { name: 'On this map' }).first().click();
    const onMap = page.locator('li[data-thing="Object"]');
    await expect.poll(() => onMap.count()).toBeGreaterThanOrEqual(made);
    const all = await onMap.count();
    await page.getByRole('button', { name: 'Tiles and brush', exact: true }).click();
    await undo.click();
    await expect.poll(() => undo.count()).toBe(0);
    await page.getByRole('button', { name: 'On this map' }).first().click();
    await expect.poll(() => onMap.count(), { timeout: 30_000 }).toBe(all - made);
    await page.context().close();
  }, 120_000);

  it('saves an area as a stamp, turns it, and stamps it with its objects', async () => {
    const page = await openMap(DEVICES[2]!);
    const c = (await page.getByTestId('map-canvas').boundingBox())!;
    const p = (fx: number, fy: number): [number, number] => [
      c.x + c.width * fx,
      c.y + c.height * fy,
    ];
    // A chest on the map.
    await workOn(page, 'Objects');
    await page.locator('.rail-button', { hasText: 'Place' }).click();
    await page
      .getByRole('radio', { name: /Object/ })
      .first()
      .click();
    await page
      .getByRole('radiogroup', { name: 'Show objects' })
      .getByRole('radio', { name: 'All' })
      .click();
    await page.getByRole('listbox', { name: 'Objects' }).getByRole('option').first().click();
    await page.getByRole('button', { name: 'Tiles and brush', exact: true }).click();
    const objects = page.locator('li[data-thing="Object"]');
    await page.getByRole('button', { name: 'On this map' }).first().click();
    const before = await objects.count();
    await page.getByRole('button', { name: 'Tiles and brush', exact: true }).click();
    await fingers(page, [p(0.32, 0.32)], [p(0.32, 0.32)]);
    await page.getByRole('button', { name: 'On this map' }).first().click();
    await expect.poll(() => objects.count()).toBe(before + 1);
    await page.getByRole('button', { name: 'On this map' }).first().click();

    // Select an area round it (3 wide, 2 high after the drag) and save it as a stamp.
    await page.locator('.rail-button', { hasText: 'Select' }).click();
    await page.getByRole('radio', { name: /^Select/ }).click();
    await fingers(page, [p(0.3, 0.3)], [p(0.36, 0.34)]);
    await page.getByRole('button', { name: 'Tiles and brush', exact: true }).click();
    await page.getByLabel('Stamp name').fill('Chest corner');
    await page.getByRole('button', { name: 'Make a stamp from the selection' }).click();
    const stamp = page.getByRole('listbox', { name: 'Stamps' }).getByRole('option');
    await expect.poll(() => stamp.count()).toBe(1);
    const size = async () =>
      /(\d+)×(\d+)/
        .exec(await stamp.innerText())!
        .slice(1)
        .map(Number);
    const [w, h] = await size();
    expect(await stamp.innerText()).toMatch(/\d+ objects/);
    // Turned, it swaps its width and height.
    await page.getByRole('button', { name: 'Turn' }).click();
    expect(await size()).toEqual([h, w]);
    await page.getByRole('button', { name: 'Mirror' }).click();
    expect(await size()).toEqual([h, w]);
    await page.getByRole('button', { name: 'Tiles and brush', exact: true }).click();

    // Stamped elsewhere: its chest comes with it.
    await fingers(page, [p(0.6, 0.6)], [p(0.6, 0.6)]);
    await page.getByRole('button', { name: 'On this map' }).first().click();
    await expect.poll(() => objects.count()).toBeGreaterThanOrEqual(before + 2);
    await page.context().close();
  }, 120_000);
});
