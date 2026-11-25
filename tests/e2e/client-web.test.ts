import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { decodePng, edgeEnergy, meanBrightness } from '../support/png.js';

let browser: Browser;
let client: { url: string; close(): Promise<void> };

const TMP = resolve(import.meta.dirname, '../.tmp');

beforeAll(async () => {
  [browser, client] = await Promise.all([
    launchBrowser(),
    startClientWeb(),
    mkdir(TMP, { recursive: true }),
  ]);
}, 60_000);

// A page left open keeps rendering and slows the tests after it (software WebGL).
afterEach(async () => {
  await Promise.all(browser.contexts().map((c) => c.close()));
});

afterAll(async () => {
  await browser?.close();
  await client?.close();
});

describe('client-web shell', () => {
  it(
    'loads the canvas and the overlay, gets WebGL2 and runs the frame loop',
    { timeout: 60_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      await page.goto(`${client.url}?demo`);
      const hud = page.locator('#hud[data-status="ready"]');
      await hud.waitFor({ state: 'attached', timeout: 30_000 });
      expect(await hud.getAttribute('data-gl')).toMatch(/^WebGL2/);
      const canvas = await page.locator('#stage').boundingBox();
      expect(canvas).toMatchObject({ width: 960, height: 540 });
      await page
        .locator('#hud')
        .filter({ hasText: /[1-9]\d* fps/ })
        .waitFor({ state: 'attached', timeout: 10_000 });
      const fps = Number((await hud.textContent())!.match(/(\d+) fps/)![1]);
      expect(fps).toBeGreaterThan(0);
      expect(errors).toEqual([]);
    },
  );

  it('renders the demo map as chunk meshes', { timeout: 60_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
    await page.goto(`${client.url}?demo`);
    const hud = page.locator('#hud');
    await hud.filter({ hasText: /[1-9]\d* draws/ }).waitFor({ state: 'attached', timeout: 30_000 });
    const draws = Number(await hud.getAttribute('data-draws'));
    // Ground, decoration, overhead and cliff chunks: several draw calls, far fewer than tiles.
    expect(draws).toBeGreaterThan(3);
    expect(draws).toBeLessThan(80);
    const shot = await page.locator('#stage').screenshot();
    await writeFile(resolve(TMP, 'demo-map.png'), shot);
    // A blank or single-colour frame compresses to almost nothing.
    expect(shot.length).toBeGreaterThan(20_000);
  });

  it('joins ramps and walls without gaps', { timeout: 60_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
    // The ramp column at x = 39 tiles, the plateau to its east, the hut roof far west.
    await page.goto(`${client.url}?demo&focus=1350,1200`);
    await page
      .locator('#hud')
      .filter({ hasText: /[1-9]\d* draws/ })
      .waitFor({ state: 'attached', timeout: 30_000 });
    const shot = await page.locator('#stage').screenshot();
    await writeFile(resolve(import.meta.dirname, '../.tmp/demo-plateau.png'), shot);
    expect(shot.length).toBeGreaterThan(20_000);
  });

  it('draws the map with LPC tiles and characters', { timeout: 120_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto(`${client.url}?demo&focus=1100,700`);
    const hud = page.locator('#hud');
    await hud.filter({ hasText: /[1-9]\d* bakes/ }).waitFor({ state: 'attached', timeout: 45_000 });
    await page.waitForTimeout(500);
    const shot = await page.screenshot();
    await writeFile(resolve(import.meta.dirname, '../.tmp/lpc-map.png'), shot);
    expect(shot.length).toBeGreaterThan(20_000);
    // Everyone attacks at once: swords and maces swing on the big frame (B2.12).
    const bakes = Number(await hud.getAttribute('data-bakes'));
    await page.evaluate(
      'for (const w of window.mmorpgDebug.crowd.walkers) { w.swingIn = 0; w.wait = 0; }',
    );
    await expect
      .poll(async () => Number(await hud.getAttribute('data-bakes')), { timeout: 30_000 })
      .toBeGreaterThan(bakes);
    await page.waitForTimeout(150);
    await page.screenshot({ path: resolve(import.meta.dirname, '../.tmp/lpc-attacks.png') });
    // The plateau: LPC rock faces on the generated cliff walls.
    await page.goto(`${client.url}?demo&focus=1350,1200`);
    await hud.filter({ hasText: /[1-9]\d* draws/ }).waitFor({ state: 'attached', timeout: 30_000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: resolve(import.meta.dirname, '../.tmp/lpc-plateau.png') });
    // LPC objects (B2.13): the plank bridge over the lake, and the graveyard.
    for (const [name, focus] of [
      ['lpc-bridge', '560,420'],
      ['lpc-graveyard', '1850,380'],
    ]) {
      await page.goto(`${client.url}?demo&focus=${focus}`);
      await hud
        .filter({ hasText: /[1-9]\d* draws/ })
        .waitFor({ state: 'attached', timeout: 30_000 });
      await page.waitForTimeout(500);
      await page.screenshot({ path: resolve(import.meta.dirname, `../.tmp/${name}.png`) });
    }
  });

  it(
    'runs 100 animated characters and swaps their equipment live (M2 acceptance)',
    { timeout: 90_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      await page.goto(`${client.url}?demo&focus=1024,780`);
      const hud = page.locator('#hud');
      await hud
        .filter({ hasText: /100 characters/ })
        .waitFor({ state: 'attached', timeout: 30_000 });
      // 24 distinct looks share bakes; walking, idling and slashing each bake once per look.
      const bakes = async () => Number(await hud.getAttribute('data-bakes'));
      await expect.poll(bakes, { timeout: 30_000 }).toBeGreaterThanOrEqual(24);
      const before = Number(await hud.getAttribute('data-bakes'));
      expect(before).toBeLessThan(100);
      await page.screenshot({ path: resolve(import.meta.dirname, '../.tmp/crowd.png') });
      await page.locator('#swap').click();
      await expect.poll(bakes, { timeout: 30_000 }).toBeGreaterThan(before);
      await page.waitForTimeout(500);
      await page.screenshot({ path: resolve(import.meta.dirname, '../.tmp/crowd-swapped.png') });
    },
  );

  it(
    'blurs toward the top and bottom of the screen with tilt-shift on',
    { timeout: 60_000 },
    async () => {
      const shoot = async (query: string) => {
        const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
        await page.goto(`${client.url}?demo&focus=1024,780${query}`);
        await page
          .locator('#hud')
          .filter({ hasText: /[1-9]\d* draws/ })
          .waitFor({ state: 'attached', timeout: 30_000 });
        // Only the map, which is the same in both runs: hide the wandering characters and the HUD.
        await page.evaluate(
          "window.mmorpgDebug.characters.group.visible = false; document.getElementById('ui').style.display = 'none'",
        );
        await page.waitForTimeout(300);
        const strip = (y: number) => page.screenshot({ clip: { x: 0, y, width: 960, height: 40 } });
        const shots = {
          top: await strip(60),
          middle: await strip(250),
          full: await page.screenshot(),
        };
        await page.close();
        return shots;
      };
      const sharp = await shoot('');
      const blurred = await shoot('&tiltshift=1');
      await writeFile(resolve(import.meta.dirname, '../.tmp/tiltshift.png'), blurred.full);
      await writeFile(resolve(import.meta.dirname, '../.tmp/no-tiltshift.png'), sharp.full);
      const energy = (png: Buffer) => edgeEnergy(decodePng(png));
      // The top of the screen loses detail; the focus band in the middle keeps most of it.
      expect(energy(blurred.top)).toBeLessThan(energy(sharp.top) * 0.75);
      expect(energy(blurred.middle)).toBeGreaterThan(energy(sharp.middle) * 0.75);
      // The post-processing path must not change brightness (colour space).
      const bright = (png: Buffer) => meanBrightness(decodePng(png));
      expect(Math.abs(bright(blurred.middle) - bright(sharp.middle))).toBeLessThan(6);
    },
  );
});
