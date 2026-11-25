import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, CDPSession, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type EntityId, type ModuleContext } from '@mmorpg/sdk';
import { resourceDefs, statDefs } from '@mmorpg/module-characters';
import { jobs } from '@mmorpg/module-classes';
import { itemDefs, useDefs } from '@mmorpg/module-items';
import type { WorldApi } from '@mmorpg/module-core-world';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * The touch controls in the browser (B5.9c, the done-when): on a phone held sideways, with
 * touch only, the player walks with the stick, attacks with the attack button (the server
 * keeps hitting the nearest enemy), casts from the skill ring (held, it repeats; let go, it
 * stops), and drinks a potion from a quick slot; a finger held on a potion shows its
 * tooltip and drinks nothing. A computer keeps the classic layout and its keys; the
 * settings window forces touch on or off, and forcing it on changes neither the keys nor
 * the turn-the-phone prompt. At the largest interface size every control fits a small
 * phone and none covers another, nor does the bag window leave the screen. A tap on a monster
 * picks it while a thumb is on the stick, a tap on the ground or on the target again clears it,
 * two fingers zoom the game (never the interface), and a phone turned upright hides the
 * controls under the prompt.
 */

const root = resolve(import.meta.dirname, '../..');
const SOON = { timeout: 10_000 };
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
let ctx: ModuleContext;
const errors: string[] = [];

interface Combat {
  entityOf(characterId: number): number | undefined;
  damage(target: number, amount: number, options?: { source?: number | null }): number;
  health(entity: number): { hp: number; max: number; dead: boolean } | undefined;
}
interface Skills {
  learn(characterId: number, skill: number): Promise<unknown>;
}
interface Mobs {
  spawn(spaceId: string, mob: number, at: { x: number; y: number }): EntityId | undefined;
  despawn(entity: EntityId): void;
}

/** A phone held sideways (owner, phone-orientation). */
const PHONE: BrowserContextOptions = {
  viewport: { width: 844, height: 390 },
  isMobile: true,
  hasTouch: true,
};
/** A small phone (the settings window's test). */
const SMALL: BrowserContextOptions = {
  viewport: { width: 780, height: 360 },
  isMobile: true,
  hasTouch: true,
};

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      combat: '^0.1.0',
      characters: '^0.1.0',
      skills: '^0.1.0',
      'core-world': '^0.1.0',
      mobs: '^0.1.0',
    },
  },
  register() {},
  start(c) {
    ctx = c;
  },
});
const combat = () => ctx.modules.api<Combat>('combat')!;
const world = () => ctx.modules.api<WorldApi>('core-world')!;
const mobs = () => ctx.modules.api<Mobs>('mobs')!;

const SLASH = 1;
const POTION = 2;
const SLIME = 1;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  expect(await ts.server.seed()).toEqual(expect.arrayContaining(['core-world', 'characters']));
  const a = { author: 'test' };
  const c = ts.server.content;
  await c.saveDraft(
    statDefs,
    statDefs.schema.parse({ key: 'max_hp', kind: 'base', default_value: 100 }),
    a,
  );
  await c.saveDraft(
    statDefs,
    statDefs.schema.parse({ key: 'max_mp', kind: 'base', default_value: 200 }),
    a,
  );
  await c.saveDraft(
    resourceDefs,
    resourceDefs.schema.parse({ key: 'hp', label: 'HP', max_stat: 'max_hp', color: '#e5484d' }),
    a,
  );
  await c.saveDraft(
    resourceDefs,
    resourceDefs.schema.parse({
      key: 'mp',
      label: 'MP',
      max_stat: 'max_mp',
      color: '#3e63dd',
      hud_slot: 1,
    }),
    a,
  );
  // The main attack (no cooldown, 10 MP a cast; owner, combat-fight-rhythm) and a potion,
  // used from the quick slot through inventory (B6.3).
  await c.saveDraft(jobs, jobs.schema.parse({ id: 0, tier: 0, primary_stat: 'max_hp' }), a);
  const skill = c.typeOf('skills.skill')!.def;
  await c.saveDraft(
    skill,
    skill.schema.parse({
      id: SLASH,
      name: 'Slash',
      job: 0,
      sp_per_level: 0,
      cost: { mp: 10 },
      casting: { active_ms: [0], recovery_ms: 150 },
      targeting: { shape: 'arc', range: 60 },
    }) as never,
    a,
  );
  await c.saveDraft(
    useDefs,
    useDefs.schema.parse({
      key: 'potion',
      effects: [{ type: 'combat.heal', params: { amount: 30 } }],
    }),
    a,
  );
  await c.saveDraft(
    itemDefs,
    itemDefs.schema.parse({
      id: POTION,
      name: 'Potion',
      kind: 'consumable',
      max_stack: 100,
      use: 'potion',
    }),
    a,
  );
  // A monster that stands still and hits nobody: it only takes the player's blows.
  const mob = c.typeOf('mobs.mob')!.def;
  await c.saveDraft(
    mob,
    mob.schema.parse({ id: SLIME, hp: 5000, wander_radius: 0, touch_damage: 0 }) as never,
    a,
  );
  expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

