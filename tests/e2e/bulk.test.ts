import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { contentTableSql, defineContentType, defineModule, ref, textKey, z } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import editor, { writeCsv } from '@mmorpg/module-editor';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

/** Monsters, a type that exists only in this test: nobody wrote a sheet or form for it. */
const monsters = defineContentType({
  id: 'bestiary.monster',
  table: 'bestiary_monsters',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    name: textKey().default(''),
    family: z.string().min(1),
    level: z.number().int().min(1).max(200),
    hp: z.number().int().positive(),
    boss: z.boolean().default(false),
    element: z.enum(['none', 'fire', 'water']).default('none'),
  }),
  validate(rows, ctx) {
    for (const r of rows)
      if (r.boss && r.hp < 100) ctx.error('a boss needs 100 hp or more', String(r.id));
  },
});

const drops = defineContentType({
  id: 'bestiary.drop',
  table: 'bestiary_drops',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key: z.string().min(1),
    monster: ref('bestiary.monster', z.number().int().positive()),
    item: z.string().min(1),
  }),
});

const bestiary = defineModule({
  manifest: {
    id: 'bestiary',
    version: '1.0.0',
    layer: 'gameplay',
    tables: ['bestiary_monsters', 'bestiary_drops'],
  },
  register(ctx) {
    ctx.db.registerMigrations([
      {
        id: '0001_bestiary',
        sql: `${contentTableSql(
          'bestiary_monsters',
          `id integer NOT NULL, name text NOT NULL, family text NOT NULL, level integer NOT NULL,
           hp integer NOT NULL, boss boolean NOT NULL, element text NOT NULL`,
          'id',
        )}
        ${contentTableSql('bestiary_drops', 'key text NOT NULL, monster integer NOT NULL, item text NOT NULL', 'key')}`,
      },
    ]);
    ctx.content.register(monsters);
    ctx.content.register(drops);
  },
});

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
const EMAIL = 'dee@example.com';

