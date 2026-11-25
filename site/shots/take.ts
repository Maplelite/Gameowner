/**
 * Takes the website's screenshots of the real game and the real editor.
 *
 * Run from the repository root:  pnpm tsx site/shots/take.ts            (all shots)
 *                                SHOTS=game-town,editor-map pnpm tsx site/shots/take.ts
 *
 * It starts a server on the opening world (test database, test accounts only), the game
 * client and the editor, drives them in a browser and saves each shot as a JPEG (quality 82,
 * deviceScaleFactor 2) next to this file. Nothing is drawn in code: every pixel is the game's
 * or the editor's own.
 */
import { mkdir, writeFile, copyFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { MobsApi } from '@mmorpg/module-mobs';
import type { MovementApi } from '@mmorpg/module-movement';
import { ITEMS, MAPS } from '@mmorpg/module-opening';
import { launchBrowser, startApp } from '../../tests/support/browser.js';
import { resetDatabase } from '../../tests/support/db.js';
import { testServer, type TestServer } from '../../tests/support/server.js';
import { TEST_PASSWORD, signUpWithTwoStep } from '../../tests/support/accounts.js';
import { openSection } from '../../tests/support/editor.js';

const root = resolve(import.meta.dirname, '../..');
const out = import.meta.dirname;
const only = process.env.SHOTS?.split(',').filter(Boolean);
const wants = (name: string) => !only || only.includes(name);
const report: { file: string; shows: string; width: number; height: number; bytes: number }[] = [];

let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
let editor: { url: string; close(): Promise<void> };
const bodies = new Map<number, EntityId>();
let apis: {
  chars: CharactersApi;
  combat: CombatApi;
  world: WorldApi;
  mobs: MobsApi;
  inventory: InventoryApi;
  movement: MovementApi;
};

const probe = defineModule({
  manifest: {
    id: 'site-shots-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      characters: '^0.1.0',
      combat: '^0.1.0',
      mobs: '^0.1.0',
      inventory: '^0.1.0',
      movement: '^0.1.0',
      'core-world': '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.mapChanged, (e) => {
      if (e.entity !== undefined) bodies.set(e.characterId, e.entity);
    });
  },
  start(c) {
    apis = {
      chars: c.modules.api<CharactersApi>('characters')!,
      combat: c.modules.api<CombatApi>('combat')!,
      world: c.modules.api<WorldApi>('core-world')!,
      mobs: c.modules.api<MobsApi>('mobs')!,
      inventory: c.modules.api<InventoryApi>('inventory')!,
      movement: c.modules.api<MovementApi>('movement')!,
    };
  },
});

const HIDE_CURSOR = `*, *::before, *::after { cursor: none !important; caret-color: transparent !important; }`;

/** Saves the page as a JPEG, quality 82, and records its size. */
async function shot(page: Page, name: string, shows: string, clip?: Locator): Promise<void> {
  await page.addStyleTag({ content: HIDE_CURSOR });
  const file = resolve(out, `${name}.jpg`);
  const buffer = clip
    ? await clip.screenshot({ type: 'jpeg', quality: 82, timeout: 120_000 })
    : await page.screenshot({
        type: 'jpeg',
        quality: 82,
        timeout: 120_000,
        animations: 'disabled',
      });
  await writeFile(file, buffer);
  const size = await jpegSize(file);
  const bytes = (await stat(file)).size;
  report.push({ file, shows, ...size, bytes });
  console.log(`shot ${name}: ${size.width}x${size.height}, ${Math.round(bytes / 1024)} KB`);
  if (bytes > 600 * 1024) console.log(`  WARNING ${name} is over 600 KB`);
}

async function jpegSize(file: string): Promise<{ width: number; height: number }> {
  const text = execFileSync('file', [file]).toString();
  const m = /, (\d+)x(\d+),/.exec(text) ?? /(\d+) ?x ?(\d+)/.exec(text);
  return { width: Number(m?.[1]), height: Number(m?.[2]) };
}

