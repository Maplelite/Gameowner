import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser, Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Manager } from '../src/manager.js';
import { startPanel, type Panel } from '../src/panel.js';
import { launchBrowser } from '../../../tests/support/browser.js';

/**
 * The Addresses card in a real browser (H4e, owner: "I dont think we need the localhost links
 * anymore on server"). Players reach the game through its public address, so the card shows no
 * local address; the ones for this computer and the home network sit under More options,
 * closed by default.
 */

const PORT = 3456;
const NETWORK = 'http://192.168.77.23:3456/';
const NETWORK_EDITOR = 'http://192.168.77.23:3456/editor/';
const PUBLIC = 'https://play.example.com';
const LOCAL = [/localhost/, /127\.0\.0\.1/, /192\.168\.77\.23/];

let browser: Browser;
let home: string;
let manager: Manager;
let panel: Panel;
let page: Page;

beforeAll(async () => {
  browser = await launchBrowser();
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'addresses-browser-'));
  // A home network address whatever machine runs the test.
  manager = new Manager({ home, appDir: home, networkAddress: () => '192.168.77.23' });
  await manager.init();
  await manager.saveSettings({ gamePort: PORT });
  panel = await startPanel(manager, { port: 0 });
  page = await browser.newPage();
  page.setDefaultTimeout(8000);
});

afterEach(async () => {
  await page.close();
  await panel.close();
  await rm(home, { recursive: true, force: true });
});

const setPublic = (url: string) => manager.saveSettings({ gamePort: PORT, publicUrl: url });
const open = async () => {
  await page.goto(panel.url);
  await page.locator('#version-line').filter({ hasNotText: 'Checking' }).waitFor();
};
const shown = () => page.locator('main').innerText();
const moreOptions = () => page.locator('#server details', { hasText: 'More options' });
/** The address beside one exact label in the card (not under More options). */
const cardAddress = (label: string) =>
  page
    .locator('#addresses .addr')
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator('code');

describe('the Addresses card', () => {
  it('shows no local address until More options is opened, then all four', async () => {
    await open();
    const text = await shown();
    for (const local of LOCAL) expect(text).not.toMatch(local);
    expect(text).toMatch(/public address/i);
    expect(await moreOptions().getAttribute('open')).toBeNull();

    await moreOptions().locator('summary').click();
    const more = moreOptions();
    for (const url of [
      `http://localhost:${PORT}/`,
      `http://localhost:${PORT}/editor/`,
      NETWORK,
      NETWORK_EDITOR,
    ]) {
      await expect
        .poll(() => more.locator('code', { hasText: url }).first().isVisible())
        .toBe(true);
    }
    expect(await more.locator('.addr').count()).toBe(4);
  }, 20_000);

  it('with a public address set, shows Play and Editor at it and keeps the local ones hidden', async () => {
    await setPublic(PUBLIC);
    await open();
    await cardAddress('Play').waitFor();
    expect(await cardAddress('Play').innerText()).toBe(`${PUBLIC}/`);
    expect(await cardAddress('Editor').innerText()).toBe(`${PUBLIC}/editor/`);
    expect(await page.locator('#addresses .addr').count()).toBe(2);
    const text = await shown();
    for (const local of LOCAL) expect(text).not.toMatch(local);

    // The local ones are still under More options, at this computer's own address.
    await moreOptions().locator('summary').click();
    await moreOptions()
      .locator('code', { hasText: `http://localhost:${PORT}/editor/` })
      .waitFor();
    expect(await moreOptions().locator('.addr').count()).toBe(4);
  }, 20_000);

  it('keeps More options open while the page refreshes itself', async () => {
    await open();
    await moreOptions().locator('summary').click();
    // The page asks for the status every 2 seconds and draws the card again: wait for two.
    for (let i = 0; i < 2; i++) await page.waitForResponse((r) => r.url().endsWith('/api/status'));
    expect(await moreOptions().getAttribute('open')).not.toBeNull();
    await expect
      .poll(() => moreOptions().locator('code', { hasText: NETWORK }).first().isVisible())
      .toBe(true);
  }, 20_000);

  it('with the website on, More options has the game at /play/ on this computer and the home network', async () => {
    await manager.saveSettings({ gamePort: PORT, website: true });
    await open();
    await moreOptions().locator('summary').click();
    const rows = () =>
      page
        .locator('#local-list .addr')
        .evaluateAll((els) =>
          els.map((e) => [
            e.querySelector('span')?.textContent ?? '',
            e.querySelector('code')?.textContent ?? '',
          ]),
        );
    await expect.poll(rows).toEqual([
      ['Play (this computer)', `http://localhost:${PORT}/play/`],
      ['Editor (this computer)', `http://localhost:${PORT}/editor/`],
      ['Play (home network)', `http://192.168.77.23:${PORT}/play/`],
      ['Editor (home network)', `http://192.168.77.23:${PORT}/editor/`],
    ]);
  }, 20_000);

  it('shows exactly the addresses the agent gives and builds none itself', async () => {
    await setPublic(PUBLIC);
    const given = {
      players: 'https://given.example/play-here/',
      editor: 'https://given.example/edit-here/',
      local: 'http://this-computer.example:4001/play/',
      localEditor: 'http://this-computer.example:4001/edit/',
      network: 'http://home-network.example:4002/play/',
      networkEditor: 'http://home-network.example:4002/edit/',
    };
    // The page must show what it is given: only a replaced info() gives addresses no rule makes.
    const info = manager.info.bind(manager);
    manager.info = async () => ({ ...(await info()), addresses: given });
    await open();
    await moreOptions().locator('summary').click();
    await expect.poll(() => cardAddress('Play').innerText()).toBe(given.players);
    expect(await cardAddress('Editor').innerText()).toBe(given.editor);
    const rows = () =>
      page
        .locator('#local-list .addr')
        .evaluateAll((els) =>
          els.map((e) => [
            e.querySelector('span')?.textContent ?? '',
            e.querySelector('code')?.textContent ?? '',
          ]),
        );
    await expect.poll(rows).toEqual([
      ['Play (this computer)', given.local],
      ['Editor (this computer)', given.localEditor],
      ['Play (home network)', given.network],
      ['Editor (home network)', given.networkEditor],
    ]);
    expect(await shown()).not.toMatch(/localhost/);
  }, 20_000);
});
