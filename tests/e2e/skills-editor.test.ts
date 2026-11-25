import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUpWithTwoStep, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

/**
 * The editor's Skills tab (owner, 7 November; B5.13): every skill listed with its kind, job,
 * levels, cost and cooldown, a search and a kind filter; a heal opened, its Spirit scaling
 * changed and saved, with the numbers of "What it does" worked out by the server and
 * changing with the formula; and a new skill made with a heal, a cost and a name.
 */

const root = resolve(import.meta.dirname, '../..');
const EMAIL = 'skills-admin@example.com';
const MEND = 9001;
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
let code: () => string;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  code = (await signUpWithTwoStep(ts, EMAIL)).code;
  await ts.server.executeCommand('accounts.role', { email: EMAIL, role: 'admin' });
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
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

const url = (path: string) => new URL(`/api/editor${path}`, app.url).href;

const skillRow = async (page: Page, id: number) =>
  (
    (await (await page.request.get(url(`/content/skills.skill/${id}`))).json()) as {
      row: Record<string, unknown> & {
        cost: { mp: number };
        targeting: { filter: string };
        effects: { type: string; params: { formula?: string } }[];
      };
    }
  ).row;

describe('the Skills tab', () => {
  it(
    'lists skills, changes a heal’s Spirit scaling and sees the numbers change, and makes a new skill',
    { timeout: 240_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await logIn(page);

      // A heal that grows with Spirit: 2 per point and 5 per skill level.
      const named = await page.request.put(url(`/strings/en/skills.skill.${MEND}.name`), {
        data: { text: 'Test Mend' },
      });
      expect(named.ok()).toBe(true);
      const made = await page.request.put(url(`/content/skills.skill/${MEND}`), {
        data: {
          revision: 0,
          row: {
            id: MEND,
            name: `skills.skill.${MEND}.name`,
            max_level: 4,
            levels: [{}, {}, {}, {}],
            cost: { mp: 4 },
            targeting: { filter: 'ally', shape: 'circle', range: 120 },
            damage: { percent: 0 },
            effects: [
              {
                type: 'combat.heal',
                params: { amount: 0, formula: 'heal_power * 2 + skill_level * 5' },
              },
            ],
          },
        },
      });
      expect(made.ok()).toBe(true);

      await openSection(page, 'Skills');
      const list = page.getByRole('region', { name: 'Skills' });
      const rows = list.locator('table.items-table tbody tr');
      await rows.first().waitFor();
      // The game's own skills are there, each with its kind, levels, cost and cooldown.
      expect(await rows.count()).toBeGreaterThan(3);
      const mend = list.locator(`tr[data-skill="${MEND}"]`);
      await mend.waitFor();
      // The name comes from the Text table, which loads a moment after the list.
      await mend.filter({ hasText: 'Test Mend' }).waitFor();
      expect(await mend.innerText()).toContain('Heal');
      expect(await mend.innerText()).toContain('4 MP');

      // The kind filter and the search narrow the list.
      await list.getByLabel('Skill kind filter').selectOption('Heal');
      await mend.waitFor();
      for (const kind of await rows.locator('td:nth-child(3)').allInnerTexts()) {
        expect(kind).toBe('Heal');
      }
      await list.getByLabel('Find a skill').fill('mend');
      expect(await rows.count()).toBeGreaterThanOrEqual(1);
      await list.getByLabel('Find a skill').fill('no such skill anywhere');
      await page.getByText('No skills here yet.').waitFor();
      await list.getByLabel('Find a skill').fill('');
      await list.getByLabel('Skill kind filter').selectOption('');

      // Opened: the heal's numbers at level 1 and Spirit 10 (10 * 2 + 5), worked out by the
      // server; more Spirit or a higher level makes more.
      await mend.click();
      const editor = page.getByRole('region', { name: `Skill ${MEND}` });
      const line = editor.locator('[data-preview="heal-0"]');
      await line.filter({ hasText: 'Heals 25 HP' }).waitFor();
      await editor.getByLabel('Preview Spirit', { exact: true }).fill('20');
      await line.filter({ hasText: 'Heals 45 HP' }).waitFor();
      await editor.getByLabel('Preview skill level', { exact: true }).fill('3');
      await line.filter({ hasText: 'Heals 55 HP' }).waitFor();

      // Spirit counts more: 3 per point instead of 2 (3 * 20 + 5 * 3), saved.
      await editor.locator(`#skill-effect-0-formula`).fill('heal_power * 3 + skill_level * 5');
      await line.filter({ hasText: 'Heals 75 HP' }).waitFor();
      await editor.getByRole('button', { name: 'Save skill' }).click();
      await editor.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      expect((await skillRow(page, MEND)).effects[0]!.params.formula).toBe(
        'heal_power * 3 + skill_level * 5',
      );
      // A formula that does not compile shows its error and no number.
      await editor.locator(`#skill-effect-0-formula`).fill('heal_power *');
      await editor.getByRole('alert').first().waitFor();

      // A new skill: a name, an ally target, a cost and a heal with a formula.
      await page.reload();
      await openSection(page, 'Skills');
      await list.getByRole('button', { name: 'New skill' }).click();
      const creator = page.getByRole('region', { name: 'Skill creator' });
      await creator.getByLabel('Skill name', { exact: true }).fill('Warm Light');
      await creator.getByLabel('Skill description', { exact: true }).fill('A soft heal.');
      await creator.getByLabel('Skill MP cost', { exact: true }).fill('7');
      await creator.getByRole('button', { name: 'Add a heal' }).click();
      // Healing is for friends: adding a heal turns an enemy skill into an ally one.
      await creator
        .locator('select[aria-label="Skill target"]:has(option[value="ally"]:checked)')
        .waitFor();
      await creator.locator('#skill-effect-0-formula').fill('heal_power * 1.5');
      await creator.getByLabel('Revive share', { exact: true }).fill('0');
      await creator.locator('[data-preview="heal-0"]').filter({ hasText: 'Heals 15 HP' }).waitFor();
      await creator.getByRole('button', { name: 'Create skill' }).click();
      const saved = page.getByRole('region', { name: /^Skill \d+$/ });
      await saved.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      const row = list.locator('tbody tr', { hasText: 'Warm Light' });
      await row.waitFor();
      const id = Number(await row.getAttribute('data-skill'));
      expect(await row.innerText()).toContain('Heal');
      expect(await skillRow(page, id)).toMatchObject({
        name: `skills.skill.${id}.name`,
        cost: { mp: 7 },
        targeting: { filter: 'ally' },
        effects: [{ type: 'combat.heal', params: { formula: 'heal_power * 1.5' } }],
      });

      // The drafts are valid: the server checks the heal formulas and publishes them.
      const checked = (await (await page.request.post(url('/validate'), { data: {} })).json()) as {
        issues: { severity: string; message: string }[];
      };
      expect(checked.issues.filter((i) => i.severity === 'error')).toEqual([]);
      expect(errors).toEqual([]);
      await page.close();
    },
  );
});

