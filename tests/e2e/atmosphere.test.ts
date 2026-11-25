import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Page } from 'playwright';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { decodePng, edgeEnergy, meanBrightness } from '../support/png.js';

/**
 * World atmosphere (B2.17) on the garden demo, the owner's garden shot rebuilt in LPC art:
 * each effect proven on screen by pixels, the CPU time per frame with every effect on,
 * and the shot saved for the owner. Software GL here, so small viewports and no fps.
 */

let browser: Browser;
let client: { url: string; close(): Promise<void> };
const TMP = resolve(import.meta.dirname, '../.tmp');
/** The owner's copy; rewritten only with UPDATE_ART=1, so a test run leaves docs alone. */
const ART = resolve(import.meta.dirname, '../../docs/art/atmosphere.png');
/**
 * The starter demo's map (ground, walls and flat overhead tiles; characters and objects
 * hidden) as the renderer drew it before B2.17, at 640 x 360: shot from the commit before
 * B2.17 (d61bcf0) with today's art copied into it, never from the renderer under test. A map
 * without atmosphere must draw these pixels exactly. Sprites are left out since B2.18, which
 * changed on purpose how a sprite meets a wall behind it (it takes the depth it would have
 * standing upright). If the starter map or its art changes, remake it the same way.
 */
const BEFORE = resolve(import.meta.dirname, 'golden/starter-before-atmosphere.png');

/** Page errors and console errors (a shader that fails to compile is one), per test. */
const errors: string[] = [];

beforeAll(async () => {
  [browser, client] = await Promise.all([
    launchBrowser(),
    startClientWeb(),
    mkdir(TMP, { recursive: true }),
  ]);
}, 60_000);

// Every shader variant compiles when an effect is first drawn: the errors are checked
// after each test, once all of them have drawn.
afterEach(async () => {
  const seen = errors.splice(0);
  await Promise.all(browser.contexts().map((c) => c.close()));
  expect(seen).toEqual([]);
});

afterAll(async () => {
  await browser?.close();
  await client?.close();
});

type Img = { width: number; height: number; rgba: Uint8Array };
type Rgb = [number, number, number];

const W = 640;
const H = 360;
const TILE = 32;
/** The garden's ground height, its camera pitch, and the fog colour of its shot. */
const GROUND = 16;
const PITCH = (50 * Math.PI) / 180;
const FOG: Rgb = [0xd4, 0xd6, 0xce];

/** A page that reports its errors to the test. */
async function open(options: BrowserContextOptions = {}): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: W, height: H }, ...options });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  return page;
}

/** The garden with no atmosphere, frozen in time, without characters or HUD. */
async function still(page: Page): Promise<void> {
  await page.goto(`${client.url}?demo=garden&crowd=0&atmosphere=off`);
  await page
    .locator('#hud')
    .filter({ hasText: /[1-9]\d* draws/ })
    .waitFor({ state: 'attached', timeout: 30_000 });
  await page.evaluate(`(() => {
    const d = window.mmorpgDebug;
    d.characters.group.visible = false;
    d.stage.timeScale = 0;
    document.getElementById('ui').style.display = 'none';
  })()`);
}

/** Lets a few frames draw. */
const frames = (page: Page) =>
  page.evaluate(
    'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))))',
  );

/** Sets the atmosphere (map-row data, null for none), lets it draw, and shoots the canvas. */
async function shoot(page: Page, atmosphere: unknown): Promise<Img> {
  await page.evaluate(`window.mmorpgDebug.atmosphere(${JSON.stringify(atmosphere)})`);
  await frames(page);
  return decodePng(await page.locator('#stage').screenshot());
}

/** Where a map point (pixels, height z) lands on the canvas. */
async function screen(page: Page, x: number, y: number, z: number): Promise<[number, number]> {
  const ndc = (await page.evaluate(
    `window.mmorpgDebug.stage.view.project({ x: ${x}, y: ${y} }, ${z})`,
  )) as { x: number; y: number };
  const { width, height } = page.viewportSize()!;
  return [Math.round(((ndc.x + 1) / 2) * width), Math.round(((1 - ndc.y) / 2) * height)];
}

/**
 * Where a point on an object's sprite lands: `up` pixels up the sprite from its foot at map
 * (x, y), which leans back with the camera.
 */
const onSprite = (page: Page, x: number, y: number, up: number) =>
  screen(page, x, y - up * Math.sin(PITCH), GROUND + up * Math.cos(PITCH));

