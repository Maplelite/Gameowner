import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { GuildsApi } from '../../modules/guilds/src/index.js';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * b77b in the browser: the guild window (G, the founding form, the roster with ranks and
 * away, remove, leave and disband with their confirmations), Guild invite in the player
 * menu, the invite prompt (never on top of a party invite), a phone founding from the Menu,
 * and guilds switched off taking every part away.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let chars: CharactersApi;
let guildsApi: GuildsApi;

const probe = defineModule({
  manifest: {
    id: 'guilds-e2e-probe',
    version: '1.0.0',
    layer: 'social',
    requires: { characters: '^0.1.0', guilds: '^0.1.0' },
  },
  start(c) {
    chars = c.modules.api<CharactersApi>('characters')!;
    guildsApi = c.modules.api<GuildsApi>('guilds')!;
  },
});

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  expect(
    (await ts.server.content.publish({ author: 'test' })).issues.filter(
      (i) => i.severity === 'error',
    ),
  ).toEqual([]);
  await ts.server.settings.set('guilds', { atCenter: false, minLevel: 1, createFee: 1000 });
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

const PHONE: BrowserContextOptions = {
  viewport: { width: 844, height: 390 },
  isMobile: true,
  hasTouch: true,
};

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
    playerUi: {
      getState(): { openMenu(c: number, at: { x: number; y: number }): void };
      setState(s: { menu: null }): void;
    };
    ui: { getState(): { setSetting(k: string, v: unknown): void } };
  };
};

const idOf = async (name: string) =>
  (
    await ts.server.db.query<{ id: number }>('SELECT id FROM characters WHERE name = $1', [name])
  )[0]!.id;

/** The roster as the window lists it. */
const roster = (page: Page) =>
  page.locator('#guild-roster [role="listitem"]').evaluateAll((els) =>
    els.map((el) => ({
      name: el.getAttribute('data-name'),
      rank: el.getAttribute('data-rank'),
      online: el.getAttribute('data-online'),
      text: el.textContent,
    })),
  );

/** The entries of `page`'s menu on character `of`, once its roster knows them. */
async function menuEntries(page: Page, of: number): Promise<(string | null)[]> {
  await page.evaluate(
    (c) =>
      (globalThis as unknown as Debug).mmorpgDebug.playerUi
        .getState()
        .openMenu(c, { x: 400, y: 300 }),
    of,
  );
  await page.locator('#player-menu').waitFor({ timeout: 10_000 });
  const ids = await page
    .locator('#player-menu [data-action]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-action')));
  await page.evaluate(() =>
    (globalThis as unknown as Debug).mmorpgDebug.playerUi.setState({ menu: null }),
  );
  await page.locator('#player-menu').waitFor({ state: 'detached', timeout: 5_000 });
  return ids;
}

/** Opens the guild window with G if it is closed (Escape closes it with the menu). */
async function openGuild(page: Page) {
  if ((await page.locator('#guild-window').count()) === 0) await page.keyboard.press('KeyG');
  await page.locator('#guild-window').waitFor({ timeout: 10_000 });
}

const hasEntry = (page: Page, of: number, id: string) =>
  expect.poll(async () => (await menuEntries(page, of)).includes(id), { timeout: 20_000 });

