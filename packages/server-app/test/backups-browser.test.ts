import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser, Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Manager } from '../src/manager.js';
import { startPanel, type Panel } from '../src/panel.js';
import { launchBrowser } from '../../../tests/support/browser.js';

/**
 * The Backups card in a real browser (H4g, owner: "Make backups optional and be able to set
 * time"): a new schedule is saved and the next time shown follows it; turning a backup before
 * an update off shows its warning; scheduled backups turned off say so.
 */

/** The page script's status (page.ts), seen only by the functions that run in the page. */
declare const st: unknown;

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
  home = await mkdtemp(join(tmpdir(), 'backups-browser-'));
  manager = new Manager({ home, appDir: home });
  await manager.init();
  panel = await startPanel(manager, { port: 0 });
  page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(panel.url);
  await page.locator('#backup-summary').filter({ hasText: 'saved' }).waitFor();
});

afterEach(async () => {
  await page.close();
  await panel.close();
  await rm(home, { recursive: true, force: true });
});

const summary = () => page.locator('#backup-summary').innerText();
const saveBackups = async () => {
  await page.getByRole('button', { name: 'Save backup settings' }).click();
  await page.getByText('Backup settings saved.').waitFor();
};
/**
 * The page asks for the status every 2 seconds, keeps it in its `st` and draws the page from it
 * at once: wait until `st` is a new answer, which is drawn by then.
 */
const nextRefresh = async () => {
  // Both run in the page, where `st` is the page script's own variable.
  await page.evaluate(() => void ((globalThis as { seenStatus?: unknown }).seenStatus = st));
  await page.waitForFunction(() => st !== (globalThis as { seenStatus?: unknown }).seenStatus);
};

describe('the Backups card', () => {
  it('saves a daily time and shows the next backup at it', async () => {
    const before = await summary();
    expect(before).toMatch(/Next: /);
    await page.locator('#b-when').selectOption('daily');
    await page.getByLabel('Time of the backup').fill('03:30');
    // A refresh while choosing does not undo the choice.
    await nextRefresh();
    expect(await page.locator('#b-when').inputValue()).toBe('daily');
    await saveBackups();
    const after = await summary();
    expect(after).not.toBe(before);
    expect(after).toMatch(/Next: .*3:30/);
    expect((await manager.info()).settings.backups.schedule).toEqual({
      kind: 'daily',
      time: '03:30',
    });
  });

  it('saves weekly days and a keep rule, and shows them again after a reload', async () => {
    await page.locator('#b-when').selectOption('weekly');
    await page.getByLabel('Time of the backup').fill('22:00');
    await page.getByLabel('Thu', { exact: true }).check();
    await page.locator('#b-keep').selectOption('newest');
    await page.getByLabel('Backups to keep').fill('20');
    await saveBackups();
    expect((await manager.info()).settings.backups).toMatchObject({
      schedule: { kind: 'weekly', days: [1, 4], time: '22:00' },
      keep: { kind: 'newest', count: 20 },
    });
    await page.reload();
    await page.locator('#backup-summary').filter({ hasText: 'saved' }).waitFor();
    expect(await page.locator('#b-when').inputValue()).toBe('weekly');
    expect(await page.getByLabel('Mon', { exact: true }).isChecked()).toBe(true);
    expect(await page.getByLabel('Thu', { exact: true }).isChecked()).toBe(true);
    expect(await page.getByLabel('Backups to keep').inputValue()).toBe('20');
  });

  it('says when scheduled backups are off', async () => {
    await page.getByLabel('Make backups on a schedule').uncheck();
    await saveBackups();
    expect(await summary()).toMatch(/Scheduled backups are off\./);
    expect(await summary()).not.toMatch(/Next: /);
  });

  it('shows a warning when the backup before an update is turned off, and refuses a bad value', async () => {
    const warning = page.getByText('Without it, a failed update cannot be undone from a backup.');
    expect(await warning.isVisible()).toBe(false);
    await page.locator('#b-more summary').click();
    await page.getByLabel('Back up before an update').uncheck();
    await warning.waitFor();
    await saveBackups();
    expect((await manager.info()).settings.backups.beforeUpdate).toBe(false);
    await nextRefresh();
    expect(await warning.isVisible()).toBe(true);

    const longBreak = page.getByText(
      'The newest 10 are always kept, so a long break never empties it.',
    );
    expect(await longBreak.isVisible()).toBe(false);
    await page.locator('#b-keep').selectOption('days');
    await longBreak.waitFor();
    await page.getByLabel('Days to keep backups').fill('400');
    await page.getByRole('button', { name: 'Save backup settings' }).click();
    await page.getByText('The days to keep backups must be from 1 to 365.').waitFor();
  });
});