/** Lets the art arrive and the picture settle: network quiet, then a pause for animations. */
async function settle(page: Page, ms = 2500): Promise<void> {
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.waitForTimeout(ms);
}

async function createAccount(page: Page, email: string, touch = false): Promise<void> {
  const press = (l: Locator) => (touch ? l.tap() : l.click());
  await page.goto(client.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 90_000 });
  await press(page.getByRole('button', { name: 'New here? Create an account' }));
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await press(page.getByLabel('I accept the terms of service and the privacy policy'));
  await press(page.getByRole('button', { name: 'Create account', exact: true }));
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
}

/** Signs up, makes a character and plays it. Returns the page, the context and the id. */
async function join(
  email: string,
  name: string,
  options: BrowserContextOptions = { viewport: { width: 1280, height: 720 } },
  makeTest?: { job: string; level: 10 | 20 | 30 },
): Promise<{ page: Page; context: BrowserContext; id: number }> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`  [${name}] page error: ${e.message}`));
  const touch = !!options.hasTouch;
  const press = (l: Locator) => (touch ? l.tap() : l.click());
  await createAccount(page, email, touch);
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await press(page.getByRole('button', { name: 'Create', exact: true }));
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  const [me] = await ts.server.db.query<{ id: number }>(
    'SELECT id FROM characters WHERE name = $1',
    [name],
  );
  const id = me!.id;
  if (makeTest) {
    await ts.server.executeCommand('opening.test-character', {
      character: name,
      job: makeTest.job,
      level: makeTest.level,
    });
  }
  await press(row.getByRole('button', { name: 'Play' }));
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 60_000 });
  await page.locator(`#world[data-map="${MAPS.tidewick}"]`).waitFor({ timeout: 30_000 });
  return { page, context, id };
}

/** Closes the waking scene's message box, if it is up. */
async function skipNarration(page: Page): Promise<void> {
  const box = page.locator('#dialogue');
  await box.waitFor({ timeout: 25_000 }).catch(() => undefined);
  if (process.env.DEBUG_DIALOGUE) {
    console.log(
      await page.evaluate(
        `(() => { const e = document.elementFromPoint(640, 560); let n = e; const out = []; while (n && out.length < 5) { out.push(n.tagName + '#' + n.id + '.' + n.className); n = n.parentElement; } return out.join(' < ') + ' | ' + (document.getElementById('dialogue')?.outerHTML ?? 'no #dialogue').slice(0, 600); })()`,
      ),
    );
  }
  for (let i = 0; i < 40; i++) {
    if (!(await box.isVisible())) {
      // The scene may bring another page a moment later.
      await page.waitForTimeout(1200);
      if (!(await box.isVisible())) break;
    }
    const next = box.getByRole('button', { name: 'Next', exact: true });
    const target = (await next.count()) ? next : box.locator('#dialogue-close');
    await target.click({ timeout: 1500 }).catch(() => undefined);
    await page.waitForTimeout(300);
  }
}

const tile = (x: number, y: number) => ({ x: x * 32, y: y * 32 });

async function boot(): Promise<void> {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  const seeded = await ts.server.seedIfEmpty();
  if (!seeded) throw new Error('the opening world did not seed');
  const [b, c, e] = await Promise.all([
    launchBrowser(),
    startApp('client-web', ts.server.url()),
    startApp('editor', ts.server.url()),
  ]);
  browser = b;
  client = c;
  editor = e;
}

async function shutdown(): Promise<void> {
  await browser?.close().catch(() => undefined);
  await client?.close().catch(() => undefined);
  await editor?.close().catch(() => undefined);
  await ts?.server.stop().catch(() => undefined);
}

// ---------------------------------------------------------------------------------------------
// The game