/** Signs up, makes a character and plays; on a touch screen every button is tapped. */
async function join(
  email: string,
  name: string,
  options: BrowserContextOptions = { viewport: { width: 800, height: 480 } },
): Promise<Page> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  const press = (l: Locator) => (options.hasTouch ? l.tap() : l.click());
  await page.goto(`${client.url}`);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await press(page.getByRole('button', { name: 'New here? Create an account' }));
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await press(page.getByLabel('I accept the terms of service and the privacy policy'));
  await press(page.getByRole('button', { name: 'Create account', exact: true }));
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await press(page.getByRole('button', { name: 'Create', exact: true }));
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await press(row.getByRole('button', { name: 'Play' }));
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  return page;
}

type Debug = {
  mmorpgDebug: {
    game: { getState(): { world: { characterId: number } | null } };
    ui: { getState(): { uiSize: number; setSetting(key: string, value: unknown): void } };
    stage: {
      canvas: {
        getBoundingClientRect(): { left: number; top: number; width: number; height: number };
      };
      view: {
        zoom: number;
        project(p: { x: number; y: number }, z: number): { x: number; y: number };
      };
    };
    world: {
      hud: { setSlot(slot: number, kind: string, ref: number): void };
      net?: {
        self(): { x: number; y: number } | undefined;
        remote(id: number): { x: number; y: number; z: number } | undefined;
      };
      target?: { target: number; attacking: boolean; answers: number; tapped?: number };
    };
  };
};

const characterIdOf = (page: Page) =>
  page.evaluate(
    () => (globalThis as unknown as Debug).mmorpgDebug.game.getState().world!.characterId,
  );
const selfAt = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.net!.self()!);
const target = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.target ?? null);
const bar = async (page: Page, key: string) =>
  Number(
    await page.locator(`#hud-bar .hud-resource[data-key="${key}"]`).getAttribute('data-value'),
  );
const ring = (page: Page, index: number) => page.locator(`.touch-slot[data-index="${index}"]`);
/** Opens the settings window on a phone: the Menu button, then Settings in its grid (B5.9d). */
async function openSettings(page: Page, touch = true) {
  await page.locator('#menu-button')[touch ? 'tap' : 'click']();
  await page.locator('#menu-settings')[touch ? 'tap' : 'click']();
  await page.locator('#settings').waitFor();
}
/** The joystick is a setting on a phone (the D-pad is the default): these tests walk with it. */
const useStick = (page: Page) =>
  page.evaluate(() =>
    (globalThis as unknown as Debug).mmorpgDebug.ui.getState().setSetting('moveControl', 'stick'),
  );
/**
 * Waits until the page has heard of an entity: the server sends it only once its interest
 * index knows it (on the tick after a spawn), and the attack button looks for it there.
 */
const seen = (page: Page, id: number) =>
  expect
    .poll(
      () =>
        page.evaluate(
          (e) => (globalThis as unknown as Debug).mmorpgDebug.world.net?.remote(e) !== undefined,
          id,
        ),
      { timeout: 15_000 },
    )
    .toBe(true);

/** Where an element is on the page. */
async function box(page: Page, selector: string) {
  const b = await page.locator(selector).boundingBox();
  if (!b) throw new Error(`${selector} is not shown`);
  return b;
}

/** Where a monster's body is drawn on the page, once it is drawn standing still. */
async function drawnAt(page: Page, entity: number): Promise<{ x: number; y: number }> {
  const at = () =>
    page.evaluate((id) => {
      const { stage, world } = (globalThis as unknown as Debug).mmorpgDebug;
      const p = world.net!.remote(id);
      if (!p) return null;
      // The chest of a standing sprite, about 24 pixels above its feet.
      const ndc = stage.view.project(p, p.z + 24);
      const rect = stage.canvas.getBoundingClientRect();
      return {
        x: rect.left + ((ndc.x + 1) / 2) * rect.width,
        y: rect.top + ((1 - ndc.y) / 2) * rect.height,
      };
    }, entity);
  let last = await at();
  await expect
    .poll(
      async () => {
        const now = await at();
        const still = !!now && !!last && Math.hypot(now.x - last.x, now.y - last.y) < 0.5;
        last = now;
        return still;
      },
      { timeout: 10_000, interval: 150 },
    )
    .toBe(true);
  return last!;
}

/** Where an element's middle is on the page. */
async function middle(l: Locator): Promise<{ x: number; y: number }> {
  const box = (await l.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * Fingers on the screen through the browser's own touch input (Playwright taps one finger
 * at a time): each call sets which fingers are down now and where.
 */
class Fingers {
  private down = new Map<number, { x: number; y: number }>();
  constructor(private readonly cdp: CDPSession) {}

  static async on(page: Page): Promise<Fingers> {
    return new Fingers(await page.context().newCDPSession(page));
  }

  private points() {
    return [...this.down].map(([id, p]) => ({ id, x: p.x, y: p.y }));
  }

  async start(id: number, at: { x: number; y: number }): Promise<void> {
    this.down.set(id, at);
    await this.cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: this.points(),
    });
  }

  async move(id: number, at: { x: number; y: number }): Promise<void> {
    this.down.set(id, at);
    await this.cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: this.points(),
    });
  }

  /** A finger lifts; the others stay down (the browser's touch end names the ones lifted). */
  async end(id: number): Promise<void> {
    const at = this.down.get(id)!;
    this.down.delete(id);
    await this.cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [{ id, x: at.x, y: at.y }],
    });
  }
}

