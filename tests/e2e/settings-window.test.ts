import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Page } from 'playwright';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';

/**
 * The player's settings window (B2.19b): each setting changes the game live and survives a
 * reload (volume, keys, language, interface size and the comfort switch for depth blur;
 * frame rate and resolution have their own checks in frame-rate.test.ts), with storage
 * blocked it still works and is forgotten, it fits a phone held sideways at its largest
 * size, and on a computer it moves and leaves the game's keys working. The demos need no
 * server; the language tests run the game against one.
 */

let browser: Browser;
let client: { url: string; close(): Promise<void> };

/** Page errors and console errors, per test. */
const errors: string[] = [];

beforeAll(async () => {
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb()]);
}, 60_000);

// A page left open keeps rendering and slows the tests after it (software WebGL).
afterEach(async () => {
  const seen = errors.splice(0);
  await Promise.all(browser.contexts().map((c) => c.close()));
  expect(seen).toEqual([]);
});

afterAll(async () => {
  await browser?.close();
  await client?.close();
});

/** A page that reports its errors (and its console errors, unless told not to). */
async function open(options: BrowserContextOptions = {}, consoleErrors = true): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 }, ...options });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (consoleErrors && m.type() === 'error') errors.push(m.text());
  });
  return page;
}

const SOON = { timeout: 15_000 };

/** The town square, small and still, with tilt-shift's depth blur on. */
const QUIET = '?demo=town&crowd=0&atmosphere=off&tiltshift=1';

async function ready(page: Page): Promise<void> {
  await page
    .locator('#hud[data-status="ready"]:not([data-draws="0"])')
    .waitFor({ state: 'attached', timeout: 45_000 });
}

const debug = (page: Page, js: string) =>
  page.evaluate(`(() => { const d = window.mmorpgDebug; ${js} })()`);

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).click();

/** An action's key button in the Keys tab. */
const slot = (page: Page, action: string, n: number) =>
  page.locator(`.key-row[data-action="${action}"] button[data-slot="${n}"]`);

const box = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!;

/** Within a pixel and a half: the browser rounds scaled boxes to its pixel grid. */
const near = (value: number, expected: number) =>
  expect(Math.abs(value - expected)).toBeLessThan(1.5);

const canvasSize = (page: Page) =>
  page.evaluate(
    "(() => { const c = document.getElementById('stage'); return [c.width, c.height]; })()",
  );

/**
 * Counts the overlay's toggles from now (`window.toggles`). A key that should do nothing is
 * followed by one that toggles: the count then shows whether the first did anything too,
 * with no wait (each key press is handled before the next is sent).
 */
const countToggles = (page: Page) =>
  debug(
    page,
    'window.toggles = 0; d.ui.subscribe((s, was) => { if (s.overlay !== was.overlay) window.toggles++; });',
  );
const toggles = (page: Page) => page.evaluate('window.toggles');

/** Pretends the tab went to the background, or came back. */
const hide = (page: Page, hidden: boolean) =>
  page.evaluate(`(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${hidden} });
    document.dispatchEvent(new Event('visibilitychange'));
  })()`);

