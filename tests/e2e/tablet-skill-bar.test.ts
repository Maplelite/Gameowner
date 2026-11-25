import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import type { SkillsApi } from '@mmorpg/module-skills';
import { ITEMS, MAPS, type OpeningApi } from '@mmorpg/module-opening';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * A new character's skill bar on a tablet (B5.9j; the owner's iPad showed "Swing" on all five
 * skill buttons): in the opening, a new character starts with Swing on slot 1 and the tonics
 * on 2 and 3, and the arc's five buttons show exactly that at every tablet size and Interface
 * size, after entering the world again too; each button reads its own slot of the bar, and the
 * page switch moves them on by five.
 */

const root = resolve(import.meta.dirname, '../..');
const SOON = { timeout: 15_000 };
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const bodies = new Map<number, EntityId>();
let apis: { skills: SkillsApi; opening: OpeningApi };

const probe = defineModule({
  manifest: {
    id: 'tablet-bar-e2e-probe',
    version: '1.0.0',
    layer: 'social',
    requires: { skills: '^0.1.0', opening: '^0.1.0' },
  },
  register(c) {
    c.events.on(standardEvents.mapChanged, (e) => {
      if (e.entity !== undefined) bodies.set(e.characterId, e.entity);
    });
  },
  start(c) {
    apis = {
      skills: c.modules.api<SkillsApi>('skills')!,
      opening: c.modules.api<OpeningApi>('opening')!,
    };
  },
});

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

type Debug = {
  mmorpgDebug: {
    ui: { getState(): { uiSize: number; setSetting(key: string, value: unknown): void } };
  };
};
const setSetting = (page: Page, key: string, value: unknown) =>
  page.evaluate(
    ([k, v]) =>
      (globalThis as unknown as Debug).mmorpgDebug.ui.getState().setSetting(k as string, v),
    [key, value] as const,
  );

const EMAIL = 'tablet@example.com';
const NAME = 'Tabby';
const arc = (page: Page, i: number) => page.locator(`[data-slot="arc-${i}"]`);

/** Plays the character from the character list, by touch. */
async function enter(page: Page) {
  const row = page.locator(`.character[data-name="${NAME}"]`);
  await row.waitFor();
  await row.getByRole('button', { name: 'Play' }).tap();
  await page.locator(`#world[data-map="${MAPS.shore}"]`).waitFor({ timeout: 60_000 });
  await page.locator('#touch').waitFor();
}

type Shown = { kind: string; ref: string; text: string };
/** What an arc button shows: its slot's kind and thing, and the first 8 letters of its name. */
async function shown(button: Locator): Promise<Shown> {
  return {
    kind: (await button.getAttribute('data-kind')) ?? '',
    ref: (await button.getAttribute('data-ref')) ?? '',
    text: ((await button.textContent()) ?? '').replace(/\d+$/, '').trim(),
  };
}

/** The new character's bar: slot 1 empty (no starter skill), the two tonics on 2 and 3. */
async function startingBar(page: Page, label: string) {
  const want: Omit<Shown, 'text'>[] = [
    { kind: 'empty', ref: '0' },
    { kind: 'item', ref: String(ITEMS.petalTonic) },
    { kind: 'item', ref: String(ITEMS.dewdropTonic) },
    { kind: 'empty', ref: '0' },
    { kind: 'empty', ref: '0' },
  ];
  for (let i = 0; i < 5; i++) {
    const b = arc(page, i);
    await expect.poll(() => b.getAttribute('data-kind'), SOON).toBe(want[i]!.kind);
    expect(await b.getAttribute('data-index'), `${label} arc-${i}`).toBe(String(i));
    const now = await shown(b);
    expect({ kind: now.kind, ref: now.ref }, `${label} arc-${i}`).toEqual(want[i]);
    if (i === 1 || i === 2) {
      // An item's name, cut to 8 letters: its own name (the tooltip), never "Item 5001".
      const tip = (await b.getAttribute('aria-label')) ?? '';
      expect(tip, label).not.toMatch(/^Item \d+/);
      expect(now.text, label).toBe(tip.slice(0, 8).trim());
    }
    if (i === 0 || i > 2) expect(now.text, label).toBe('');
  }
}