/** Counts every key and every mouse or pen press on the page from now on. */
const watchNonTouch = (page: Page) =>
  page.evaluate(`(() => {
    window.nonTouch = 0;
    addEventListener('keydown', () => window.nonTouch++, true);
    addEventListener('pointerdown', (e) => e.pointerType !== 'touch' && window.nonTouch++, true);
  })()`);
const nonTouch = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as { nonTouch: number }).nonTouch);

/**
 * Run on the page: every touch control and round HUD button (Menu, Chat, Shop), the HP and MP
 * tags and the map coordinates, and each of
 * their labels (text or an icon). A label is read against the fill under it, which must be
 * the control's own, solid (never the world showing through), and contrast with it by 4.5 to
 * 1 at least (WCAG's for text); nothing on the way to it is see-through; a ring contrasts
 * with its fill by 3 to 1; and what is at a control's middle is the control, never the world's
 * canvas or anything else drawn over it. Gives every problem found.
 */
const READABLE = `(() => {
  const parse = (c) => {
    let m = c.match(/^rgba?\\(([^)]+)\\)/);
    if (m) {
      const p = m[1].split(/[\\s,/]+/).filter(Boolean).map(Number);
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    }
    m = c.match(/^color\\(srgb ([^)]+)\\)/);
    if (m) {
      const p = m[1].split(/[\\s/]+/).filter(Boolean).map(Number);
      return { r: p[0] * 255, g: p[1] * 255, b: p[2] * 255, a: p.length > 3 ? p[3] : 1 };
    }
    return null;
  };
  const lum = (c) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const ratio = (x, y) => {
    const a = lum(x);
    const b = lum(y);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };
  const ui = document.getElementById('ui');
  const out = [];
  const roots = [...document.querySelectorAll(
    '#touch button, #touch-dpad, #touch-stick, #touch-page, #menu-button, #touch-chat, #touch-shop, ' +
      '#hud-bar .hud-label, #map-coords-text, #hud-level, #hud-gold, #chat-peek .chat-peek-line',
  )];
  for (const root of roots) {
    const box = root.getBoundingClientRect();
    if (box.width === 0 || getComputedStyle(root).display === 'none') continue;
    const name = root.id || root.getAttribute('data-slot') || root.getAttribute('aria-label') || root.className;
    // Nothing on the way from the label to the page is see-through.
    const seeThrough = (el) => {
      let o = 1;
      for (let e = el; e && e !== ui; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
      return o;
    };
    // The fill under an element: the first ancestor with a background, never past #ui.
    const fillOf = (el) => {
      for (let e = el; e && e !== ui; e = e.parentElement) {
        const c = parse(getComputedStyle(e).backgroundColor);
        if (c && c.a > 0) return c;
      }
      return null;
    };
    // Text drawn straight on the world (the level, the gold, the chat lines) reads only with a
    // solid outline one pixel all round, in one opaque colour: that outline is its fill. A
    // soft blur is not one: the ground shows between the glyphs.
    const haloOf = (el) => {
      const shadow = getComputedStyle(el).textShadow;
      if (!shadow || shadow === 'none') return null;
      const at = new Map();
      const re = /(rgba?\\([^)]*\\)|color\\([^)]*\\))\\s+(-?[\\d.]+)px\\s+(-?[\\d.]+)px\\s+([\\d.]+)px/g;
      let m;
      while ((m = re.exec(shadow))) if (Number(m[4]) === 0) at.set(Number(m[2]) + ',' + Number(m[3]), m[1]);
      const ring = ['1,1', '-1,-1', '1,-1', '-1,1', '0,1', '0,-1', '1,0', '-1,0'].map((k) => at.get(k));
      if (ring.some((c) => !c) || new Set(ring).size !== 1) return null;
      const c = parse(ring[0]);
      return c && c.a === 1 ? c : null;
    };
    const labels = [root, ...root.querySelectorAll('*')].filter(
      (el) =>
        el.tagName.toLowerCase() === 'svg' ||
        [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() !== ''),
    );
    for (const el of labels) {
      if (el.closest('svg') !== el && el.closest('svg')) continue;
      const what = name + ' "' + (el.tagName.toLowerCase() === 'svg' ? 'icon' : el.textContent.trim().slice(0, 12)) + '"';
      const fill = fillOf(el) ?? haloOf(el);
      const ink = parse(getComputedStyle(el).color);
      if (!fill) { out.push(what + ' has no fill under it: the world shows through'); continue; }
      if (fill.a < 1) out.push(what + ' sits on a see-through fill (alpha ' + fill.a + ')');
      if (!ink || ink.a < 1) out.push(what + ' has a see-through label colour');
      const o = seeThrough(el);
      if (o < 1) out.push(what + ' is drawn see-through (opacity ' + o.toFixed(2) + ')');
      if (ink && ratio(ink, fill) < 4.5) {
        out.push(what + ' contrasts ' + ratio(ink, fill).toFixed(2) + ' to 1 with its fill');
      }
    }
    const whole = seeThrough(root);
    if (whole < 1) out.push(name + ' is drawn see-through (opacity ' + whole.toFixed(2) + ')');
    // The ring of a button contrasts with its fill.
    const style = getComputedStyle(root);
    if (parseFloat(style.borderTopWidth) > 0) {
      const ring = parse(style.borderTopColor);
      const fill = fillOf(root);
      if (ring && fill && (ring.a < 1 || ratio(ring, fill) < 3)) {
        out.push(name + ' ring contrasts ' + ratio(ring, fill).toFixed(2) + ' to 1 (alpha ' + ring.a + ')');
      }
    }
    // Nothing is drawn over the control: its middle is the control (pointer events on).
    if (style.pointerEvents !== 'none') {
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (!hit || !root.contains(hit)) {
        out.push(name + ' is under ' + (hit ? hit.tagName.toLowerCase() + '#' + hit.id : 'nothing'));
      }
    }
  }
  if (roots.length < 8) out.push('only ' + roots.length + ' controls found');
  return out;
})()`;

