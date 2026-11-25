import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { ClassesApi } from '@mmorpg/module-classes';
import type { CombatApi } from '@mmorpg/module-combat';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { MobsApi } from '@mmorpg/module-mobs';
import type { StatusEffectsApi } from '@mmorpg/module-status-effects';
import { maps, portals } from '@mmorpg/module-core-world';
import type { WorldApi } from '@mmorpg/module-core-world';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';
import { openSection, keepSidePanel3d } from '../support/editor.js';

/**
 * M5 acceptance (B5.10), the done-when: a hunting ground with three monster types and a class
 * with five skills, all made with the editor's own screens, and played. A staff member makes
 * a map (Maps, New map, painting, a portal from an existing map), three monsters (the
 * Monsters tab: picture, stats, drops), spawners for them on the map (the Spawner tool), a
 * class (the Classes tab) with five skills (the Skills tab: an attack, a heal that grows
 * with Spirit, a damage over time, a buff and a revive; the Classes tab adds two of them to
 * the job), and publishes. Then a player of that class walks to the map, learns the five
 * skills in the skill window, uses every one and kills each monster type for EXP and loot.
 * No content is written any other way: the server is only read, and the player's side (the
 * job, a fallen friend) is set up through the module APIs a quest or an event would use.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let editorApp: { url: string; close(): Promise<void> };
let gameApp: { url: string; close(): Promise<void> };
// A draft row, read loosely: the checks name the fields they care about.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
const DESIGNER = 'maya@example.com';
const HUNTER = 'hana@example.com';
const FRIEND = 'finn@example.com';

/** What the test reads and does at runtime, as a game's quest rewards or GM tools would. */
let apis: {
  chars: CharactersApi;
  classes: ClassesApi;
  combat: CombatApi;
  inventory: InventoryApi;
  mobs: MobsApi;
  statuses: StatusEffectsApi;
  world: WorldApi;
};
const kills: { mob: number; killer: EntityId | null }[] = [];
const casts: number[] = [];
const bodies = new Map<number, EntityId>();
const probe = defineModule({
  manifest: {
    id: 'm5-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      characters: '^0.1.0',
      classes: '^0.1.0',
      combat: '^0.1.0',
      inventory: '^0.1.0',
      mobs: '^0.1.0',
      'status-effects': '^0.1.0',
      'core-world': '^0.1.0',
      skills: '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.entityKilled, (e) => {
      if (e.mobId !== undefined) kills.push({ mob: e.mobId, killer: e.killer });
    });
    c.events.on(standardEvents.skillCastStarted, (e) => {
      casts.push(e.skillId);
    });
    c.events.on(standardEvents.mapChanged, (e) => {
      if (e.entity !== undefined) bodies.set(e.characterId, e.entity);
    });
  },
  start(c) {
    apis = {
      chars: c.modules.api<CharactersApi>('characters')!,
      classes: c.modules.api<ClassesApi>('classes')!,
      combat: c.modules.api<CombatApi>('combat')!,
      inventory: c.modules.api<InventoryApi>('inventory')!,
      mobs: c.modules.api<MobsApi>('mobs')!,
      statuses: c.modules.api<StatusEffectsApi>('status-effects')!,
      world: c.modules.api<WorldApi>('core-world')!,
    };
  },
});

/** The opening's town map, where new characters appear, and the new hunting ground. */
const TOWN = 10;
/** Where new characters wake: the shore beside the village (owner, 20 November). */
const START = 19;
const JOB = 50;

beforeAll(async () => {
  await resetDatabase();
  // The opening game, as `pnpm dev` seeds it and publishes it.
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  // The skill window lists skills not learned yet only when the game says so (B5.4e).
  await ts.server.settings.set('skills', { showUnlearned: 'all' });
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  await signUp(ts, DESIGNER);
  await ts.server.executeCommand('accounts.role', { email: DESIGNER, role: 'publisher' });
  await signUp(ts, HUNTER);
  await signUp(ts, FRIEND);
  [browser, editorApp, gameApp] = await Promise.all([
    launchBrowser(),
    startApp('editor', ts.server.url()),
    startApp('client-web', ts.server.url()),
  ]);
  await mkdir(dir, { recursive: true });
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await editorApp?.close();
  await gameApp?.close();
  await ts?.server.stop();
});

async function logIn(page: Page, email: string) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
}

/** The open map's view in the editor (the dev build's debug handle). */
const editorView = (page: Page) =>
  page.evaluate(
    () =>
      (
        globalThis as unknown as {
          mapEditorDebug: { view: { x: number; y: number; zoom: number } };
        }
      ).mapEditorDebug.view,
  );