beforeAll(async () => {
  await resetDatabase();
  ts = testServer([accounts, editor, bestiary]);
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

async function login(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto(app.url);
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.locator(`.app[data-user="${EMAIL}"]`).waitFor({ timeout: 30_000 });
  return page;
}

const HEADER = ['id', 'name', 'family', 'level', 'hp', 'boss', 'element'];

/** A hundred monsters as a designer would type them in a spreadsheet. */
const hundred = () =>
  Array.from({ length: 100 }, (_, i) => [
    String(i + 1),
    '',
    i < 50 ? 'slime' : 'bat',
    String(i + 1),
    String(20 + i * 12),
    'false',
    i % 2 ? 'water' : '',
  ]);

const file = (rows: string[][]) => ({
  name: 'monsters.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from(writeCsv([HEADER, ...rows])),
});

describe('bulk editing (B4.2b)', () => {
  it(
    'a hundred rows edited from a spreadsheet and published with validation',
    { timeout: 180_000 },
    async () => {
      // A drop names monster 1: "where is this used" finds it.
      await ts.server.content.saveDraft(
        drops,
        { key: 'gel', monster: 1, item: 'gel' },
        { author: 'test' },
      );
      const page = await login();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await openSection(page, 'Sheets');
      await page
        .getByRole('navigation', { name: 'Content types' })
        .getByRole('button', { name: 'monster' })
        .click();
      await page.getByRole('table', { name: 'bestiary.monster rows' }).waitFor();

      // A file with three bad rows: the report names each row and field; nothing saves.
      await page.getByRole('button', { name: 'Import', exact: true }).click();
      const bad = hundred();
      bad[9]![4] = 'ten';
      bad[19]![6] = 'ice';
      bad[29]![0] = '29';
      await page.getByLabel('CSV file').setInputFiles(file(bad));
      const report = page.getByRole('region', { name: 'Import report' });
      await report.getByText('Nothing was saved.').waitFor();
      await report.getByText('100 rows: 96 new, 0 changed, 0 unchanged, 4 refused.').waitFor();
      expect(await report.locator('tr[data-line="11"]').textContent()).toContain(
        'hp: is not a number',
      );
      expect(await report.locator('tr[data-line="21"]').textContent()).toContain('element');
      expect(await report.locator('tr[data-line="30"]').textContent()).toContain(
        'listed more than once',
      );
      const saveFile = page.locator('.import-panel').getByRole('button', { name: /^Save/ });
      expect(await saveFile.isDisabled()).toBe(true);
      expect(await ts.server.content.drafts(monsters)).toEqual([]);

      // The fixed file saves all hundred as drafts.
      await page.getByLabel('CSV file').setInputFiles(file(hundred()));
      await report.getByText('Ready to save.').waitFor();
      await saveFile.click();
      await report.getByText('Saved.').waitFor();
      const gridRows = page.locator('table.sheet-grid tbody tr[data-key]');
      await expect.poll(() => gridRows.count()).toBe(100);
      expect(await ts.server.content.drafts(monsters)).toHaveLength(100);
      await page.getByRole('button', { name: 'Import', exact: true }).click();

      // In the grid: a new hp in row 1, filled down through all hundred rows.
      const hp1 = page.getByLabel('hp of 1', { exact: true });
      await hp1.fill('120');
      await hp1.focus();
      await page.getByRole('button', { name: 'Fill down' }).click();
      expect(await page.getByLabel('hp of 100', { exact: true }).inputValue()).toBe('120');
      // Row 2 becomes a boss too weak to publish.
      await page.getByLabel('boss of 2', { exact: true }).fill('true');
      await page.getByLabel('hp of 2', { exact: true }).fill('50');
      const save = page.locator('.sheet-actions').getByRole('button', { name: /^Save/ });
      await expect.poll(() => save.textContent()).toBe('Save 100 rows');
      const dir = resolve(root, 'tests/.tmp');
      await mkdir(dir, { recursive: true });
      await writeFile(resolve(dir, 'bulk-grid.png'), await page.screenshot());
      await save.click();
      await page.getByRole('status').filter({ hasText: 'Saved 100 rows as drafts.' }).waitFor();
      const drafts = new Map((await ts.server.content.drafts(monsters)).map((d) => [d.row.id, d]));
      expect(drafts.get(100)!.row.hp).toBe(120);
      expect(drafts.get(2)!.row).toMatchObject({ hp: 50, boss: true });

      // Publish refuses the weak boss; the sheet fixes it; publish takes all hundred.
      await page.getByRole('button', { name: 'Go to Publish' }).click();
      await page.locator('.publish-form').getByRole('button', { name: 'Publish' }).click();
      await page.getByText('a boss needs 100 hp or more').waitFor();
      expect(ts.server.content.snapshot().all(monsters).size).toBe(0);
      await openSection(page, 'Sheets');
      await page
        .getByRole('navigation', { name: 'Content types' })
        .getByRole('button', { name: 'monster' })
        .click();
      await page.getByLabel('hp of 2', { exact: true }).fill('150');
      await page.getByRole('button', { name: 'Check' }).click();
      await page
        .getByRole('region', { name: 'Check report' })
        .getByText('Ready to save.')
        .waitFor();
      await save.click();
      await page.getByRole('status').filter({ hasText: 'Saved 1 rows as drafts.' }).waitFor();
      await page.getByRole('button', { name: 'Go to Publish' }).click();
      await page.getByLabel('Publish note').fill('a hundred monsters');
      await page.locator('.publish-form').getByRole('button', { name: 'Publish' }).click();
      await page
        .getByRole('status')
        .filter({ hasText: /Published version \d+/ })
        .waitFor();
      const live = ts.server.content.snapshot().all(monsters);
      expect(live.size).toBe(100);
      expect(live.get('77')).toMatchObject({ hp: 120, family: 'bat' });
      expect(live.get('2')).toMatchObject({ hp: 150, boss: true });

      // The export is the same rows, with the revisions to import against.
      await openSection(page, 'Sheets');
      await page
        .getByRole('navigation', { name: 'Content types' })
        .getByRole('button', { name: 'monster' })
        .click();
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('link', { name: 'Export CSV' }).click(),
      ]);
      expect(download.suggestedFilename()).toBe('bestiary.monster.csv');
      const text = await readFile((await download.path())!, 'utf8');
      expect(text.split('\r\n')[0]).toBe(
        '﻿id,name,family,level,hp,boss,element,#key,#revision,#schema',
      );
      expect(text.split('\r\n')).toHaveLength(102);

      // Where is this used: monster 1 is named by the drop. Deleting it warns.
      await page.getByRole('button', { name: 'Used by of 1' }).click();
      const used = page.getByRole('region', { name: 'Used by' });
      await used.getByText('bestiary.drop').waitFor();
      expect(await used.textContent()).toContain('gel');
      await page.getByRole('button', { name: 'Delete 1', exact: true }).click();
      await page
        .locator('tr.row-problems')
        .getByText('1 row still names this row; deleting it leaves them naming nothing.')
        .waitFor();
      expect(await page.getByRole('button', { name: 'Confirm delete' }).count()).toBe(1);
      // The use opens the drop's own sheet at its row.
      await used.getByRole('button', { name: 'gel', exact: true }).click();
      const dropRows = page.getByRole('table', { name: 'bestiary.drop rows' });
      await dropRows.waitFor();
      await page.getByText('Showing row gel only.').waitFor();
      expect(await dropRows.locator('tbody tr[data-key]').count()).toBe(1);
      expect(await page.getByLabel('monster of gel', { exact: true }).inputValue()).toBe('1');
      await page
        .getByRole('navigation', { name: 'Content types' })
        .getByRole('button', { name: 'monster' })
        .click();
      await page.getByRole('table', { name: 'bestiary.monster rows' }).waitFor();
      expect(await ts.server.content.draft(monsters, 1)).not.toBeNull();

      // A template: a wolf family across three levels.
      await page.getByRole('button', { name: 'Template', exact: true }).click();
      const panel = page.locator('.template-panel');
      await panel.getByLabel('Last level').fill('3');
      const add = async (path: string, source: string) => {
        await panel.getByRole('button', { name: 'Add a field' }).click();
        await panel.getByLabel('Field', { exact: true }).last().selectOption(path);
        await panel.locator(`[id="template-0-field-${path}"]`).fill(source);
      };
      await add('id', '500 + level');
      await add('family', 'wolf');
      await add('level', 'level');
      await add('hp', '40 * level');
      await panel.getByRole('button', { name: 'Preview' }).click();
      const preview = page.getByRole('table', { name: 'Template rows' });
      await preview.locator('tr[data-status="new"]').nth(2).waitFor();
      expect(await preview.locator('tbody tr').nth(2).textContent()).toContain('503');
      // Adding or removing a part makes the preview old: Save waits for a new one.
      await panel.getByRole('button', { name: 'Add rows of another type' }).click();
      await preview.waitFor({ state: 'detached' });
      await panel.getByRole('button', { name: 'Remove this part' }).click();
      expect(await panel.getByRole('button', { name: /^Save/ }).isDisabled()).toBe(true);
      await panel.getByRole('button', { name: 'Preview' }).click();
      await preview.locator('tr[data-status="new"]').nth(2).waitFor();
      await panel.getByRole('button', { name: 'Save 3 rows' }).click();
      await panel.getByText('Saved.').waitFor();
      await expect.poll(() => gridRows.count()).toBe(103);
      expect(ts.server.content.snapshot().all(monsters).size).toBe(100);
      const wolf = (await ts.server.content.draft(monsters, 503))!.row;
      expect(wolf).toMatchObject({ family: 'wolf', level: 3, hp: 120 });

      await writeFile(resolve(dir, 'bulk.png'), await page.screenshot());

      // The row form warns before a delete too.
      await openSection(page, 'Content');
      await page
        .getByRole('navigation', { name: 'Content types' })
        .getByRole('button', { name: 'monster' })
        .click();
      await page.locator('tr[data-key="1"]').click();
      await page.getByRole('region', { name: 'Used by' }).getByText('bestiary.drop').waitFor();
      await page.getByRole('button', { name: 'Delete', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: '1 row still names this row' }).waitFor();
      expect(await ts.server.content.draft(monsters, 1)).not.toBeNull();
      expect(errors).toEqual([]);
    },
  );
});