describe('the targeting switches of a skill (B5.5b)', () => {
  it(
    'shows "needs a target" only for enemy skills that are not toggles, "can be used on yourself" only for friend skills (off and locked on a projectile), and saves both',
    { timeout: 240_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await logIn(page);
      const make = async (id: number, row: Record<string, unknown>) => {
        const named = await page.request.put(url(`/strings/en/skills.skill.${id}.name`), {
          data: { text: `Switch ${id}` },
        });
        expect(named.ok()).toBe(true);
        const made = await page.request.put(url(`/content/skills.skill/${id}`), {
          data: {
            revision: 0,
            row: {
              id,
              name: `skills.skill.${id}.name`,
              max_level: 1,
              levels: [{}],
              damage: { percent: 0 },
              ...row,
            },
          },
        });
        expect(made.ok()).toBe(true);
      };
      const STRIKE = 9011;
      const AURA = 9012;
      const BOLT = 9013;
      await make(STRIKE, { targeting: { filter: 'enemy', shape: 'line', range: 100, width: 20 } });
      await make(AURA, {
        category: 'toggle',
        toggle: { status: 'aura' },
        targeting: { filter: 'enemy', shape: 'circle', range: 100 },
      });
      await make(BOLT, {
        targeting: { filter: 'ally', shape: 'line', range: 300, width: 20 },
        spawn: { kind: 'projectile', speed: 600 },
        effects: [{ type: 'combat.heal', params: { amount: 5 } }],
      });
      await openSection(page, 'Skills');
      const list = page.getByRole('region', { name: 'Skills' });
      const open = async (id: number) => {
        await list.locator(`tr[data-skill="${id}"]`).click();
        return page.getByRole('region', { name: `Skill ${id}` });
      };
      const needs = 'Skill needs a target';
      const self = 'Skill can be used on yourself';

      // An enemy skill: the box shows, on by default; unticked and saved, the row says so.
      let editor = await open(STRIKE);
      await editor.getByLabel(needs).waitFor();
      expect(await editor.getByLabel(self).count()).toBe(0);
      expect(await editor.getByLabel(needs).isChecked()).toBe(true);
      await editor.getByLabel(needs).uncheck();
      await editor.getByRole('button', { name: 'Save skill' }).click();
      await editor.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      expect(
        ((await skillRow(page, STRIKE)).targeting as { needs_target?: boolean }).needs_target,
      ).toBe(false);

      // A toggle at enemies has no such switch: it needs no one.
      editor = await open(AURA);
      await editor.getByLabel('Skill target').waitFor();
      expect(await editor.getByLabel(needs).count()).toBe(0);

      // A heal for a friend: the self box shows (on), and off is saved; no needs-a-target box.
      editor = await open(MEND);
      await editor.getByLabel(self).waitFor();
      expect(await editor.getByLabel(needs).count()).toBe(0);
      expect(await editor.getByLabel(self).isChecked()).toBe(true);
      await editor.getByLabel(self).uncheck();
      await editor.getByRole('button', { name: 'Save skill' }).click();
      await editor.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      expect(
        ((await skillRow(page, MEND)).targeting as { can_target_self?: boolean }).can_target_self,
      ).toBe(false);

      // A projectile never hits its caster: the box is off and cannot be ticked.
      editor = await open(BOLT);
      await editor.getByLabel(self).waitFor();
      expect(await editor.getByLabel(self).isChecked()).toBe(false);
      expect(await editor.getByLabel(self).isDisabled()).toBe(true);
      await page.close();
    },
  );
});