describe('touch controls in the browser (B5.9c)', () => {
  it(
    'on a phone, by touch only: walks with the stick, attacks, casts from the ring and drinks a potion',
    { timeout: 240_000 },
    async () => {
      const page = await join('ana@example.com', 'Anika', PHONE);
      await page.locator('#touch').waitFor();
      await useStick(page);
      await page.locator('#touch-stick').waitFor();
      // The phone layout: the bars at the top left, no PC bottom bar, no turn-the-phone prompt.
      expect(await page.locator('#hud-bar').getAttribute('data-layout')).toBe('phone');
      expect(await page.locator('#skill-bar').count()).toBe(0);
      expect(await page.locator('#turn-phone').count()).toBe(0);
      const id = await characterIdOf(page);
      const me = combat().entityOf(id)!;
      await expect.poll(() => bar(page, 'mp'), SOON).toBe(200);
      await watchNonTouch(page);
      const fingers = await Fingers.on(page);

      // Walk: a thumb on the stick pushed right walks right, at full speed past the rim.
      const stick = page.locator('#touch-stick');
      const centre = await middle(stick.locator('.touch-stick-ring'));
      const start = await selfAt(page);
      await fingers.start(1, centre);
      await fingers.move(1, { x: centre.x + 90, y: centre.y + 2 });
      expect(await stick.getAttribute('data-active')).toBe('true');
      expect(Number(await stick.getAttribute('data-x'))).toBeCloseTo(1, 1);
      await expect
        .poll(async () => (await selfAt(page)).x - start.x, { timeout: 15_000 })
        .toBeGreaterThan(48);
      // Lifted, the stick centres and the player stops.
      await fingers.end(1);
      expect(await stick.getAttribute('data-x')).toBe('0.00');
      const stopped = await selfAt(page);
      await page.waitForTimeout(400);
      expect((await selfAt(page)).x).toBeCloseTo(stopped.x, 0);
      // A half push walks at about half the speed (analog): up, the other way.
      await fingers.start(2, centre);
      // Half way to the ring's rim, whatever size the stick is drawn at.
      const ringBox = (await stick.locator('.touch-stick-ring').boundingBox())!;
      await fingers.move(2, { x: centre.x, y: centre.y - ringBox.width * 0.3 });
      const half = -Number(await stick.getAttribute('data-y'));
      expect(half).toBeGreaterThan(0.4);
      expect(half).toBeLessThan(0.75);
      await expect
        .poll(async () => stopped.y - (await selfAt(page)).y, { timeout: 15_000 })
        .toBeGreaterThan(16);
      await fingers.end(2);

      // The skill ring holds the skill bar's slots 1 to 5, the quick slots 6 and 7.
      await ctx.modules.api<Skills>('skills')!.learn(id, SLASH);
      await ts.server.executeCommand('inventory.give', {
        character: id,
        item: POTION,
        quantity: 5,
      });
      const put = (slot: number, kind: string, ref: number) =>
        page.evaluate(
          ([s, k, r]) =>
            (globalThis as unknown as Debug).mmorpgDebug.world.hud.setSlot(
              s as number,
              k as string,
              r as number,
            ),
          [slot, kind, ref] as const,
        );
      await put(0, 'skill', SLASH);
      await put(5, 'item', POTION);
      await expect.poll(() => ring(page, 0).getAttribute('data-ref'), SOON).toBe(String(SLASH));
      expect(await ring(page, 0).getAttribute('data-mode')).toBe('hold');
      // The potions are skill bar slots 6 and 7: the arc's second page, one tap on the circle above "Slot".
      await page.locator('#touch-page-other').tap();
      await expect.poll(() => ring(page, 5).getAttribute('data-ref'), SOON).toBe(String(POTION));
      expect(await ring(page, 5).getAttribute('data-mode')).toBe('tap');
      expect(await page.locator('[data-slot^="potion-"]').count()).toBe(0);
      expect(await page.locator('[data-slot^="arc-"]').count()).toBe(5);
      // Back to the first page for the skills.
      await page.locator('#touch-page-other').tap();
      await page.locator('#touch-page-other').tap();
      await expect.poll(() => page.locator('#touch-page-now').textContent(), SOON).toBe('1');
      expect(await ring(page, 0).getAttribute('aria-label')).toContain('Slash');

      // Attack: a monster beside the player; one tap on the attack button swings and asks
      // the server to keep hitting the nearest enemy, which it does until it falls.
      const here = await selfAt(page);
      const space = world().spaceOf(me as EntityId)!.id;
      const slime = mobs().spawn(space, SLIME, { x: here.x + 24, y: here.y })!;
      await seen(page, slime);
      await page.locator('#touch-attack').tap();
      await expect.poll(async () => (await target(page))?.target, SOON).toBe(slime);
      // The cycle's answer names it; the keep-hitting choice follows.
      await expect.poll(async () => (await target(page))?.attacking, SOON).toBe(true);
      await expect.poll(() => combat().health(slime)!.hp, SOON).toBeLessThan(5000);
      const once = combat().health(slime)!.hp;
      // It keeps hitting with nobody touching anything.
      await expect.poll(() => combat().health(slime)!.hp, { timeout: 15_000 }).toBeLessThan(once);
      // Action held down keeps attacking and shows no tooltip over the buttons (owner,
      // 8 November, on an iPad: "Holding down the action button brings this up").
      const action = await middle(page.locator('#touch-attack'));
      await fingers.start(5, action);
      await page.waitForTimeout(1500);
      expect(await page.locator('#touch-attack').getAttribute('data-held')).toBe('true');
      expect(await page.locator('#hold-tip').count()).toBe(0);
      await fingers.end(5);
      // No target panel and no Clear button over the game (owner, 14 November: the monster's
      // own name and HP bar show); a tap where there is no target clears it.
      expect(await page.locator('#target-panel').count()).toBe(0);
      expect(await page.locator('#touch-clear').count()).toBe(0);
      const at = await drawnAt(page, slime);
      await page.touchscreen.tap(at.x - 220, at.y - 60);
      await expect.poll(async () => (await target(page))?.target, SOON).toBe(0);
      mobs().despawn(slime);

      // Cast: one tap on the ring's Slash, one cast, 10 MP. A skill at enemies needs one
      // to aim at (B5.5b), so a monster stands beside the player for the casts.
      // (Its blows would push the monster out of reach.)
      await ts.server.settings.set('combat', { knockback: 0 });
      const now = await selfAt(page);
      const dummy = mobs().spawn(space, SLIME, { x: now.x + 24, y: now.y })!;
      await seen(page, dummy);
      await ring(page, 0).tap();
      await expect.poll(() => bar(page, 'mp'), SOON).toBe(190);
      // Held, it casts again at the server's pace; lifted, it stops.
      const slash = await middle(ring(page, 0));
      const held = performance.now();
      await fingers.start(3, slash);
      await expect.poll(() => bar(page, 'mp'), SOON).toBeLessThanOrEqual(160);
      expect(await ring(page, 0).getAttribute('data-held')).toBe('true');
      // Held well past the tooltip's delay, a repeating skill shows no tooltip over the buttons.
      expect(await page.locator('#hold-tip').count()).toBe(0);
      await fingers.end(3);
      const pace = Math.max(1000, (performance.now() - held) * 2);
      const atUp = await bar(page, 'mp');
      await page.waitForTimeout(pace);
      const after = await bar(page, 'mp');
      expect(after).toBeGreaterThanOrEqual(atUp - 10);
      await page.waitForTimeout(pace / 2);
      expect(await bar(page, 'mp')).toBe(after);

      mobs().despawn(dummy);
      await ts.server.settings.set('combat', { knockback: 24 });

      // A potion: held to read it, it shows its tooltip and drinks nothing.
      await page.locator('#touch-page-other').tap();
      await expect.poll(() => ring(page, 5).getAttribute('data-ref'), SOON).toBe(String(POTION));
      // (The monster beside the player for the casts may have scratched it.)
      const hp0 = combat().health(me)!.hp;
      combat().damage(me, 50);
      await expect.poll(() => bar(page, 'hp'), SOON).toBe(hp0 - 50);
      const potion = await middle(ring(page, 5));
      await fingers.start(4, potion);
      const tip = page.locator('#hold-tip');
      await tip.waitFor({ timeout: 5000 });
      expect(await tip.textContent()).toContain('Potion');
      await fingers.end(4);
      await tip.waitFor({ state: 'detached' });
      await page.waitForTimeout(500);
      expect(await bar(page, 'hp')).toBe(hp0 - 50);
      // The quick slot shows how many the bag holds.
      expect(await ring(page, 5).getAttribute('data-count')).toBe('5');
      // A tap drinks one at once (owner, combat-potions: no wait).
      await ring(page, 5).tap();
      await expect.poll(() => bar(page, 'hp'), SOON).toBe(hp0 - 20);
      await expect.poll(() => ring(page, 5).getAttribute('data-count'), SOON).toBe('4');
      await ring(page, 5).tap();
      await expect.poll(() => bar(page, 'hp'), SOON).toBe(100);
      await expect.poll(() => ring(page, 5).getAttribute('data-count'), SOON).toBe('3');

      // Not one key or mouse press since play began.
      expect(await nonTouch(page)).toBe(0);
      expect(errors).toEqual([]);
      await page.context().close();
    },
  );

  it(
    'a computer keeps the classic layout and its keys; the settings window turns touch on and off',
    { timeout: 120_000 },
    async () => {
      const page = await join('bo@example.com', 'Bowen');
      await page.locator('#skill-bar').waitFor();
      expect(await page.locator('#hud-bar').getAttribute('data-layout')).toBe('pc');
      expect(await page.locator('#touch').count()).toBe(0);
      expect(await page.locator('#menu-button').count()).toBe(0);
      const walks = async () => {
        const from = await selfAt(page);
        await page.keyboard.down('ArrowRight');
        await expect
          .poll(async () => (await selfAt(page)).x - from.x, { timeout: 15_000 })
          .toBeGreaterThan(24);
        await page.keyboard.up('ArrowRight');
      };
      await walks();

      const touch = (name: string) =>
        page
          .getByRole('radiogroup', { name: 'Touch controls' })
          .getByRole('radio', { name, exact: true });
      await page.locator('#settings-button').click();
      await page.getByRole('tab', { name: 'Controls', exact: true }).click();
      expect(await touch('Automatic').isChecked()).toBe(true);
      // Forced on: the touch layout on a computer, kept on the device; the keys still work.
      await touch('On').check();
      await page.locator('#touch').waitFor();
      expect(await page.locator('#hud-bar').getAttribute('data-layout')).toBe('phone');
      expect(await page.locator('#skill-bar').count()).toBe(0);
      await page.locator('#menu-button').waitFor();
      expect(await page.evaluate(() => localStorage.getItem('mmorpg:ui.touch'))).toBe('on');
      await page.locator('#settings').getByRole('button', { name: 'Close' }).click();
      await walks();
      // The prompt to turn the phone asks the device: a narrow window is still no phone.
      await page.setViewportSize({ width: 390, height: 700 });
      await page.waitForTimeout(300);
      expect(await page.locator('#turn-phone').count()).toBe(0);
      await page.setViewportSize({ width: 800, height: 480 });

      // Off, then the device's choice again: the classic layout. (With the touch layout on,
      // Settings is in the menu's grid.)
      expect(await page.locator('#settings-button').count()).toBe(0);
      await openSettings(page, false);
      await page.getByRole('tab', { name: 'Controls', exact: true }).click();
      await touch('Off').check();
      await page.locator('#touch').waitFor({ state: 'detached' });
      await page.locator('#skill-bar').waitFor();
      expect(await page.evaluate(() => localStorage.getItem('mmorpg:ui.touch'))).toBe('off');
      await touch('Automatic').check();
      expect(await page.evaluate(() => localStorage.getItem('mmorpg:ui.touch'))).toBeNull();
      expect(await page.locator('#hud-bar').getAttribute('data-layout')).toBe('pc');
      expect(await page.locator('#touch').count()).toBe(0);
      await page.locator('#settings').getByRole('button', { name: 'Close' }).click();
      await walks();
      expect(errors).toEqual([]);
      await page.context().close();
    },
  );

  it(
    'at the largest interface size every control fits a small phone and none covers another',
    { timeout: 120_000 },
    async () => {
      const page = await join('cy@example.com', 'Cyra', SMALL);
      await page.locator('#touch').waitFor();
      // The largest size, chosen by touch in the settings window (Menu, then Settings).
      await openSettings(page);
      await page.getByRole('tab', { name: 'Interface', exact: true }).tap();
      await page.locator('#settings-ui-size-slider').fill('150');
      await page.locator('#settings').getByRole('button', { name: 'Close' }).tap();
      await page.locator('#settings').waitFor({ state: 'detached' });
      // The overlay is zoomed; the game picture is not.
      expect(
        await page.evaluate(
          `document.documentElement.style.getPropertyValue('--ui-scale') + ' ' + getComputedStyle(document.getElementById('stage')).zoom`,
        ),
      ).toBe('1.5 1');
      // A target, so its panel and the clear button show too (the game switches the panel on).
      await ts.server.settings.set('targeting', { targetPanel: true });
      const me = combat().entityOf(await characterIdOf(page))!;
      const here = await selfAt(page);
      const space = world().spaceOf(me as EntityId)!.id;
      const slime = mobs().spawn(space, SLIME, { x: here.x + 24, y: here.y })!;
      await seen(page, slime);
      await page.locator('#touch-attack').tap();
      await page.locator('#touch-clear').waitFor();
      await page.locator('#target-panel').waitFor();

      const parts = [
        '#hud-bar',
        '#map-coords',
        '#target-panel',
        '#touch-clear',
        '#menu-button',
        '#hud-gold',
        '#touch-chat',
        '#touch-dpad',
        '#touch-attack',
        '#touch-pickup',
        '#touch-page',
        '#hud-exp',
        '#world',
        ...[0, 1, 2, 3, 4].map((i) => `[data-slot="arc-${i}"]`),
      ];
      const boxes = new Map<string, Awaited<ReturnType<typeof box>>>();
      for (const p of parts) {
        if ((await page.locator(p).count()) === 0) continue;
        const b = await box(page, p);
        boxes.set(p, b);
        // On the screen, clear of its edges.
        expect(b.x, p).toBeGreaterThanOrEqual(4);
        expect(b.y, p).toBeGreaterThanOrEqual(4);
        expect(b.x + b.width, p).toBeLessThanOrEqual(780 - 4);
        // (The EXP bar stands 2 px from the bottom edge, as TWOM's does.)
        expect(b.y + b.height, p).toBeLessThanOrEqual(p === '#hud-exp' ? 360 - 1 : 360 - 4);
      }
      expect(boxes.size).toBeGreaterThanOrEqual(parts.length - 1);
      // Every control is a finger's size at least, the ring's buttons too.
      for (const p of ['#touch-attack', '#touch-pickup', '[data-slot="arc-0"]']) {
        expect(boxes.get(p)!.width, p).toBeGreaterThanOrEqual(44);
      }
      // None covers another: round buttons as the circles they are, the rest as boxes.
      const round = (p: string) => /attack|pickup|slot|menu-button|touch-chat/.test(p);
      const list = [...boxes];
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const [n, a] = list[i]!;
          const [m, b] = list[j]!;
          const apart =
            round(n) && round(m)
              ? Math.hypot(
                  a.x + a.width / 2 - b.x - b.width / 2,
                  a.y + a.height / 2 - b.y - b.height / 2,
                ) >=
                (a.width + b.width) / 2
              : a.x + a.width <= b.x ||
                b.x + b.width <= a.x ||
                a.y + a.height <= b.y ||
                b.y + b.height <= a.y;
          expect(apart, `${n} and ${m}`).toBe(true);
        }
      }
      // Switched on, the target panel sits in its slot at the top, above the screen's middle
      // (owner, 14 November), with Clear beside it.
      const panel = boxes.get('#target-panel')!;
      expect(panel.y + panel.height).toBeLessThan(360 / 2);
      expect(boxes.get('#touch-clear')!.y).toBeLessThan(360 / 2);
      await ts.server.settings.set('targeting', {});

      // The bag opens by touch from the menu and fits the phone; its body scrolls.
      await page.locator('#menu-button').tap();
      await page.locator('#menu-inventory').tap();
      const bag = await box(page, '#inventory-bag');
      expect(bag.x).toBeGreaterThanOrEqual(0);
      expect(bag.y).toBeGreaterThanOrEqual(0);
      expect(bag.x + bag.width).toBeLessThanOrEqual(780);
      expect(bag.y + bag.height).toBeLessThanOrEqual(360);
      // Nothing of the touch controls (a button, its name, a count) shows over the window
      // (owner, 7 November: the skill names showed over the quest window).
      const over = (await page.evaluate(`(() => {
        const win = document.getElementById('inventory-bag');
        const w = win.getBoundingClientRect();
        const shown = [];
        let checked = 0;
        for (const el of document.querySelectorAll('#touch *')) {
          const r = el.getBoundingClientRect();
          const left = Math.max(r.left, w.left);
          const right = Math.min(r.right, w.right);
          const top = Math.max(r.top, w.top);
          const bottom = Math.min(r.bottom, w.bottom);
          if (right - left < 2 || bottom - top < 2) continue;
          checked++;
          const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
          if (!hit || !win.contains(hit)) shown.push(el.id || el.className || el.tagName);
        }
        return { checked, shown };
      })()`)) as { checked: number; shown: string[] };
      expect(over.checked).toBeGreaterThan(0);
      expect(over.shown).toEqual([]);
      await page.locator('#inventory-bag').getByRole('button', { name: 'Close' }).tap();
      await page.locator('#inventory-bag').waitFor({ state: 'detached' });

      // Forced off on a phone: the classic layout; back to the device's choice, the phone's.
      await openSettings(page);
      await page.getByRole('tab', { name: 'Controls', exact: true }).tap();
      await page.getByRole('radio', { name: 'Off', exact: true }).tap();
      await page.locator('#touch').waitFor({ state: 'detached' });
      expect(await page.locator('#hud-bar').getAttribute('data-layout')).toBe('pc');
      await page.getByRole('radio', { name: 'Automatic', exact: true }).tap();
      await page.locator('#touch').waitFor();
      expect(await page.locator('#hud-bar').getAttribute('data-layout')).toBe('phone');
      mobs().despawn(slime);
      expect(errors).toEqual([]);
      await page.context().close();
    },
  );

  it(
    'every touch control and round HUD button draws above the world and its label reads on its own fill, in light and dark, at phone and tablet sizes and every size pair (owner, 14 November)',
    { timeout: 180_000 },
    async () => {
      const page = await join('ed@example.com', 'Edda', PHONE);
      await page.locator('#touch').waitFor();
      // Another player talks, so the chat lines on the world are measured too.
      const talker = await join('eb@example.com', 'Ebba', {
        viewport: { width: 1280, height: 720 },
      });
      await talker.keyboard.press('Enter');
      await talker.locator('#chat-input').fill('hello there');
      await talker.keyboard.press('Enter');
      await page.locator('#chat-peek .chat-peek-line').first().waitFor({ timeout: 10_000 });
      for (const on of ['#hud-level', '#hud-gold', '#chat-peek .chat-peek-line']) {
        expect(await page.locator(on).count(), on).toBeGreaterThan(0);
      }
      // A skill on the first circle, so a named slot is measured as well as the empty ones.
      const id = await characterIdOf(page);
      await ctx.modules.api<Skills>('skills')!.learn(id, SLASH);
      await page.evaluate(
        (s) => (globalThis as unknown as Debug).mmorpgDebug.world.hud.setSlot(0, 'skill', s),
        SLASH,
      );
      await expect.poll(() => ring(page, 0).getAttribute('data-ref'), SOON).toBe(String(SLASH));
      const set = (key: string, value: unknown) =>
        page.evaluate(
          ([k, v]) =>
            (globalThis as unknown as Debug).mmorpgDebug.ui.getState().setSetting(k as string, v),
          [key, value] as const,
        );
      const found: string[] = [];
      for (const mode of ['light', 'dark']) {
        await set('colorMode', mode);
        await expect.poll(() => page.locator('#ui').getAttribute('data-mode'), SOON).toBe(mode);
        for (const [w, h] of [
          [844, 390],
          [1180, 820],
        ] as const) {
          await page.setViewportSize({ width: w, height: h });
          for (const ui of [50, 100, 150]) {
            for (const controls of [50, 100, 200]) {
              await set('uiSize', ui);
              await set('controlsSize', controls);
              await page.waitForTimeout(80);
              const label = `${mode} ${w}x${h} interface ${ui} controls ${controls}`;
              const problems = (await page.evaluate(READABLE)) as string[];
              found.push(...problems.map((p) => `${label}: ${p}`));
            }
          }
        }
      }
      expect(found).toEqual([]);
      expect(errors).toEqual([]);
      await talker.context().close();
      await page.context().close();
    },
  );

  it(
    'a tap picks a monster while a thumb is on the stick, the ground or the monster again clears it, two fingers zoom',
    { timeout: 120_000 },
    async () => {
      const page = await join('di@example.com', 'Dara', PHONE);
      await page.locator('#touch').waitFor();
      await useStick(page);
      await page.locator('#touch-stick').waitFor();
      // A monster stands a little way off. (A tap on another player opens that player's menu
      // and picks no target since B7.6b: tests/e2e/player-menu.test.ts.)
      const me = combat().entityOf(await characterIdOf(page))!;
      const here = await selfAt(page);
      const space = world().spaceOf(me as EntityId)!.id;
      const slime = mobs().spawn(space, SLIME, { x: here.x + 96, y: here.y })!;
      await seen(page, slime);
      const at = await drawnAt(page, slime);
      const fingers = await Fingers.on(page);
      const centre = await middle(page.locator('#touch-stick .touch-stick-ring'));

      // A thumb rests on the stick; another finger taps the monster: it is chosen.
      await fingers.start(1, centre);
      await fingers.start(2, at);
      await fingers.end(2);
      await expect.poll(async () => (await target(page))?.target, SOON).toBe(slime);
      expect(await page.locator('#touch-stick').getAttribute('data-active')).toBe('true');
      await fingers.end(1);
      expect(await page.locator('#touch-stick').getAttribute('data-active')).toBe('false');

      // No target panel and no Clear button cover the game (owner, 14 November).
      expect(await page.locator('#target-panel').count()).toBe(0);
      expect(await page.locator('#touch-clear').count()).toBe(0);
      // A tap where there is no target (the ground) clears it (owner, 14 November).
      const answers = (await target(page))!.answers;
      await page.touchscreen.tap(at.x - 220, at.y - 60);
      await expect.poll(async () => (await target(page))?.tapped, SOON).toBe(0);
      await expect.poll(async () => (await target(page))?.answers, SOON).toBeGreaterThan(answers);
      await expect.poll(async () => (await target(page))?.target, SOON).toBe(0);
      // A tap on the monster picks it again, and a tap on it once more clears it.
      await page.touchscreen.tap(at.x, at.y);
      await expect.poll(async () => (await target(page))?.target, SOON).toBe(slime);
      await page.touchscreen.tap(at.x, at.y);
      await expect.poll(async () => (await target(page))?.target, SOON).toBe(0);
      await page.touchscreen.tap(at.x, at.y);
      await expect.poll(async () => (await target(page))?.target, SOON).toBe(slime);

      // Two fingers spread on the game bring the camera nearer; the interface keeps its size.
      const zoom = () =>
        page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.stage.view.zoom);
      const before = await zoom();
      const tapped = (await target(page))!.tapped;
      const answered = (await target(page))!.answers;
      await fingers.start(3, { x: 380, y: 180 });
      await fingers.start(4, { x: 460, y: 180 });
      await fingers.move(4, { x: 560, y: 180 });
      await fingers.move(3, { x: 300, y: 180 });
      await expect.poll(zoom, SOON).toBeLessThan(before - 0.1);
      await fingers.end(4);
      await fingers.end(3);
      expect(
        await page.evaluate(
          () => (globalThis as unknown as Debug).mmorpgDebug.ui.getState().uiSize,
        ),
      ).toBe(100);
      // A pinch is no tap: the target stays.
      await page.waitForTimeout(300);
      expect((await target(page))!.tapped).toBe(tapped);
      expect((await target(page))!.answers).toBe(answered);
      expect((await target(page))!.target).toBe(slime);

      // Turned upright, nothing asks to turn it back (the game locks sideways): the controls stay.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(300);
      expect(await page.locator('#turn-phone').count()).toBe(0);
      await page.setViewportSize({ width: 844, height: 390 });
      await page.locator('#touch-attack').waitFor();
      expect(errors).toEqual([]);
      await page.context().close();
      mobs().despawn(slime);
    },
  );
});
