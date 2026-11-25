import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { regions } from '@mmorpg/module-core-world';
import { factionDefs } from '../../modules/factions/src/index.js';
import { mapRules, spawners } from '@mmorpg/module-mobs';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUpWithTwoStep, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

/**
 * B7.1b in the editor: the NPCs tab's Fights and Escort sections save and come back, and the
 * quest builder's step "Escort an NPC to a place" saves its NPC, goal and radius.
 */

const root = resolve(import.meta.dirname, '../..');
const EMAIL = 'escort-admin@example.com';
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
let code: () => string;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  // Factions are cut from the game (owner, 25 November) but still in the tree: this test drafts
  // and publishes a faction for an NPC's escort rule, so it loads the dormant module itself.
  ts = testServer(await loadEnabledModules(sources, [...enabled, 'factions']), { autoTick: true });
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

const get = async <T>(page: Page, path: string) =>
  (await (await page.request.get(new URL(`/api/editor${path}`, app.url).href)).json()) as T;

describe('Fights, Escort and the escort quest step', () => {
  it('saves a guard and an escort NPC, then an escort step', { timeout: 180_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await logIn(page);
    // A side and a map region for the guard to name.
    const mapId = (await get<{ rows: { row: { id: number } }[] }>(page, '/content/core-world.map'))
      .rows[0]!.row.id;
    const draft = { author: 'test' };
    await ts.server.content.saveDraft(
      factionDefs,
      factionDefs.schema.parse({ id: 77, color: '#aa3322' }),
      draft,
    );
    await ts.server.content.saveDraft(
      regions,
      regions.schema.parse({ id: 9001, map: mapId, kind: 'town' }),
      draft,
    );
    await openSection(page, 'NPCs');

    const list = page.getByRole('region', { name: 'NPCs' });
    await list.getByRole('button', { name: 'New NPC' }).click();
    const creator = page.getByRole('region', { name: 'NPC creator' });
    await creator.getByLabel('NPC name', { exact: true }).fill('Gate Guard');
    await creator.getByLabel('This NPC fights', { exact: true }).check();
    await creator.getByLabel('Fight level', { exact: true }).fill('7');
    await creator.getByLabel('Fight HP', { exact: true }).fill('900');
    await creator.getByLabel('Fight attack', { exact: true }).fill('55');
    await creator.getByLabel('Fight defense', { exact: true }).fill('12');
    const weapons = creator.getByLabel('Fight weapon type', { exact: true });
    const weaponKeys = (
      await weapons
        .locator('option')
        .evaluateAll((o) => o.map((x) => x.getAttribute('value') ?? ''))
    ).filter(Boolean);
    if (weaponKeys[0]) await weapons.selectOption(weaponKeys[0]);
    await creator.getByLabel('Aggro radius (pixels)', { exact: true }).fill('300');
    // The old way keeps its leash; the other areas hide the leash and the radius they do not use.
    await creator.getByLabel('Leash distance (pixels, 0: none)', { exact: true }).fill('333');
    await creator.getByLabel('Fight aggro area', { exact: true }).selectOption('around_post');
    expect(await creator.getByLabel('Leash distance (pixels, 0: none)').count()).toBe(0);
    await creator.getByLabel('Fight aggro area', { exact: true }).selectOption('region');
    expect(await creator.getByLabel('Aggro radius (pixels)', { exact: true }).count()).toBe(0);
    await creator.getByLabel('Fight aggro region', { exact: true }).selectOption('9001');
    await creator.getByLabel('Fight return to post', { exact: true }).uncheck();
    await creator.getByLabel('Attacks outlaws', { exact: true }).uncheck();
    await creator.getByLabel('Attacks faction 77', { exact: true }).check();
    await creator.getByLabel('Run speed (pixels a second)', { exact: true }).fill('130');
    await creator.getByLabel('Respawn time (seconds)', { exact: true }).fill('45');
    await creator.getByLabel('Quests can ask a player to escort this NPC', { exact: true }).check();
    await creator.getByLabel('Escort mode', { exact: true }).selectOption('path');
    await creator.getByRole('button', { name: 'Add a path point' }).click();
    await creator.getByLabel('Path point 1 x', { exact: true }).fill('320');
    await creator.getByLabel('Path point 1 y', { exact: true }).fill('160');
    await creator.getByLabel('Escort speed (pixels a second)', { exact: true }).fill('90');
    await creator.getByLabel('Left-behind distance (pixels)', { exact: true }).fill('650');
    await creator.getByLabel('Left-behind time (seconds)', { exact: true }).fill('20');
    await creator.getByLabel('Escort HP', { exact: true }).fill('260');
    await creator.getByLabel('Escort defense', { exact: true }).fill('9');
    await creator.getByRole('button', { name: 'Create NPC' }).click();
    const made = page.getByRole('region', { name: /^NPC \d+$/ });
    await made.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
    const npcRow = list.locator('tbody tr', { hasText: 'Gate Guard' });
    await npcRow.waitFor();
    const npcId = Number(await npcRow.getAttribute('data-npc'));

    // Reloaded: the page shows what was saved.
    await page.reload();
    await openSection(page, 'NPCs');
    await list.locator(`tr[data-npc="${npcId}"]`).click();
    const again = page.getByRole('region', { name: `NPC ${npcId}` });
    expect(await again.getByLabel('This NPC fights', { exact: true }).isChecked()).toBe(true);
    expect(await again.getByLabel('Fight HP', { exact: true }).inputValue()).toBe('900');
    expect(await again.getByLabel('Fight aggro area', { exact: true }).inputValue()).toBe('region');
    expect(await again.getByLabel('Fight aggro region', { exact: true }).inputValue()).toBe('9001');
    expect(await again.getByLabel('Fight return to post', { exact: true }).isChecked()).toBe(false);
    expect(await again.getByLabel('Fight level', { exact: true }).inputValue()).toBe('7');
    expect(await again.getByLabel('Fight attack', { exact: true }).inputValue()).toBe('55');
    expect(await again.getByLabel('Fight defense', { exact: true }).inputValue()).toBe('12');
    expect(await again.getByLabel('Attacks faction 77', { exact: true }).isChecked()).toBe(true);
    expect(await again.getByLabel('Attacks outlaws', { exact: true }).isChecked()).toBe(false);
    expect(await again.getByLabel('Attacks monsters', { exact: true }).isChecked()).toBe(true);
    expect(await again.getByLabel('Escort mode', { exact: true }).inputValue()).toBe('path');
    expect(await again.getByLabel('Path point 1 x', { exact: true }).inputValue()).toBe('320');
    // "Every field" still lists the new fields.
    await again.getByText('Every field').click();
    const every = again.locator('details', { hasText: 'Every field' });
    expect(await every.getByText(/fight/i).count()).toBeGreaterThan(0);
    expect(await every.getByText(/escort/i).count()).toBeGreaterThan(0);
    const saved = (await get<{ row: Record<string, unknown> }>(page, `/content/npcs.npc/${npcId}`))
      .row;
    expect(saved.fight).toMatchObject({
      hp: 900,
      level: 7,
      attack: 55,
      defense: 12,
      aggro_radius: 300,
      aggro_area: 'region',
      aggro_region: 9001,
      return_to_post: false,
      leash: 333,
      speed: 130,
      respawn_ms: 45_000,
      attacks: { monsters: true, outlaws: false, factions: [77] },
    });
    if (weaponKeys[0]) expect((saved.fight as { weapon: string }).weapon).toBe(weaponKeys[0]);
    expect(saved.escort).toMatchObject({
      mode: 'path',
      speed: 90,
      leave_distance: 650,
      left_behind_ms: 20_000,
      hp: 260,
      defense: 9,
      path: [{ x: 320, y: 160 }],
    });

    // The quest builder: an escort step with the NPC, a goal and a radius.
    await openSection(page, 'Quests');
    const quests = page.getByRole('region', { name: 'Quests' });
    await quests.getByRole('button', { name: 'New quest' }).click();
    const builder = page.getByRole('region', { name: 'Quest builder' });
    await builder.getByLabel('Quest name', { exact: true }).fill('Walk Me Home');
    await builder.getByRole('button', { name: 'Add an objective' }).click();
    await builder
      .getByLabel('Step 1 objective 1 kind', { exact: true })
      .selectOption({ label: 'Escort an NPC to a place' });
    await builder
      .getByLabel('Step 1 objective 1 escort NPC', { exact: true })
      .selectOption(String(npcId));
    await builder
      .getByLabel('Step 1 objective 1 goal map', { exact: true })
      .selectOption(String(mapId));
    await builder.getByLabel('Step 1 objective 1 goal x', { exact: true }).fill('480');
    await builder.getByLabel('Step 1 objective 1 goal y', { exact: true }).fill('240');
    await builder.getByLabel('Step 1 objective 1 goal radius', { exact: true }).fill('80');
    await builder.getByRole('button', { name: 'Create quest' }).click();
    await page
      .getByRole('region', { name: /^Quest \d+$/ })
      .getByRole('status')
      .waitFor();
    const questRow = quests.locator('tbody tr', { hasText: 'Walk Me Home' });
    await questRow.waitFor();
    const questId = Number(await questRow.getAttribute('data-quest'));
    await page.reload();
    await openSection(page, 'Quests');
    await quests.locator(`tr[data-quest="${questId}"]`).click();
    const reopened = page.getByRole('region', { name: `Quest ${questId}` });
    expect(await reopened.getByLabel('Step 1 objective 1 kind', { exact: true }).inputValue()).toBe(
      'escort',
    );
    expect(
      await reopened.getByLabel('Step 1 objective 1 goal radius', { exact: true }).inputValue(),
    ).toBe('80');
    const quest = (
      await get<{ row: { steps: { objectives: unknown[] }[] } }>(
        page,
        `/content/quests.quest/${questId}`,
      )
    ).row;
    expect(quest.steps[0]!.objectives[0]).toMatchObject({
      kind: 'escort',
      npc: npcId,
      point: { map: mapId, x: 480, y: 240 },
      radius: 80,
    });
    expect(errors).toEqual([]);
    await page.close();
  });

  it(
    "sets a monster's aggro area in plain words, and a spawner's and a map rule's, and saves them",
    { timeout: 180_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await logIn(page);
      const mapId = (
        await get<{ rows: { row: { id: number } }[] }>(page, '/content/core-world.map')
      ).rows[0]!.row.id;
      const draft = { author: 'test' };
      await ts.server.content.saveDraft(
        regions,
        regions.schema.parse({ id: 9002, map: mapId, kind: 'town' }),
        draft,
      );
      await openSection(page, 'Monsters');
      const list = page.getByRole('region', { name: 'Monsters' });
      await list.getByRole('button', { name: 'New monster' }).click();
      const creator = page.getByRole('region', { name: 'Monster creator' });
      await creator.getByLabel('Monster name', { exact: true }).fill('Plaza Hound');
      await creator.getByLabel('Monster aggro', { exact: true }).selectOption('aggressive');
      // Round itself is the default: walks back home is on.
      expect(await creator.getByLabel('Monster aggro area', { exact: true }).inputValue()).toBe(
        'around_self',
      );
      expect(await creator.getByLabel('Monster return home', { exact: true }).isChecked()).toBe(
        true,
      );
      await creator.getByLabel('Monster aggro area', { exact: true }).selectOption('region');
      await creator.getByLabel('Monster aggro region', { exact: true }).selectOption('9002');
      await creator.getByLabel('Monster return home', { exact: true }).uncheck();
      await creator.getByRole('button', { name: 'Create monster' }).click();
      const made = list.locator('tbody tr', { hasText: 'Plaza Hound' });
      await made.waitFor();
      const id = Number(await made.getAttribute('data-mob'));
      await page.reload();
      await openSection(page, 'Monsters');
      await list.locator(`tr[data-mob="${id}"]`).click();
      const again = page.getByRole('region', { name: `Monster ${id}` });
      expect(await again.getByLabel('Monster aggro area', { exact: true }).inputValue()).toBe(
        'region',
      );
      expect(await again.getByLabel('Monster aggro region', { exact: true }).inputValue()).toBe(
        '9002',
      );
      expect(await again.getByLabel('Monster return home', { exact: true }).isChecked()).toBe(
        false,
      );
      expect(
        (await get<{ row: Record<string, unknown> }>(page, `/content/mobs.mob/${id}`)).row,
      ).toMatchObject({ aggro_area: 'region', aggro_region: 9002, return_home: false });
      // A fixed circle round home hides the region and keeps the radius.
      await again.getByLabel('Monster aggro area', { exact: true }).selectOption('around_home');
      expect(await again.getByLabel('Monster aggro region').count()).toBe(0);
      expect(await again.getByLabel('Monster aggro radius', { exact: true }).count()).toBe(1);

      // The spawner and map-rule rows take the same words, and the generic forms explain them.
      await ts.server.content.saveDraft(
        spawners,
        spawners.schema.parse({
          id: 9100,
          map: mapId,
          mob: id,
          aggro_area: 'around_home',
          return_home: 'no',
        }),
        draft,
      );
      await ts.server.content.saveDraft(
        mapRules,
        mapRules.schema.parse({
          map: mapId,
          aggro_area: 'region',
          aggro_region: 9002,
          return_home: 'yes',
        }),
        draft,
      );
      expect(
        (await get<{ row: Record<string, unknown> }>(page, '/content/mobs.spawner/9100')).row,
      ).toMatchObject({ aggro_area: 'around_home', return_home: 'no' });
      expect(
        (await get<{ row: Record<string, unknown> }>(page, `/content/mobs.map-rule/${mapId}`)).row,
      ).toMatchObject({ aggro_area: 'region', aggro_region: 9002, return_home: 'yes' });
      const schema = await get<{
        schema: { fields: Record<string, { description?: string }> };
      }>(page, '/types/mobs.spawner/schema');
      expect(schema.schema.fields.aggro_area?.description).toMatch(/follows the map rule/);
      expect(errors).toEqual([]);
      await page.close();
    },
  );
});