/** Mean colour of a square around a canvas point. */
function colour(img: Img, [cx, cy]: [number, number], r = 3): Rgb {
  let [red, green, blue, n] = [0, 0, 0, 0];
  for (let y = Math.max(0, cy - r); y <= Math.min(img.height - 1, cy + r); y++)
    for (let x = Math.max(0, cx - r); x <= Math.min(img.width - 1, cx + r); x++) {
      const i = (y * img.width + x) * 4;
      red += img.rgba[i]!;
      green += img.rgba[i + 1]!;
      blue += img.rgba[i + 2]!;
      n++;
    }
  return [red / n, green / n, blue / n];
}

/** A rectangle of the image, as an image of its own. */
function crop(img: Img, x0: number, y0: number, x1: number, y1: number): Img {
  const [a, b] = [Math.max(0, x0), Math.min(img.width, x1)];
  const [c, d] = [Math.max(0, y0), Math.min(img.height, y1)];
  const rgba = new Uint8Array((b - a) * (d - c) * 4);
  for (let y = c; y < d; y++)
    rgba.set(
      img.rgba.subarray((y * img.width + a) * 4, (y * img.width + b) * 4),
      (y - c) * (b - a) * 4,
    );
  return { width: b - a, height: d - c, rgba };
}

const band = (img: Img, y0: number, y1: number) => crop(img, 0, y0, img.width, y1);
const pixel = (img: Img, x: number, y: number): Rgb => {
  const i = (y * img.width + x) * 4;
  return [img.rgba[i]!, img.rgba[i + 1]!, img.rgba[i + 2]!];
};
const mean = (img: Img): Rgb => colour(img, [img.width >> 1, img.height >> 1], 1e6);
const lum = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const dist = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const saturation = (c: Rgb) => Math.max(...c) - Math.min(...c);
/** How far a point went from its plain colour toward the fog: 0 none, 1 all the way. */
const fogged = (off: Img, on: Img, p: [number, number]) => {
  const [x, y] = [colour(off, p, 1), colour(on, p, 1)];
  return dist(x, y) / Math.max(1, dist(x, FOG));
};
/** Pixels whose luminance differs between two shots by more than `by`. */
function changed(a: Img, b: Img, by: number): number {
  let n = 0;
  for (let y = 0; y < a.height; y++)
    for (let x = 0; x < a.width; x++)
      if (Math.abs(lum(pixel(a, x, y)) - lum(pixel(b, x, y))) > by) n++;
  return n;
}

/** The garden's fog (its shot) and its sun, alone. */
const GARDEN_FOG = {
  color: '#d4d6ce',
  density: 0.45,
  start: 4.5,
  height: 2.5,
  max: 0.88,
};

