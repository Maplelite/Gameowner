import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import accounts from '@mmorpg/module-accounts';
import characters from '@mmorpg/module-characters';
import editor from '@mmorpg/module-editor';
import paperdoll from '@mmorpg/module-paperdoll';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * The whole LPC generator in the editor (B2.16b): the Sprites tab finds a part by kind and
 * name among the thousands, shows it on a bare character facing four ways, and a character
 * wearing eyes, eyebrows, a nose, an expression, earrings, a backpack and a trimmed hat
 * draws right in all four directions and every animation.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
const EMAIL = 'finder@example.com';

beforeAll(async () => {
  await resetDatabase();
  ts = testServer([accounts, characters, paperdoll, editor]);
  await ts.server.start();
  await ts.server.seed();
  await signUp(ts, EMAIL);
  await ts.server.executeCommand('accounts.role', { email: EMAIL, role: 'designer' });
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

const DIRECTIONS = ['up', 'left', 'down', 'right'] as const;

async function openSprites(page: Page) {
  await page.goto(app.url);
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: 'Sprites', exact: true }).click();
  await page.getByLabel('Preview', { exact: true }).waitFor({ timeout: 30_000 });
}

/** A canvas of the direction strip as an image. */
const facing = (page: Page, direction: string) =>
  page
    .getByLabel(`Facing ${direction}`, { exact: true })
    .evaluate((c) => (c as unknown as { toDataURL(): string }).toDataURL());

/** Whether a canvas has any pixel drawn. */
const inked = (page: Page, direction: string) =>
  page.getByLabel(`Facing ${direction}`, { exact: true }).evaluate((c) => {
    const el = c as unknown as {
      width: number;
      height: number;
      getContext(k: '2d'): { getImageData(...a: number[]): { data: Uint8ClampedArray } };
    };
    const data = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
    for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) return true;
    return false;
  });

/** Finds a part of a kind by name in the finder and wears it. */
async function wear(page: Page, kind: string, query: string, palette?: string) {
  const finder = page.getByRole('region', { name: 'Find a part' });
  await finder.getByLabel('Part kind', { exact: true }).selectOption(kind);
  await finder.getByLabel('Search parts', { exact: true }).fill(query);
  const results = finder.getByRole('list', { name: 'Part results' });
  await results.getByRole('button').first().waitFor();
  const chosen = await results.getByRole('button').first().locator('code').textContent();
  await results.getByRole('button').first().click();
  // The chosen part stands on a bare character, drawn facing four ways, once its art loads.
  const preview = finder.getByLabel('Part preview');
  for (const d of DIRECTIONS) {
    await expect
      .poll(() => preview.getByLabel(`Preview ${d}`).getAttribute('data-drawn'), {
        timeout: 30_000,
      })
      .toContain(`${chosen}|`);
  }
  if (palette)
    await finder.getByLabel('Chosen part palette', { exact: true }).selectOption(palette);
  await finder.getByRole('button', { name: 'Use this part' }).click();
  return chosen!;
}