async function gameShots(): Promise<void> {
  const PC = { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 };
  // Others in the town first, so the hero sees them.
  const crowd: { page: Page; context: BrowserContext; id: number }[] = [];
  const others: [string, string, string, 10 | 20 | 30][] = [
    ['tobin@example.com', 'Tobin', 'tollbearer', 20],
    ['wren@example.com', 'Wren', 'tracer', 20],
    ['jory@example.com', 'Jory', 'sparkbound', 10],
  ];
  for (const [email, name, job, level] of others) {
    crowd.push(
      await join(
        email,
        name,
        { viewport: { width: 480, height: 270 }, deviceScaleFactor: 1 },
        {
          job,
          level,
        },
      ),
    );
  }
  const hero = await join('mara@example.com', 'Mara', PC, { job: 'whetborn', level: 20 });
  const { page, id } = hero;
  for (const [item, quantity] of [
    [ITEMS.practiceBow, 1],
    [ITEMS.fishersGaff, 1],
    [ITEMS.orchardCudgel, 1],
    [ITEMS.petalTonic, 12],
  ] as const) {
    await ts.server.executeCommand('inventory.give', { character: id, item, quantity });
  }
  await skipNarration(page);
  for (const o of crowd) await skipNarration(o.page);

  // Put the others around the hero.
  const at = () => apis.world.position(bodies.get(id)!)!;
  for (let i = 0; i < 100 && !(bodies.get(id) && apis.world.position(bodies.get(id)!)); i++) {
    await page.waitForTimeout(100);
  }
  const here = at();
  const spots = [
    [150, -60],
    [-170, 40],
    [60, 130],
  ];
  crowd.forEach((o, i) => {
    apis.movement.teleport(bodies.get(o.id)!, here.x + spots[i]![0]!, here.y + spots[i]![1]!);
  });
  await page.mouse.move(5, 5);

  if (wants('game-town')) {
    await settle(page, 4000);
    await shot(
      page,
      'game-town',
      'The game on a PC in Tidewick, with the player and others around',
    );
  }

  // ---- windows: bag + equipment with an item card
  if (wants('game-bag')) {
    await page.keyboard.press('KeyI');
    const bag = page.locator('#inventory-bag');
    await bag.waitFor();
    await page.keyboard.press('KeyU');
    const gear = page.locator('#inventory-equipment');
    await gear.waitFor();
    await gear.locator('#equipment-doll[data-drawn="1"]').waitFor({ timeout: 15_000 });
    await settle(page, 2000);
    const slot = bag.locator('[data-bag]:not([data-item=""])').first();
    await slot.hover();
    await page
      .locator('#item-tip')
      .waitFor({ timeout: 8000 })
      .catch(() => undefined);
    await page.waitForTimeout(500);
    await shot(page, 'game-bag', 'The bag and equipment windows open, with an item card');
    await page.mouse.move(5, 5);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
  }

  if (wants('game-skills')) {
    await page.keyboard.press('KeyK');
    await page.locator('#skills-window').waitFor();
    await settle(page, 2000);
    await shot(page, 'game-skills', 'The skills window with the job tabs and skill tree');
    await page.keyboard.press('Escape');
  }

  // ---- combat on a field
  if (wants('game-combat')) {
    await fightShot(page, id);
  }

  for (const o of crowd) await o.context.close();
  await hero.context.close();

  if (wants('game-phone')) await phoneShot();
}

