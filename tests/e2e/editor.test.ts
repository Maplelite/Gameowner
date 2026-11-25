import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { contentTableSql, defineContentType, defineModule, formula, z } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import editor from '@mmorpg/module-editor';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

/** A content type that exists only in this test: nobody wrote a UI for it. */
const items = defineContentType({
  id: 'shop.item',
  table: 'shop_items',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    price: z.number().int().min(0).default(10),
    rarity: z.enum(['common', 'rare', 'epic']).default('common'),
    stackable: z.boolean().default(true),
    tags: z.array(z.string()).default([]),
    effect: z.object({ stat: z.string(), amount: z.number() }).nullable().default(null),
  }),
});

/** Offers price an item with a formula: the field is checked and completed as it is typed. */
const offers = defineContentType({
  id: 'shop.offer',
  table: 'shop_offers',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({ id: z.string().min(1), price: formula('shop.price').default('') }),
});

const shop = defineModule({
  manifest: {
    id: 'shop',
    version: '1.0.0',
    layer: 'gameplay',
    tables: ['shop_items', 'shop_offers'],
  },
  register(ctx) {
    ctx.expressions.defineContext({
      name: 'shop.price',
      returns: 'number',
      variables: { level: 'number' },
      functions: [
        {
          name: 'base',
          params: ['key'],
          returns: 'number',
          suggestKeys: () => ['shield', 'sword'],
        },
      ],
    });
    ctx.content.register(offers);
    ctx.db.registerMigrations([
      {
        id: '0001_shop',
        sql: contentTableSql(
          'shop_items',
          `id text NOT NULL, name text NOT NULL, price integer NOT NULL, rarity text NOT NULL,
           stackable boolean NOT NULL, tags jsonb NOT NULL, effect jsonb`,
          'id',
        ),
      },
      {
        id: '0002_offers',
        sql: contentTableSql('shop_offers', 'id text NOT NULL, price text NOT NULL', 'id'),
      },
    ]);
    ctx.content.register(items);
  },
});

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
const EMAIL = 'dee@example.com';

