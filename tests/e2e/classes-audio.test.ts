import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { statDefs } from '@mmorpg/module-characters';
import { growth, jobs } from '@mmorpg/module-classes';
import { playlists } from '@mmorpg/module-audio';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
const EMAIL = 'cass@example.com';

/** A short mono 8-bit WAV tone, so the test needs no audio files. */
function tone(hz: number, seconds = 1.5, rate = 8000): Buffer {
  const n = Math.round(seconds * rate);
  const b = Buffer.alloc(44 + n);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); // PCM
  b.writeUInt16LE(1, 22); // mono
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate, 28);
  b.writeUInt16LE(1, 32);
  b.writeUInt16LE(8, 34);
  b.write('data', 36);
  b.writeUInt32LE(n, 40);
  for (let i = 0; i < n; i++)
    b[44 + i] = 128 + Math.round(60 * Math.sin((2 * Math.PI * hz * i) / rate));
  return b;
}

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled));
  await ts.server.start();
  await ts.server.seed();
  await ts.server.settings.set('characters', { expFormula: '100' });
  const author = { author: 'test' };
  const c = ts.server.content;
  for (const s of [
    { key: 'str', kind: 'base', default_value: 4 },
    { key: 'hp_base', kind: 'base', default_value: 50 },
  ]) {
    await c.saveDraft(statDefs, statDefs.schema.parse(s), author);
  }
  await c.saveDraft(jobs, jobs.schema.parse({ id: 0, tier: 0, name: 'game.job.novice' }), author);
  await c.saveDraft(
    jobs,
    jobs.schema.parse({ id: 1, tier: 1, parent: 0, name: 'game.job.warrior' }),
    author,
  );
  await c.saveDraft(
    growth,
    { key: '0.hp_base', job: 0, stat: 'hp_base', min: 10, max: 14 },
    author,
  );
  await ts.server.strings.setTranslation('game.job.warrior', 'en', 'Warrior');
  // Town music, waiting for its tracks.
  await c.saveDraft(
    playlists,
    playlists.schema.parse({ key: 'town', name: 'Town', map: 1, tracks: ['bgm.day', 'bgm.dusk'] }),
    author,
  );
  await signUp(ts, EMAIL);
  await ts.server.executeCommand('accounts.role', { email: EMAIL, role: 'designer' });
  await mkdir(dir, { recursive: true });
  await writeFile(resolve(dir, 'day.wav'), tone(440));
  await writeFile(resolve(dir, 'dusk.wav'), tone(330));
  await writeFile(resolve(dir, 'dawn.wav'), tone(550));
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

const avg = (page: Page, level: number, stat: string) =>
  page
    .getByRole('table', { name: 'Levels' })
    .locator(`tr[data-level="${level}"] td[data-stat="${stat}"]`)
    .getAttribute('data-avg');

describe('class and audio panels (B4.7b)', () => {
  it('edits a job growth and a playlist and previews both', { timeout: 120_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(app.url);
    await page.getByLabel('Email').fill(EMAIL);
    await page.getByLabel('Password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();

    // Classes: the warrior's line, level by level.
    await openSection(page, 'Classes');
    await page.getByRole('button', { name: 'Job 1', exact: true }).click();
    const lineage = page.getByLabel('Lineage', { exact: true });
    await expect.poll(() => lineage.textContent()).toContain('Warrior (level 10)');
    // Nine novice levels of 10 to 14 HP base: 50 + 9 * 12.
    await expect.poll(() => avg(page, 10, 'hp_base')).toBe('158');

    // Give warriors 2 to 3 STR a level: the preview follows the draft.
    const growthTable = page.getByRole('region', { name: 'Growth per level' });
    await growthTable.getByLabel('Growth stat to add').selectOption('str');
    await growthTable.getByRole('button', { name: 'Add' }).click();
    await growthTable.getByLabel('Growth max of str').waitFor();
    await growthTable.getByLabel('Growth min of str').fill('2');
    await growthTable.getByLabel('Growth max of str').fill('3');
    await growthTable.getByLabel('Growth min of str').focus();
    // Ten warrior levels from 10 to 20 at 2.5 STR each, from 4.
    await expect.poll(() => avg(page, 20, 'str')).toBe('29');
    const saved = (await ts.server.content.drafts(growth)).find((g) => g.row.key === '1.str');
    expect(saved?.row).toMatchObject({ job: 1, stat: 'str', min: 2, max: 3 });
    await writeFile(resolve(dir, 'classes-panel.png'), await page.screenshot());

    // Audio: upload two tracks, edit the town playlist, play it and skip a track.
    await openSection(page, 'Audio');
    for (const [file, id] of [
      ['day.wav', 'bgm.day'],
      ['dusk.wav', 'bgm.dusk'],
    ] as const) {
      await page.getByLabel('Sound file').setInputFiles(resolve(dir, file));
      await page.getByLabel('Sound id').fill(id);
      await page.getByLabel('Kind', { exact: true }).selectOption('bgm');
      await page.getByRole('button', { name: 'Add sound' }).click();
      await page
        .getByRole('status')
        .filter({ hasText: `Added ${id}.` })
        .waitFor();
    }
    // An id already in the list is refused by name, before the file goes to the library.
    const assetCount = async () =>
      (await ts.server.db.query('SELECT hash FROM editor_assets')).length;
    const assetsBefore = await assetCount();
    await page.getByLabel('Sound file').setInputFiles(resolve(dir, 'dawn.wav'));
    await page.getByLabel('Sound id').fill('bgm.day');
    await page.getByRole('button', { name: 'Add sound' }).click();
    const taken = page.getByRole('alert');
    await expect
      .poll(() => taken.textContent())
      .toContain('A sound called bgm.day is there already');
    expect(await assetCount()).toBe(assetsBefore);
    await page.getByRole('button', { name: 'Edit town' }).click();
    const crossfade = page.getByLabel('crossfade_ms', { exact: true });
    await crossfade.fill('300');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect
      .poll(async () => (await ts.server.content.draft(playlists, 'town'))?.row.crossfade_ms)
      .toBe(300);

    await page.getByRole('button', { name: 'Play playlist town' }).click();
    const now = page.getByRole('status', { name: 'Now playing' });
    await expect.poll(() => now.getAttribute('data-track')).toBe('bgm.day');
    expect(await now.getAttribute('data-playing')).toBe('town');
    await now.getByRole('button', { name: 'Next track' }).click();
    await expect.poll(() => now.getAttribute('data-track')).toBe('bgm.dusk');
    await writeFile(resolve(dir, 'audio-panel.png'), await page.screenshot());
    await now.getByRole('button', { name: 'Stop' }).click();
    await expect.poll(() => now.getAttribute('data-track')).toBe('');
    expect(errors).toEqual([]);
  });
});