/** The game on a phone in landscape with the touch controls. */
async function phoneShot(): Promise<void> {
  const { page, context } = await join('pia@example.com', 'Pia', {
    viewport: { width: 844, height: 390 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
  });
  await skipNarration(page);
  await settle(page, 4000);
  await shot(page, 'game-phone', 'The game on a phone in landscape with the touch controls');
  await context.close();
}

// ---------------------------------------------------------------------------------------------
// The editor

async function editorShots(): Promise<void> {
  const EMAIL = 'site-admin@example.com';
  const { code } = await signUpWithTwoStep(ts, EMAIL);
  await ts.server.executeCommand('accounts.role', { email: EMAIL, role: 'admin' });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`  [editor] page error: ${e.message}`));
  await page.goto(editor.url);
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByLabel('Authenticator code').fill(code());
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: 'Log out' }).waitFor();

  // ---- map studio
  if (wants('editor-map') || wants('editor-3d')) {
    await openSection(page, 'Maps');
    const list = page.getByRole('complementary', { name: 'Map list' });
    await list.waitFor();
    await page.locator(`[data-map-row="${MAPS.tidewick}"]`).click();
    await page.getByTestId('map-canvas').waitFor({ timeout: 30_000 });
    const guide = page.getByRole('region', { name: 'How to use the map editor' });
    if (await guide.count()) await guide.getByRole('button', { name: 'Got it' }).click();
    await page
      .getByLabel('3D preview')
      .waitFor()
      .catch(() => undefined);
    await settle(page, 5000);
    await page.mouse.move(700, 880);
    await shot(
      page,
      'editor-map',
      'The map studio: map tree, tile palette, the map and its 3D view',
    );
  }

  // ---- database tabs
  if (wants('editor-items')) {
    await openSection(page, 'Items');
    const rows = page.locator('table.items-table tbody tr');
    await rows.first().waitFor();
    await rows
      .filter({ hasText: /[a-z_]+ \d+/ })
      .first()
      .click();
    await settle(page, 2500);
    await page.mouse.move(700, 880);
    await shot(
      page,
      'editor-items',
      'The Database window, Items tab: the picture list and the item form',
    );
  }
  if (wants('editor-monsters')) {
    await openSection(page, 'Monsters');
    await settle(page, 2500);
    await page
      .locator('.db-list tr, table tbody tr, [role="listbox"] [role="option"]')
      .nth(2)
      .click({ timeout: 3000 })
      .catch(() => undefined);
    await settle(page, 1500);
    await page.mouse.move(700, 880);
    await shot(page, 'editor-monsters', 'The Database window, Monsters tab');
  }
  if (wants('editor-skills')) {
    await openSection(page, 'Skills');
    await settle(page, 2500);
    await page.mouse.move(700, 880);
    await shot(page, 'editor-skills', 'The Database window, Skills tab');
  }
  if (wants('editor-quests')) {
    await openSection(page, 'Quests');
    await settle(page, 2500);
    await page
      .locator('table tbody tr, [role="option"]')
      .first()
      .click({ timeout: 3000 })
      .catch(() => undefined);
    await settle(page, 1500);
    await page.mouse.move(700, 880);
    await shot(page, 'editor-quests', 'The Database window, Quests tab');
  }
  if (wants('editor-events')) {
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Events', exact: true }).click();
    await settle(page, 3000);
    await page.mouse.move(700, 880);
    await shot(page, 'editor-events', 'The events editor');
  }

  // ---- publish: change an item, publish it, so the versions list has a row
  if (wants('editor-publish')) {
    await openSection(page, 'Items');
    const rows = page.locator('table.items-table tbody tr');
    await rows.first().waitFor();
    const first = rows.filter({ hasText: /[a-z_]+ \d+/ }).first();
    const id = Number(await first.getAttribute('data-item'));
    await first.click();
    const form = page.getByRole('region', { name: `Item ${id}` });
    const amount = form.getByLabel('Stat 1 amount', { exact: true });
    await amount.fill(String(Number(await amount.inputValue()) + 2));
    await form.getByRole('button', { name: 'Save item' }).click();
    await form.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Publish', exact: true }).first().click();
    await page.getByRole('button', { name: 'Validate' }).click();
    await page.getByText('No problems found.').waitFor();
    await page.getByLabel('Publish note').fill('Balance pass on starter gear');
    await page.locator('.publish-form').getByRole('button', { name: 'Publish' }).click();
    await page
      .getByRole('status')
      .filter({ hasText: /Published version \d+/ })
      .waitFor();
    await settle(page, 1500);
    await page.mouse.move(700, 880);
    await shot(page, 'editor-publish', 'The publish panel with the version history');
  }

  // ---- sprites
  if (wants('editor-sprites')) {
    await page.getByRole('button', { name: 'Sprites', exact: true }).click();
    await page.getByLabel('Preview', { exact: true }).waitFor({ timeout: 30_000 });
    await page
      .getByLabel('hat part', { exact: true })
      .selectOption('lpc.male.hat_hood_cloth')
      .catch(() => undefined);
    await page
      .getByLabel('cape_back part', { exact: true })
      .selectOption('lpc.male.cape_solid')
      .catch(() => undefined);
    await page
      .getByLabel('weapon_main part', { exact: true })
      .selectOption('lpc.male.weapon_sword_longsword.longsword')
      .catch(() => undefined);
    await settle(page, 4000);
    await page.mouse.move(700, 880);
    await shot(
      page,
      'editor-sprites',
      'The Sprites tab: paper-doll previewer with parts, palettes and animations',
    );
  }
  await context.close();
}

