import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser, Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Manager } from '../src/manager.js';
import { startPanel, type Panel } from '../src/panel.js';
import { launchBrowser } from '../../../tests/support/browser.js';
import { FakeDoor } from './support/fake-door.js';

/**
 * The Keys and sign-in cards in a real browser (H2c review): the panel's own page script
 * drives a stand-in for the game's door. A key is typed in a password box, the box is empty
 * after Save, and the value is never in the page. A card's client id survives the page
 * rebuilding itself, one Save on a card writes the plain settings before the secret, and a
 * change that removes the secret says so.
 */

const SECRET = 'planted-browser-secret-31c9d2';
const DOOR_TOKEN = 'door-token-for-tests-0123456789abcdef';

let browser: Browser;
let home: string;
let manager: Manager;
let panel: Panel;
let door: FakeDoor;
let page: Page;
let dialogs: string[] = [];

beforeAll(async () => {
  browser = await launchBrowser();
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'keys-browser-'));
  door = new FakeDoor();
  await door.start();
  manager = new Manager({ home, appDir: home });
  await manager.init();
  const inside = manager as unknown as Record<string, unknown>;
  inside.status = 'running';
  inside.adminToken = DOOR_TOKEN;
  inside.settings = { ...(inside.settings as object), gamePort: door.port };
  panel = await startPanel(manager, { port: 0 });
  page = await browser.newPage();
  page.setDefaultTimeout(8000);
  dialogs = [];
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    void d.accept();
  });
  await page.goto(panel.url);
  await page.locator('#signin .provider').first().waitFor();
});

afterEach(async () => {
  await page.close();
  await panel.close();
  door.server.close();
  await rm(home, { recursive: true, force: true });
});

const card = (name: string) => page.locator('#signin .provider', { hasText: name }).first();
const html = () => page.content();

describe('the sign-in cards in a browser', () => {
  it('saves the client id and then the secret with one Save, and empties the box', async () => {
    const google = card('Google');
    await google.locator('.fields input').first().fill('abc.apps.example');
    await google.getByLabel('Client secret').fill(SECRET);
    await google.getByRole('button', { name: 'Save', exact: true }).click();
    await page.locator('#signin .provider .tag.set').first().waitFor();
    expect(door.saves.at(-1)).toMatchObject({ provider: 'google', clientId: 'abc.apps.example' });
    expect(door.values.get('signIn.google.clientSecret')).toBe(SECRET);
    expect(await card('Google').locator('.fields input').first().inputValue()).toBe(
      'abc.apps.example',
    );
    expect(await card('Google').getByLabel('Client secret').inputValue()).toBe('');
    expect(await html()).not.toContain(SECRET);
  });

  it('keeps a typed client id when a key row rebuilds the cards, and says when a changed id removed the secret', async () => {
    const google = card('Google');
    await google.locator('.fields input').first().fill('first');
    await google.getByRole('button', { name: 'Save settings' }).click();
    // The card rebuilds itself once the game has answered; type the secret after that.
    await expect.poll(() => door.saves.length).toBeGreaterThan(0);
    await page.waitForTimeout(400);
    await card('Google').getByLabel('Client secret').fill(SECRET);
    await google.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByText('Saved. It is not shown again.').waitFor();
    // Change the id with a secret saved: the page asks first, then says what it removed.
    await card('Google').locator('.fields input').first().fill('second');
    await card('Google').getByRole('button', { name: 'Save settings' }).click();
    await page.getByText(/was removed because the client id changed/).waitFor();
    expect(dialogs.some((d) => /removes the saved/.test(d))).toBe(true);
    expect(door.values.has('signIn.google.clientSecret')).toBe(false);
  });

  it('replaces, tests and removes a secret, and Remove warns about backups', async () => {
    const google = card('Google');
    await google.locator('.fields input').first().fill('abc');
    await google.getByLabel('Client secret').fill('right');
    await google.getByRole('button', { name: 'Save', exact: true }).click();
    await card('Google').getByRole('button', { name: 'Replace' }).waitFor();
    await card('Google').getByRole('button', { name: 'Test' }).click();
    await page.getByText('Tried against the fake.').waitFor();
    await card('Google').getByLabel('Client secret').fill(`${SECRET}-2`);
    await card('Google').getByRole('button', { name: 'Replace' }).click();
    await page.getByText('Saved. It is not shown again.').waitFor();
    expect(door.values.get('signIn.google.clientSecret')).toBe(`${SECRET}-2`);
    await card('Google').getByRole('button', { name: 'Remove' }).click();
    await card('Google').getByRole('button', { name: 'Save', exact: true }).waitFor();
    expect(dialogs.at(-1)).toMatch(/Earlier backups of the game still hold it/);
    expect(door.values.has('signIn.google.clientSecret')).toBe(false);
    expect(await html()).not.toContain(SECRET);
  });

  it('follows the game when its values change under an open page, so a secret Save sends no stale fields', async () => {
    expect(await card('Google').locator('.fields input').first().inputValue()).toBe('');
    door.clientIds.set('google', 'set-in-editor');
    door.enabled.set('google', true);
    await expect
      .poll(() => card('Google').locator('.fields input').first().inputValue(), { timeout: 9000 })
      .toBe('set-in-editor');
    expect(await card('Google').getByRole('checkbox').isChecked()).toBe(true);
    const before = door.saves.length;
    await card('Google').getByLabel('Client secret').fill(SECRET);
    await card('Google').getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByText('Saved. It is not shown again.').waitFor();
    expect(door.saves.length).toBe(before);
    expect(dialogs).toEqual([]);
    expect(door.clientIds.get('google')).toBe('set-in-editor');
    expect(door.enabled.get('google')).toBe(true);
    expect(door.values.get('signIn.google.clientSecret')).toBe(SECRET);
  }, 20_000);

  it('does not reset an unsaved on/off switch when the page refreshes itself', async () => {
    const box = card('Google').getByRole('checkbox');
    await box.check();
    await page.waitForTimeout(5600);
    expect(await card('Google').getByRole('checkbox').isChecked()).toBe(true);
  });
});