describe('settings window (B2.19b)', () => {
  it(
    'fills the screen and leaves it from the Display tab (owner)',
    { timeout: 90_000 },
    async () => {
      const page = await open();
      await page.goto(`${client.url}${QUIET}`);
      await ready(page);
      await page.locator('#settings-button').click();
      const fill = page.getByLabel('Full screen', { exact: true });
      await fill.check();
      await page.waitForFunction('document.fullscreenElement !== null', null, SOON);
      expect(await fill.isChecked()).toBe(true);
      await fill.uncheck();
      await page.waitForFunction('document.fullscreenElement === null', null, SOON);
      // Left another way (the browser's Escape): the box follows.
      await fill.check();
      await page.waitForFunction('document.fullscreenElement !== null', null, SOON);
      await page.evaluate('document.exitFullscreen()');
      await expect.poll(() => fill.isChecked(), SOON).toBe(false);
    },
  );

  it(
    'changes each setting live in the window and keeps it after a reload',
    { timeout: 180_000 },
    async () => {
      const page = await open();
      await page.goto(`${client.url}${QUIET}`);
      await ready(page);
      const overlay = page.locator('#frame-overlay');
      await overlay.waitFor();
      // The connection's ping reads in it too (a dash before the first answer).
      await expect.poll(() => overlay.textContent()).toMatch(/ping (-|\d+) ms/);
      const canvas = await canvasSize(page);
      const camera = await debug(page, 'return d.stage.view.distance();');
      const buttonBefore = await box(page, '#settings-button');
      await page.locator('#settings-button').click();
      await page.locator('#settings').waitFor();

      // Display: the comfort switch turns the depth blur off, and a map that sets depth of
      // field (the garden's) does not bring it back. Every other effect stays on.
      expect(await debug(page, 'return d.stage.post.blurring;')).toBe(true);
      await page.getByLabel('Blur the distance').uncheck();
      expect(await debug(page, 'return d.stage.post.blurring;')).toBe(false);
      await debug(page, 'd.atmosphere(d.garden);');
      expect(await debug(page, 'return d.stage.atmosphere.effects;')).toMatchObject({
        depthOfField: true,
        bloom: true,
      });
      expect(await debug(page, 'return d.stage.post.blurring;')).toBe(false);
      expect(await debug(page, 'return d.stage.post.active;')).toBe(true);
      await debug(page, 'd.atmosphere(null);');

      // Sound: the volume goes to the page's one audio at once; silent in the background.
      await tab(page, 'Sound');
      await page.getByLabel('Music', { exact: true }).fill('30');
      expect(await debug(page, "return d.audio.volume('music');")).toBe(0.3);
      await page.getByLabel('All sound', { exact: true }).fill('0');
      expect(await debug(page, "return d.audio.volume('master');")).toBe(0);
      await page.getByLabel('All sound', { exact: true }).fill('85');
      expect(await debug(page, "return d.audio.volume('master');")).toBe(0.85);
      await hide(page, true);
      expect(await debug(page, 'return d.audio.mutedNow;')).toBe(true);
      await page.getByLabel('Silent while the game is in the background').uncheck();
      expect(await debug(page, 'return d.audio.mutedNow;')).toBe(false);
      await hide(page, false);
      // Not a phone: low-memory mode (Graphics) is off until the player turns it on.
      await tab(page, 'Graphics');
      const lowMemory = page.getByLabel('Save memory: load sounds as they play');
      expect(await lowMemory.isChecked()).toBe(false);
      await lowMemory.check();
      expect(await debug(page, 'return d.audio.lowMemory;')).toBe(true);

      // Keys: picking a key waits for the next one; Escape cancels it, not the window.
      await tab(page, 'Controls');
      expect(await slot(page, 'overlay', 0).textContent()).toBe('F3');
      await slot(page, 'overlay', 0).click();
      expect(await slot(page, 'overlay', 0).textContent()).toBe('Press a key');
      await page.keyboard.press('Escape');
      expect(await slot(page, 'overlay', 0).textContent()).toBe('F3');
      expect(await page.locator('#settings').count()).toBe(1);
      // The browser's own keys are refused, and the page asks the browser not to act on
      // them (a key the page sees first, as F5 is in Chrome, then does nothing). Watched
      // before the window's own listener, read once the key's handling is over.
      await page.evaluate(`window.addEventListener('keydown', (e) => {
        if (e.code === 'F5') setTimeout(() => { window.f5Stopped = e.defaultPrevented; });
      }, true)`);
      await slot(page, 'overlay', 0).click();
      await page.keyboard.press('F5');
      await expect
        .poll(() => page.locator('#settings-notice').textContent())
        .toBe('The browser keeps F5 for itself.');
      await expect.poll(() => page.evaluate('window.f5Stopped')).toBe(true);
      expect(await slot(page, 'overlay', 0).getAttribute('aria-pressed')).toBe('true');
      // Any other key binds, and does nothing else as it does: the overlay stays.
      await countToggles(page);
      await page.keyboard.press('KeyO');
      expect(await slot(page, 'overlay', 0).textContent()).toBe('O');
      // Done: the key button lets go of the focus (Space or Enter cannot start it again).
      expect(await page.evaluate('document.activeElement === document.body')).toBe(true);
      // Live: F3 does nothing now, O shows and hides the overlay (one toggle each: O's).
      await page.keyboard.press('F3');
      await page.keyboard.press('KeyO');
      expect(await toggles(page)).toBe(1);
      await overlay.waitFor({ state: 'detached' });
      await page.keyboard.press('KeyO');
      // The settings window is open over it: there, hidden as every covered HUD part is.
      await overlay.waitFor({ state: 'attached' });
      expect(await toggles(page)).toBe(2);
      // A key another action has moves to this one, and the window says so.
      await slot(page, 'up', 1).click();
      await page.keyboard.press('KeyE');
      await expect
        .poll(() => page.locator('#settings-notice').textContent())
        .toBe('E no longer does Talk or use a portal.');
      expect(await slot(page, 'interact', 0).textContent()).toBe('None');
      await page.keyboard.down('KeyE');
      expect(await debug(page, "return d.input.isDown('up');")).toBe(true);
      await page.keyboard.up('KeyE');
      // A slot can be left with no key; movement still reads (nothing pressed).
      await slot(page, 'down', 1).click();
      await page.getByRole('button', { name: 'No key', exact: true }).click();
      expect(await slot(page, 'down', 1).textContent()).toBe('None');
      // Display names the overlay's key as it is now.
      await tab(page, 'Graphics');
      await page.getByLabel('Frame-rate overlay (O)').waitFor();

      // Interface: the size scales the HTML overlay, not the canvas or the camera.
      await tab(page, 'Interface');
      // One language in the demos: no language choice at all (B2.19c).
      expect(await page.locator('#settings-language').count()).toBe(0);
      expect(await page.getByText('Language', { exact: true }).count()).toBe(0);
      await page.locator('#settings-ui-size-slider').fill('150');
      const buttonAfter = await box(page, '#settings-button');
      near(buttonAfter.height, buttonBefore.height * 1.5);
      near(buttonAfter.width, buttonBefore.width * 1.5);
      // Still at the top right, clear of the edge.
      near(buttonAfter.x + buttonAfter.width, 640 - 18);
      expect(await canvasSize(page)).toEqual(canvas);
      expect(await debug(page, 'return d.stage.view.distance();')).toBe(camera);

      // Kept on the device, under the keys the README lists.
      expect(
        await page.evaluate(`(() => Object.fromEntries(
          ['audio.volume.music', 'audio.volume.master', 'audio.background', 'audio.low_memory',
           'ui.size', 'comfort.depth_blur', 'controls.keys']
            .map((k) => [k, localStorage.getItem('mmorpg:' + k)])))()`),
      ).toEqual({
        'audio.volume.music': '0.3',
        'audio.volume.master': '0.85',
        'audio.background': 'play',
        'audio.low_memory': 'on',
        'ui.size': '150',
        'comfort.depth_blur': 'off',
        'controls.keys': JSON.stringify({
          // O was the cash shop's key: binding it to the overlay leaves the cash shop none.
          cashshop: [],
          overlay: ['KeyO'],
          interact: [],
          up: ['KeyW', 'KeyE'],
          down: ['KeyS'],
        }),
      });

      await page.reload();
      await ready(page);
      expect(
        await debug(page, "return [d.audio.volume('music'), d.audio.volume('master')];"),
      ).toEqual([0.3, 0.85]);
      expect(await debug(page, 'return d.audio.lowMemory;')).toBe(true);
      await hide(page, true);
      expect(await debug(page, 'return d.audio.mutedNow;')).toBe(false);
      await hide(page, false);
      expect(await debug(page, 'return d.stage.post.blurring;')).toBe(false);
      near((await box(page, '#settings-button')).height, buttonAfter.height);
      await countToggles(page);
      await page.keyboard.press('F3');
      await page.keyboard.press('KeyO');
      expect(await toggles(page)).toBe(1);
      await overlay.waitFor({ state: 'detached' });
      await page.keyboard.down('KeyE');
      expect(await debug(page, "return d.input.isDown('up');")).toBe(true);
      await page.keyboard.up('KeyE');
      // The window shows what is kept.
      await page.locator('#settings-button').click();
      expect(await page.getByLabel('Blur the distance').isChecked()).toBe(false);
      expect(await page.getByLabel('Frame-rate overlay (O)').isChecked()).toBe(false);
      await tab(page, 'Sound');
      expect(await page.getByLabel('Music', { exact: true }).inputValue()).toBe('30');
      await tab(page, 'Interface');
      expect(await page.locator('#settings-ui-size-slider').inputValue()).toBe('150');
      // Reset puts every key back.
      await tab(page, 'Controls');
      await page.getByRole('button', { name: 'Reset all keys' }).click();
      expect(await slot(page, 'overlay', 0).textContent()).toBe('F3');
      expect(await slot(page, 'interact', 0).textContent()).toBe('E');
      expect(await page.evaluate("localStorage.getItem('mmorpg:controls.keys')")).toBeNull();
      await page.keyboard.press('F3');
      // Still under the open settings window: there, but hidden while it is covered.
      await overlay.waitFor({ state: 'attached' });
    },
  );

  it(
    'still works where the browser blocks storage, only forgetting the choices',
    { timeout: 120_000 },
    async () => {
      const page = await open();
      await page.addInitScript(`Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('storage is blocked', 'SecurityError');
        },
      })`);
      await page.goto(`${client.url}${QUIET}`);
      await ready(page);
      const height = (await box(page, '#settings-button')).height;
      await page.locator('#settings-button').click();
      await page.getByLabel('Blur the distance').uncheck();
      expect(await debug(page, 'return d.stage.post.blurring;')).toBe(false);
      await tab(page, 'Sound');
      await page.getByLabel('Effects', { exact: true }).fill('40');
      expect(await debug(page, "return d.audio.volume('effects');")).toBe(0.4);
      await tab(page, 'Controls');
      await slot(page, 'overlay', 0).click();
      await page.keyboard.press('KeyO');
      await page.keyboard.press('KeyO');
      await page.locator('#frame-overlay').waitFor({ state: 'detached' });
      await tab(page, 'Interface');
      await page.locator('#settings-ui-size-slider').fill('120');
      near((await box(page, '#settings-button')).height, height * 1.2);

      await page.reload();
      await ready(page);
      expect(await debug(page, 'return d.stage.post.blurring;')).toBe(true);
      expect(await debug(page, "return d.audio.volume('effects');")).toBe(1);
      expect(await debug(page, "return d.input.bindings.keys('overlay');")).toEqual(['F3']);
      near((await box(page, '#settings-button')).height, height);
    },
  );

  it(
    'fits a phone held sideways at the largest size, every control reached by touch',
    { timeout: 120_000 },
    async () => {
      const page = await open({
        viewport: { width: 780, height: 360 },
        isMobile: true,
        hasTouch: true,
      });
      await page.goto(`${client.url}${QUIET}`);
      await ready(page);
      await page.locator('#settings-button').tap();
      await page.getByRole('tab', { name: 'Controls', exact: true }).tap();
      // The controls' size has its own slider (B5.9e), from 50 to 200.
      expect(await page.locator('#settings-controls-size-slider').getAttribute('min')).toBe('50');
      expect(await page.locator('#settings-controls-size-slider').getAttribute('max')).toBe('200');
      await page.getByRole('tab', { name: 'Interface', exact: true }).tap();
      // The interface goes down to 50 even with touch controls (they have their own size now).
      expect(await page.locator('#settings-ui-size-slider').getAttribute('min')).toBe('50');
      await page.locator('#settings-ui-size-slider').fill('150');
      const inside = async () => {
        const w = await box(page, '#settings');
        expect(w.x).toBeGreaterThanOrEqual(0);
        expect(w.y).toBeGreaterThanOrEqual(0);
        expect(w.x + w.width).toBeLessThanOrEqual(780);
        expect(w.y + w.height).toBeLessThanOrEqual(360);
        // Below the Settings button, and over the frame-rate overlay where they meet.
        const b = await box(page, '#settings-button');
        expect(w.y).toBeGreaterThanOrEqual(b.y + b.height);
        expect(
          await page.evaluate(
            `document.getElementById('settings').contains(document.elementFromPoint(${w.x + 4}, ${w.y + 4}))`,
          ),
        ).toBe(true);
      };
      // A demo has no account, so no Account tab (B2.19c review).
      expect(await page.getByRole('tab', { name: 'Account', exact: true }).count()).toBe(0);
      for (const name of ['Graphics', 'Sound', 'Controls', 'Interface', 'Gameplay']) {
        const t = page.getByRole('tab', { name, exact: true });
        await t.tap();
        await inside();
        // Every tab is big enough for a finger.
        expect((await t.boundingBox())!.height).toBeGreaterThanOrEqual(30);
      }
      // The panel scrolls inside the window, and its last control is reached by touch.
      await page.getByRole('tab', { name: 'Controls', exact: true }).tap();
      const scrolls = await page.evaluate(
        "(() => { const p = document.getElementById('settings-panel'); return p.scrollHeight > p.clientHeight; })()",
      );
      expect(scrolls).toBe(true);
      await slot(page, 'overlay', 0).scrollIntoViewIfNeeded();
      await slot(page, 'overlay', 0).tap();
      await page.keyboard.press('KeyO');
      expect(await slot(page, 'overlay', 0).textContent()).toBe('O');
      const reset = page.getByRole('button', { name: 'Reset all keys' });
      await reset.scrollIntoViewIfNeeded();
      const r = (await reset.boundingBox())!;
      expect(r.y + r.height).toBeLessThanOrEqual(360);
      expect(r.height).toBeGreaterThanOrEqual(30);
      await reset.tap();
      expect(await slot(page, 'overlay', 0).textContent()).toBe('F3');
      // A tap on the title does not move the window on a phone.
      const before = await box(page, '#settings');
      await page.locator('#settings-title h2').tap();
      expect(await box(page, '#settings')).toEqual(before);
    },
  );

  it(
    'moves by its title bar on a computer and leaves the game keys working while open',
    { timeout: 120_000 },
    async () => {
      const page = await open({ viewport: { width: 900, height: 760 } });
      await page.goto(`${client.url}${QUIET}`);
      await ready(page);
      await page.locator('#settings-button').click();
      // Clicking a switch in the window leaves the movement keys and F3 working.
      await page.getByLabel('Full native resolution').check();
      await page.getByLabel('Full native resolution').uncheck();
      await page.keyboard.down('KeyW');
      expect(await debug(page, "return d.input.isDown('up');")).toBe(true);
      await page.keyboard.up('KeyW');
      await page.keyboard.press('F3');
      await page.locator('#frame-overlay').waitFor({ state: 'detached' });
      await page.keyboard.press('F3');
      await page.locator('#frame-overlay').waitFor();

      // A control left focused does not step with the game's keys, held or repeating: the
      // key moves the player and does only that. Every change of a setting is counted.
      const changes = () => page.evaluate('window.changes');
      await debug(
        page,
        `window.changes = 0;
         d.ui.subscribe((s, was) => {
           for (const k of ['frameRate', 'volumes', 'uiSize', 'language', 'resolution']) {
             if (s[k] !== was[k]) window.changes++;
           }
         });`,
      );
      const held = async (key: string, action: string) => {
        await page.keyboard.down(key);
        // Down again while down: the browser's repeat.
        await page.keyboard.down(key);
        expect(await debug(page, `return d.input.isDown('${action}');`)).toBe(true);
        await page.keyboard.up(key);
      };
      const arrows = { ArrowRight: 'right', ArrowDown: 'down', ArrowLeft: 'left', ArrowUp: 'up' };
      // The frame-rate choices (arrows would pick 60).
      await page.getByLabel('30 fps', { exact: true }).check();
      expect(await changes()).toBe(1);
      for (const [key, action] of Object.entries(arrows)) await held(key, action);
      expect(await changes()).toBe(1);
      expect(await debug(page, 'return d.ui.getState().frameRate;')).toBe(30);
      expect(await page.getByLabel('30 fps', { exact: true }).isChecked()).toBe(true);
      // A volume (an arrow would step it 5%).
      await tab(page, 'Sound');
      const music = page.getByLabel('Music', { exact: true });
      await music.focus();
      for (const [key, action] of Object.entries(arrows)) await held(key, action);
      await held('KeyA', 'left');
      expect(await music.inputValue()).toBe('100');
      expect(await debug(page, "return d.audio.volume('music');")).toBe(1);
      // The interface size is the exception (B2.19c): its arrows are the slider's, and the
      // character does not walk (settings-tabs.test.ts).
      await tab(page, 'Interface');
      const size = page.locator('#settings-ui-size-slider');
      await size.focus();
      await page.keyboard.down('ArrowLeft');
      await page.keyboard.up('ArrowLeft');
      expect(await size.inputValue()).toBe('95');
      expect(await debug(page, "return d.input.isDown('left');")).toBe(false);
      await page.keyboard.press('ArrowRight');
      expect(await size.inputValue()).toBe('100');
      expect(await debug(page, 'return d.ui.getState().uiSize;')).toBe(100);
      expect(await changes()).toBe(3);

      // A key button waiting for a key stops waiting when the player clicks the game
      // picture instead, or leaves the page: the next key is the game's, nothing is bound.
      await tab(page, 'Controls');
      await slot(page, 'interact', 0).click();
      expect(await slot(page, 'interact', 0).textContent()).toBe('Press a key');
      await page.mouse.click(450, 470);
      expect(await slot(page, 'interact', 0).textContent()).toBe('E');
      await held('KeyW', 'up');
      expect(await debug(page, "return d.input.bindings.keys('up');")).toEqual(['KeyW', 'ArrowUp']);
      expect(await debug(page, "return d.input.bindings.keys('interact');")).toEqual(['KeyE']);
      await slot(page, 'interact', 0).click();
      await page.evaluate("window.dispatchEvent(new Event('blur'))");
      await expect.poll(() => slot(page, 'interact', 0).textContent()).toBe('E');
      await held('KeyW', 'up');
      expect(await debug(page, 'return d.input.bindings.isDefault;')).toBe(true);

      // An action a later block defines (the hotbar keys, B5.9) is listed with its key, and
      // any key can take it, Space too: as it lets go it does not click its button again.
      await debug(
        page,
        `window.hot = 0;
         d.input.bindings.define({ id: 'hotbar.1', label: 'Hotbar 1', group: 'Hotbar', keys: ['Digit1'] });
         d.input.onPress('hotbar.1', () => window.hot++);`,
      );
      expect(await slot(page, 'hotbar.1', 0).textContent()).toBe('1');
      await page.keyboard.press('Digit1');
      expect(await page.evaluate('window.hot')).toBe(1);
      await slot(page, 'hotbar.1', 1).click();
      await page.keyboard.press('Space');
      expect(await slot(page, 'hotbar.1', 1).textContent()).toBe('Space');
      expect(await slot(page, 'hotbar.1', 1).getAttribute('aria-pressed')).toBe('false');
      expect(await page.evaluate('window.hot')).toBe(1);
      // A bound key on a focused button does the action, not the button's click.
      await slot(page, 'hotbar.1', 1).focus();
      await page.keyboard.press('Space');
      expect(await page.evaluate('window.hot')).toBe(2);
      expect(await slot(page, 'hotbar.1', 1).getAttribute('aria-pressed')).toBe('false');
      await page.locator('#settings-button').focus();
      await page.keyboard.press('Space');
      expect(await page.evaluate('window.hot')).toBe(3);
      expect(await page.locator('#settings').count()).toBe(1);
      await tab(page, 'Graphics');

      // Typing in a text box is typing: no action happens and nothing moves.
      await page.evaluate(
        "(() => { const i = document.createElement('input'); i.id = 'typing'; document.getElementById('ui').append(i); })()",
      );
      await page.locator('#typing').focus();
      await page.keyboard.down('KeyW');
      expect(await debug(page, "return d.input.isDown('up');")).toBe(false);
      await page.keyboard.up('KeyW');
      await countToggles(page);
      await page.keyboard.press('F3');
      await page.locator('#typing').blur();
      await page.keyboard.press('F3');
      expect(await toggles(page)).toBe(1);

      // Dragged by its title bar with the mouse, it follows; it never leaves the screen.
      const drag = async (dx: number, dy: number) => {
        const title = await box(page, '#settings-title');
        const x = title.x + 30;
        const y = title.y + title.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + dx / 2, y + dy / 2);
        await page.mouse.move(x + dx, y + dy);
        await page.mouse.up();
      };
      const start = await box(page, '#settings');
      await drag(-300, 60);
      const moved = await box(page, '#settings');
      expect(moved.x).toBeCloseTo(start.x - 300, 0);
      // It is as tall as the screen allows, so it can only go down by what is left.
      expect(moved.y).toBeCloseTo(Math.min(start.y + 60, 748 - moved.height), 0);
      await drag(-2000, -2000);
      const corner = await box(page, '#settings');
      // (Under the menu bar at the top, not over it: B5.9e.)
      expect(corner.x).toBeCloseTo(0, 0);
      expect(corner.y).toBeGreaterThan(40);
      expect(corner.y).toBeLessThan(60);
      // At a larger size it follows the mouse just the same, and it stays where it was put
      // when closed and opened again.
      await debug(page, "d.ui.getState().setSetting('uiSize', 130);");
      const big = await box(page, '#settings');
      await drag(200, 100);
      const after = await box(page, '#settings');
      expect(after.x).toBeCloseTo(big.x + 200, 0);
      expect(after.y).toBeGreaterThanOrEqual(big.y);
      expect(after.y + after.height).toBeLessThanOrEqual(761);
      await page.keyboard.press('Escape');
      await page.locator('#settings').waitFor({ state: 'detached' });
      await page.locator('#settings-button').click();
      const again = await box(page, '#settings');
      expect(again.x).toBeCloseTo(after.x, 0);
      expect(again.y).toBeCloseTo(after.y, 0);
    },
  );

  it(
    'switches light and dark live, follows the device, and keeps the choice after a reload (B4.10)',
    { timeout: 90_000 },
    async () => {
      const page = await open({ colorScheme: 'light' });
      await page.goto(`${client.url}${QUIET}`);
      await ready(page);
      const ui = page.locator('#ui');
      const panel = () =>
        page.locator('#settings').evaluate(
          (e: unknown) =>
            (
              globalThis as unknown as {
                getComputedStyle(e: unknown): { backgroundColor: string };
              }
            ).getComputedStyle(e).backgroundColor,
        );
      // Dark until the player chooses, whatever the device says: the look the game had.
      expect(await ui.getAttribute('data-mode')).toBe('dark');
      await page.locator('#settings-button').click();
      await tab(page, 'Interface');
      expect(await panel()).toBe('rgb(14, 16, 22)');
      // No theme to pick in a demo: there is one.
      expect(await page.locator('#theme-pick').count()).toBe(0);

      await page.getByRole('radio', { name: 'Light', exact: true }).check();
      expect(await ui.getAttribute('data-mode')).toBe('light');
      expect(await panel()).toBe('rgb(247, 242, 230)');
      await page.reload();
      await ready(page);
      expect(await ui.getAttribute('data-mode')).toBe('light');
      await page.locator('#settings-button').click();
      await tab(page, 'Interface');
      expect(await page.getByRole('radio', { name: 'Light', exact: true }).isChecked()).toBe(true);

      await page.getByRole('radio', { name: 'Follow my device', exact: true }).check();
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect.poll(() => ui.getAttribute('data-mode'), SOON).toBe('dark');
      await page.emulateMedia({ colorScheme: 'light' });
      await expect.poll(() => ui.getAttribute('data-mode'), SOON).toBe('light');
      await page.getByRole('radio', { name: 'Dark', exact: true }).check();
      await page.reload();
      await ready(page);
      expect(await ui.getAttribute('data-mode')).toBe('dark');
    },
  );
});

