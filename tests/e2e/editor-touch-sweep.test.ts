import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * Every section of the editor on a touch screen (owner, 19 November: "Just finish it all"; the
 * iPad Pro 13 and the Galaxy S25 Ultra, landscape first): each section and each kind of the
 * Database, opened as a person would, has no control that leaves the screen sideways (unless
 * it sits in a strip that scrolls) and none hidden under another, and the page never scrolls
 * sideways.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
const ADMIN = 'sweep-maker@example.com';

const DEVICES = [
  { name: 'S25 Ultra landscape', width: 891, height: 412 },
  { name: 'S25 Ultra portrait', width: 412, height: 891 },
  { name: 'iPad Pro 13 landscape', width: 1376, height: 1032 },
  { name: 'iPad Pro 13 portrait', width: 1032, height: 1376 },
];

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  ts = testServer(
    await loadEnabledModules(sources, await readModulesFile(resolve(root, 'modules.json'))),
  );
  await ts.server.start();
  await ts.server.seed();
  await signUp(ts, ADMIN);
  await ts.server.executeCommand('accounts.role', { email: ADMIN, role: 'admin' });
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
  const warm = await browser.newPage();
  await warm.goto(app.url, { timeout: 120_000 });
  await warm.getByLabel('Email').waitFor({ timeout: 120_000 });
  await warm.close();
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

/**
 * The problems on the screen now: controls off the side or under another, a sideways page. Run
 * in the page as plain JavaScript (the test files are typed without the DOM).
 */
const PROBLEMS = `(() => {
  const out = [];
  const W = innerWidth;
  const H = innerHeight;
  if (document.documentElement.scrollWidth > W + 1)
    out.push('page scrolls sideways (' + document.documentElement.scrollWidth + ' > ' + W + ')');
  const scrollsX = (el) => {
    for (let e = el.parentElement; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (/(auto|scroll)/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1) return true;
    }
    return false;
  };
  // The part of el that its scrolling or clipping ancestors leave on the screen.
  const clip = (el) => {
    let r = { l: 0, t: 0, r: W, b: H };
    for (let e = el.parentElement; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible') {
        const b = e.getBoundingClientRect();
        r = { l: Math.max(r.l, b.left), t: Math.max(r.t, b.top), r: Math.min(r.r, b.right), b: Math.min(r.b, b.bottom) };
      }
    }
    return r;
  };
  const name = (el) =>
    (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') ||
      el.getAttribute('title') || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 40);
  // With a window open over the page (the Database, a dialog), only the top one counts.
  const windows = document.querySelectorAll('[aria-modal="true"], [role="dialog"]');
  const modal = windows[windows.length - 1] || document;
  for (const el of modal.querySelectorAll('button, a[href], input, select, textarea, [role="tab"]')) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || el.type === 'hidden') continue;
    if (s.position === 'absolute' && s.opacity === '0') continue;
    if ((r.left < -1 || r.right > W + 1) && !scrollsX(el)) {
      out.push('off the side: ' + name(el));
      continue;
    }
    // Covered: the middle of the part on the screen shows something else.
    const c = clip(el);
    const l = Math.max(r.left, c.l), rr = Math.min(r.right, c.r);
    const t = Math.max(r.top, c.t), b = Math.min(r.bottom, c.b);
    if (rr - l < 4 || b - t < 4) continue; // scrolled out of its panel
    const top = document.elementFromPoint((l + rr) / 2, (t + b) / 2);
    // A bar pinned in a scrolling form (its Save bar): the form scrolls under it by design.
    let pinned = false;
    for (let e = top; e && !pinned; e = e.parentElement)
      pinned = getComputedStyle(e).position === 'sticky' && !e.contains(el);
    if (pinned) continue;
    const label = el.closest('label');
    if (top && top !== el && !el.contains(top) && !top.contains(el) && !(label && label.contains(top)))
      out.push('under ' + name(top) + ': ' + name(el));
  }
  return [...new Set(out)];
})()`;

async function problems(page: Page): Promise<string[]> {
  return (await page.evaluate(PROBLEMS)) as string[];
}

async function open(size: { width: number; height: number }): Promise<Page> {
  const context = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  await page.goto(app.url);
  await page.getByLabel('Email').fill(ADMIN);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.getByRole('navigation', { name: 'Sections' }).waitFor();
  return page;
}

describe('every editor section on a touch screen', () => {
  for (const size of DEVICES) {
    it(`has nothing off the screen or covered (${size.name})`, async () => {
      const page = await open(size);
      const found: string[] = [];
      const note = async (where: string) => {
        await page.waitForTimeout(600);
        const now = await problems(page);
        for (const p of now) found.push(`${where}: ${p}`);
        if (now.length && process.env.SWEEP_SHOTS)
          await page.screenshot({ path: `${process.env.SWEEP_SHOTS}/${size.width}-${where}.png` });
      };
      await note('Maps');
      // The sections in the bar, then those in More sections.
      const bar = page.getByRole('navigation', { name: 'Sections' });
      const inBar = await bar.locator('.tool-group button:not(.tool-database)').allInnerTexts();
      for (const label of inBar.map((t) => t.trim()).filter(Boolean)) {
        await bar.getByRole('button', { name: label, exact: true }).click();
        await note(label);
      }
      const more = bar.getByRole('button', { name: 'More sections' });
      if (await more.count()) {
        await more.click();
        const items = (await page.getByRole('menuitem').allInnerTexts()).map((t) =>
          t.split('\n')[0]!.trim(),
        );
        await page.keyboard.press('Escape');
        for (const label of items) {
          await more.click();
          await page.getByRole('menuitem', { name: label }).first().click();
          await note(label);
        }
      }
      // Each kind in the Database.
      await page.locator('.tool-database').click();
      const tabs = page.getByRole('navigation', { name: 'Database tabs' }).getByRole('button');
      for (let i = 0; i < (await tabs.count()); i++) {
        const label = (await tabs.nth(i).innerText()).trim();
        await tabs.nth(i).click();
        await note(`Database ${label}`);
        // A tab of kinds (Rewards, Bosses, Game rules): each kind's rows and its New row form.
        const kinds = page.getByRole('navigation', { name: 'Kinds' }).getByRole('button');
        for (let k = 0; k < (await kinds.count()); k++) {
          const kind = (await kinds.nth(k).innerText()).trim();
          await kinds.nth(k).click();
          await page.getByRole('button', { name: 'New row' }).click();
          await note(`Database ${label}, ${kind}`);
        }
        // The form a person fills in: its New button, where it has one.
        const make = page
          .locator('.database-body')
          .getByRole('button', { name: /^New [a-z]/ })
          .first();
        if ((await make.count()) && (await make.isEnabled())) {
          await make.click();
          await note(`Database ${label}, new`);
          await page.keyboard.press('Escape');
          await page.waitForTimeout(200);
          if (!(await page.getByRole('navigation', { name: 'Database tabs' }).isVisible()))
            await page.locator('.tool-database').click();
        }
      }
      await page.context().close();
      if (found.length) console.log(`SWEEP ${size.name}\n${found.join('\n')}`);
      expect(found).toEqual([]);
    }, 300_000);
  }
});
