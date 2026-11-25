import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startApp, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUpWithTwoStep, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';
import { readLpcManifest } from '../support/lpc.js';

/**
 * The look builder (B4.6b): in the editor a new NPC gets a look built from parts of every
 * kind, previewed in four directions and two animations, saved by name; a second NPC picks
 * the same look; a part that does not fit the body type is marked and left out; randomise
 * gives a valid look; and in the game both NPCs are drawn with that look.
 */

const root = resolve(import.meta.dirname, '../..');
const EMAIL = 'look-admin@example.com';
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
let client: { url: string; close(): Promise<void> };
let code: () => string;
const errors: string[] = [];

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  code = (await signUpWithTwoStep(ts, EMAIL)).code;
  await ts.server.executeCommand('accounts.role', { email: EMAIL, role: 'admin' });
  [browser, app, client] = await Promise.all([
    launchBrowser(),
    startApp('editor', ts.server.url()),
    startClientWeb(ts.server.url()),
  ]);
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await client?.close();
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

const api = async (page: Page, method: 'get' | 'put' | 'post', path: string, data?: unknown) => {
  const res = await page.request[method](new URL(`/api/editor${path}`, app.url).href, {
    ...(data === undefined ? {} : { data }),
  });
  expect(res.status(), `${method} ${path}: ${await res.text()}`).toBe(200);
  return (await res.json()) as Record<string, unknown>;
};

/** The words of a typed look code, by layer. */
const wordsOf = (text: string) =>
  Object.fromEntries(
    text
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => {
        const [layer, rest] = w.split('=') as [string, string];
        const [part, palette] = rest.split('@');
        return [layer, { part: part!, palette }];
      }),
  );