describe('the whole LPC generator in the editor', () => {
  it(
    'searches thousands of parts by kind, name, body type and colour, in pages',
    { timeout: 120_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await openSprites(page);
      const finder = page.getByRole('region', { name: 'Find a part' });
      const count = async () =>
        Number(
          (await finder.getByText(/parts(, page \d+ of \d+)?$/).textContent())!
            .replace(/,/g, '')
            .match(/^(\d+)/)![1],
        );
      // Every kind of the male body: thousands, and a page lists a few dozen.
      await expect.poll(count, { timeout: 60_000 }).toBeGreaterThan(3000);
      const results = finder.getByRole('list', { name: 'Part results' });
      expect(await results.getByRole('button').count()).toBe(40);

      // By name: a word narrows it, and the first page is the first matches.
      const all = await count();
      await finder.getByLabel('Search parts', { exact: true }).fill('backpack');
      await expect.poll(count).toBeLessThan(all);
      const backpacks = await count();
      expect(backpacks).toBeGreaterThan(0);
      for (const text of await results.getByRole('button').allTextContents()) {
        expect(text.toLowerCase()).toContain('backpack');
      }
      // By kind and colour: a colour keeps the parts that come in it.
      await finder.getByLabel('Part kind', { exact: true }).selectOption('hair_front');
      await finder.getByLabel('Search parts', { exact: true }).fill('');
      await expect.poll(count).toBeGreaterThan(50);
      await finder.getByLabel('Part colour', { exact: true }).selectOption('blonde');
      const blonde = await count();
      expect(blonde).toBeGreaterThan(50);
      await finder.getByLabel('Part colour', { exact: true }).selectOption('');
      // By body type: the child body has its own, fewer.
      await finder.getByLabel('Part kind', { exact: true }).selectOption('');
      await finder.getByLabel('Part body type', { exact: true }).selectOption('child');
      await expect.poll(count, { timeout: 30_000 }).toBeLessThan(all);
      // Paging: the next page lists other parts.
      await finder.getByLabel('Part body type', { exact: true }).selectOption('male');
      await expect.poll(count, { timeout: 30_000 }).toBeGreaterThan(3000);
      const first = await results.getByRole('button').first().locator('code').textContent();
      await finder.getByRole('button', { name: 'Next', exact: true }).click();
      expect(await results.getByRole('button').first().locator('code').textContent()).not.toBe(
        first,
      );
      expect(errors).toEqual([]);
      await page.close();
    },
  );

  it(
    'finds a part by name, previews it on a body, and wears it with the rest in every direction and animation',
    { timeout: 240_000 },
    async () => {
      // The screenshot is at twice the pixel density.
      const context = await browser.newContext({
        viewport: { width: 1500, height: 1100 },
        deviceScaleFactor: 2,
      });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await openSprites(page);

      // Eyes (glasses), eyebrows, a nose, an expression with its eye colour, earrings, a
      // backpack, and a hat with its trim.
      const glasses = await wear(page, 'glasses', 'glasses');
      const brows = await wear(page, 'eyebrows', 'thick', 'hair.black');
      const nose = await wear(page, 'nose', 'big');
      const face = await wear(page, 'expression', 'shock');
      const earrings = await wear(page, 'earrings', '');
      const backpack = await wear(page, 'backpack', '');
      // A hat and its own trim (the trim is drawn just over the hat; the unit test in
      // render-core checks the order of the pixels).
      const hat = await wear(page, 'hat', 'tricorne captain');
      const trim = await wear(page, 'hat_trim', 'tricorne captain');
      expect(hat).toMatch(/^lpc\.male\.hat_tricorne_captain\./);
      expect(trim).toMatch(/^lpc\.male\.hat_tricorne_captain_trim\./);
      const worn = [glasses, brows, nose, face, earrings, backpack, hat, trim];
      for (const id of worn) expect(id).toMatch(/^lpc\.male\./);

      // Every worn part is in the look: the canvas lists the layers it draws (by name).
      const drawn = (d: string) =>
        page.getByLabel(`Facing ${d}`, { exact: true }).getAttribute('data-drawn');
      for (const d of DIRECTIONS) {
        await expect
          .poll(async () => ((await drawn(d)) ?? '').split('|')[0]!.split(','), {
            timeout: 60_000,
          })
          .toEqual(
            expect.arrayContaining([
              'glasses',
              'eyebrows',
              'nose',
              'expression',
              'earrings',
              'backpack',
              'hat',
              'hat_trim',
            ]),
          );
      }

      // Every animation, every direction: something is drawn, and what a layer adds shows.
      const animation = page.getByLabel('Animation', { exact: true });
      const animations = await animation.locator('option').allTextContents();
      expect(animations).toEqual(
        expect.arrayContaining(['walk', 'slash', 'spellcast', 'shoot', 'hurt', 'idle', 'run']),
      );
      for (const name of animations) {
        await animation.selectOption(name);
        for (const d of DIRECTIONS) {
          await expect.poll(() => drawn(d), { timeout: 30_000 }).toContain(`|${name}:${d}:`);
          expect(await inked(page, d), `${name} ${d}`).toBe(true);
        }
      }

      // Back to standing: hiding a layer changes the directions it shows from.
      await animation.selectOption('idle');
      const show = (layer: string) => page.getByLabel(`Show ${layer}`, { exact: true });
      const settle = async (hidden: string[]) => {
        for (const d of DIRECTIONS) {
          await expect
            .poll(
              async () => {
                const layers = ((await drawn(d)) ?? '').split('|')[0]!.split(',');
                return hidden.every((h) => !layers.includes(h)) && layers.includes('body');
              },
              { timeout: 30_000 },
            )
            .toBe(true);
        }
      };
      await settle([]);
      const withAll = Object.fromEntries(
        await Promise.all(DIRECTIONS.map(async (d) => [d, await facing(page, d)])),
      );
      const without = async (layer: string) => {
        await show(layer).uncheck();
        await settle([layer]);
        const out = Object.fromEntries(
          await Promise.all(DIRECTIONS.map(async (d) => [d, await facing(page, d)])),
        );
        await show(layer).check();
        await settle([]);
        return out;
      };
      const differs = (a: Record<string, string>, b: Record<string, string>) =>
        DIRECTIONS.filter((d) => a[d] !== b[d]);
      // The face shows from the front, the backpack from behind, the trim on the hat.
      for (const layer of ['eyebrows', 'nose', 'expression']) {
        expect(differs(withAll, await without(layer)), layer).toContain('down');
      }
      expect(differs(withAll, await without('backpack'))).toContain('up');
      expect(differs(withAll, await without('hat_trim')).length).toBeGreaterThan(0);
      expect(differs(withAll, await without('earrings')).length).toBeGreaterThan(0);

      // The picture of everything on one character, for the docs.
      await mkdir(resolve(root, 'docs/art'), { recursive: true });
      await page
        .getByLabel('All directions', { exact: true })
        .screenshot({ path: resolve(root, 'docs/art/lpc-everything.png') });
      await writeFile(
        resolve(root, 'tests/.tmp/lpc-everything-page.png'),
        await page.screenshot(),
      ).catch(() => {});
      expect(errors).toEqual([]);
      await context.close();
    },
  );
});
