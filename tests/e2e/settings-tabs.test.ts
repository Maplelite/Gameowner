import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContext, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUpWithTwoStep } from '../support/accounts.js';

/**
 * The settings window organized by tab (B2.19c): every listed setting is in its tab and in
 * no other, on a computer and on an 844x390 phone; the "coming soon" settings are visibly
 * off; and the Interface size and Controls size sliders do not move or resize the window
 * while they are dragged and can be set to an exact value with the keyboard.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
let cookie: string;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
  // A second password is offered, not required, so its button is in the Account tab.
  await ts.server.settings.set('accounts', { secondPassword: 'optional' });
  // Staff, so the editor link shows.
  ({ cookie } = await signUpWithTwoStep(ts, 'tabs@example.com'));
  await ts.server.executeCommand('accounts.role', { email: 'tabs@example.com', role: 'admin' });
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

const PC = { viewport: { width: 1280, height: 720 } };
const PHONE = { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true };

/** Signed in, a character made, and playing. */
async function join(options: typeof PC | typeof PHONE): Promise<Page> {
  const context: BrowserContext = await browser.newContext(options);
  const [cookieName, value] = cookie.split('=') as [string, string];
  await context.addCookies([{ name: cookieName, value, url: client.url }]);
  const page = await context.newPage();
  await page.goto(client.url);
  await page
    .locator('#game[data-screen="characters"]')
    .waitFor({ state: 'attached', timeout: 60_000 });
  // The account has room for one character here: made the first time, played after that.
  if ((await page.locator('.character').count()) === 0) {
    await page.locator('.slot-empty').first().click();
    await page.getByLabel('New character name').fill('Tabby');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await page.locator('.character[data-name="Tabby"]').waitFor();
  }
  await page.locator('.character').first().getByRole('button', { name: 'Play' }).click();
  await page.locator('#world[data-character="Tabby"]').waitFor({ timeout: 30_000 });
  // The browser's install prompt, so the install offer is in the Interface tab.
  await page.evaluate(`(() => {
    const event = new Event('beforeinstallprompt');
    event.prompt = async () => undefined;
    event.userChoice = Promise.resolve({ outcome: 'accepted' });
    window.dispatchEvent(event);
  })()`);
  return page;
}

async function openSettings(page: Page, touch: boolean): Promise<void> {
  if (touch) {
    await page.locator('#menu-button').tap();
    await page.locator('#menu-settings').tap();
  } else {
    await page.locator('#settings-button').click();
  }
  await page.locator('#settings').waitFor();
}

/** What each tab holds, as the text the player reads. Each is found once, in its own tab. */
const TABS = {
  graphics: [
    'Full screen',
    'Frame rate',
    '30 fps',
    '60 fps',
    '120 fps',
    'Full native resolution',
    'Frame-rate overlay (F3)',
    'Blur the distance',
    'No flashes',
    'Less screen shake',
    'Save memory: load sounds as they play',
  ],
  sound: [
    'All sound',
    'Music',
    'Effects',
    'Interface',
    'Silent while the game is in the background',
  ],
  controls: [
    'Keyboard/Mouse',
    'Controller',
    'Touch controls',
    'Movement control',
    'D-pad',
    'Joystick',
    'Controls size',
  ],
  interface: [
    'Interface size',
    'Light',
    'Dark',
    'Follow my device',
    'Chat lines on the screen',
    'Reset window positions',
  ],
  gameplay: [
    'Show my name',
    'Show other players’ names',
    'Show monster names',
    'Show badges beside names',
    'Target rings',
    'Others may see my gear',
    'Show damage numbers',
    'Show monster HP bars',
    'Block trade requests',
    'Block party invites',
    'Block whispers',
  ],
  account: [
    'Switch character',
    'Log out',
    'Email',
    'Password',
    'Change the password by email',
    'Second password',
    'Set a second password',
    'Authenticator app',
  ],
} as const;

/** Found by id: they only show when the browser or the account allows them. */
const BY_ID = { interface: ['#settings-ui-size', '#open-editor', '#install-button'] } as const;