describe('the look builder', () => {
  it(
    'builds an NPC look from every kind of part, saves it by name, and a second NPC picks it',
    { timeout: 420_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
      page.on('pageerror', (e) => errors.push(e.message));
      await logIn(page);
      await openSection(page, 'NPCs');
      await page.getByRole('button', { name: 'New NPC' }).click();
      await page.getByLabel('NPC name').fill('Watch Captain');
      await page.getByRole('button', { name: 'Build look', exact: true }).click();

      const builder = page.getByRole('region', { name: 'Look builder' });
      await builder.waitFor();
      const canvas = builder.getByLabel('Look preview');
      const drawn = () => canvas.getAttribute('data-drawn');
      const openAll = () =>
        page.locator('details.look-group').evaluateAll((els) => {
          for (const e of els) (e as unknown as { open: boolean }).open = true;
        });
      await openAll();

      // A new look starts on a body and head, before anything is clicked (the art's parts
      // load first), and the preview turns through the directions by itself.
      await expect.poll(drawn, { timeout: 60_000 }).toMatch(/^body,head\|/);
      const seenDirections = new Set<string>();
      await expect
        .poll(
          async () => {
            seenDirections.add(((await drawn()) ?? '').split(':')[1] ?? '');
            return seenDirections.size;
          },
          { timeout: 20_000, interval: 250 },
        )
        .toBeGreaterThan(1);

      // Randomise all: always a valid look, whatever it picks.
      const lpc = readLpcManifest('all');
      const codeBox = builder.getByLabel('Look code');
      await builder.locator('details.look-group', { hasText: 'The typed code' }).evaluate((e) => {
        (e as unknown as { open: boolean }).open = true;
      });
      let before = await codeBox.inputValue();
      for (let i = 0; i < 4; i++) {
        await builder.getByRole('button', { name: 'Randomise all' }).click();
        // The body's parts load first; the code changes once the new look is in.
        await expect
          .poll(async () => await codeBox.inputValue(), { timeout: 60_000 })
          .not.toBe(before);
        const now = await codeBox.inputValue();
        before = now;
        const words = wordsOf(now);
        const body = /^lpc\.([^.]+)\./.exec(words.body!.part)![1]!;
        expect(Object.keys(words).length).toBeGreaterThan(2);
        for (const [layer, w] of Object.entries(words)) {
          const part = lpc.parts[w.part];
          expect(part, `${layer}: ${w.part}`).toBeDefined();
          expect(part!.slot).toBe(layer);
          expect(part!.bodyType).toBe(body);
        }
      }

      // A part that does not fit the body type: written in the code, it is marked and left
      // out of the picture; the same part on its own body is fine.
      const maleOnly = Object.entries(readLpcManifest(['male', 'muscular'], ['torso']).parts).find(
        ([id, p]) =>
          p.bodyType === 'male' &&
          !p.use &&
          !readLpcManifest(['muscular'], ['torso']).parts[id.replace('lpc.male.', 'lpc.muscular.')],
      )!;
      await codeBox.fill(
        `body=lpc.muscular.body@body.light head=lpc.muscular.heads_human_male@body.light torso=${maleOnly[0]}`,
      );
      await builder.getByRole('button', { name: 'Use this code' }).click();
      await openAll();
      const torsoRow = builder.locator('li[data-layer="torso"]');
      await expect.poll(() => torsoRow.getAttribute('class')).toMatch(/misfit/);
      await expect.poll(() => torsoRow.textContent()).toContain('does not fit the muscular body');
      await expect.poll(() => builder.getByRole('alert').textContent()).toContain('Torso');
      await expect.poll(drawn, { timeout: 30_000 }).toMatch(/^body,head\|/);
      // And it is left out of what is written: the typed code does not hold it either.
      await expect.poll(() => codeBox.inputValue()).not.toContain('torso=');
      await expect.poll(() => codeBox.inputValue()).toContain('body=lpc.muscular.body');
      // The list follows the parts that fit with the parts made for other bodies, marked
      // and not wearable.
      await torsoRow.getByRole('button', { name: 'Choose Torso' }).click();
      const parts = builder.getByRole('region', { name: 'Choose a part' });
      await parts.getByLabel('Search parts').fill(maleOnly[1].name);
      const marked = parts.locator('li.misfit').first();
      await marked.waitFor();
      expect(await marked.getByRole('button').isDisabled()).toBe(true);
      expect(await marked.textContent()).toContain('Does not fit the muscular body');
      await parts.getByRole('button', { name: 'Close the list' }).click();
      // Changing the body leaves a part without a version out and says so.
      await builder.getByLabel('Look body type').selectOption('male');
      await expect
        .poll(() => builder.locator('li[data-layer="torso"]').getAttribute('class'))
        .not.toMatch(/misfit/);

      // Build the look from parts of every kind, on the male body.
      const kinds = [
        'Eyes',
        'Eyebrows',
        'Nose',
        'Hair',
        'Torso',
        'Legs',
        'Feet',
        'Hat',
        'Hat trim',
        'Belt',
        'Hands',
        'Cape (back)',
        'Shield',
        'Weapon',
        'Backpack',
        'Wings',
        'Tail',
        'Ears',
        'Facial hair',
        'Earrings',
        'Shoulder armour',
        'Bracers',
      ];
      await openAll();
      for (const kind of kinds) {
        await builder.getByRole('button', { name: `Choose ${kind}`, exact: true }).click();
        const tiles = builder.getByRole('list', { name: 'Part choices' });
        await tiles.locator('li button').first().waitFor();
        await tiles.locator('li button').first().click();
        await builder.getByRole('button', { name: `Remove ${kind}`, exact: true }).waitFor();
      }
      const layers = [
        'body',
        'head',
        'expression',
        'eyebrows',
        'nose',
        'hair_front',
        'torso',
        'legs',
        'feet',
        'hat',
        'hat_trim',
        'belt',
        'hands',
        'cape_back',
        'shield',
        'weapon_main',
        'backpack',
        'wings',
        'tail',
        'human_ears',
        'facial_hair',
        'earrings',
        'shoulders',
        'bracers',
      ];
      // Skin and eye colours: another palette for each.
      const chooseOtherColour = async (label: string) => {
        const select = builder.getByLabel(`${label} colour`);
        const values = await select
          .locator('option')
          .evaluateAll((os) => os.map((o) => (o as unknown as { value: string }).value));
        const other = values.find((v) => v !== '' && v !== (values[0] || values[1]))!;
        await select.selectOption(other);
        return other;
      };
      const skin = await chooseOtherColour('Body (skin colour)');
      const eyes = await chooseOtherColour('Eyes');
      await expect.poll(() => codeBox.inputValue()).toContain(`body=lpc.male.body@${skin}`);
      await expect.poll(() => codeBox.inputValue()).toContain(`@${eyes}`);
      await expect
        .poll(async () => (await drawn())?.split('|')[0]?.split(',').sort().join(','), {
          timeout: 60_000,
        })
        .toBe([...layers].sort().join(','));

      // Four directions, and two animations.
      for (const d of ['Left', 'Up', 'Right', 'Down']) {
        await builder
          .getByRole('group', { name: 'Look direction' })
          .getByRole('button', { name: d })
          .click();
        await expect
          .poll(drawn, { timeout: 30_000 })
          .toMatch(new RegExp(`\\|walk:${d.toLowerCase()}:\\d+$`));
      }
      for (const animation of ['slash', 'spellcast']) {
        await builder.getByLabel('Look animation').selectOption(animation);
        await expect
          .poll(drawn, { timeout: 30_000 })
          .toMatch(new RegExp(`\\|${animation}:down:\\d+$`));
      }
      // Undo takes the last pick back (the last one made was the eyes' colour).
      await builder.getByRole('button', { name: 'Undo' }).click();
      await expect.poll(() => codeBox.inputValue()).not.toContain(`@${eyes}`);
      await builder.getByLabel('Eyes colour').selectOption(eyes);
      await expect.poll(() => codeBox.inputValue()).toContain(`@${eyes}`);

      // Save it by name, and the NPC uses it.
      await page.getByLabel('New saved look key').fill('watch-captain');
      await page.getByLabel('New saved look name').fill('Watch Captain');
      await page.getByRole('button', { name: 'Save as a named look and use it' }).click();
      await expect.poll(() => page.getByLabel('NPC look').inputValue()).toBe('look:watch-captain');
      await page.getByRole('button', { name: 'Create NPC' }).click();
      await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor();

      // A second NPC picks the same look from the list.
      await page.getByRole('button', { name: 'New NPC' }).click();
      await page.getByLabel('NPC name').fill('Watch Sergeant');
      await page.getByLabel('Pick a saved look').selectOption('watch-captain');
      await expect.poll(() => page.getByLabel('NPC look').inputValue()).toBe('look:watch-captain');
      await page.getByRole('button', { name: 'Create NPC' }).click();
      await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor();

      const npcRows = (
        (await api(page, 'get', '/content/npcs.npc')) as {
          rows: { key: string; row: { id: number; sprite: string } }[];
        }
      ).rows.filter((r) => r.row.sprite === 'look:watch-captain');
      expect(npcRows).toHaveLength(2);

      // The Looks tab lists it, with the builder as its form; a colour change saves.
      await openSection(page, 'Looks');
      const row = page.locator('tr[data-look="watch-captain"]');
      await row.waitFor();
      await row.click();
      const edit = page.getByRole('region', { name: 'Look watch-captain' });
      await edit.getByRole('region', { name: 'Look builder' }).waitFor();
      const hairColour = edit.getByLabel('Hair colour', { exact: true });
      const colours = await hairColour
        .locator('option')
        .evaluateAll((os) => os.map((o) => (o as unknown as { value: string }).value));
      const other = colours.find((c) => c !== colours[0])!;
      await hairColour.selectOption(other);
      await edit.getByRole('button', { name: 'Save look' }).click();
      await edit.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      const saved = (await api(page, 'get', '/content/paperdoll.look/watch-captain')) as {
        row: { body_type: string; layers: { layer: string; palette: string }[] };
      };
      expect(saved.row.body_type).toBe('male');
      expect(saved.row.layers.map((l) => l.layer).sort()).toEqual([...layers].sort());
      expect(saved.row.layers.find((l) => l.layer === 'hair_front')!.palette).toBe(other);
      expect(saved.row.layers.find((l) => l.layer === 'body')!.palette).toBe(skin);
      expect(saved.row.layers.find((l) => l.layer === 'expression')!.palette).toBe(eyes);

      // A monster picks the same saved look, and its builder opens on it.
      await openSection(page, 'Monsters');
      await page.getByRole('button', { name: 'New monster' }).click();
      await page.getByLabel('Pick a saved look').selectOption('watch-captain');
      await expect
        .poll(() => page.getByLabel('Monster look').inputValue())
        .toBe('look:watch-captain');
      await page.getByRole('button', { name: 'Build look', exact: true }).click();
      await expect
        .poll(
          async () =>
            (await page
              .getByRole('region', { name: 'Look builder' })
              .getByLabel('Look preview')
              .getAttribute('data-drawn')) ?? '',
          { timeout: 60_000 },
        )
        .toContain('wings');

      // An item keeps an entry that empties a layer when its look goes through the builder.
      await openSection(page, 'Items');
      await page.getByRole('button', { name: 'New item' }).click();
      await page.getByRole('button', { name: 'Add a look part' }).click();
      await page.getByLabel('Look 1 layer').selectOption('hair_front');
      await page.getByRole('button', { name: 'Build look', exact: true }).click();
      await page.getByRole('region', { name: 'Look builder' }).waitFor();
      await page.getByRole('button', { name: 'Use these parts for the item' }).click();
      await expect.poll(() => page.getByLabel('Look 1 layer').inputValue()).toBe('hair_front');
      await expect.poll(() => page.getByLabel('Look 1 part').inputValue()).toBe('');

      // Publish and place both NPCs; the game draws them with the saved look.
      const kit = (await api(page, 'get', '/content/characters.starting-kit/default')) as {
        row: { map_id: number; x: number; y: number };
      };
      await api(page, 'post', '/leases', { resource: `map:${kit.row.map_id}` });
      for (const [i, n] of npcRows.entries()) {
        await api(page, 'put', `/content/npcs.placement/${100 + i}`, {
          row: {
            id: 100 + i,
            npc: n.row.id,
            map: kit.row.map_id,
            x: kit.row.x + 40 + i * 40,
            y: kit.row.y,
            facing: 'down',
          },
          revision: 0,
        });
      }
      const published = await api(page, 'post', '/publish', { note: 'looks' });
      expect(published).toMatchObject({ ok: true });
      // What the game is served for the look: the saved layers, with the new hair colour.
      const served = (await (
        await page.request.get(new URL('/api/paperdoll/looks', app.url).href)
      ).json()) as { looks: Record<string, string> };
      const expected = wordsOf(served.looks['watch-captain']!);
      expect(expected.hair_front!.palette).toBe(other);
      expect(Object.keys(expected).sort()).toEqual([...layers].sort());
      await page.close();

      const game = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const g = await game.newPage();
      g.on('pageerror', (e) => errors.push(`game: ${e.message}`));
      await g.goto(client.url);
      await g.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
      await g.getByRole('button', { name: 'New here? Create an account' }).click();
      await g.getByLabel('Email').fill('look-player@example.com');
      await g.getByLabel('Password').fill(TEST_PASSWORD);
      await g.getByLabel('Date of birth').fill('1990-04-12');
      await g.getByLabel('Country').selectOption('US');
      await g.getByLabel('I accept the terms of service and the privacy policy').check();
      await g.getByRole('button', { name: 'Create account', exact: true }).click();
      await g.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await g.locator('.slot-empty').first().click();
      await g.getByLabel('New character name').fill('Looker');
      await g.getByRole('button', { name: 'Create', exact: true }).click();
      const slot = g.locator('.character[data-name="Looker"]');
      await slot.waitFor();
      await slot.getByRole('button', { name: 'Play' }).click();
      await g.locator('#world[data-character="Looker"]').waitFor({ timeout: 30_000 });

      type Doll = Record<string, { part: string; palette?: string }>;
      type Debug = {
        mmorpgDebug: {
          world: {
            npcs: { shown(): { entity: number; npc: number }[] };
            drawnBodies(): Record<number, { kind: string; look?: Doll }>;
          };
        };
      };
      const drawnLooks = () =>
        g.evaluate(
          (ids) => {
            const w = (globalThis as unknown as Debug).mmorpgDebug.world;
            const bodies = w.drawnBodies();
            return ids.map((id) => {
              const s = w.npcs.shown().find((x) => x.npc === id);
              return s ? (bodies[s.entity]?.look ?? null) : null;
            });
          },
          npcRows.map((n) => n.row.id),
        );
      // Not the stand-in a look the client cannot read would be (that is a paper doll too):
      // both NPCs draw exactly the saved look, layer by layer, colour by colour.
      const asWords = (look: Doll | null) =>
        look &&
        Object.fromEntries(
          Object.entries(look).map(([l, w]) => [l, w.part + '@' + (w.palette ?? '')]),
        );
      const want = Object.fromEntries(
        Object.entries(expected).map(([l, w]) => [l, w.part + '@' + (w.palette ?? '')]),
      );
      await expect
        .poll(async () => (await drawnLooks()).map(asWords), { timeout: 60_000 })
        .toEqual([want, want]);
      expect(errors).toEqual([]);
    },
  );
});
