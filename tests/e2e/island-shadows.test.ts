import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import { mapObjects, type WorldApi } from '@mmorpg/module-core-world';
import { MAPS, TIDEWICK_SPAWN } from '@mmorpg/module-opening';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';
import { decodePng } from '../support/png.js';

/**
 * One sun on the island beach (Driftwood Beach, sun from the east-south-east): the owner's
 * photo showed the character's shadow to the left of its feet and the rocks' shadows in a
 * wedge below and to the left. Here the beach is drawn in a browser with the game's own
 * content, and the darkening the sun's shadows add (a shot with them at a hair above zero
 * against the map's) is measured around the character's feet and around each rock's: all
 * must lie to the left, and none may reach in front of the foot line.
 */

const root = resolve(import.meta.dirname, '../..');
const T = 32;
/** Where the character stands, in tiles: by the shore rocks, with Tide Slimes about. */
const SPOT = { x: 30.5, y: 42.5 };
/** A copy of the last shots for the owner (rewritten each run, outside the repository). */
const OUT = process.env.SHADOW_SHOTS;
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const bodies = new Map<number, EntityId>();
let world: WorldApi;
const errors: string[] = [];

const probe = defineModule({
  manifest: {
    id: 'island-shadows-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { 'core-world': '^0.1.0' },
  },
  register(c) {
    c.events.on(standardEvents.mapChanged, (e) => {
      if (e.entity !== undefined) bodies.set(e.characterId, e.entity);
    });
  },
  start(c) {
    world = c.modules.api<WorldApi>('core-world')!;
  },
});

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
  if (OUT) await mkdir(OUT, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

const frames = (page: Page, n = 4) =>
  page.evaluate(
    `new Promise((done) => { let k = ${n}; const f = () => (--k <= 0 ? done() : requestAnimationFrame(f)); requestAnimationFrame(f); })`,
  );

type Foot = { name: string; kind: string; x: number; y: number; judged?: boolean };

/** The darkening around a foot: its centre of mass and how much of it lies in front. */
function measure(dark: Float32Array, w: number, h: number, foot: Foot, others: Foot[]) {
  let mass = 0;
  let mx = 0;
  let my = 0;
  let below = 0;
  for (let y = Math.max(0, Math.floor(foot.y) - 90); y < Math.min(h, foot.y + 40); y++) {
    for (let x = Math.max(0, Math.floor(foot.x) - 100); x < Math.min(w, foot.x + 45); x++) {
      // Each pixel belongs to the nearest foot, so neighbours' shadows do not count.
      const mine = Math.hypot(x - foot.x, (y - foot.y) * 1.3);
      if (others.some((o) => Math.hypot(x - o.x, (y - o.y) * 1.3) < mine)) continue;
      const d = dark[y * w + x]!;
      if (d <= 0) continue;
      mass += d;
      mx += d * (x - foot.x);
      my += d * (y - foot.y);
      if (y > foot.y + 3) below += d;
    }
  }
  return { mass, dx: mx / mass, dy: my / mass, below: below / mass };
}

it('throws the character, the rocks and the slimes shadows to the same side', async () => {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    // The sign-in screen's session check answers 401 before anyone has signed in.
    if (m.type() === 'error' && !m.text().includes('401')) errors.push(m.text());
  });
  await page.goto(client.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Email').fill('shadows@example.com');
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await page.getByLabel('I accept the terms of service and the privacy policy').check();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill('Shade');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const row = page.locator('.character[data-name="Shade"]');
  await row.waitFor();
  await row.getByRole('button', { name: 'Play' }).click();
  await page.locator('#world[data-character="Shade"]').waitFor({ timeout: 60_000 });
  await page.locator(`#world[data-map="${MAPS.shore}"]`).waitFor({ timeout: 30_000 });
  const [me] = await ts.server.db.query<{ id: number }>(
    "SELECT id FROM characters WHERE name = 'Shade'",
  );
  await expect.poll(() => bodies.get(me!.id)).toBeDefined();
  // Newcomers wake on the shore (owner, 20 November); the shadows are judged in Tidewick.
  world.moveTo(bodies.get(me!.id)!, world.field(MAPS.tidewick).id, TIDEWICK_SPAWN);
  await page.locator(`#world[data-map="${MAPS.tidewick}"]`).waitFor({ timeout: 30_000 });

  // Every object of the beach takes its own shadow; the rocks are the ones judged.
  const ROCK =
    /^(dark-stack|dark-rocks(-\d)?|rock-stack|sand-boulder(-2)?|sand-rocks|round-rock|mossy-boulder)$/;
  const objects = [...ts.server.content.snapshot().all(mapObjects).values()].filter(
    (o) => o.map === MAPS.beach,
  );
  expect(objects.filter((o) => ROCK.test(o.object)).length).toBeGreaterThan(10);

  ts.server.scheduler.start();
  world.moveTo(bodies.get(me!.id)!, world.field(MAPS.beach).id, { x: SPOT.x * T, y: SPOT.y * T });
  await page.locator(`#world[data-map="${MAPS.beach}"]`).waitFor({ timeout: 30_000 });
  await page
    .locator('#dialogue')
    .getByRole('button', { name: 'Close' })
    .click({ timeout: 1500 })
    .catch(() => undefined);
  await expect
    .poll(
      () =>
        page.evaluate(
          `(() => { const w = window.mmorpgDebug.world; return w.mapView !== undefined && window.mmorpgDebug.stage.atmosphere.active && Object.values(w.drawnBodies()).filter((b) => b.kind === 'sheet').length; })()`,
        ),
      { timeout: 60_000 },
    )
    .toBeGreaterThan(0);
  await page.waitForTimeout(4000);
  // Freeze the world and the client's clock, then keep only the canvas and the map's sun.
  ts.server.scheduler.stop();
  await page.waitForTimeout(500);
  await page.evaluate('window.mmorpgDebug.stage.timeScale = 0');
  await page.evaluate(`(() => {
    const canvas = document.getElementById('stage');
    for (const el of document.body.querySelectorAll('*'))
      if (el !== canvas && !el.contains(canvas)) el.style.visibility = 'hidden';
  })()`);
  const shoot = async (change: string) => {
    await page.evaluate(`(() => {
      const d = window.mmorpgDebug;
      d.__map ??= structuredClone(d.stage.atmosphere.settings);
      const s = structuredClone(d.__map);
      s.particles = [];
      ${change}
      d.stage.setAtmosphere(s, d.world.mapView);
    })()`);
    await frames(page, 6);
    return page.locator('#stage').screenshot();
  };
  const sun = await page.evaluate<{ azimuth: number; elevation: number; shadows: number }>(
    'window.mmorpgDebug.stage.atmosphere.settings.sun',
  );
  expect(sun).toMatchObject({ azimuth: 110, elevation: 45 });
  expect(sun.shadows).toBeGreaterThan(0);
  const withSun = await shoot('');
  const without = await shoot('s.sun.shadows = 0.0001;');
  if (OUT) {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(resolve(OUT, 'after.png'), withSun);
    await writeFile(resolve(OUT, 'after-no-shadows.png'), without);
  }

  // Where every character, monster and rock stands on the screen.
  const feet = await page.evaluate<Foot[]>(`(() => {
    const d = window.mmorpgDebug;
    const w = d.world;
    const view = d.stage.view;
    const ts = w.mapView.grid.size.tileSize;
    const scr = (x, y, z) => {
      const p = view.project({ x, y }, z);
      return [((p.x + 1) / 2) * innerWidth, ((1 - p.y) / 2) * innerHeight];
    };
    const out = [];
    for (const [entity, b] of w.drawn) {
      const c = b.sheet ? w.sheets.creatures.get(b.id) : w.characters.characters.get(b.id);
      if (!c) continue;
      const [x, y] = scr(c.x, c.y, c.z);
      out.push({ name: String(entity), kind: b.sheet ? 'monster' : 'player', x, y });
    }
    for (const o of ${JSON.stringify(objects.map((o) => ({ n: o.object, x: o.x, y: o.y, rock: ROCK.test(o.object) })))}) {
      const z = w.mapView.grid.heightAt(Math.floor(o.x / ts), Math.floor(o.y / ts));
      const [x, y] = scr(o.x, o.y, z);
      out.push({ name: o.n, kind: o.rock ? 'rock' : 'object', x, y });
    }
    return out.map((f) => ({ ...f, judged: f.x > 100 && f.x < innerWidth - 60 && f.y > 100 && f.y < innerHeight - 60 }));
  })()`);
  const a = decodePng(withSun);
  const b = decodePng(without);
  const dark = new Float32Array(a.width * a.height);
  for (let i = 0; i < dark.length; i++) {
    const lum = (img: typeof a) =>
      0.3 * img.rgba[i * 4]! + 0.59 * img.rgba[i * 4 + 1]! + 0.11 * img.rgba[i * 4 + 2]!;
    dark[i] = Math.max(0, lum(b) - lum(a) - 3);
  }
  // Every foot owns the shadow nearest it; only those well inside the screen are judged.
  const player = feet.find((f) => f.kind === 'player' && f.judged);
  const rocks = feet.filter((f) => f.kind === 'rock' && f.judged);
  expect(player).toBeDefined();
  expect(rocks.length).toBeGreaterThanOrEqual(2);
  const results = [player!, ...rocks].map((f) => ({
    f,
    ...measure(
      dark,
      a.width,
      a.height,
      f,
      feet.filter((o) => o !== f),
    ),
  }));
  for (const r of results) {
    // Enough shadow to judge.
    expect(r.mass, `${r.f.kind} ${r.f.name}`).toBeGreaterThan(300);
    // To the left (away from the sun in the east), and not up the screen more than along it.
    expect(r.dx, `${r.f.kind} ${r.f.name} dx`).toBeLessThan(-8);
    expect(Math.abs(r.dy), `${r.f.kind} ${r.f.name} dy`).toBeLessThan(-r.dx);
    // None of it in front of the foot line: the old wedge below a rock was 46-64% of it.
    expect(r.below, `${r.f.kind} ${r.f.name} below`).toBeLessThan(0.25);
  }
  expect(errors).toEqual([]);
  await context.close();
}, 300_000);