describe('the settings window by tab (B2.19c)', () => {
  for (const [label, options, touch] of [
    ['a computer', PC, false],
    ['an 844x390 phone', PHONE, true],
  ] as const) {
    it(`${label}: every setting is in its tab and in no other`, { timeout: 180_000 }, async () => {
      const page = await join(options);
      await openSettings(page, touch);
      const panel = page.locator('#settings-panel');
      for (const tab of Object.keys(TABS) as (keyof typeof TABS)[]) {
        await page.locator(`#settings-tab-${tab}`).click();
        expect(await panel.getAttribute('data-tab')).toBe(tab);
        for (const [other, labels] of Object.entries(TABS)) {
          for (const text of labels) {
            const found = await panel.getByText(text, { exact: true }).count();
            expect(found, `${text} in ${tab}`).toBe(other === tab ? 1 : 0);
          }
        }
        for (const [other, ids] of Object.entries(BY_ID)) {
          for (const id of ids) {
            expect(await panel.locator(id).count(), `${id} in ${tab}`).toBe(other === tab ? 1 : 0);
          }
        }
        // Whatever the tab holds is inside the window, reached by scrolling the panel.
        const frame = (await page.locator('#settings').boundingBox())!;
        expect(frame.x).toBeGreaterThanOrEqual(0);
        expect(frame.y).toBeGreaterThanOrEqual(0);
        expect(frame.x + frame.width).toBeLessThanOrEqual(options.viewport.width);
        expect(frame.y + frame.height).toBeLessThanOrEqual(options.viewport.height);
      }
      // The removed settings are in no tab: the quest tracker (it is in the quest window),
      // the language (one language), and the old Party button switch.
      for (const tab of Object.keys(TABS)) {
        await page.locator(`#settings-tab-${tab}`).click();
        for (const gone of ['Show quest tracker', 'Language', 'Party button']) {
          expect(await panel.getByText(gone).count(), `${gone} in ${tab}`).toBe(0);
        }
        expect(await panel.locator('#settings-language, #setting-tracker').count()).toBe(0);
      }
      await page.context().close();
    });
  }

  it(
    'shows the coming-soon settings off and cannot be switched on',
    { timeout: 120_000 },
    async () => {
      const page = await join(PC);
      await openSettings(page, false);
      await page.locator('#settings-tab-gameplay').click();
      const soon = page.locator('[data-soon-setting]');
      expect(await soon.count()).toBe(5);
      for (let i = 0; i < 5; i++) {
        const one = soon.nth(i);
        expect(await one.isDisabled()).toBe(true);
        expect(await one.isChecked()).toBe(false);
      }
      expect(await page.locator('[data-soon="true"] legend').textContent()).toBe('Coming soon');
      // No sound plays in the interface category yet: its volume is coming soon too, off
      // at 0 and disabled, while the other volumes work.
      await page.locator('#settings-tab-sound').click();
      const ui = page.locator('[data-soon-setting="volume.interface"]');
      expect(await ui.getAttribute('aria-label')).toBe('Interface');
      expect(await ui.isDisabled()).toBe(true);
      expect(await ui.inputValue()).toBe('0');
      expect(await page.locator('#settings-panel label', { has: ui }).textContent()).toContain(
        'Coming soon',
      );
      for (const name of ['All sound', 'Music', 'Effects']) {
        expect(await page.getByRole('slider', { name, exact: true }).isDisabled()).toBe(false);
      }
      await page.context().close();
    },
  );

  // Every tab in sight at once (B2.19c review): no tab is cut off at the edge of the strip.
  for (const [label, options, touch] of [
    ['a 1280x720 computer', PC, false],
    ['a 1920x1080 computer', { viewport: { width: 1920, height: 1080 } }, false],
    ['an 844x390 phone', PHONE, true],
  ] as const) {
    it(
      `${label}: all six tabs are whole inside the strip at the smallest and largest Interface size`,
      { timeout: 120_000 },
      async () => {
        const page = await join(options);
        for (const size of [50, 150]) {
          await page.evaluate(`window.mmorpgDebug.ui.getState().setSetting('uiSize', ${size})`);
          await openSettings(page, touch);
          await page.waitForTimeout(150);
          const strip = (await page.locator('#settings-tabs').boundingBox())!;
          const frame = (await page.locator('#settings').boundingBox())!;
          const tabs = page.locator('#settings-tabs [role="tab"]');
          expect(await tabs.count(), `${size}`).toBe(6);
          // The strip itself does not scroll sideways, and it is inside the window.
          expect(
            await page.locator('#settings-tabs').evaluate((e) => e.scrollWidth <= e.clientWidth),
          ).toBe(true);
          expect(strip.x).toBeGreaterThanOrEqual(frame.x);
          expect(strip.x + strip.width).toBeLessThanOrEqual(frame.x + frame.width + 0.5);
          for (let i = 0; i < 6; i++) {
            const tab = (await tabs.nth(i).boundingBox())!;
            const name = `${await tabs.nth(i).textContent()} at ${size}`;
            expect(tab.width, name).toBeGreaterThan(20);
            expect(tab.x, name).toBeGreaterThanOrEqual(strip.x - 0.5);
            expect(tab.y, name).toBeGreaterThanOrEqual(strip.y - 0.5);
            expect(tab.x + tab.width, name).toBeLessThanOrEqual(strip.x + strip.width + 0.5);
            expect(tab.y + tab.height, name).toBeLessThanOrEqual(strip.y + strip.height + 0.5);
            expect(tab.x + tab.width, name).toBeLessThanOrEqual(options.viewport.width);
            expect(tab.y + tab.height, name).toBeLessThanOrEqual(options.viewport.height);
          }
          // Account, the last, is reached without scrolling anything.
          await page.locator('#settings-tab-account').click({ trial: true });
          if (touch) {
            await page.locator('#settings-title button').tap();
          } else {
            await page.locator('#settings-button').click();
          }
          await page.locator('#settings').waitFor({ state: 'detached' });
        }
        await page.context().close();
      },
    );
  }

  it(
    'a phone: the touch settings come first in the Controls tab',
    { timeout: 120_000 },
    async () => {
      const top = async (page: Page, sel: string) => (await page.locator(sel).boundingBox())!.y;
      const phone = await join(PHONE);
      await openSettings(phone, true);
      await phone.locator('#settings-tab-controls').click();
      // Above the keyboard's long key list: the touch controls, the walk control and the size.
      expect(await top(phone, '#settings-touch')).toBeLessThan(
        await top(phone, '#keys-page-keyboard'),
      );
      expect(await top(phone, '#settings-controls-size')).toBeLessThan(
        await top(phone, '#keys-page-keyboard'),
      );
      expect(await phone.locator('#settings-touch').isVisible()).toBe(true);
      await phone.context().close();
      // A computer keeps the keys first: the touch settings are not in use there.
      const pc = await join(PC);
      await openSettings(pc, false);
      await pc.locator('#settings-tab-controls').click();
      expect(await top(pc, '#keys-page-keyboard')).toBeLessThan(await top(pc, '#settings-touch'));
      await pc.context().close();
    },
  );

  it('signed out: no Account tab, as there is no account', { timeout: 120_000 }, async () => {
    const context = await browser.newContext(PC);
    const page = await context.newPage();
    await page.goto(client.url);
    await page
      .locator('#game[data-screen="login"]')
      .waitFor({ state: 'attached', timeout: 60_000 });
    await page.locator('#settings-button').click();
    await page.locator('#settings').waitFor();
    expect(await page.locator('#settings-tabs [role="tab"]').count()).toBe(5);
    expect(await page.locator('#settings-tab-account').count()).toBe(0);
    for (const tab of ['graphics', 'sound', 'controls', 'interface', 'gameplay']) {
      expect(await page.locator(`#settings-tab-${tab}`).count()).toBe(1);
    }
    await context.close();
  });
});