/** The screen point of a map pixel, after centring the view on it with the minimap if needed. */
async function screenPoint(page: Page, px: number, py: number, mapSize: [number, number]) {
  const canvas = page.getByTestId('map-canvas');
  let box = (await canvas.boundingBox())!;
  let view = await editorView(page);
  const visible = () => {
    const x = (px - view.x) * view.zoom;
    const y = (py - view.y) * view.zoom;
    return x > 20 && y > 20 && x < box.width - 20 && y < box.height - 20;
  };
  if (!visible()) {
    const mini = (await page.getByLabel('Minimap').boundingBox())!;
    await page.mouse.click(
      mini.x + (px / mapSize[0]) * mini.width,
      mini.y + (py / mapSize[1]) * mini.height,
    );
    await page.waitForTimeout(300);
    box = (await canvas.boundingBox())!;
    view = await editorView(page);
  }
  return { x: box.x + (px - view.x) * view.zoom, y: box.y + (py - view.y) * view.zoom };
}

/** Gives a portal in the open map's list its target and label; fields save when left. */
async function aimPortal(page: Page, id: number, target: [number, number, number], label: string) {
  const [map, x, y] = target;
  const field = (name: string) => page.getByLabel(`Portal ${id} ${name}`, { exact: true });
  await field('target map').fill(String(map));
  await field('target x').fill(String(x));
  await field('target y').fill(String(y));
  await field('label').fill(label);
  await field('target map').focus();
  await expect
    .poll(async () => (await ts.server.content.draft(portals, id))?.row, { timeout: 10_000 })
    .toMatchObject({ target_map: map, target_x: x, target_y: y, label });
}

const fillCommit = async (input: Locator, value: string) => {
  await input.fill(value);
  await input.press('Tab');
};