/** The two committed art shots, as JPEG. */
async function artCopies(): Promise<void> {
  for (const n of ['atmosphere', 'buildings']) {
    const file = resolve(out, `${n}.jpg`);
    execFileSync('convert', [resolve(root, `docs/art/${n}.png`), '-quality', '82', file]);
    const bytes = (await stat(file)).size;
    report.push({
      file,
      shows:
        n === 'atmosphere'
          ? 'Light, fog and shadows on the garden demo'
          : 'Buildings placed on a map',
      ...(await jpegSize(file)),
      bytes,
    });
  }
}

/** Takes the hero to Driftwood Beach and hits a monster; shoots a frame with damage numbers. */
async function fightShot(page: Page, id: number): Promise<void> {
  const space = apis.world.field(MAPS.orchard);
  apis.world.moveTo(bodies.get(id)!, space.id, tile(30, 60));
  await page.locator(`#world[data-map="${MAPS.orchard}"]`).waitFor({ timeout: 30_000 });
  await new Promise((r) => setTimeout(r, 4000));
  const live = () =>
    apis.mobs
      .mobsIn(space.id)
      .filter((e) => apis.combat.health(e) && !apis.combat.health(e)!.dead)
      .filter((e) => apis.world.position(e) && !apis.mobs.mobOf(e)?.def.mini_boss);
  const tough = live().sort((a, b) => apis.combat.health(b)!.max - apis.combat.health(a)!.max);
  console.log(`orchard monsters: ${tough.length}, toughest ${apis.combat.health(tough[0]!)?.max}`);
  const target = tough[0];
  if (target === undefined) throw new Error('no monster in the orchard');
  const tp = apis.world.position(target)!;
  apis.movement.teleport(bodies.get(id)!, tp.x - 40, tp.y);
  await page.mouse.move(5, 5);
  await settle(page, 1500);
  // Turn to face the monster (a short step to the right), then hit.
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(80);
  await page.keyboard.up('KeyD');
  const before = apis.combat.health(target)!.hp;
  await page.keyboard.press('KeyJ');
  await page.waitForTimeout(200);
  console.log(`monster hp ${before} -> ${apis.combat.health(target)?.hp}`);
  await shot(
    page,
    'game-combat',
    'Combat in the Old Orchard: a hit with its damage number, the HUD and the skill bar',
  );
}

// ---------------------------------------------------------------------------------------------

async function main(): Promise<void> {
  await mkdir(out, { recursive: true });
  await boot();
  try {
    if (!only || only.some((n) => n.startsWith('game'))) await gameShots();
    if (!only || only.some((n) => n.startsWith('editor'))) await editorShots();
    if (wants('art')) await artCopies();
  } finally {
    await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2));
    await shutdown();
  }
}

void copyFile;
main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