describe('world atmosphere (B2.17)', () => {
  it(
    'draws a map without settings exactly as the renderer did before B2.17',
    { timeout: 90_000 },
    async () => {
      // The starter demo, frozen the way the old renderer was shot (it had no time scale).
      // To remake the picture: `git archive d61bcf0` into a folder, give it this checkout's
      // node_modules and packages/client-web/public/assets, serve its client and shoot this.
      const page = await open();
      await page.goto(`${client.url}?demo&focus=1024,780`);
      await page
        .locator('#hud')
        .filter({ hasText: /[1-9]\d* draws/ })
        .waitFor({ state: 'attached', timeout: 30_000 });
      await page.evaluate(`(() => {
        const d = window.mmorpgDebug;
        d.characters.group.visible = false;
        d.objects.group.visible = false;
        d.map.setTime(0);
        d.map.setTime = () => {};
        document.getElementById('ui').style.display = 'none';
      })()`);
      await frames(page);
      const now = decodePng(await page.locator('#stage').screenshot());
      const before = decodePng(await readFile(BEFORE));
      await writeFile(resolve(TMP, 'atmosphere-before.png'), await page.screenshot());
      expect([now.width, now.height]).toEqual([before.width, before.height]);
      expect(Buffer.compare(Buffer.from(now.rgba), Buffer.from(before.rgba))).toBe(0);

      // Every effect at its off value: nothing of the atmosphere draws or changes a pixel.
      const garden = await open();
      await still(garden);
      const none = await shoot(garden, null);
      const off = await shoot(garden, { fog: { color: '#ff0000' }, sun: { azimuth: 10 } });
      expect(Buffer.compare(Buffer.from(none.rgba), Buffer.from(off.rgba))).toBe(0);
    },
  );

  it(
    'fades the far ground and sprites into the fog colour, thinning upward, near ground clear',
    { timeout: 90_000 },
    async () => {
      const page = await open();
      await still(page);
      const off = await shoot(page, null);
      const on = await shoot(page, { fog: GARDEN_FOG });
      await writeFile(resolve(TMP, 'atmosphere-fog.png'), await page.screenshot());
      // The far lawn at the mansion's foot, about seven tiles behind the player.
      const far = await screen(page, 20.5 * TILE, 7.5 * TILE, GROUND);
      const [a, b] = [colour(off, far), colour(on, far)];
      expect(dist(b, FOG)).toBeLessThan(dist(a, FOG) * 0.5);
      expect(saturation(b)).toBeLessThan(saturation(a) * 0.5);
      // A sprite there (a cypress in a planter) fades like the ground under it.
      const tree = await screen(page, 13.5 * TILE, 7.9 * TILE, GROUND + 30);
      expect(dist(colour(on, tree), FOG)).toBeLessThan(dist(colour(off, tree), FOG) * 0.5);
      // Around the player the ground stays clear.
      const near = await screen(page, 20.5 * TILE, 15 * TILE, GROUND);
      expect(dist(colour(on, near), colour(off, near))).toBeLessThan(10);

      // Height fog: the mansion's wall 80 pixels up, and the path in front of it at the
      // same view depth (south by 80 x tan(pitch)). Only height tells them apart.
      const x = 20.5 * TILE;
      const wall = await screen(page, x, 7 * TILE - 1, GROUND + 80);
      const path = await screen(page, x, 7 * TILE - 1 + 80 * Math.tan(PITCH), GROUND);
      const thins = await shoot(page, { fog: { ...GARDEN_FOG, start: 1 } });
      expect(fogged(off, thins, path)).toBeGreaterThan(0.5);
      expect(fogged(off, thins, wall)).toBeLessThan(fogged(off, thins, path) - 0.25);
      const even = await shoot(page, { fog: { ...GARDEN_FOG, start: 1, height: 0 } });
      expect(Math.abs(fogged(off, even, wall) - fogged(off, even, path))).toBeLessThan(0.12);

      // Ground mist: no distance fog, yet the lawn by the player is misty, the wall top not.
      const mist = await shoot(page, { fog: { color: '#d4d6ce', ground: 0.6, height: 1 } });
      await writeFile(resolve(TMP, 'atmosphere-mist.png'), await page.screenshot());
      expect(fogged(off, mist, near)).toBeGreaterThan(0.35);
      expect(fogged(off, mist, wall)).toBeLessThan(0.15);
    },
  );

  it(
    'fogs blob and baked shadows with the ground, so no dark patch floats in the mist',
    { timeout: 90_000 },
    async () => {
      const page = await open();
      await still(page);
      // Each shot with and without the soft shadow batches (moved off the camera's layer).
      const soft = (shown: boolean) =>
        page.evaluate(`(() => {
          const o = window.mmorpgDebug.objects;
          for (const b of [o.shadows, o.blobs]) b.mesh.layers.set(${shown ? 0 : 9});
        })()`);
      const plain = await shoot(page, null);
      await soft(false);
      const plainBare = await shoot(page, null);
      const misty = await shoot(page, { fog: GARDEN_FOG });
      await soft(true);
      const mistyShadowed = await shoot(page, { fog: GARDEN_FOG });
      // The baked shadows of the trees and planters in the far third of the view.
      let [n, before, after] = [0, 0, 0];
      for (let y = 0; y < H / 3; y++)
        for (let x = 0; x < W; x++) {
          const dark = lum(pixel(plainBare, x, y)) - lum(pixel(plain, x, y));
          if (dark < 12) continue;
          n++;
          before += dark;
          after += lum(pixel(misty, x, y)) - lum(pixel(mistyShadowed, x, y));
        }
      expect(n).toBeGreaterThan(50);
      // Fog takes most of their darkness away, as it does the ground's colour.
      expect(after / n).toBeLessThan((before / n) * 0.6);
    },
  );

  it(
    'darkens the ground on the shadow side of walls, objects and characters, and shades walls',
    { timeout: 90_000 },
    async () => {
      const page = await open();
      await still(page);
      const off = await shoot(page, null);
      // Sun from the west, low: the hedge along the lawn's west side shadows the lawn east of it.
      const on = await shoot(page, { sun: { azimuth: 270, elevation: 35, shadows: 0.6 } });
      await writeFile(resolve(TMP, 'atmosphere-shadows.png'), await page.screenshot());
      const shade = await screen(page, 6.4 * TILE, 12 * TILE, GROUND);
      const sunny = await screen(page, 8.5 * TILE, 14 * TILE, GROUND);
      expect(lum(colour(on, shade))).toBeLessThan(lum(colour(off, shade)) * 0.8);
      expect(Math.abs(lum(colour(on, sunny)) - lum(colour(off, sunny)))).toBeLessThan(6);
      // Wall shading: the hedge's east face looks away from a western sun.
      const shaded = await shoot(page, { sun: { azimuth: 270, shading: 1 } });
      const face = await screen(page, 6 * TILE + 0.5, 12 * TILE, GROUND + 14);
      expect(lum(colour(shaded, face, 1))).toBeLessThan(lum(colour(off, face, 1)) * 0.75);
      // Standing sprites cast their outline: the lawn east of a tall hedge in a planter.
      // (Its shadow starts at the foot line and runs north of it, so the probe is a little north.)
      const behind = await screen(page, 7.9 * TILE, 10 * TILE - 8, GROUND);
      expect(lum(colour(on, behind, 2))).toBeLessThan(lum(colour(off, behind, 2)) * 0.85);

      // Characters cast too: the player, once drawn, shadows the lawn east of its feet
      // (past the blob shadow it has without a sun).
      await page.evaluate('window.mmorpgDebug.characters.group.visible = true');
      await expect
        .poll(() => page.evaluate('window.mmorpgDebug.characters.pendingBakes'), {
          timeout: 30_000,
        })
        .toBe(0);
      const alone = await shoot(page, null);
      const cast = await shoot(page, { sun: { azimuth: 270, elevation: 35, shadows: 0.6 } });
      // A shadow starts at the feet's line and runs behind (north of) it, never in front: the
      // body's half that would be in front is laid on the line, so the probe sits north of it.
      const east = await screen(page, 20 * TILE + 40, 14.5 * TILE - 16, GROUND);
      expect(lum(colour(cast, east, 2))).toBeLessThan(lum(colour(alone, east, 2)) * 0.85);
    },
  );

  it(
    'glows emissive tiles and lamp heads in their own colours with a halo, and lights the ground',
    { timeout: 90_000 },
    async () => {
      const page = await open();
      await still(page);
      const off = await shoot(page, null);
      const on = await shoot(page, { glow: { bloom: 1.2, radius: 0.4 } });
      await writeFile(resolve(TMP, 'atmosphere-glow.png'), await page.screenshot());
      const soft = await shoot(page, { glow: { bloom: 0.3, radius: 0.4 } });
      // The lit window columns (tiles 16-17) on the mansion's front, and the plain wall beside.
      const window = await screen(page, 17 * TILE, 7 * TILE - 1, GROUND + 48);
      const halo = await screen(page, 18 * TILE + 4, 7 * TILE - 1, GROUND + 48);
      const plain = await screen(page, 20 * TILE, 7 * TILE - 1, GROUND + 48);
      expect(lum(colour(on, window, 2))).toBeGreaterThan(lum(colour(off, window, 2)) + 20);
      expect(lum(colour(on, halo, 1))).toBeGreaterThan(lum(colour(off, halo, 1)) + 20);
      expect(Math.abs(lum(colour(on, plain, 1)) - lum(colour(off, plain, 1)))).toBeLessThan(6);
      // The windows keep their art in a gentle bloom: their orange sills stay orange (in the
      // window column with no lamp in front of it).
      const [left, wallTop] = await screen(page, 16 * TILE + 2, 7 * TILE - 1, GROUND + 92);
      const [right, wallFoot] = await screen(page, 17 * TILE - 2, 7 * TILE - 1, GROUND + 4);
      let [sills, orange] = [0, 0];
      for (let y = wallTop; y < wallFoot; y++)
        for (let x = left; x < right; x++) {
          const [r, g, b] = pixel(off, x, y);
          if (r < g + 40 || r < b + 80) continue;
          sills++;
          const [r2, , b2] = pixel(soft, x, y);
          if (r2 > b2 + 60) orange++;
        }
      expect(sills).toBeGreaterThan(10);
      expect(orange / sills).toBeGreaterThan(0.8);
      // A lamp head (its object glow) on the plaza lights up too.
      const head = (await page.evaluate(
        `window.mmorpgDebug.objects.atlas.objects['lamp-post']`,
      )) as { sprite: { y: number; h: number }; glow: { y: number; h: number } };
      const up = head.sprite.h - (head.glow.y + head.glow.h / 2 - head.sprite.y);
      const lamp = await onSprite(page, 17.5 * TILE, 22.2 * TILE, up);
      expect(lum(colour(on, lamp, 1))).toBeGreaterThan(lum(colour(off, lamp, 1)) + 15);

      // Object lights: a pool of warm light on the paving around a plaza lamp, which keeps
      // the paving's texture and is not washed out.
      const lit = await shoot(page, { glow: { lights: 1 } });
      const pool = await screen(page, 18.2 * TILE, 22.2 * TILE, GROUND);
      expect(lum(colour(lit, pool))).toBeGreaterThan(lum(colour(off, pool)) + 12);
      expect(lum(colour(lit, pool))).toBeLessThan(235);
      const [px, py] = pool;
      const texture = (img: Img) => edgeEnergy(crop(img, px - 12, py - 6, px + 12, py + 6));
      expect(texture(lit)).toBeGreaterThan(texture(off) * 0.8);
      // And beams from the twin lamps by the door: drawn, they brighten pixels.
      await page.evaluate('window.mmorpgDebug.objects.lights.beams.geometry.instanceCount = 0');
      const unbeamed = await shoot(page, { glow: { lights: 1 } });
      expect(changed(lit, unbeamed, 6)).toBeGreaterThan(30);
    },
  );

  it(
    'blurs by depth: the far back and the near front go soft, the player band stays sharp',
    { timeout: 90_000 },
    async () => {
      const page = await open();
      await still(page);
      const off = await shoot(page, null);
      const on = await shoot(page, { depth_of_field: { blur: 8, near: 3, far: 3, range: 6 } });
      await writeFile(resolve(TMP, 'atmosphere-dof.png'), await page.screenshot());
      const energy = (img: Img, y0: number, y1: number) => edgeEnergy(band(img, y0, y1));
      // Far back (top) and near front (bottom) lose detail; the middle keeps it.
      expect(energy(on, 0, 50)).toBeLessThan(energy(off, 0, 50) * 0.75);
      expect(energy(on, H - 40, H)).toBeLessThan(energy(off, H - 40, H) * 0.8);
      const [, mid] = await screen(page, 20.5 * TILE, 14.5 * TILE, GROUND);
      expect(energy(on, mid - 15, mid + 15)).toBeGreaterThan(
        energy(off, mid - 15, mid + 15) * 0.85,
      );
      // The post-processing path keeps colours: the sharp band's brightness is unchanged.
      expect(
        Math.abs(
          meanBrightness(band(on, mid - 15, mid + 15)) -
            meanBrightness(band(off, mid - 15, mid + 15)),
        ),
      ).toBeLessThan(4);

      // By depth, not by screen row: with the focus on a tall hedge in a planter, its top
      // (which stands at the focus's depth) stays sharp while the lawn beside it, on the
      // same rows but farther back, goes soft. A screen band would treat both alike.
      const foot = { x: 7 * TILE, y: 10 * TILE };
      await page.evaluate(`window.mmorpgDebug.stage.view.snap(${JSON.stringify(foot)}, ${GROUND})`);
      const flat = await shoot(page, null);
      const tight = await shoot(page, {
        depth_of_field: { blur: 8, near: 0.5, far: 0.5, range: 1.5 },
      });
      await writeFile(resolve(TMP, 'atmosphere-dof-depth.png'), await page.screenshot());
      const [x0, top] = await onSprite(page, foot.x - 10, foot.y, 70);
      const [x1, low] = await onSprite(page, foot.x + 10, foot.y, 40);
      const hedge = (img: Img) => edgeEnergy(crop(img, x0, top, x1, low));
      const lawn = (img: Img) => edgeEnergy(crop(img, x1 + 30, top, x1 + 120, low));
      expect(hedge(tight)).toBeGreaterThan(hedge(flat) * 0.8);
      expect(lawn(tight)).toBeLessThan(lawn(flat) * 0.6);
    },
  );

  it(
    'casts light shafts from the sun through the far mist, breathing, none over clear ground',
    { timeout: 90_000 },
    async () => {
      const page = await open();
      await still(page);
      const fog = await shoot(page, { fog: GARDEN_FOG });
      const rays = (azimuth: number, breathing = 0.15) => ({
        fog: GARDEN_FOG,
        sun: { azimuth, elevation: 25 },
        shafts: { intensity: 0.8, beams: 4, breathing },
      });
      const west = await shoot(page, rays(250));
      await writeFile(resolve(TMP, 'atmosphere-shafts.png'), await page.screenshot());
      // The top of the view brightens, in beams: some columns far more than others.
      const top = (img: Img) => band(img, 0, 60);
      expect(lum(mean(top(west)))).toBeGreaterThan(lum(mean(top(fog))) + 4);
      const lift = (img: Img, x: number, y: number) =>
        lum(colour(img, [x, y], 3)) - lum(colour(fog, [x, y], 3));
      const columns = (img: Img) =>
        Array.from({ length: 16 }, (_, i) => lift(img, Math.round((i + 0.5) * (W / 16)), 30));
      expect(Math.max(...columns(west)) - Math.min(...columns(west))).toBeGreaterThan(8);
      const near = await screen(page, 20.5 * TILE, 15 * TILE, GROUND);
      expect(dist(colour(west, near), colour(fog, near))).toBeLessThan(8);
      // Without fog they show in the far back only, not in stripes over the near ground.
      const clear = await shoot(page, null);
      const bare = await shoot(page, { ...rays(250), fog: undefined });
      expect(dist(colour(bare, near), colour(clear, near))).toBeLessThan(6);
      expect(changed(bare, clear, 4)).toBeGreaterThan(2000);

      // They slant along the sun: from the top left with the sun in the west, from the top
      // right with it in the east. Each beam lies further right lower down, or further left.
      const slant = (img: Img) => {
        const row = (y: number) => Array.from({ length: W }, (_, x) => lift(img, x, y));
        const [a, b] = [row(12), row(48)];
        let best = 0;
        let score = -Infinity;
        for (let s = -60; s <= 60; s++) {
          let sum = 0;
          for (let x = 70; x < W - 70; x++) sum += a[x]! * b[x + s]!;
          if (sum > score) [best, score] = [s, sum];
        }
        return best;
      };
      const east = await shoot(page, rays(110));
      expect(slant(west)).toBeGreaterThan(0);
      expect(slant(east)).toBeLessThan(0);

      // They breathe: a few seconds later each beam is brighter or dimmer. Each beam has
      // its own phase, so the scene is shot a few times over one breath (about 9 s): the
      // clock, frozen soon after the page opens (since B2.19 the first frame moves by one
      // frame, not by the time the page took to load), must not land on a moment where the
      // beams happen to look alike.
      const now = columns(await shoot(page, rays(250, 1)));
      let shift = 0;
      for (let i = 0; i < 3; i++) {
        await page.evaluate('window.mmorpgDebug.stage.atmosphere.time += 2');
        const later = columns(await shoot(page, rays(250, 1)));
        shift = Math.max(shift, ...later.map((v, c) => Math.abs(v - now[c]!)));
      }
      expect(shift).toBeGreaterThan(4);
    },
  );

  it(
    'drifts dust motes, fireflies, LPC leaves and petals, each kind on its own, over the map only',
    { timeout: 120_000 },
    async () => {
      const page = await open();
      await still(page);
      const off = await shoot(page, null);
      /** Pixels one kind alone moves, and those that pass a colour test. */
      const alone = async (kind: string, extra: object, test: (c: Rgb, was: Rgb) => boolean) => {
        const on = await shoot(page, { particles: [{ kind, ...extra }] });
        await writeFile(resolve(TMP, `atmosphere-${kind}.png`), await page.screenshot());
        let [moved, matched] = [0, 0];
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            const [c, was] = [pixel(on, x, y), pixel(off, x, y)];
            if (dist(c, was) > 30) moved++;
            if (test(c, was)) matched++;
          }
        return { moved, matched };
      };
      // Motes: pale specks brighter than the garden under them.
      const motes = await alone(
        'motes',
        { count: 300, size: 2 },
        (c, was) => lum(c) > lum(was) + 30,
      );
      expect(motes.matched).toBeGreaterThan(100);
      // Fireflies: yellow-green sparks.
      const fireflies = await alone(
        'fireflies',
        { count: 80 },
        (c, was) => c[1] > was[1] + 40 && c[1] > c[2] + 40,
      );
      expect(fireflies.matched).toBeGreaterThan(40);
      // Petals: the LPC pink, where the garden had none.
      const petals = await alone(
        'petals',
        { count: 120, size: 1.5 },
        ([r, g, b], was) => r > 180 && b > 120 && g < r - 40 && !(was[0] > 180 && was[2] > 120),
      );
      expect(petals.matched).toBeGreaterThan(40);
      // Leaves: LPC leaves falling (green, orange, red and brown on a green lawn).
      const leaves = await alone('leaves', { count: 120, size: 1.5 }, () => false);
      expect(leaves.moved).toBeGreaterThan(200);

      // Over the map only: at the plaza's corner, nothing drifts over the void past its edge.
      await page.evaluate(`window.mmorpgDebug.stage.view.snap({ x: 300, y: 820 }, ${GROUND})`);
      const corner = await shoot(page, null);
      const drifting = await shoot(page, {
        particles: [
          { kind: 'motes', count: 300, size: 2 },
          { kind: 'petals', count: 120, size: 1.5 },
        ],
      });
      await writeFile(resolve(TMP, 'atmosphere-particles-edge.png'), await page.screenshot());
      const voidColour: Rgb = [0x0e, 0x10, 0x16];
      let [voidPixels, overVoid, overMap] = [0, 0, 0];
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const empty = dist(pixel(corner, x, y), voidColour) < 4;
          const moved = dist(pixel(drifting, x, y), pixel(corner, x, y)) > 30;
          if (empty) voidPixels++;
          if (moved && empty) overVoid++;
          if (moved && !empty) overMap++;
        }
      expect(voidPixels).toBeGreaterThan(10_000);
      expect(overMap).toBeGreaterThan(100);
      // At most the rim of a petal over the map's very edge.
      expect(overVoid).toBeLessThan(overMap / 50);
    },
  );

  it(
    'draws every effect on a phone too, over all the ground it sees',
    { timeout: 90_000 },
    async () => {
      // Portrait, at one device pixel per CSS pixel so software GL stays quick.
      const page = await open({
        viewport: { width: 360, height: 780 },
        isMobile: true,
        hasTouch: true,
        userAgent:
          'Mozilla/5.0 (Linux; Android 15; SM-S938B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36',
      });
      await page.goto(`${client.url}?demo=garden&crowd=0`);
      const hud = page.locator('#hud');
      // A phone's overlay shows three short lines without the draw count (owner, 15
      // November); the HUD keeps it for tests.
      await expect
        .poll(async () => Number(await hud.getAttribute('data-draws')), { timeout: 30_000 })
        .toBeGreaterThan(0);
      await page.evaluate(`(() => {
        window.mmorpgDebug.stage.timeScale = 0;
        document.getElementById('ui').style.display = 'none';
      })()`);
      await frames(page);
      const state = (await page.evaluate(`(() => {
        const s = window.mmorpgDebug.stage;
        const e = s.atmosphere.uniforms.atmoShadowMatrix.value.elements;
        // The ground at the screen's corners, in the shadow map (0 to 1 where it is covered).
        const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y]) => {
          const p = s.view.pick({ x, y }, ${GROUND});
          const v = [p.x, -p.y, ${GROUND}];
          return [0, 1].map((r) => e[r] * v[0] + e[4 + r] * v[1] + e[8 + r] * v[2] + e[12 + r]);
        });
        return {
          effects: s.atmosphere.effects,
          post: s.post.active,
          corners,
          drawn: s.atmosphere.particles.map((p) => p.drawn),
          counts: window.mmorpgDebug.garden.particles.map((p) => p.count),
        };
      })()`)) as {
        effects: Record<string, boolean>;
        post: boolean;
        corners: number[][];
        drawn: number[];
        counts: number[];
      };
      expect(Object.entries(state.effects).filter(([, on]) => !on)).toEqual([]);
      expect(state.post).toBe(true);
      // The sun's shadows cover all the ground the tall screen sees, not just its middle.
      for (const v of state.corners.flat()) {
        expect(v).toBeGreaterThan(0);
        expect(v).toBeLessThan(1);
      }
      // More ground in view, more particles: as many on the ground as on a wide screen.
      state.drawn.forEach((n, i) => expect(n).toBeGreaterThan(state.counts[i]!));
      // On screen: the sun's shadows darken the ground above the player and below.
      const all = decodePng(await page.locator('#stage').screenshot());
      await writeFile(resolve(TMP, 'atmosphere-phone.png'), await page.screenshot());
      const noSun = await shoot(
        page,
        await page.evaluate(
          '(() => { const g = window.mmorpgDebug.garden; return { ...g, sun: { ...g.sun, shadows: 0 } }; })()',
        ),
      );
      const [, player] = await screen(page, 20 * TILE, 14.5 * TILE, GROUND);
      const darker = (y0: number, y1: number) => {
        let n = 0;
        for (let y = y0; y < y1; y++)
          for (let x = 0; x < all.width; x++)
            if (lum(pixel(noSun, x, y)) - lum(pixel(all, x, y)) > 20) n++;
        return n;
      };
      expect(darker(0, player - 10)).toBeGreaterThan(100);
      expect(darker(player + 10, all.height)).toBeGreaterThan(100);
    },
  );

  it(
    'keeps the CPU time per frame within 8 ms with every effect on and 100 characters',
    { timeout: 240_000 },
    async () => {
      const page = await open();
      await page.goto(`${client.url}?demo=garden&crowd=100`);
      const hud = page.locator('#hud');
      await hud
        .filter({ hasText: /101 characters/ })
        .waitFor({ state: 'attached', timeout: 30_000 });
      const bakes = async () => Number(await hud.getAttribute('data-bakes'));
      const settle = async () => {
        let last = -1;
        for (let i = 0; i < 30 && (await bakes()) !== last; i++) {
          last = await bakes();
          await page.waitForTimeout(3000);
        }
      };
      type Times = { frames: number; median: number; p95: number; worst: number };
      const measure = async () => {
        await page.evaluate('window.mmorpgDebug.stage.resetFrameTimes()');
        await page.waitForTimeout(6000);
        return (await page.evaluate(
          "(() => { const s = window.mmorpgDebug.stage; return { all: s.frameTimes(), draw: s.frameTimes('draw') }; })()",
        )) as { all: Times; draw: Times };
      };
      // The demo's own load: a hundred walkers attacking now and then, so weapons come and
      // go and their looks bake, still warming up: here the drawing part (atmosphere, shadow
      // map, scene, screen effects) must stay in budget and the whole frame is reported. The
      // whole frame while fighting, after the warm-up, is checked on the town square
      // (frame-rate.test.ts, B2.19).
      await page.waitForTimeout(8000);
      const fighting = await measure();
      console.log(
        `CPU per frame, every effect, 100 characters fighting: ${JSON.stringify(fighting)}`,
      );
      // The steady cost: no attacks, every look baked. The whole frame stays in budget.
      await page.evaluate('for (const w of window.mmorpgDebug.crowd.walkers) w.swingIn = Infinity');
      await settle();
      const steady = await measure();
      console.log(`CPU per frame, every effect, 100 characters walking: ${JSON.stringify(steady)}`);
      const effects = (await page.evaluate(
        'window.mmorpgDebug.stage.atmosphere.effects',
      )) as Record<string, boolean>;
      expect(Object.values(effects).every(Boolean)).toBe(true);
      expect(steady.all.frames).toBeGreaterThan(10);
      expect(steady.all.median).toBeLessThan(8);
      expect(steady.all.p95).toBeLessThan(8);
      expect(fighting.draw.frames).toBeGreaterThan(10);
      expect(fighting.draw.median).toBeLessThan(8);
      expect(fighting.draw.p95).toBeLessThan(8);
      // Few draw calls for all of it: the shadow pass, the screen passes, the particles
      // and the lights included.
      expect(Number(await hud.getAttribute('data-draws'))).toBeLessThan(80);
    },
  );

  it(
    'reproduces the garden shot in LPC art and saves it for the owner',
    { timeout: 120_000 },
    async () => {
      const page = await open({ viewport: { width: 1280, height: 720 } });
      await page.goto(`${client.url}?demo=garden`);
      const hud = page.locator('#hud');
      await hud
        .filter({ hasText: /13 characters/ })
        .waitFor({ state: 'attached', timeout: 45_000 });
      // No swings (a weapon in hand bakes a new look), then every look baked: the count of
      // bakes (all bakes so far) stays put over a few frames.
      await page.evaluate('for (const w of window.mmorpgDebug.crowd.walkers) w.swingIn = Infinity');
      const bakes = async () => Number(await hud.getAttribute('data-bakes'));
      await expect
        .poll(
          async () => {
            const before = await bakes();
            for (let i = 0; i < 8; i++) await frames(page);
            return before > 0 && (await bakes()) === before;
          },
          { timeout: 60_000 },
        )
        .toBe(true);
      await page.evaluate("document.getElementById('ui').style.display = 'none'");
      await frames(page);
      const effects = (await page.evaluate(
        'window.mmorpgDebug.stage.atmosphere.effects',
      )) as Record<string, boolean>;
      expect(Object.values(effects).every(Boolean)).toBe(true);
      const shot = await page.screenshot();
      await writeFile(resolve(TMP, 'atmosphere-garden.png'), shot);
      if (process.env.UPDATE_ART === '1') await writeFile(ART, shot);
      // The lamps by the door stand clear of the wall: their heads show, lit.
      const img = decodePng(shot);
      const twin = (await page.evaluate(
        `window.mmorpgDebug.objects.atlas.objects['lamp-post-twin']`,
      )) as { sprite: { y: number; h: number }; glow: { y: number; h: number } };
      const up = twin.sprite.h - (twin.glow.y + twin.glow.h / 2 - twin.sprite.y);
      for (const x of [17.6, 22.4]) {
        const head = await onSprite(page, x * TILE, 9.6 * TILE, up);
        expect(lum(colour(img, head, 2))).toBeGreaterThan(120);
      }
    },
  );
});