beforeAll(async () => {
  await resetDatabase();
  ts = testServer([accounts, editor, shop]);
  await ts.server.start();
  await signUp(ts, EMAIL);
  for (const role of ['designer', 'publisher']) {
    await ts.server.executeCommand('accounts.role', { email: EMAIL, role });
  }
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

const field = (page: Page, path: string) => page.locator(`[id="field-${path}"]`);

async function login(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(app.url);
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.locator(`.app[data-user="${EMAIL}"]`).waitFor({ timeout: 30_000 });
  return page;
}

describe('editor web app (B4.2)', () => {
  it(
    'edits a content type with no hand-written UI, then publishes it',
    { timeout: 120_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(app.url);
      await page.getByLabel('Email').fill(EMAIL);
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByRole('button', { name: 'Log in' }).click();
      await page.locator(`.app[data-user="${EMAIL}"]`).waitFor({ timeout: 30_000 });

      // The type list comes from the registry; the form from the type's schema.
      await openSection(page, 'Content');
      await page
        .getByRole('navigation', { name: 'Content types' })
        .getByRole('button', { name: 'item' })
        .click();
      await page.getByRole('button', { name: 'New row' }).click();
      await expect.poll(() => field(page, 'price').inputValue()).toBe('10');
      expect(await field(page, 'rarity').inputValue()).toBe('common');
      await field(page, 'id').fill('sword');
      await field(page, 'name').fill('Sword');
      await field(page, 'price').fill('250');
      await field(page, 'rarity').selectOption('rare');
      await field(page, 'stackable').uncheck();
      await page.locator('[id="field-tags"]').getByRole('button', { name: 'Add' }).click();
      await field(page, 'tags.0').fill('weapon');
      // effect starts as none; switching it on shows its fields.
      await page
        .locator('.field', { has: page.locator('label[for="field-effect"]') })
        .getByLabel('none')
        .first()
        .uncheck();
      await field(page, 'effect.stat').fill('attack');
      await field(page, 'effect.amount').fill('12');
      await page.getByRole('button', { name: 'Save' }).click();
      await page
        .getByRole('status')
        .filter({ hasText: 'Saved (revision 1)' })
        .waitFor({ timeout: 8000 })
        .catch(async (err: unknown) => {
          await writeFile(resolve(root, 'tests/.tmp/editor-debug.html'), await page.content());
          await writeFile(resolve(root, 'tests/.tmp/editor-debug.png'), await page.screenshot());
          throw err;
        });

      const sword: z.output<typeof items.schema> = {
        id: 'sword',
        name: 'Sword',
        price: 250,
        rarity: 'rare',
        stackable: false,
        tags: ['weapon'],
        effect: { stat: 'attack', amount: 12 },
      };
      expect(await ts.server.content.drafts(items)).toEqual([{ row: sword, revision: 1 }]);
      await page.locator('tr[data-key="sword"]').getByText('added').waitFor();

      // Someone else saves the row; this save is a conflict showing both versions.
      await ts.server.content.saveDraft(
        items,
        { ...sword, name: 'Broadsword' },
        { expectedRevision: 1, author: 'bo@example.com' },
      );
      await field(page, 'price').fill('300');
      await page.getByRole('button', { name: 'Save' }).click();
      const conflict = page.locator('.conflict');
      await conflict.getByText('bo@example.com saved this row').waitFor();
      await conflict.getByRole('button', { name: 'Load theirs' }).click();
      expect(await field(page, 'name').inputValue()).toBe('Broadsword');
      await field(page, 'price').fill('300');
      await page.getByRole('button', { name: 'Save' }).click();
      await page.getByRole('status').filter({ hasText: 'Saved (revision 3)' }).waitFor();
      expect((await ts.server.content.drafts(items))[0]!.row).toMatchObject({
        name: 'Broadsword',
        price: 300,
      });
      await page.locator('.history').getByText(`save r3 by ${EMAIL}`).waitFor();

      // The publish panel lists the change with its author, and publishes it.
      await page.getByRole('button', { name: 'Publish', exact: true }).first().click();
      const change = page.locator('table.changes tr', { hasText: 'sword' });
      await change.getByText('added').waitFor();
      await expect.poll(() => change.textContent()).toContain(EMAIL);
      await page.getByRole('button', { name: 'Validate' }).click();
      await page.getByText('No problems found.').waitFor();
      await page.getByLabel('Publish note').fill('first shop item');
      await page.locator('.publish-form').getByRole('button', { name: 'Publish' }).click();
      await page
        .getByRole('status')
        .filter({ hasText: /Published version \d+/ })
        .waitFor();
      expect(ts.server.content.snapshot().get(items, 'sword')).toMatchObject({ price: 300 });
      await page.getByText('Nothing to publish').waitFor();
      await page
        .locator('tr[data-version]', { hasText: 'first shop item' })
        .getByText('live')
        .waitFor();

      const dir = resolve(root, 'tests/.tmp');
      await mkdir(dir, { recursive: true });
      await openSection(page, 'Content');
      await page
        .getByRole('navigation', { name: 'Content types' })
        .getByRole('button', { name: 'item' })
        .click();
      await page.locator('tr[data-key="sword"]').click();
      await field(page, 'name').waitFor();
      await writeFile(resolve(dir, 'editor.png'), await page.screenshot());
      expect(errors).toEqual([]);
    },
  );
  it(
    'checks a formula as it is typed and marks an error where it is (B4.3)',
    { timeout: 60_000 },
    async () => {
      const page = await login();
      await openSection(page, 'Content');
      await page
        .getByRole('navigation', { name: 'Content types' })
        .getByRole('button', { name: 'offer' })
        .click();
      await page.getByRole('button', { name: 'New row' }).click();
      await field(page, 'id').fill('o1');
      const price = field(page, 'price');

      await price.fill('level * * 2');
      const error = page.locator('.formula-error');
      await error.waitFor();
      // The mark sits on the second '*', the ninth character.
      expect(await error.locator('.formula-error-mark').textContent()).toBe('*');
      expect(await error.locator('.formula-source').textContent()).toBe('level * * 2');
      expect(await error.textContent()).toContain('Column 9:');
      await expect.poll(() => price.getAttribute('aria-invalid')).toBe('true');

      // Names complete from the context, then the keys inside base( ).
      await price.fill('level * 2 + ba');
      const options = page.getByRole('listbox', { name: 'Suggestions' }).getByRole('option');
      await options.filter({ hasText: 'base' }).waitFor();
      await price.press('Enter');
      await expect.poll(() => price.inputValue()).toBe('level * 2 + base(');
      await expect
        .poll(() => options.allTextContents())
        .toEqual([expect.stringContaining('shield'), expect.stringContaining('sword')]);
      await price.press('ArrowDown');
      await price.press('Enter');
      await price.press('End');
      await price.pressSequentially(')');
      await expect.poll(() => price.inputValue()).toBe('level * 2 + base(sword)');
      await error.waitFor({ state: 'detached' });

      // The dependency view, and the test panel.
      const deps = page.locator('.deps');
      await expect
        .poll(() => deps.locator('.chip').allTextContents())
        .toEqual(['level', 'base(sword)']);
      await page.locator('.test-panel summary').click();
      await page.locator('.test-panel').getByLabel('level').fill('10');
      await page.locator('.test-panel').getByLabel('base(sword)').fill('5');
      await page.locator('.test-panel').getByRole('button', { name: 'Run' }).click();
      await expect.poll(() => page.getByLabel('Test result').textContent()).toBe('= 25');

      await page.getByRole('button', { name: 'Save' }).click();
      await page.getByRole('status').filter({ hasText: 'Saved (revision 1)' }).waitFor();
      expect(await ts.server.content.drafts(offers)).toEqual([
        { row: { id: 'o1', price: 'level * 2 + base(sword)' }, revision: 1 },
      ]);
      await writeFile(resolve(root, 'tests/.tmp/editor-formula.png'), await page.screenshot());
    },
  );
});