describe('a new character skill bar on a tablet (B5.9j)', () => {
  it(
    'starts with the two tonics at every tablet size, and each arc button reads its own slot',
    { timeout: 300_000 },
    async () => {
      const errors: string[] = [];
      const context = await browser.newContext({
        viewport: { width: 1180, height: 820 },
        isMobile: true,
        hasTouch: true,
      });
      const page = await context.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(client.url);
      await page
        .locator('#game[data-screen="login"]')
        .waitFor({ state: 'attached', timeout: 60_000 });
      await page.getByRole('button', { name: 'New here? Create an account' }).tap();
      await page.getByLabel('Email').fill(EMAIL);
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByLabel('Date of birth').fill('1990-04-12');
      await page.getByLabel('Country').selectOption('US');
      await page.getByLabel('I accept the terms of service and the privacy policy').tap();
      await page.getByRole('button', { name: 'Create account', exact: true }).tap();
      await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await page.locator('.slot-empty').first().tap();
      await page.getByLabel('New character name').fill(NAME);
      await page.getByRole('button', { name: 'Create', exact: true }).tap();
      await enter(page);
      const [me] = await ts.server.db.query<{ id: number }>(
        'SELECT id FROM characters WHERE name = $1',
        [NAME],
      );
      const id = me!.id;
      await apis.opening.starting(id);

      // The stored bar holds exactly the two tonics (owner, 15 November: no starter skill).
      const stored = (await apis.skills.hotbar(id)).map((s) => ({
        slot: s.slot,
        kind: s.kind,
        ref: s.ref,
      }));
      expect(stored).toEqual([
        { slot: 1, kind: 'item', ref: ITEMS.petalTonic },
        { slot: 2, kind: 'item', ref: ITEMS.dewdropTonic },
      ]);

      // At every tablet size and Interface 50, 100 and 150 (Controls 100), the arc shows it.
      await setSetting(page, 'controlsSize', 100);
      for (const [w, h] of [
        [1024, 768],
        [1180, 820],
        [1366, 1024],
      ] as const) {
        await page.setViewportSize({ width: w, height: h });
        for (const ui of [50, 100, 150]) {
          await setSetting(page, 'uiSize', ui);
          await startingBar(page, `${w}x${h} interface ${ui}`);
        }
      }

      // Left and entered again: the same.
      await page.reload();
      await page
        .locator(`#world[data-map="${MAPS.shore}"], #game[data-screen="characters"]`)
        .waitFor({ state: 'attached', timeout: 60_000 });
      if (await page.locator('#game[data-screen="characters"]').count()) await enter(page);
      await page.locator('#touch').waitFor();
      await startingBar(page, 'entered again');

      // Each button reads its own slot: three more items on slots 3, 4 and 5.
      await apis.skills.setHotbar(id, 3, { kind: 'item', ref: ITEMS.tonicMight });
      await apis.skills.setHotbar(id, 4, { kind: 'item', ref: ITEMS.strongTonicMight });
      // Slot 6 holds an item that is nowhere else on the bar (slot 2 has the petal tonic), so
      // the page switch below shows that it reads slot 6 and not slot 2.
      await apis.skills.setHotbar(id, 5, { kind: 'item', ref: ITEMS.antidote });
      await apis.skills.sendHotbar(id, bodies.get(id)!);
      await expect
        .poll(() => arc(page, 4).getAttribute('data-ref'), SOON)
        .toBe(String(ITEMS.strongTonicMight));
      const wants = [
        ['empty', 0],
        ['item', ITEMS.petalTonic],
        ['item', ITEMS.dewdropTonic],
        ['item', ITEMS.tonicMight],
        ['item', ITEMS.strongTonicMight],
      ] as const;
      const seen = new Set<string>();
      for (let i = 0; i < 5; i++) {
        const now = await shown(arc(page, i));
        expect({ kind: now.kind, ref: now.ref }, `arc-${i}`).toEqual({
          kind: wants[i]![0],
          ref: String(wants[i]![1]),
        });
        seen.add(`${now.kind}:${now.ref}`);
      }
      expect(seen.size).toBe(5);
      // The page switch: the arc's first button is slot 6 (index 5) now, with its item.
      await page.locator('#touch-page-other').tap();
      await expect.poll(() => arc(page, 0).getAttribute('data-index'), SOON).toBe('5');
      expect(await arc(page, 0).getAttribute('data-kind')).toBe('item');
      expect(await arc(page, 0).getAttribute('data-ref')).toBe(String(ITEMS.antidote));
      expect(errors).toEqual([]);
      await context.close();
    },
  );
});