describe('the guild window (b77b)', () => {
  it(
    'founds, invites from the menu, joins from the prompt, removes, disbands; a phone; the switch',
    { timeout: 400_000 },
    async () => {
      const ana = await join('ana@example.com', 'Ana');
      const bob = await join('bob@example.com', 'Bob');
      const anaId = await idOf('Ana');
      const bobId = await idOf('Bob');
      await chars.gold.change(anaId, 5000, 'test');

      // 1. G opens the founding form; Ana founds Night Owls.
      await ana.keyboard.press('KeyG');
      await ana.locator('#guild-found-form').waitFor();
      expect(await ana.locator('#guild-found-terms').textContent()).toBe(
        'Needs level 1 and 1,000 gold.',
      );
      expect(await ana.locator('#guild-found').isDisabled()).toBe(true);
      await ana.locator('#guild-found-name').fill('Night Owls');
      await ana.locator('#guild-found').click();
      await expect
        .poll(() => roster(ana), { timeout: 15_000 })
        .toMatchObject([{ name: 'Ana', rank: '1' }]);
      expect((await roster(ana))[0]!.text).toContain('Master');
      expect(await ana.locator('#guild-window').textContent()).toContain('Night Owls');
      await writeFile(resolve(dir, 'guild.png'), await ana.screenshot());

      // 2. Guild invite in Ana's menu on Bob; Bob joins from his prompt.
      await hasEntry(ana, bobId, 'guilds.invite').toBe(true);
      await ana.evaluate(
        (c) =>
          (globalThis as unknown as Debug).mmorpgDebug.playerUi
            .getState()
            .openMenu(c, { x: 400, y: 300 }),
        bobId,
      );
      expect(await ana.locator('#player-menu [data-action="guilds.invite"]').textContent()).toBe(
        'Guild invite',
      );
      await ana.locator('#player-menu [data-action="guilds.invite"]').click();
      await bob.locator('#guild-invite').waitFor({ timeout: 15_000 });
      expect(await bob.locator('#guild-invite-text').textContent()).toBe(
        'Ana invites you to the guild Night Owls.',
      );
      await bob.locator('#guild-accept').click();
      for (const page of [ana, bob]) {
        await openGuild(page);
        await expect
          .poll(async () => (await roster(page)).map((m) => [m.name, m.rank, m.online]), {
            timeout: 15_000,
          })
          .toEqual([
            ['Ana', '1', 'true'],
            ['Bob', '5', 'true'],
          ]);
        await expect
          .poll(() => page.locator('#chat .chat-tab').allTextContents(), { timeout: 10_000 })
          .toContain('Guild');
      }
      await hasEntry(ana, bobId, 'guilds.invite').toBe(false);
      expect(await menuEntries(bob, anaId)).not.toContain('guilds.invite');

      await openGuild(ana);
      await openGuild(bob);
      // 3. Rights: a Member has no invite, remove or disband; the master cannot leave.
      expect(await bob.locator('#guild-invite-name').count()).toBe(0);
      expect(await bob.locator('[data-action="kick"]').count()).toBe(0);
      expect(await bob.locator('#guild-disband').count()).toBe(0);
      expect(await ana.locator('#guild-master-stays').count()).toBe(1);
      expect(await ana.locator('#guild-leave').count()).toBe(0);

      // 4. A party invite and a guild invite at once: the party's shows first.
      const cy = await join('cyd@example.com', 'Cyd');
      await bob.keyboard.press('KeyP');
      await bob.locator('#party-invite-name').fill('Cyd');
      await bob.locator('#party-invite-send').click();
      await cy.locator('#party-invite').waitFor({ timeout: 15_000 });
      await ana.locator('#guild-invite-name').fill('Cyd');
      await ana.locator('#guild-invite-send').click();
      await cy.waitForTimeout(800);
      expect(await cy.locator('#guild-invite').count()).toBe(0);
      await cy.locator('#party-decline').click();
      await cy.locator('#guild-invite').waitFor({ timeout: 10_000 });
      await cy.locator('#guild-decline').click();
      await cy.locator('#guild-invite').waitFor({ state: 'detached' });

      await openGuild(ana);
      // 5. Ana removes Bob; then disbands with the name typed again.
      await ana.locator('[data-member] [data-action="kick"]').click();
      await ana.locator('[data-action="kick-yes"]').click();
      await bob.locator('#guild-found-form').waitFor({ timeout: 15_000 });
      await ana.locator('#guild-leave').waitFor({ timeout: 15_000 });
      await ana.locator('#guild-disband').click();
      await ana.locator('#guild-disband-name').fill('Night Owl');
      expect(await ana.locator('#guild-disband-yes').isDisabled()).toBe(true);
      await ana.locator('#guild-disband-name').fill('night owls');
      expect(await ana.locator('#guild-disband-yes').isDisabled()).toBe(false);
      await ana.locator('#guild-disband-yes').click();
      await ana.locator('#guild-found-form').waitFor({ timeout: 15_000 });

      // 6. A phone founds from the Menu grid; the window stays on the screen.
      const dee = await join('dee@example.com', 'Dee', PHONE);
      await chars.gold.change(await idOf('Dee'), 5000, 'test');
      await dee.locator('#menu-button').tap();
      await dee.locator('#menu-guild').tap();
      await dee.locator('#guild-found-name').fill('Dawn Hall');
      await dee.locator('#guild-found').tap();
      await expect.poll(async () => (await roster(dee)).length, { timeout: 15_000 }).toBe(1);
      const box = (await dee.locator('#guild-window').boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(844);
      expect(box.y + box.height).toBeLessThanOrEqual(390);
      await dee.waitForTimeout(300);
      await writeFile(resolve(dir, 'guild-phone.png'), await dee.screenshot());

      // 7. Guilds off: no Menu entry, G opens nothing, no Guild invite; on again brings them.
      await ts.server.settings.set('guilds', {
        atCenter: false,
        minLevel: 1,
        createFee: 1000,
        enabled: false,
      });
      await dee.locator('#guild-window').waitFor({ state: 'detached', timeout: 15_000 });
      await dee.locator('#menu-button').tap();
      expect(await dee.locator('#menu-guild').count()).toBe(0);
      await dee.locator('#menu-button').tap();
      await ana.keyboard.press('Escape');
      await ana.keyboard.press('KeyG');
      await ana.waitForTimeout(500);
      expect(await ana.locator('#guild-window').count()).toBe(0);
      expect(await menuEntries(ana, await idOf('Cyd'))).not.toContain('guilds.invite');
      await ts.server.settings.set('guilds', {
        atCenter: false,
        minLevel: 1,
        createFee: 1000,
        enabled: true,
      });
      await expect
        .poll(
          async () => {
            await ana.keyboard.press('KeyG');
            await ana.waitForTimeout(200);
            return ana.locator('#guild-window').count();
          },
          { timeout: 15_000 },
        )
        .toBe(1);
      expect(errors).toEqual([]);
    },
  );

  it(
    'ranks, the notice, handing over and buying places through the window (b77c, b77e)',
    { timeout: 300_000 },
    async () => {
      await ts.server.settings.set('guilds', {
        atCenter: false,
        minLevel: 1,
        createFee: 0,
        slotFee: 1000,
        slotStep: 5,
        maxSlots: 15,
      });
      const eve = await join('eve@example.com', 'Eve');
      const fay = await join('fay@example.com', 'Fay');
      const eveId = await idOf('Eve');
      await chars.gold.change(eveId, 1500, 'test');
      await eve.keyboard.press('KeyG');
      await eve.locator('#guild-found-name').fill('Lanterns');
      await eve.locator('#guild-found').click();
      await eve.locator('#guild-roster').waitFor({ timeout: 15_000 });
      await eve.locator('#guild-invite-name').fill('Fay');
      await eve.locator('#guild-invite-send').click();
      await fay.locator('#guild-invite').waitFor({ timeout: 15_000 });
      await fay.locator('#guild-accept').click();
      await openGuild(fay);
      await expect.poll(async () => (await roster(eve)).length, { timeout: 15_000 }).toBe(2);

      // The master names rank 2 and gives it the notice; then makes Fay rank 2.
      await eve.locator('#guild-ranks').click();
      await eve.locator('#guild-ranks-form [data-rank="2"] [data-field="name"]').fill('Officer');
      await eve.locator('#guild-ranks-save').click();
      const fayRow = eve.locator('[data-name="Fay"] [data-action="rank"]');
      await expect.poll(() => fayRow.locator('option').allTextContents()).toContain('Officer');
      await fayRow.selectOption('2');
      await expect
        .poll(async () => (await roster(fay)).find((m) => m.name === 'Fay')?.rank, {
          timeout: 15_000,
        })
        .toBe('2');
      expect((await roster(fay)).find((m) => m.name === 'Fay')!.text).toContain('Officer');

      // Rank 2 writes the notice (its default right); everyone sees it.
      await fay.locator('#guild-notice-edit').click();
      await fay.locator('#guild-notice-text').fill('Raid at nine');
      await fay.locator('#guild-notice-save').click();
      await expect
        .poll(() => eve.locator('#guild-notice-shown').textContent(), { timeout: 15_000 })
        .toBe('Raid at nine');

      // The master buys 5 places for 1,000 gold, and then the button shows the most.
      expect(await eve.locator('#guild-buy').textContent()).toBe('Buy 5 places (1,000 gold)');
      await eve.locator('#guild-buy').click();
      await eve.locator('#guild-buy-yes').click();
      await expect
        .poll(() => eve.locator('#guild-count').textContent(), { timeout: 15_000 })
        .toBe('2 / 15 members');
      await eve.locator('#guild-slots-full').waitFor();
      expect(await chars.gold.balance(eveId)).toBe(500);

      // The master hands the guild to Fay and may then leave.
      await eve.locator('[data-name="Fay"] [data-action="master"]').click();
      await eve.locator('[data-name="Fay"] [data-action="master-yes"]').click();
      await expect
        .poll(async () => (await roster(fay)).map((m) => [m.name, m.rank]), { timeout: 15_000 })
        .toEqual([
          ['Fay', '1'],
          ['Eve', '2'],
        ]);
      await eve.locator('#guild-leave').waitFor();
      await writeFile(resolve(dir, 'guild-ranks.png'), await fay.screenshot());
      expect(errors).toEqual([]);
    },
  );

  it(
    'the symbol: drawn in the editor, saved, shown in the window and beside the name on screens (b77h-k)',
    { timeout: 300_000 },
    async () => {
      await ts.server.settings.set('guilds', {
        atCenter: false,
        minLevel: 1,
        createFee: 0,
        symbolFee: 0,
      });
      const gus = await join('gus@example.com', 'Gus');
      const hal = await join('hal@example.com', 'Hal');
      await gus.keyboard.press('KeyG');
      await gus.locator('#guild-found-name').fill('Ravens');
      await gus.locator('#guild-found').click();
      await gus.locator('#guild-symbol-edit').waitFor({ timeout: 15_000 });
      await gus.locator('#guild-symbol-edit').click();
      await gus.locator('#guild-symbol-window').waitFor();
      expect(await gus.locator('#guild-symbol-tools [data-tool]').count()).toBe(8);
      expect(await gus.locator('#guild-symbol-palette [data-color]').count()).toBe(32);
      expect(await gus.locator('#guild-symbol-save').isDisabled()).toBe(true);
      // A filled box, then a mirrored pencil dot, undone and done again.
      const canvas = gus.locator('#guild-symbol-canvas');
      const at = async (x: number, y: number) => {
        const b = (await canvas.boundingBox())!;
        return { x: b.x + ((x + 0.5) * b.width) / 16, y: b.y + ((y + 0.5) * b.height) / 16 };
      };
      await gus.locator('#guild-symbol-palette [data-color="#ac3232"]').click();
      await gus.locator('[data-tool="rectFill"]').click();
      const a = await at(4, 4);
      const b = await at(7, 11);
      await gus.mouse.move(a.x, a.y);
      await gus.mouse.down();
      await gus.mouse.move(b.x, b.y, { steps: 4 });
      await gus.mouse.up();
      await gus.locator('#guild-symbol-mirror-x').click();
      await gus.locator('[data-tool="pencil"]').click();
      const p = await at(1, 1);
      await gus.mouse.click(p.x, p.y);
      // The zoomed canvas shows it: red inside the box, the clear check outside.
      const shown = (x: number, y: number) =>
        canvas.evaluate(
          (node, [px, py]) => {
            const c = node as unknown as {
              width: number;
              getContext(k: '2d'): {
                getImageData(
                  x: number,
                  y: number,
                  w: number,
                  h: number,
                ): { data: Iterable<number> };
              };
            };
            const z = c.width / 16;
            return [
              ...c.getContext('2d').getImageData(px! * z + z / 2, py! * z + z / 2, 1, 1).data,
            ];
          },
          [x, y],
        );
      expect(await shown(5, 6)).toEqual([172, 50, 50, 255]);
      expect(await shown(12, 12)).not.toEqual([172, 50, 50, 255]);
      await gus.locator('#guild-symbol-undo').click();
      await gus.locator('#guild-symbol-redo').click();
      expect(await gus.locator('#guild-symbol-preview img').count()).toBe(4);
      await writeFile(resolve(dir, 'guild-symbol-editor.png'), await gus.screenshot());
      await gus.locator('#guild-symbol-save').click();
      await gus.locator('#guild-symbol-window').waitFor({ state: 'detached' });
      await gus.locator('#guild-symbol-shown').waitFor({ timeout: 15_000 });
      const [row] = await ts.server.db.query<{ pixels: Buffer }>(
        "SELECT y.pixels FROM guilds_symbols y JOIN guilds_defs d ON d.id = y.guild_id WHERE d.name = 'Ravens'",
      );
      const drawn = (x: number, y: number) => row!.pixels[(y * 16 + x) * 4 + 3] === 255;
      expect([drawn(4, 4), drawn(7, 11), drawn(1, 1), drawn(14, 1), drawn(8, 4)]).toEqual([
        true,
        true,
        true,
        true,
        false,
      ]);
      // Hal (no guild) sees it beside Ravens on Gus's name tag; "my guild only" hides it.
      await expect
        .poll(() => hal.locator('.overhead-symbol').count(), { timeout: 20_000 })
        .toBeGreaterThan(0);
      const symbols = (v: string) =>
        hal.evaluate(
          (x) =>
            (globalThis as unknown as Debug).mmorpgDebug.ui
              .getState()
              .setSetting('guildSymbols', x),
          v,
        );
      await symbols('mine');
      await expect.poll(() => hal.locator('.overhead-symbol').count()).toBe(0);
      await symbols('all');
      await expect.poll(() => hal.locator('.overhead-symbol').count()).toBeGreaterThan(0);
      await writeFile(resolve(dir, 'guild-symbol-tag.png'), await hal.screenshot());
      // Within its hours the editor says when it may change again and Save stays off.
      await gus.locator('#guild-symbol-edit').click();
      expect(await gus.locator('#guild-symbol-terms').textContent()).toMatch(
        /Can change in 2[34] hours/,
      );
      expect(await gus.locator('#guild-symbol-save').isDisabled()).toBe(true);
      await gus.locator('#guild-symbol-cancel').click();
      expect(errors).toEqual([]);
    },
  );

  it(
    'guild points and skills: earned by levels, learned in the window by a rank with the right (b77f, b77g)',
    { timeout: 300_000 },
    async () => {
      await ts.server.settings.set('guilds', {
        atCenter: false,
        minLevel: 1,
        createFee: 0,
        pointsPerLevel: 150,
      });
      const a = { author: 'test' };
      const c = ts.server.content;
      const stat = c.typeOf('characters.stat-def')!.def;
      await c.saveDraft(stat, stat.schema.parse({ key: 'attack', kind: 'base' }) as never, a);
      const skill = c.typeOf('guilds.skill')!.def;
      await c.saveDraft(
        skill,
        skill.schema.parse({
          key: 'might',
          name: 'Might of the Many',
          max_level: 2,
          points: 100,
          modifiers: [{ stat: 'attack', value: 3 }],
        }) as never,
        a,
      );
      expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
      const ivy = await join('ivy@example.com', 'Ivy');
      const jon = await join('jon@example.com', 'Jon');
      await ivy.keyboard.press('KeyG');
      await ivy.locator('#guild-found-name').fill('Lampwardens');
      await ivy.locator('#guild-found').click();
      await ivy.locator('#guild-skills').waitFor({ timeout: 15_000 });
      const might = ivy.locator('#guild-skills [data-skill="might"]');
      expect(await might.getAttribute('data-level')).toBe('0');
      // No points yet: Learn is there for the master but cannot be pressed.
      expect(await might.locator('[data-action="learn"]').isDisabled()).toBe(true);
      // A member gaining a level earns the guild points, shown at once.
      await chars.progress.give(await idOf('Ivy'), 100_000);
      await expect
        .poll(() => might.locator('[data-action="learn"]').isDisabled(), { timeout: 10_000 })
        .toBe(false);
      const pointsOf = async () =>
        (
          await ts.server.db.query<{ points: number }>(
            "SELECT points FROM guilds_defs WHERE name = 'Lampwardens'",
          )
        )[0]!.points;
      // Levels keep arriving for a moment after the button turns on: wait for the points to settle.
      let before = await pointsOf();
      await expect
        .poll(
          async () => {
            const now = await pointsOf();
            const same = now === before;
            before = now;
            return same;
          },
          { timeout: 15_000, interval: 1_000 },
        )
        .toBe(true);
      await might.locator('[data-action="learn"]').click();
      await expect.poll(() => might.getAttribute('data-level'), { timeout: 10_000 }).toBe('1');
      // The first level cost its 100 points.
      expect(await pointsOf()).toBe(before - 100);
      // A plain Member sees the skills but has no Learn button.
      await ivy.locator('#guild-invite-name').fill('Jon');
      await ivy.locator('#guild-invite-send').click();
      await jon.locator('#guild-accept').click({ timeout: 10_000 });
      await jon.keyboard.press('KeyG');
      await jon.locator('#guild-skills [data-skill="might"]').waitFor({ timeout: 10_000 });
      expect(
        await jon.locator('#guild-skills [data-skill="might"]').getAttribute('data-level'),
      ).toBe('1');
      expect(await jon.locator('#guild-skills [data-action="learn"]').count()).toBe(0);
      await writeFile(resolve(dir, 'guild-skills.png'), await ivy.screenshot());
      expect(errors).toEqual([]);
    },
  );

  it(
    'is founded and joined at the Guild Center: apply with a note, the master accepts (owner, 18 November)',
    { timeout: 300_000 },
    async () => {
      await ts.server.settings.set('guilds', { atCenter: true, minLevel: 1, createFee: 0 });
      const fia = await join('gcfia@example.com', 'Gcfia');
      const gus = await join('gcgus@example.com', 'Gcgus');
      // Outside a guild, the guild window points to the Guild Center.
      await gus.keyboard.press('KeyG');
      await gus.locator('#guild-none').waitFor({ timeout: 15_000 });
      expect(await gus.locator('#guild-none').textContent()).toBe(
        'You are not in a guild. Visit the nearest Guild Center to join or create one.',
      );
      await gus.keyboard.press('KeyG');
      // Fia founds at the center.
      await guildsApi.openCenter(await idOf('Gcfia'));
      await fia.locator('#guild-center').waitFor({ timeout: 15_000 });
      await fia.locator('#guild-center #guild-found-name').fill('Lantern Keepers');
      await fia.locator('#guild-center #guild-found').click();
      await expect
        .poll(() => guildsApi.all().find((g) => g.name === 'Lantern Keepers'), {
          timeout: 10_000,
        })
        .toBeTruthy();
      // Gus applies there with a note.
      await guildsApi.openCenter(await idOf('Gcgus'));
      await gus.locator('[data-center-guild="Lantern Keepers"]').waitFor({ timeout: 15_000 });
      await writeFile(resolve(dir, 'guild-center.png'), await gus.screenshot());
      await gus.locator('#guild-apply-note').fill('I fish a lot');
      await gus.locator('[data-center-guild="Lantern Keepers"] [data-apply]').click();
      await expect
        .poll(
          () => gus.locator('[data-center-guild="Lantern Keepers"] [data-apply]').isDisabled(),
          {
            timeout: 10_000,
          },
        )
        .toBe(true);
      // Fia sees it in the guild window and accepts.
      await fia.keyboard.press('KeyG');
      await fia.locator('#guild-applications').waitFor({ timeout: 15_000 });
      expect(await fia.locator('#guild-applications').textContent()).toContain('I fish a lot');
      await fia.locator('[data-app-accept]').click();
      await expect
        .poll(
          () =>
            guildsApi.guildOf(0) ??
            guildsApi.all().find((g) => g.name === 'Lantern Keepers')?.members.length,
          {
            timeout: 10_000,
          },
        )
        .toBe(2);
      expect(errors).toEqual([]);
    },
  );
});