describe('the size sliders (B2.19c)', () => {
  /** The window's place and size: it must be the same at every step of a drag. */
  const place = async (page: Page) => (await page.locator('#settings').boundingBox())!;

  /** Drags a range's thumb from where it is to a share of its width, checking the window each step. */
  async function drag(page: Page, id: string, share: number): Promise<void> {
    const slider = page.locator(`#${id}-slider`);
    // Long tabs scroll inside the window: the slider must be on the screen to be dragged.
    await slider.scrollIntoViewIfNeeded();
    const rect = (await slider.boundingBox())!;
    const value = Number(await slider.inputValue());
    const min = Number(await slider.getAttribute('min'));
    const max = Number(await slider.getAttribute('max'));
    // The thumb is about 16px wide and travels the width less that.
    const thumb = 16;
    const at = (v: number) => rect.x + thumb / 2 + ((v - min) / (max - min)) * (rect.width - thumb);
    const y = rect.y + rect.height / 2;
    const from = at(value);
    const to = at(min + share * (max - min));
    const before = await place(page);
    await page.mouse.move(from, y);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(from + ((to - from) * i) / 12, y);
      // While dragging, the window keeps its place and size, and the slider its place too.
      expect(await place(page), `step ${i} of the ${id} drag`).toEqual(before);
      expect(await slider.boundingBox()).toEqual(rect);
    }
    // The number follows the thumb; the size is not applied yet.
    const shown = Number(await slider.inputValue());
    expect(await page.locator(`#${id}-value`).textContent()).toBe(`${shown}%`);
    expect(shown).not.toBe(value);
    await page.mouse.up();
  }

  for (const [label, options, touch] of [
    ['a computer', PC, false],
    ['an 844x390 phone', PHONE, true],
  ] as const) {
    it(
      `${label}: dragging the Interface size does not move or resize the window; the size is set when it is let go`,
      { timeout: 180_000 },
      async () => {
        const page = await join(options);
        await openSettings(page, touch);
        await page.locator('#settings-tab-interface').click();
        const state = () =>
          page.evaluate('window.mmorpgDebug.ui.getState().uiSize') as Promise<number>;
        expect(await state()).toBe(100);
        await drag(page, 'settings-ui-size', 0.2);
        const set = await state();
        expect(set).toBeLessThan(100);
        // Let go: it applies, and the number shows it.
        expect(await page.locator('#settings-ui-size-slider').inputValue()).toBe(String(set));
        expect(await page.locator('#settings-ui-size-value').textContent()).toBe(`${set}%`);
        expect(await page.evaluate("localStorage.getItem('mmorpg:ui.size')")).toBe(String(set));
        // The drag let go of the focus (B2.19c review): the arrows are the game's again, so
        // they walk the character and leave the size alone.
        expect(await page.evaluate("document.activeElement?.id ?? ''")).not.toBe(
          'settings-ui-size-slider',
        );
        if (!touch) {
          const x = () => page.evaluate('window.mmorpgDebug.world.net.self().x') as Promise<number>;
          const from = await x();
          await page.keyboard.down('ArrowRight');
          await expect.poll(async () => (await x()) - from, { timeout: 10_000 }).toBeGreaterThan(8);
          await page.keyboard.up('ArrowRight');
          expect(await state()).toBe(set);
          expect(await page.locator('#settings-ui-size-slider').inputValue()).toBe(String(set));
        }

        // An exact value with the keyboard: Home is 50, five steps of 5 is 75.
        const slider = page.locator('#settings-ui-size-slider');
        await slider.focus();
        await page.keyboard.press('Home');
        expect(await state()).toBe(50);
        for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
        expect(await slider.inputValue()).toBe('75');
        expect(await state()).toBe(75);
        expect(await page.locator('#settings-ui-size-value').textContent()).toBe('75%');
        expect(await page.evaluate("localStorage.getItem('mmorpg:ui.size')")).toBe('75');

        // The - and + buttons step it by 5.
        await page.locator('#settings-ui-size-more').click();
        expect(await state()).toBe(80);
        await page.locator('#settings-ui-size-less').click();
        await page.locator('#settings-ui-size-less').click();
        expect(await state()).toBe(70);
        await page.context().close();
      },
    );
  }

  it(
    'a phone: dragging the Controls size does not move or resize the window; 75 is set exactly',
    { timeout: 180_000 },
    async () => {
      const page = await join(PHONE);
      await openSettings(page, true);
      await page.locator('#settings-tab-controls').click();
      const state = () =>
        page.evaluate('window.mmorpgDebug.ui.getState().controlsSize') as Promise<number>;
      expect(await state()).toBe(100);
      await drag(page, 'settings-controls-size', 0.9);
      expect(await state()).toBeGreaterThan(100);
      const slider = page.locator('#settings-controls-size-slider');
      // A finger's drag lets go of the focus too.
      expect(await page.evaluate("document.activeElement?.id ?? ''")).not.toBe(
        'settings-controls-size-slider',
      );
      await slider.focus();
      await page.keyboard.press('Home');
      for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
      expect(await slider.inputValue()).toBe('75');
      expect(await state()).toBe(75);
      expect(await page.locator('#settings-controls-size-value').textContent()).toBe('75%');
      await page.locator('#settings-controls-size-more').click();
      expect(await state()).toBe(80);
      await page.context().close();
    },
  );

  it(
    'a computer: the Controls size is off, because the touch controls are not in use',
    { timeout: 120_000 },
    async () => {
      const page = await join(PC);
      await openSettings(page, false);
      await page.locator('#settings-tab-controls').click();
      expect(await page.locator('#settings-controls-size-slider').isDisabled()).toBe(true);
      expect(await page.locator('#settings-controls-size-more').isDisabled()).toBe(true);
      await page.context().close();
    },
  );
});

