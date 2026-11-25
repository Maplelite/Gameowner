import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];

type Look = Record<string, { part: string; palette?: string } | undefined>;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  // The seeds include paperdoll's sample creation choices for the LPC art.
  await ts.server.seed();
  expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

/** Logs in, creates a character with these choices on the creation screen and plays it. */
async function join(email: string, name: string, choices: Record<string, string>) {
  const cookie = await signUp(ts, email);
  const page = await (
    await browser.newContext({ viewport: { width: 800, height: 480 } })
  ).newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(client.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  // Body first: it decides what the other choices offer.
  for (const [label, option] of Object.entries(choices)) {
    await page.getByLabel(label, { exact: true }).selectOption({ label: option });
  }
  if (name === 'Ana') await writeFile(resolve(dir, 'looks-creation.png'), await page.screenshot());
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await row.getByRole('button', { name: 'Play' }).click();
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  const list = await fetch(ts.server.url('/api/characters'), { headers: { cookie } }).then(
    (r) => r.json() as Promise<{ characters: { id: number; name: string }[] }>,
  );
  return { page, id: list.characters.find((c) => c.name === name)!.id };
}

/** This page's own entity, and the look it draws each entity with. */
const seen = (page: Page) =>
  page.evaluate(() => {
    const world = (
      globalThis as unknown as {
        mmorpgDebug: {
          world: { net?: { you: number }; drawnLooks(): Record<number, Look | undefined> };
        };
      }
    ).mmorpgDebug.world;
    return { you: world.net?.you ?? 0, looks: world.drawnLooks() };
  });

/** Waits until the page draws the entity with a look that has these layers. */
async function draws(page: Page, entity: number, layers: Look) {
  await expect
    .poll(async () => (await seen(page)).looks[entity], { timeout: 20_000 })
    .toMatchObject(layers);
}

describe('looks (B3.13)', () => {
  it(
    'two players see each other as created, and a change shows for both',
    { timeout: 180_000 },
    async () => {
      const ana = await join('ana@example.com', 'Ana', {
        Body: 'Female',
        Skin: 'Olive',
        Hair: 'Bob',
        'Hair colour': 'Ginger',
        Shirt: 'Forest',
      });
      const bob = await join('bob@example.com', 'Bob', {
        Body: 'Male',
        Skin: 'Brown',
        Hair: 'Spiked',
        'Hair colour': 'Black',
        Shirt: 'Red',
      });
      // Bob steps aside so the two stand apart in the screenshots.
      await bob.page.keyboard.down('ArrowRight');
      await bob.page.waitForTimeout(500);
      await bob.page.keyboard.up('ArrowRight');

      const anaEntity = (await seen(ana.page)).you;
      const bobEntity = (await seen(bob.page)).you;
      const anaLook: Look = {
        body: { part: 'lpc.female.body', palette: 'body.olive' },
        head: { part: 'lpc.female.heads_human_female', palette: 'body.olive' },
        hair_front: { part: 'lpc.female.hair_bob', palette: 'hair.ginger' },
        torso: { part: 'lpc.female.torso_clothes_longsleeve', palette: 'cloth.forest' },
      };
      const bobLook: Look = {
        body: { part: 'lpc.male.body', palette: 'body.brown' },
        head: { part: 'lpc.male.heads_human_male', palette: 'body.brown' },
        hair_front: { part: 'lpc.male.hair_spiked', palette: 'hair.black' },
        torso: { part: 'lpc.male.torso_clothes_longsleeve', palette: 'cloth.red' },
      };
      for (const page of [ana.page, bob.page]) {
        await draws(page, anaEntity, anaLook);
        await draws(page, bobEntity, bobLook);
      }
      await ana.page.waitForTimeout(800);
      await writeFile(resolve(dir, 'looks-ana.png'), await ana.page.screenshot());

      // A GM puts a hood on Bob: both screens change without a reload.
      const hood = { hat: { part: 'lpc.male.hat_hood_cloth', palette: 'cloth.white' } };
      const dressed = await ts.server.executeCommand('paperdoll.dress', {
        id: bob.id,
        layer: 'hat',
        part: hood.hat.part,
        palette: hood.hat.palette,
      });
      expect(dressed).toMatchObject({ ok: true });
      await draws(ana.page, bobEntity, { ...bobLook, ...hood });
      await draws(bob.page, bobEntity, { ...bobLook, ...hood });
      await bob.page.waitForTimeout(800);
      await writeFile(resolve(dir, 'looks-bob-hood.png'), await bob.page.screenshot());

      // The salon (B3.3b): Ana gets long hair, and Bob's screen draws it without a reload.
      await ts.server.executeCommand('paperdoll.dress', { id: bob.id, layer: 'hat' });
      expect(
        await ts.server.executeCommand('characters.look', {
          id: ana.id,
          appearance: { hair: 'hair-long' },
        }),
      ).toMatchObject({ ok: true });
      const longHair = {
        ...anaLook,
        hair_front: { part: 'lpc.female.hair_long', palette: 'hair.ginger' },
      };
      await draws(bob.page, anaEntity, longHair);
      await draws(ana.page, anaEntity, longHair);
      expect(errors).toEqual([]);
    },
  );
});
