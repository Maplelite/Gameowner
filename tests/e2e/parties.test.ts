import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import { resourceDefs, statDefs, type CharactersApi } from '@mmorpg/module-characters';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import { mobDefs, type MobsApi } from '@mmorpg/module-mobs';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * B7.5's done-when in the browser: two players on a computer form a party with the window
 * (P, the invite field, the other's accept button), kill a monster and share its EXP, and
 * see each other in the party window with level and an HP bar that follows damage, and with
 * a name in the party colour over the head. A third player on a phone joins from the Party
 * button, the leader removes them, and the chat box has the party tab.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];

const SLIME = 1;

/** Each character's body on its map. */
const bodies = new Map<number, EntityId>();
let apis: { combat: CombatApi; mobs: MobsApi; world: WorldApi; chars: CharactersApi };
const probe = defineModule({
  manifest: {
    id: 'parties-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      combat: '^0.1.0',
      mobs: '^0.1.0',
      'core-world': '^0.1.0',
      characters: '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.mapChanged, (e) => {
      if (e.entity !== undefined) bodies.set(e.characterId, e.entity);
    });
  },
  start(c) {
    apis = {
      combat: c.modules.api<CombatApi>('combat')!,
      mobs: c.modules.api<MobsApi>('mobs')!,
      world: c.modules.api<WorldApi>('core-world')!,
      chars: c.modules.api<CharactersApi>('characters')!,
    };
  },
});

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  const a = { author: 'test' };
  // HP the party window can show.
  await ts.server.content.saveDraft(
    statDefs,
    statDefs.schema.parse({ key: 'max_hp', kind: 'base', default_value: 100 }),
    a,
  );
  await ts.server.content.saveDraft(
    resourceDefs,
    resourceDefs.schema.parse({ key: 'hp', max_stat: 'max_hp' }),
    a,
  );
  // A slime worth 100 EXP that does not wander or touch.
  await ts.server.content.saveDraft(
    mobDefs,
    mobDefs.schema.parse({ id: SLIME, hp: 10, exp: 100, wander_radius: 0, touch_damage: 0 }),
    a,
  );
  expect((await ts.server.content.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual(
    [],
  );
  // EXP never levels a character up, so it reads as what was given.
  await ts.server.settings.set('characters', { expFormula: '1000000' });
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

/** A phone held sideways (owner, phone-orientation). */
const PHONE: BrowserContextOptions = {
  viewport: { width: 844, height: 390 },
  isMobile: true,
  hasTouch: true,
};

/** Signs up, makes a character and plays; on a touch screen every button is tapped. */
async function join(
  email: string,
  name: string,
  options: BrowserContextOptions = { viewport: { width: 1280, height: 720 } },
): Promise<Page> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  const press = (l: Locator) => (options.hasTouch ? l.tap() : l.click());
  await page.goto(client.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await press(page.getByRole('button', { name: 'New here? Create an account' }));
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await press(page.getByLabel('I accept the terms of service and the privacy policy'));
  await press(page.getByRole('button', { name: 'Create account', exact: true }));
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await press(page.getByRole('button', { name: 'Create', exact: true }));
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await press(row.getByRole('button', { name: 'Play' }));
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  return page;
}

type Debug = {
  mmorpgDebug: {
    world: {
      party: { tagOf(entity: number): { text: string; color: string; hp: number } | undefined };
    };
  };
};

const idOf = async (name: string) =>
  (
    await ts.server.db.query<{ id: number }>('SELECT id FROM characters WHERE name = $1', [name])
  )[0]!.id;

const expOf = async (name: string) => (await apis.chars.progress.progress(await idOf(name))).exp;

/** The members the party window lists: name, level text, HP and whether they are away. */
const members = (page: Page) =>
  page.locator('#party-window .party-member').evaluateAll((els) =>
    els.map((el) => ({
      name: el.getAttribute('data-name'),
      level: el.querySelector('.party-level')?.textContent,
      hp: Number(el.querySelector('.party-hp')?.getAttribute('data-hp')),
      online: el.getAttribute('data-online'),
    })),
  );

describe('parties in the browser (B7.5)', () => {
  it(
    'two players form a party, share a kill’s EXP and see each other’s HP and level; a phone player joins and is removed',
    { timeout: 300_000 },
    async () => {
      const ana = await join('ana@example.com', 'Ana');
      const bob = await join('bob@example.com', 'Bob');

      // P opens the window; Ana is in no party yet.
      await ana.keyboard.press('KeyP');
      await ana.locator('#party-window').waitFor();
      await ana.locator('#party-none').waitFor();
      await ana.locator('#party-invite-name').fill('Bob');
      await ana.locator('#party-invite-send').click();

      // Bob's prompt shows wherever he is; he accepts.
      await bob.locator('#party-invite').waitFor({ timeout: 15_000 });
      expect(await bob.locator('#party-invite-text').textContent()).toBe(
        'Ana invites you to a party.',
      );
      await bob.locator('#party-accept').click();
      await bob.keyboard.press('KeyP');
      await bob.locator('#party-window').waitFor();
      for (const page of [ana, bob]) {
        await expect
          .poll(async () => (await members(page)).map((m) => m.name), { timeout: 15_000 })
          .toEqual(['Ana', 'Bob']);
        expect((await members(page)).map((m) => [m.level, m.hp, m.online])).toEqual([
          ['Lv 1', 100, 'true'],
          ['Lv 1', 100, 'true'],
        ]);
      }
      // The leader has the buttons; a member only the loot rule to read.
      expect(await ana.locator('#party-disband').count()).toBe(1);
      expect(await bob.locator('#party-disband').count()).toBe(0);
      expect(await bob.locator('#party-loot').isDisabled()).toBe(true);
      // The party tab is in the chat box (chat reads the group, B7.3).
      await expect
        .poll(() => ana.locator('#chat .chat-tab').allTextContents(), { timeout: 10_000 })
        .toContain('Party');

      // A kill: Ana's blow, the EXP shared (100 plus 10 percent, 55 each, Ana the odd one).
      const anaBody = bodies.get(await idOf('Ana'))!;
      const bobBody = bodies.get(await idOf('Bob'))!;
      const space = apis.world.spaceOf(anaBody)!.id;
      const at = apis.world.position(anaBody)!;
      const slime = apis.mobs.spawn(space, SLIME, { x: at.x, y: at.y + 12 })!;
      apis.combat.damage(slime, 1000, { source: anaBody });
      await expect.poll(() => expOf('Bob'), { timeout: 15_000 }).toBe(55);
      expect(await expOf('Ana')).toBe(55);

      // Bob is hurt: his bar in Ana's window follows, and so does the tag over his head.
      apis.combat.damage(bobBody, 30);
      await expect
        .poll(async () => (await members(ana))[1]!.hp, { timeout: 15_000 })
        .toBeLessThan(100);
      const hp = (await members(ana))[1]!.hp;
      expect(hp).toBeGreaterThan(0);
      await expect
        .poll(
          () =>
            ana.evaluate(
              (entity) =>
                (globalThis as unknown as Debug).mmorpgDebug.world.party.tagOf(entity)?.color,
              bobBody,
            ),
          { timeout: 10_000 },
        )
        .toBe('#7fd6ff');
      const tag = await ana.evaluate(
        (entity) => (globalThis as unknown as Debug).mmorpgDebug.world.party.tagOf(entity),
        bobBody,
      );
      expect(tag).toMatchObject({ text: 'Bob Lv 1' });
      await ana.waitForTimeout(300);
      await writeFile(resolve(dir, 'party.png'), await ana.screenshot());

      // The phone: invited from Ana's window, accepts by tap, opens the Party button's window.
      const cat = await join('cat@example.com', 'Cat', PHONE);
      await ana.locator('#party-invite-name').fill('Cat');
      await ana.locator('#party-invite-send').click();
      await cat.locator('#party-accept').waitFor({ timeout: 15_000 });
      await cat.locator('#party-accept').tap();
      // B5.9h: there is no Party button on the phone's screen; Party opens from the Menu.
      expect(await cat.locator('#touch-party').count()).toBe(0);
      await cat.locator('#menu-button').tap();
      await cat.locator('#menu-party').tap();
      const window = cat.locator('#party-window');
      await window.waitFor();
      await cat.locator('#menu-button').tap();
      await cat.locator('#menu-party').tap();
      await window.waitFor({ state: 'detached' });
      await cat.locator('#menu-button').tap();
      await cat.locator('#menu-party').tap();
      await window.waitFor();
      await expect
        .poll(async () => (await members(cat)).map((m) => m.name), { timeout: 15_000 })
        .toEqual(['Ana', 'Bob', 'Cat']);
      // The window fits the phone's screen.
      const shown = (await window.boundingBox())!;
      expect(shown.x).toBeGreaterThanOrEqual(0);
      expect(shown.x + shown.width).toBeLessThanOrEqual(844);
      expect(shown.y + shown.height).toBeLessThanOrEqual(390);
      // It is a narrow window on a phone, not the full width (owner, 8 November).
      expect(shown.width).toBeLessThanOrEqual(310);
      await cat.waitForTimeout(300);
      await writeFile(resolve(dir, 'party-phone.png'), await cat.screenshot());

      // The leader removes Cat; her window says she is alone again, and Ana's loses a row.
      await ana.locator('.party-member[data-name="Cat"] .party-kick').click();
      await cat.locator('#party-none').waitFor({ timeout: 15_000 });
      await expect
        .poll(async () => (await members(ana)).map((m) => m.name), { timeout: 15_000 })
        .toEqual(['Ana', 'Bob']);
      // Bob leaves: the party ends for Ana too.
      await bob.locator('#party-leave').click();
      await ana.locator('#party-none').waitFor({ timeout: 15_000 });
      expect(errors).toEqual([]);
    },
  );
});
