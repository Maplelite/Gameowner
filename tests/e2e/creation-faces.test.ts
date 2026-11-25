import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { creationOptions } from '@mmorpg/module-characters';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';
import { readLpcManifest } from '../support/lpc.js';

/**
 * Faces and eye colours on the creation preview (B2.16b, for B6.14): the LPC import brings
 * expressions and glasses, and when a game offers them as creation choices the preview
 * draws them as picked. Which faces a game offers is the owner's to add in the editor.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };

const lpc = readLpcManifest(['male']);
const glasses = Object.keys(lpc.parts).find((id) => lpc.parts[id]!.slot === 'glasses')!;
const glassesBody = glasses.replace('lpc.male.', 'lpc.{body}.');

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  // A game that offers a face, glasses and an eye colour (each with "none" first).
  const option = (
    key: string,
    category: string,
    part: string,
    palette = '',
    layers: string[] = [],
  ) => creationOptions.schema.parse({ key, category, part, palette, layers, sort_order: 100 });
  const rows = [
    option('face-none', 'expression', ''),
    option('face-shock', 'expression', 'lpc.{body}.face_shock.male', 'body.light+eye.blue'),
    option('glasses-none', 'glasses', ''),
    option('glasses-on', 'glasses', glassesBody),
    option('eye-blue', 'eye_colour', '', 'body.light+eye.blue', ['expression']),
    option('eye-green', 'eye_colour', '', 'body.light+eye.green', ['expression']),
  ];
  for (const row of rows)
    await ts.server.content.saveDraft(creationOptions, row, { author: 'test' });
  expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

const drawn = (page: Page) =>
  page.locator('#creation-preview').evaluate((el) => el.getAttribute('data-drawn') ?? '');
const picture = (page: Page) =>
  page
    .getByLabel('Character preview')
    .evaluate((c) => (c as unknown as { toDataURL(): string }).toDataURL());

describe('faces on the creation preview', () => {
  it(
    'draws a chosen expression, glasses and eye colour on the character',
    { timeout: 240_000 },
    async () => {
      const page = await (
        await browser.newContext({ viewport: { width: 1280, height: 800 } })
      ).newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(client.url);
      await page
        .locator('#game[data-screen="login"]')
        .waitFor({ state: 'attached', timeout: 60_000 });
      await page.getByRole('button', { name: 'New here? Create an account' }).click();
      await page.getByLabel('Email').fill('faces@example.com');
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByLabel('Date of birth').fill('1990-04-12');
      await page.getByLabel('Country').selectOption('US');
      await page.getByLabel('I accept the terms of service and the privacy policy').check();
      await page.getByRole('button', { name: 'Create account', exact: true }).click();
      await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await page.locator('.slot-empty').first().click();
      await page.locator('#creation-preview').waitFor({ timeout: 60_000 });

      // Rows for the new categories, none worn at first.
      for (const row of ['Expression', 'Glasses', 'Eye colour']) {
        await page.getByLabel(row, { exact: true }).waitFor();
      }
      await expect.poll(() => drawn(page)).toContain('lpc.male.body');
      const bare = JSON.parse(await drawn(page)) as Record<
        string,
        { part: string; palette?: string }
      >;
      expect(bare.expression).toBeUndefined();
      expect(bare.glasses).toBeUndefined();
      const barePicture = await picture(page);

      // An expression: its own layer, and the picture changes.
      await page.getByLabel('Expression', { exact: true }).selectOption('face-shock');
      await expect
        .poll(async () => (JSON.parse(await drawn(page)) as typeof bare).expression?.part)
        .toBe('lpc.male.face_shock.male');
      await expect.poll(() => picture(page)).not.toBe(barePicture);
      const shock = await picture(page);

      // An eye colour recolours the face: the same expression in another palette.
      await page.getByLabel('Eye colour', { exact: true }).selectOption('eye-green');
      await expect
        .poll(async () => (JSON.parse(await drawn(page)) as typeof bare).expression?.palette)
        .toBe('body.light+eye.green');
      await expect.poll(() => picture(page)).not.toBe(shock);

      // Glasses: another layer, worn with the face.
      const withGreen = await picture(page);
      await page.getByLabel('Glasses', { exact: true }).selectOption('glasses-on');
      await expect
        .poll(async () => (JSON.parse(await drawn(page)) as typeof bare).glasses?.part)
        .toBe(glasses);
      await expect.poll(() => picture(page)).not.toBe(withGreen);
      const worn = JSON.parse(await drawn(page)) as typeof bare;
      expect(worn.expression?.palette).toBe('body.light+eye.green');
      expect(errors).toEqual([]);
      await page.context().close();
    },
  );
});