describe('M5 acceptance (B5.10)', () => {
  it(
    'a hunting ground, three monsters and a class with five skills are made in the editor, and a player uses them',
    { timeout: 900_000 },
    async () => {
      const errors: string[] = [];
      const editor = await (
        await browser.newContext({ viewport: { width: 1500, height: 950 } })
      ).newPage();
      editor.on('pageerror', (e) => errors.push(`editor: ${e.message}`));
      await keepSidePanel3d(editor);
      await editor.goto(editorApp.url);
      await logIn(editor, DESIGNER);

      // ---- The map: New map, grass, a way in from the town ----
      await editor.getByRole('button', { name: 'Maps', exact: true }).click();
      await editor
        .getByRole('complementary', { name: 'Map list' })
        .getByRole('button', { name: 'New map' })
        .click();
      // The dialog offers the next free id: the opening's maps go up to 41.
      const GROUND = Number(await editor.getByLabel('Id', { exact: true }).inputValue());
      expect(GROUND).toBeGreaterThan(41);
      await editor.getByLabel('Name').fill('game.map.hunting');
      await editor.getByLabel('Width (tiles)').fill('24');
      await editor.getByLabel('Height (tiles)').fill('16');
      await editor.getByRole('button', { name: 'Create and open' }).click();
      const canvas = editor.getByTestId('map-canvas');
      await canvas.waitFor({ timeout: 30_000 });
      const tool = (name: string) =>
        editor
          .getByRole('radiogroup', { name: 'Tool' })
          .getByRole('radio', { name, exact: true })
          .click();
      await editor
        .getByRole('listbox', { name: 'Tiles' })
        .getByRole('option', { name: 'grass', exact: true })
        .click();
      await tool('Fill');
      const first = await screenPoint(editor, 40, 40, [24 * 32, 16 * 32]);
      await editor.mouse.click(first.x, first.y);
      // The way back to the town at the west end.
      await tool('Portal');
      const back = await screenPoint(editor, 2 * 32 + 16, 8 * 32 + 16, [24 * 32, 16 * 32]);
      await editor.mouse.click(back.x, back.y);
      await editor.locator('[data-portal]').waitFor();
      const backId = Number(
        await editor.locator('[data-portal]').first().getAttribute('data-portal'),
      );
      await aimPortal(editor, backId, [TOWN, 912, 784], 'game.portal.town');

      await editor.getByRole('button', { name: 'Save' }).click();
      await editor
        .getByRole('status')
        .filter({ hasText: /Saved \d+ chunks\./ })
        .waitFor();

      // ---- The town gets a portal into it, where new characters appear ----
      const kit = (await ts.server.content.draftRows('characters.starting-kit'))[0]!.row as {
        map_id: number;
        x: number;
        y: number;
      };
      expect(kit.map_id).toBe(START);
      await editor.getByRole('button', { name: 'Back to maps' }).click();
      await editor.locator(`[data-map-row="${START}"]`).click();
      await canvas.waitFor({ timeout: 30_000 });
      await tool('Portal');
      const before = new Set(
        await editor
          .locator('[data-portal]')
          .evaluateAll((l) => l.map((e) => e.getAttribute('data-portal'))),
      );
      const townMap = (await ts.server.content.draft(maps, START))!.row;
      const size: [number, number] = [
        townMap.width * townMap.tile_size,
        townMap.height * townMap.tile_size,
      ];
      const gate = await screenPoint(editor, kit.x, kit.y, size);
      await editor.mouse.click(gate.x, gate.y);
      await expect.poll(() => editor.locator('[data-portal]').count()).toBeGreaterThan(before.size);
      const ids = await editor
        .locator('[data-portal]')
        .evaluateAll((l) => l.map((e) => e.getAttribute('data-portal')!));
      const gateId = Number(ids.find((id) => !before.has(id)));
      await aimPortal(editor, gateId, [GROUND, 160, 400], 'game.portal.hunting');

      // ---- The classes: a new job, branching from the beginner ----
      await openSection(editor, 'Classes');
      const jobsTab = editor.getByRole('region', { name: 'Jobs' });
      await jobsTab.getByRole('button', { name: 'New job' }).click();
      const job = editor.getByRole('region', { name: 'Job', exact: true });
      // The generated form: a field per key, a parent that can be "none" (a base class).
      await job
        .locator('.field')
        .filter({ has: editor.locator('label[title="parent"]') })
        .getByLabel('none')
        .uncheck();
      for (const [field, value] of [
        ['id', String(JOB)],
        ['name', 'game.job.hunter'],
        ['tier', '1'],
        ['parent', '0'],
        ['advance_level', '1'],
        ['sp_on_advance', '5'],
      ] as const) {
        await fillCommit(job.locator(`#field-${field}`), value);
      }
      await job.getByRole('button', { name: 'Save', exact: true }).click();
      await expect
        .poll(async () =>
          (await ts.server.content.draftRows('classes.job')).some(
            (r) => (r.row as { id: number }).id === JOB,
          ),
        )
        .toBe(true);

      // ---- Three monsters: picture, stats, drops ----
      const monsters = [
        { name: 'Moss Slime', sheet: 'slime-green', hp: 30, exp: 12, item: 5001, gold: 3 },
        { name: 'Cave Bat', sheet: 'bat', hp: 40, exp: 15, item: 5002, gold: 4 },
        { name: 'Rock Beetle', sheet: 'beetle', hp: 55, exp: 20, item: 5003, gold: 5 },
      ];
      const mobIds: number[] = [];
      await openSection(editor, 'Monsters');
      const mobList = editor.getByRole('region', { name: 'Monsters' });
      for (const m of monsters) {
        await mobList.getByRole('button', { name: 'New monster' }).click();
        const creator = editor.getByRole('region', { name: 'Monster creator' });
        await creator.getByLabel('Monster name', { exact: true }).fill(m.name);
        await creator.locator(`[role="option"][title="${m.sheet}"]`).click();
        await creator.getByLabel('Monster level', { exact: true }).fill('1');
        await creator.getByLabel('Monster hp', { exact: true }).fill(String(m.hp));
        await creator.getByLabel('Monster exp', { exact: true }).fill(String(m.exp));
        await creator.getByLabel('Monster touch damage', { exact: true }).fill('0');
        await creator.getByLabel('Monster wander radius', { exact: true }).fill('0');
        await creator.getByLabel('Monster aggro', { exact: true }).selectOption('passive');
        // A stat of its own, a drop that always falls, and gold.
        await creator.getByLabel('Add a monster stat').selectOption('defense');
        await creator.getByLabel('Monster stat 1 value').fill('2');
        await creator.getByLabel('Add a drop').selectOption(String(m.item));
        await creator.getByLabel('Drop 1 chance %').fill('100');
        await creator.getByLabel('Gold chance %').fill('100');
        await creator.getByLabel('Gold least').fill('2');
        await creator.getByLabel('Gold most').fill(String(m.gold));
        await creator.getByRole('button', { name: 'Create monster' }).click();
        const saved = editor.getByRole('region', { name: /^Monster \d+$/ });
        await saved.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
        const id = Number((await saved.getAttribute('aria-label'))!.replace('Monster ', ''));
        mobIds.push(id);
        const row = (await ts.server.content.draftRows('mobs.mob')).find(
          (r) => (r.row as { id: number }).id === id,
        )!.row as Record<string, unknown>;
        expect(row).toMatchObject({
          sprite: `sheet:${m.sheet}`,
          hp: m.hp,
          exp: m.exp,
          aggro: 'passive',
          touch_damage: 0,
          stats: [{ stat: 'defense', value: 2 }],
          loot_table: `mob_${id}`,
        });
        const table = (await ts.server.content.draftRows('loot.table')).find(
          (r) => (r.row as { key: string }).key === `mob_${id}`,
        )!.row as Record<string, unknown>;
        expect(table).toMatchObject({
          gold_chance: 100,
          gold_min: 2,
          gold_max: m.gold,
          entries: [{ item: m.item, chance: 100, min: 1, max: 1 }],
        });
        await saved.getByRole('button', { name: 'Close' }).click();
      }

      // ---- Five skills for the class ----
      const skillIds: number[] = [];
      await openSection(editor, 'Skills');
      const skillList = editor.getByRole('region', { name: 'Skills' });
      /** Opens the creator and fills what every skill has; returns it with the id it will get. */
      const newSkill = async (o: {
        name: string;
        text: string;
        mp: number;
        cooldown: number;
        range: number;
        job?: boolean;
      }) => {
        await skillList.getByRole('button', { name: 'New skill' }).click();
        const creator = editor.getByRole('region', { name: 'Skill creator' });
        await creator.getByLabel('Skill name', { exact: true }).fill(o.name);
        await creator.getByLabel('Skill description', { exact: true }).fill(o.text);
        await creator.getByLabel('Skill MP cost', { exact: true }).fill(String(o.mp));
        await creator.getByLabel('Skill cooldown', { exact: true }).fill(String(o.cooldown));
        await creator.getByLabel('Skill range', { exact: true }).fill(String(o.range));
        if (o.job) await creator.getByLabel('Skill job', { exact: true }).selectOption(String(JOB));
        const id = Number(/#(\d+)/.exec(await creator.locator('header .muted').innerText())![1]);
        return { creator, id };
      };
      const createSkill = async (creator: Locator) => {
        await creator.getByRole('button', { name: 'Create skill' }).click();
        const saved = editor.getByRole('region', { name: /^Skill \d+$/ });
        await saved.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
        await saved.getByRole('button', { name: 'Close' }).click();
      };
      const skillRow = async (id: number) =>
        (await ts.server.content.draftRows('skills.skill')).find(
          (r) => (r.row as { id: number }).id === id,
        )!.row as Row;

      // 1. An attack: hits hard, in front of the caster.
      const strike = await newSkill({
        name: 'Ember Strike',
        text: 'A hard strike.',
        mp: 2,
        cooldown: 600,
        range: 100,
        job: true,
      });
      await strike.creator.getByLabel('Skill damage percent', { exact: true }).fill('400');
      await createSkill(strike.creator);
      skillIds.push(strike.id);
      expect(await skillRow(strike.id)).toMatchObject({
        job: JOB,
        cost: { mp: 2 },
        damage: { percent: 400 },
        targeting: { filter: 'enemy', range: 100 },
      });

      // 2. A heal that grows with Spirit: the preview shows the numbers worked out.
      const mend = await newSkill({
        name: 'Mending Light',
        text: 'Heals a friend.',
        mp: 3,
        cooldown: 1000,
        range: 160,
        job: true,
      });
      await mend.creator.getByRole('button', { name: 'Add a heal' }).click();
      await mend.creator
        .locator('#skill-effect-0-formula')
        .fill('heal_power * 2 + skill_level * 5');
      const healLine = mend.creator.locator('[data-preview="heal-0"]');
      await healLine.filter({ hasText: 'Heals 25 HP' }).waitFor();
      await mend.creator.getByLabel('Preview Spirit', { exact: true }).fill('20');
      await healLine.filter({ hasText: 'Heals 45 HP' }).waitFor();
      await createSkill(mend.creator);
      skillIds.push(mend.id);
      expect(await skillRow(mend.id)).toMatchObject({
        job: JOB,
        targeting: { filter: 'ally' },
        effects: [{ type: 'combat.heal', params: { formula: 'heal_power * 2 + skill_level * 5' } }],
      });

      // 3. A damage over time: a status of its own, made with the skill.
      const brand = await newSkill({
        name: 'Searing Brand',
        text: 'Burns the target.',
        mp: 3,
        cooldown: 1500,
        range: 100,
        job: true,
      });
      await brand.creator.getByRole('button', { name: 'Add a damage over time' }).click();
      const dotKey = `skill_${brand.id}_dot`;
      await brand.creator.getByLabel(`${dotKey} damage per tick`, { exact: true }).fill('8');
      await brand.creator.getByLabel(`${dotKey} lasts (seconds)`, { exact: true }).fill('6');
      await brand.creator
        .locator('[data-preview^="tick-damage"]')
        .filter({ hasText: '8 damage a tick' })
        .waitFor();
      await createSkill(brand.creator);
      skillIds.push(brand.id);
      expect(await skillRow(brand.id)).toMatchObject({
        job: JOB,
        effects: [{ type: 'status-effects.apply', params: { status: dotKey } }],
      });
      const dot = (await ts.server.content.draftRows('status-effects.status')).find(
        (r) => (r.row as { key: string }).key === dotKey,
      )!.row as Record<string, unknown>;
      expect(dot).toMatchObject({
        category: 'damage_over_time',
        duration_ms: 6000,
        tick_ms: 1000,
        tick_damage: 8,
      });

      // 4. A buff on the caster: Might up for a while (the Classes tab gives it to the job).
      const resolve5 = await newSkill({
        name: 'Iron Resolve',
        text: 'Raises Might for a while.',
        mp: 3,
        cooldown: 2000,
        range: 100,
      });
      await resolve5.creator.getByRole('button', { name: 'Add a buff' }).click();
      const buffKey = `skill_${resolve5.id}_buff`;
      await resolve5.creator
        .getByLabel(`${buffKey} stat 1 name`, { exact: true })
        .selectOption('might');
      await resolve5.creator.getByLabel(`${buffKey} stat 1 amount`, { exact: true }).fill('20');
      await resolve5.creator.getByLabel(`${buffKey} lasts (seconds)`, { exact: true }).fill('20');
      await createSkill(resolve5.creator);
      skillIds.push(resolve5.id);
      expect(await skillRow(resolve5.id)).toMatchObject({
        category: 'buff',
        targeting: { filter: 'self' },
        effects: [{ type: 'status-effects.apply', params: { status: buffKey } }],
      });
      expect(
        (await ts.server.content.draftRows('status-effects.status')).find(
          (r) => (r.row as { key: string }).key === buffKey,
        )!.row,
      ).toMatchObject({
        category: 'buff',
        duration_ms: 20_000,
        modifiers: [{ stat: 'might', stage: 'flat', value: 20 }],
      });

      // 5. A revive: wakes a fallen friend with half their HP.
      const wind = await newSkill({
        name: 'Second Wind',
        text: 'Wakes a fallen friend.',
        mp: 5,
        cooldown: 3000,
        range: 200,
      });
      await wind.creator.getByLabel('Revive share', { exact: true }).fill('50');
      await wind.creator
        .locator('[data-preview="revive"]')
        .filter({ hasText: 'Wakes a fallen ally with 50% of their HP' })
        .waitFor();
      await createSkill(wind.creator);
      skillIds.push(wind.id);
      expect(await skillRow(wind.id)).toMatchObject({
        revive: { hp_percent: 50 },
        targeting: { filter: 'ally' },
      });

      // ---- The class gets the last two skills from its own screen ----
      await openSection(editor, 'Classes');
      await editor.getByRole('button', { name: `Job ${JOB}`, exact: true }).click();
      const jobSkills = editor.getByRole('region', { name: 'Skills of this job' });
      await expect.poll(() => jobSkills.locator('li[data-skill]').count()).toBe(3);
      for (const id of [resolve5.id, wind.id]) {
        await jobSkills.getByLabel('Add a skill to this job').selectOption(String(id));
        await jobSkills.locator(`li[data-skill="${id}"]`).waitFor();
      }
      await expect.poll(() => jobSkills.locator('li[data-skill]').count()).toBe(5);
      for (const id of skillIds) expect((await skillRow(id)).job).toBe(JOB);

      // ---- Spawners: each monster in an area of the map, with the Spawner tool ----
      await editor.getByRole('button', { name: 'Maps', exact: true }).click();
      await editor.locator(`[data-map-row="${GROUND}"]`).click();
      await canvas.waitFor({ timeout: 30_000 });
      const mapSize: [number, number] = [24 * 32, 16 * 32];
      const areas: [[number, number], [number, number]][] = [
        [
          [3, 5],
          [6, 7],
        ],
        [
          [10, 5],
          [13, 7],
        ],
        [
          [17, 5],
          [20, 7],
        ],
      ];
      const spawnerRows = async () =>
        (await ts.server.content.draftRows('mobs.spawner'))
          .map((r) => r.row as Row)
          .filter((r) => r.map === GROUND);
      const spawnerIds: number[] = [];
      for (const [i, [from, to]] of areas.entries()) {
        await editor.getByLabel('Monster to spawn').selectOption(String(mobIds[i]));
        await expect.poll(() => editor.locator('[data-status="tool"]').innerText()).toBe('Spawner');
        const a = await screenPoint(editor, from[0] * 32 + 16, from[1] * 32 + 16, mapSize);
        const b = await screenPoint(editor, to[0] * 32 + 16, to[1] * 32 + 16, mapSize);
        await editor.mouse.move(a.x, a.y);
        await editor.mouse.down();
        await editor.mouse.move(b.x, b.y, { steps: 8 });
        await editor.mouse.up();
        await expect.poll(async () => (await spawnerRows()).length).toBe(i + 1);
        const row = (await spawnerRows())[i]!;
        spawnerIds.push(row.id);
        expect(row).toMatchObject({
          map: GROUND,
          mob: mobIds[i],
          x: from[0] * 32,
          y: from[1] * 32,
          width: (to[0] - from[0] + 1) * 32,
          height: (to[1] - from[1] + 1) * 32,
        });
      }
      // How many at a time and how fast they come back, from the spawner's own line.
      const list = editor.getByRole('list', { name: 'Spawners' });
      await expect.poll(() => list.locator('li[data-spawner]').count()).toBe(3);
      await fillCommit(editor.getByLabel(`Spawner ${spawnerIds[0]} count`, { exact: true }), '2');
      await fillCommit(
        editor.getByLabel(`Spawner ${spawnerIds[0]} respawn seconds`, { exact: true }),
        '3',
      );
      await expect
        .poll(async () => (await spawnerRows()).find((r) => r.id === spawnerIds[0]))
        .toMatchObject({ count: 2, respawn_ms: 3000 });
      await writeFile(resolve(dir, 'm5-editor-ground.png'), await editor.screenshot());

      // ---- Text for the new keys, then publish ----
      await openSection(editor, 'Text');
      await editor.getByLabel('Missing only').check();
      for (const [key, text] of [
        ['game.map.hunting', 'Hunting Ground'],
        ['game.portal.town', 'Back to the town'],
        ['game.portal.hunting', 'To the hunting ground'],
        ['game.job.hunter', 'Hunter'],
      ] as const) {
        const input = editor.getByLabel(`Text of ${key}`, { exact: true });
        await input.fill(text);
        await input.press('Enter');
        await editor
          .getByRole('status')
          .filter({ hasText: `Saved ${key} (en)` })
          .waitFor();
      }
      await editor.getByRole('button', { name: 'Publish', exact: true }).first().click();
      await editor.getByLabel('Publish note').fill('the hunting ground');
      await editor.locator('.publish-form').getByRole('button', { name: 'Publish' }).click();
      await editor
        .getByRole('status')
        .filter({ hasText: /Published version \d+/ })
        .waitFor();
      await editor.close();

      // ---- The players: Hana of the new class, and Finn, who will fall ----
      type Debug = {
        mmorpgDebug: {
          game: { getState(): { world?: { characterId: number } } };
          world: {
            net?: { self(): { x: number; y: number } | undefined };
            ground: { shown(): { id: number; item: number; x: number; y: number }[] };
          };
        };
      };
      const join = async (email: string, name: string): Promise<Page> => {
        const page = await (
          await browser.newContext({ viewport: { width: 960, height: 600 } })
        ).newPage();
        page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
        await page.goto(gameApp.url);
        await page
          .locator('#game[data-screen="login"]')
          .waitFor({ state: 'attached', timeout: 60_000 });
        await logIn(page, email);
        await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
        await page.locator('.slot-empty').first().click();
        await page.getByLabel('New character name').fill(name);
        await page.getByRole('button', { name: 'Create', exact: true }).click();
        await page
          .locator(`.character[data-name="${name}"]`)
          .getByRole('button', { name: 'Play' })
          .click();
        await page.locator('#world').waitFor({ timeout: 30_000 });
        await expect
          .poll(() => page.locator('#world').getAttribute('data-map'), { timeout: 30_000 })
          .toBe(String(START));
        return page;
      };
      const characterId = (page: Page) =>
        page.evaluate(
          () => (globalThis as unknown as Debug).mmorpgDebug.game.getState().world!.characterId,
        );
      /** Takes the portal that stands where new characters appear: it leads to the new map. */
      const enterGround = async (page: Page) => {
        const use = page.getByRole('button', { name: 'Use portal' });
        await expect
          .poll(() => use.textContent(), { timeout: 15_000 })
          .toContain('To the hunting ground');
        await use.click();
        await expect
          .poll(() => page.locator('#world').getAttribute('data-map'), { timeout: 15_000 })
          .toBe(String(GROUND));
      };

      const hana = await join(HUNTER, 'Hana');
      const hanaId = await characterId(hana);
      // The class is given as a quest reward or a teacher would give it; its skill points
      // (five, from the job's own setting) come with it.
      await apis.classes.service.setJob(hanaId, JOB);
      const finn = await join(FRIEND, 'Finn');
      const finnId = await characterId(finn);
      await enterGround(hana);
      await enterGround(finn);
      const me = () => apis.combat.entityOf(hanaId)!;
      const friend = () => apis.combat.entityOf(finnId)!;

      // The skill window: a tab for the Hunter, the five skills learned with its points.
      await hana.keyboard.press('KeyK');
      const window = hana.locator('#skills-window');
      await window.waitFor({ timeout: 15_000 });
      await expect.poll(() => window.locator('.skills-tab').count()).toBe(2);
      expect(await window.locator('.skills-tab').nth(1).textContent()).toBe('Hunter');
      await expect
        .poll(() => window.locator('#skills-points').getAttribute('data-points'))
        .toBe('5');
      for (const [slot, id] of skillIds.entries()) {
        const row = window.locator(`.skill-row[data-skill="${id}"]`);
        await row.waitFor();
        await row.locator('.skill-learn').click();
        await expect.poll(() => row.getAttribute('data-level')).toBe('1');
        // Dragged onto its slot of the skill bar (a computer has no bar button, B5.9k).
        const target = hana.locator(`#skill-bar .hud-slot[data-slot="${slot}"]`);
        await row.dragTo(target);
        await expect.poll(() => target.getAttribute('data-ref')).toBe(String(id));
      }
      await expect
        .poll(() => window.locator('#skills-points').getAttribute('data-points'))
        .toBe('0');
      await hana.keyboard.press('KeyK');
      await window.waitFor({ state: 'detached' });
      await writeFile(resolve(dir, 'm5-hunter.png'), await hana.screenshot());

      /** Presses a skill key now and then until the check holds: MP and cooldowns may wait. */
      const useSkill = async (
        key: string,
        skill: number,
        done: () => boolean | Promise<boolean>,
      ) => {
        const before = casts.filter((c) => c === skill).length;
        for (let i = 0; i < 30; i++) {
          await hana.keyboard.press(key);
          for (let t = 0; t < 12; t++) {
            if (await done()) return;
            await hana.waitForTimeout(100);
          }
        }
        throw new Error(
          `skill ${skill} (${key}) did not show its effect; cast ${casts.filter((c) => c === skill).length - before} times`,
        );
      };

      // 4. The buff: Might rises by 20 and the status is on the caster.
      const might = apis.chars.stats.value(hanaId, 'might');
      await useSkill('Digit4', skillIds[3]!, () => apis.statuses.has(me(), buffKey));
      expect(apis.chars.stats.value(hanaId, 'might')).toBe(might + 20);

      // 2. The heal: hurt first; it gives back at least heal power 2x + 5.
      apis.combat.damage(me(), 30, { source: null, kind: 'true' });
      const hurt = apis.combat.health(me())!.hp;
      await useSkill('Digit2', skillIds[1]!, () => apis.combat.health(me())!.hp >= hurt + 10);

      // 5. The revive: Finn falls, Hana wakes him with half his HP.
      apis.combat.damage(friend(), 100_000, { source: null, kind: 'true' });
      await expect.poll(() => apis.combat.health(friend())!.dead).toBe(true);
      await useSkill('Digit5', skillIds[4]!, () => !apis.combat.health(friend())!.dead);
      const woke = apis.combat.health(friend())!;
      expect(woke.hp).toBeGreaterThanOrEqual(Math.floor(woke.max * 0.45));
      expect(woke.hp).toBeLessThanOrEqual(Math.ceil(woke.max * 0.55) + 1);
      await finn.close();

      // ---- The hunt: each monster type in its own area, with EXP and loot ----
      const where = (e: EntityId) => apis.world.position(e)!;
      const gap = (a: { x: number; y: number }, b: { x: number; y: number }) =>
        Math.hypot(a.x - b.x, a.y - b.y);
      const alive = (e: EntityId) => {
        const h = apis.combat.health(e);
        return h !== undefined && !h.dead;
      };
      const live = (mob: number) =>
        apis.mobs
          .mobsIn(apis.world.spaceOf(me())!.id)
          .filter((e) => apis.mobs.mobOf(e)?.mob === mob && alive(e))
          .sort((a, b) => gap(where(me()), where(a)) - gap(where(me()), where(b)));
      const held = new Set<string>();
      const hold = async (keys: string[]) => {
        for (const k of [...held]) {
          if (!keys.includes(k)) {
            await hana.keyboard.up(k);
            held.delete(k);
          }
        }
        for (const k of keys) {
          if (!held.has(k)) {
            await hana.keyboard.down(k);
            held.add(k);
          }
        }
      };
      /** Walks until within `near` pixels of a point that may move, going round a block by a step aside. */
      const walkTo = async (to: () => { x: number; y: number } | undefined, near: number) => {
        const deadline = Date.now() + 40_000;
        let best = Infinity;
        let since = Date.now();
        for (;;) {
          const t = to();
          if (!t) break;
          const from = where(me());
          const d = gap(from, t);
          if (d <= near) break;
          if (Date.now() > deadline) throw new Error(`could not walk to ${t.x},${t.y}`);
          if (d < best - 4) [best, since] = [d, Date.now()];
          if (Date.now() - since > 1500) {
            await hold([Math.random() < 0.5 ? 'KeyA' : 'KeyD', 'KeyS']);
            await hana.waitForTimeout(300);
            [best, since] = [Infinity, Date.now()];
          }
          const keys: string[] = [];
          if (t.x - from.x > 6) keys.push('KeyD');
          else if (from.x - t.x > 6) keys.push('KeyA');
          if (t.y - from.y > 6) keys.push('KeyS');
          else if (from.y - t.y > 6) keys.push('KeyW');
          await hold(keys);
          await hana.waitForTimeout(40);
        }
        await hold([]);
      };
      /** Picks up everything on the ground (the item and the gold), nearest first. */
      const pickUp = async (item: number) => {
        const deadline = Date.now() + 25_000;
        const shown = () =>
          hana.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.ground.shown());
        for (;;) {
          const drops = (await shown()).sort((a, b) => gap(where(me()), a) - gap(where(me()), b));
          if (drops.length === 0 && (await apis.inventory.count(hanaId, item)) >= 1) return;
          if (Date.now() > deadline) throw new Error(`the drops were not picked up (${item})`);
          const drop = drops[0];
          if (!drop) {
            await hana.waitForTimeout(200);
            continue;
          }
          await walkTo(() => drop, 12);
          await hana.keyboard.press('KeyZ');
          await hana.waitForTimeout(300);
        }
      };

      let lastExp = await apis.chars.progress.progress(hanaId);
      let lastGold = await apis.chars.gold.balance(hanaId);
      for (const [i, m] of monsters.entries()) {
        const mob = mobIds[i]!;
        await expect.poll(() => live(mob).length, { timeout: 30_000 }).toBeGreaterThan(0);
        // The spawner's area is where its monsters stand.
        const area = areas[i]!;
        expect(where(live(mob)[0]!).x).toBeGreaterThanOrEqual(area[0][0] * 32 - 40);
        expect(where(live(mob)[0]!).x).toBeLessThanOrEqual((area[1][0] + 1) * 32 + 40);
        const deadline = Date.now() + 90_000;
        const killed = () => kills.some((k) => k.mob === mob && k.killer === me());
        let branded = i !== 2;
        while (!killed()) {
          if (Date.now() > deadline) throw new Error(`${m.name} did not die`);
          const target = live(mob)[0];
          if (!target) {
            await hana.waitForTimeout(200);
            continue;
          }
          await walkTo(() => (alive(target) ? where(target) : undefined), 34);
          if (!alive(target)) continue;
          if (!branded) {
            // 3. The damage over time: the status is on the monster and takes its HP.
            await useSkill('Digit3', skillIds[2]!, () => apis.statuses.has(target, dotKey));
            branded = true;
            const hp = apis.combat.health(target)!.hp;
            await expect
              .poll(() => !alive(target) || apis.combat.health(target)!.hp < hp, {
                timeout: 10_000,
              })
              .toBe(true);
            continue;
          }
          // 1. The attack: a basic swing (J) when the MP is short.
          await hana.keyboard.press('Digit1');
          await hana.waitForTimeout(450);
          await hana.keyboard.press('KeyJ');
          await hana.waitForTimeout(450);
        }
        await pickUp(m.item);
        const exp = await apis.chars.progress.progress(hanaId);
        expect(exp.level > lastExp.level || exp.exp > lastExp.exp).toBe(true);
        lastExp = exp;
        expect(await apis.chars.gold.balance(hanaId)).toBeGreaterThan(lastGold);
        lastGold = await apis.chars.gold.balance(hanaId);
        expect(await apis.inventory.count(hanaId, m.item)).toBeGreaterThanOrEqual(1);
      }
      // Every one of the five skills was cast, and each monster type fell to Hana.
      for (const id of skillIds) expect(casts).toContain(id);
      expect(new Set(kills.filter((k) => k.killer === me()).map((k) => k.mob))).toEqual(
        new Set(mobIds),
      );
      expect(errors).toEqual([]);
      await hana.close();
    },
  );
});