// Last: logging out ends the account's session, which the tests above share.
describe('the Account tab (B2.19c)', () => {
  it(
    'is the one place for the account: in the world and from the character list, where it logs out',
    { timeout: 120_000 },
    async () => {
      const page = await join(PC);
      await openSettings(page, false);
      await page.locator('#settings-tab-account').click();
      // Every account setting, in the world too.
      for (const id of [
        '#settings-log-out',
        '#settings-email',
        '#settings-password',
        '#settings-second-password-add',
        '#settings-authenticator',
      ]) {
        expect(await page.locator(`#settings-panel ${id}`).count(), id).toBe(1);
      }
      expect(await page.locator('#settings-email').textContent()).toContain('tabs@example.com');
      await page.locator('#settings-switch-character').click();
      await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      // The character list has none of its own (moved, not copied): its Account button
      // opens this tab.
      const list = page.locator('#characters');
      for (const name of ['Log out', 'Set a second password', 'Remove all', 'Trusted devices']) {
        expect(await list.getByText(name, { exact: true }).count(), name).toBe(0);
      }
      expect(await page.locator('#account').count()).toBe(0);
      await list.locator('#open-account').click();
      await page.locator('#settings-panel[data-tab="account"]').waitFor();
      expect(await page.locator('#settings-switch-character').count()).toBe(0);
      for (const id of [
        '#settings-log-out',
        '#settings-email',
        '#settings-password',
        '#settings-second-password-add',
        '#settings-authenticator',
      ]) {
        expect(await page.locator(`#settings-panel ${id}`).count(), id).toBe(1);
      }
      // The second password is set from here, and asked on the character list.
      await page.locator('#settings-second-password-add').click();
      await page.locator('#second-password').waitFor();
      await page.getByRole('button', { name: 'Back' }).click();
      // And Log out, from the list, through the tab.
      await page.locator('#settings-button').click();
      await page.locator('#settings-tab-account').click();
      await page.locator('#settings-log-out').click();
      await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached' });
      expect(await page.evaluate(`fetch('/api/accounts/me').then((r) => r.status)`)).toBe(401);
      await page.context().close();
    },
  );
});