describe('language (B2.19b, with a server)', () => {
  let ts: TestServer;
  let game: { url: string; close(): Promise<void> };

  beforeAll(async () => {
    await resetDatabase();
    ts = testServer();
    await ts.server.start();
    // French for a few of the window's keys; the rest falls back to English.
    for (const [key, text] of Object.entries({
      'core.settings.button': 'Réglages',
      'core.settings.title': 'Réglages',
      'core.settings.tab.interface': 'Affichage',
      'core.settings.language': 'Langue',
    })) {
      await ts.server.strings.setTranslation(key, 'fr', text);
    }
    game = await startClientWeb(ts.server.url());
  }, 60_000);

  afterAll(async () => {
    await game?.close();
    await ts?.server.stop();
  });

  /** The game (no demo) at its first screen; the server has no modules, so routes 404. */
  async function start(options: BrowserContextOptions = {}) {
    const page = await open(options, false);
    const asked: string[] = [];
    page.on('request', (r) => asked.push(new URL(r.url()).pathname));
    const table = strings(page);
    await page.goto(game.url);
    await page.locator('#hud[data-status="ready"]').waitFor({ state: 'attached', timeout: 45_000 });
    return { page, asked, table: await table };
  }

  /** The next string table the page loads: the locale asked for, and the one answered. */
  async function strings(page: Page): Promise<{ asked: string; locale: string }> {
    const res = await page.waitForResponse(
      (r) => new URL(r.url()).pathname.startsWith('/api/strings/'),
      { timeout: 45_000 },
    );
    const body = (await res.json()) as { locale: string };
    return {
      asked: new URL(res.url()).pathname.slice('/api/strings/'.length),
      locale: body.locale,
    };
  }

  const lang = (page: Page) => page.evaluate('document.documentElement.lang');

  /** The editor's setting that lets players pick French (B2.19c); the module is not loaded here. */
  const allowFrench = () => ts.server.strings.setPlayerLocales(['fr']);

  /** The Interface tab's language list, once the game's languages are in. */
  async function languages(page: Page) {
    await page.locator('#settings-button').click();
    // By its id: its name is in the language on hand.
    await page.locator('#settings-tab-interface').click();
    const language = page.locator('#settings-language');
    await expect
      .poll(() => language.locator('option').allTextContents(), SOON)
      .toEqual(['English', 'Français']);
    expect(await language.isDisabled()).toBe(false);
    return language;
  }

  it(
    'starts in English with no language choice while players may pick only one, and shows the choice once there are two (B2.19c)',
    { timeout: 150_000 },
    async () => {
      // French is translated, but the editor has not let players pick it: even a French
      // browser gets English, and the settings have no language choice at all.
      ts.server.strings.setPlayerLocales([]);
      const one = await start({ locale: 'fr-CA' });
      expect(one.table).toEqual({ asked: 'default', locale: 'en' });
      expect(await one.page.locator('#settings-button').textContent()).toBe('Settings');
      expect(await lang(one.page)).toBe('en');
      await one.page.locator('#settings-button').click();
      await one.page.locator('#settings-tab-interface').click();
      await one.page.locator('#settings-ui-size').waitFor();
      expect(await one.page.locator('#settings-language').count()).toBe(0);
      expect(await one.page.locator('#settings select').count()).toBe(0);
      expect(await one.page.getByText('Language', { exact: true }).count()).toBe(0);
      expect(await one.page.evaluate("localStorage.getItem('mmorpg:ui.language')")).toBeNull();

      // Two languages players may pick: the choice appears (a reload picks up the list), and
      // the game still starts in English, its default, until the player picks another.
      allowFrench();
      const two = await start({ locale: 'fr-CA' });
      expect(two.table).toEqual({ asked: 'default', locale: 'en' });
      const language = await languages(two.page);
      expect(await language.inputValue()).toBe('en');
      expect(await lang(two.page)).toBe('en');
    },
  );

  it(
    'switches the language live from those the game has, and keeps it after a reload',
    { timeout: 150_000 },
    async () => {
      allowFrench();
      const { page, asked, table } = await start({ locale: 'en-US' });
      expect(table).toEqual({ asked: 'default', locale: 'en' });
      const button = page.locator('#settings-button');
      expect(await button.textContent()).toBe('Settings');
      // The game plays its sound on the page's one audio, which the window sets.
      expect(
        await page.evaluate('window.mmorpgDebug.world.deps.audio === window.mmorpgDebug.audio'),
      ).toBe(true);
      await button.click();
      await tab(page, 'Sound');
      await page.getByLabel('Music', { exact: true }).fill('40');
      expect(await page.evaluate("window.mmorpgDebug.world.deps.audio.volume('music')")).toBe(0.4);
      await button.click();
      const language = await languages(page);
      // A focused list does not change with the game's keys: they are the game's.
      await language.focus();
      const before = asked.length;
      await page.keyboard.down('ArrowDown');
      expect(await page.evaluate("window.mmorpgDebug.input.isDown('down')")).toBe(true);
      await page.keyboard.up('ArrowDown');
      await page.keyboard.press('KeyD');
      expect(await language.inputValue()).toBe('en');
      expect(await page.evaluate("localStorage.getItem('mmorpg:ui.language')")).toBeNull();
      expect(asked.slice(before).filter((p) => p.startsWith('/api/strings/'))).toEqual([]);

      const switched = strings(page);
      await language.selectOption('fr');
      expect(await switched).toEqual({ asked: 'fr', locale: 'fr' });
      // Live: the window, its button and the page's language, with no reload.
      await expect.poll(() => button.textContent(), SOON).toBe('Réglages');
      expect(await page.locator('#settings h2').textContent()).toBe('Réglages');
      expect(await page.getByRole('tab', { name: 'Affichage' }).count()).toBe(1);
      expect(await page.getByLabel('Langue').inputValue()).toBe('fr');
      // A key with no French falls back to English.
      expect(await page.getByRole('tab', { name: 'Graphics', exact: true }).count()).toBe(1);
      expect(await lang(page)).toBe('fr');
      expect(await page.evaluate("localStorage.getItem('mmorpg:ui.language')")).toBe('fr');

      // After a reload the saved choice is the first table asked for.
      const reloaded = strings(page);
      await page.reload();
      expect(await reloaded).toEqual({ asked: 'fr', locale: 'fr' });
      await page
        .locator('#hud[data-status="ready"]')
        .waitFor({ state: 'attached', timeout: 45_000 });
      await expect.poll(() => button.textContent(), SOON).toBe('Réglages');
      expect(await lang(page)).toBe('fr');
      // And back to English, live.
      const back = strings(page);
      await (await languages(page)).selectOption('en');
      expect(await back).toEqual({ asked: 'en', locale: 'en' });
      await expect.poll(() => button.textContent(), SOON).toBe('Settings');
      expect(await lang(page)).toBe('en');
    },
  );

  it(
    "starts in English, the game's default, whatever the browser's language, until the player picks another (B2.19c)",
    { timeout: 120_000 },
    async () => {
      allowFrench();
      // A French browser, and the game has French for players: still English at first.
      const french = await start({ locale: 'fr-CA' });
      expect(french.table).toEqual({ asked: 'default', locale: 'en' });
      expect(await french.page.locator('#settings-button').textContent()).toBe('Settings');
      expect(await lang(french.page)).toBe('en');
      const language = await languages(french.page);
      expect(await language.inputValue()).toBe('en');
      // Picked in the settings: French, and French again after a reload.
      const switched = strings(french.page);
      await language.selectOption('fr');
      expect(await switched).toEqual({ asked: 'fr', locale: 'fr' });
      const reloaded = strings(french.page);
      await french.page.reload();
      expect(await reloaded).toEqual({ asked: 'fr', locale: 'fr' });
      await expect
        .poll(() => french.page.locator('#settings-button').textContent(), SOON)
        .toBe('Réglages');
      // German, which the game does not have: English too.
      const german = await start({ locale: 'de-DE' });
      expect(german.table).toEqual({ asked: 'default', locale: 'en' });
      expect(await (await languages(german.page)).inputValue()).toBe('en');
      expect(await german.page.locator('#settings-button').textContent()).toBe('Settings');
      expect(await lang(german.page)).toBe('en');
    },
  );
});
