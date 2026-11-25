import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type EntityId } from '@mmorpg/sdk';
import { resourceDefs, statDefs } from '@mmorpg/module-characters';
import { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { MovementApi } from '@mmorpg/module-movement';
import { mobDefs, type MobsApi } from '@mmorpg/module-mobs';
import { skillDefs, type SkillsApi } from '@mmorpg/module-skills';
import { statusDefs, type StatusEffectsApi } from '@mmorpg/module-status-effects';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * Combat on screen (B5.9b), the done-when: in one fight, one player's browser shows a sheet
 * monster and a paper-doll monster drawn and animated with their name tags, another
 * player's attacks, a projectile, a ground telegraph, hit sparks, screen shake, a status
 * look and a monster's HP bar, and a death. The server decides every hit; the page draws
 * what it is told.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];

let fight: CombatApi;
let mobs: MobsApi;
let world: WorldApi;
let movement: MovementApi;
let statuses: StatusEffectsApi;
let skills: SkillsApi;

/** Reaches the server's APIs, as a game's event scripts or GM commands would. */
const probe = defineModule({
  manifest: {
    id: 'combat-screen-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      combat: '^0.1.0',
      mobs: '^0.1.0',
      'core-world': '^0.1.0',
      movement: '^0.1.0',
      'status-effects': '^0.1.0',
      skills: '^0.1.0',
    },
  },
  start(ctx) {
    fight = ctx.modules.api<CombatApi>('combat')!;
    mobs = ctx.modules.api<MobsApi>('mobs')!;
    world = ctx.modules.api<WorldApi>('core-world')!;
    movement = ctx.modules.api<MovementApi>('movement')!;
    statuses = ctx.modules.api<StatusEffectsApi>('status-effects')!;
    skills = ctx.modules.api<SkillsApi>('skills')!;
  },
});

const SLIME = 1;
const SKELETON = 2;
/** A thrust that sends a fire bolt: its own animation and projectile art. */
const FIRE_THRUST = 10;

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
    statDefs.schema.parse({ key: 'max_hp', kind: 'base', default_value: 5000 }),
    a,
  );
  await c.saveDraft(resourceDefs, resourceDefs.schema.parse({ key: 'hp', max_stat: 'max_hp' }), a);
  await c.saveDraft(
    weaponTypes,
    weaponTypes.schema.parse({
      key: 'bare_hands',
      hands: 0,
      damage_max: '40',
      attack_ms: 400,
      range: 72,
      animation: 'slash',
    }),
    a,
  );
  // A slime drawn whole from its LPC sheet, and a skeleton from LPC monster parts.
  await c.saveDraft(
    mobDefs,
    mobDefs.schema.parse({
      id: SLIME,
      name: 'mobs.name.slime',
      level: 3,
      hp: 400,
      sprite: 'sheet:slime',
      wander_radius: 0,
      touch_damage: 0,
      leash: 0,
    }),
    a,
  );
  await c.saveDraft(
    mobDefs,
    mobDefs.schema.parse({
      id: SKELETON,
      name: 'mobs.name.skeleton',
      level: 7,
      hp: 600,
      sprite: 'body=lpc.male.body_skeleton head=lpc.male.heads_skeleton',
      wander_radius: 0,
      touch_damage: 0,
      leash: 0,
      mini_boss: true,
    }),
    a,
  );
  await c.saveDraft(
    statusDefs,
    statusDefs.schema.parse({
      key: 'poison',
      category: 'damage_over_time',
      duration_ms: 60_000,
      look: { tint: '#44cc66', effect: 'poison' },
    }),
    a,
  );
  await c.saveDraft(
    skillDefs,
    skillDefs.schema.parse({
      id: FIRE_THRUST,
      casting: { animation: 'thrust', windup_ms: 400 },
      targeting: { range: 300 },
      spawn: { kind: 'projectile', speed: 90 },
      presentation: { sprites: [{ sprite: 'burn', anchor: 'projectile' }], screen_shake: 3 },
    }),
    a,
  );
  expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
  await ts.server.strings.setTranslation('mobs.name.slime', 'en', 'Slime');
  await ts.server.strings.setTranslation('mobs.name.skeleton', 'en', 'Skeleton');
  // Positions stay put: no pushes. No flinches either, so a bite never cuts a cast short
  // (flinches are drawn in packages/client-web/test/fight-screen.test.ts); blinks stay.
  await ts.server.settings.set('combat', { knockback: 0, flinchMs: 0 });
  // A body lies long enough to see its death, its fade and its bar gone.
  await ts.server.settings.set('mobs', { corpseMs: 4000 });
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

async function join(email: string, name: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 960, height: 600 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(`${client.url}`);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await page.getByLabel('I accept the terms of service and the privacy policy').check();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await row.getByRole('button', { name: 'Play' }).click();
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  return page;
}

interface Stats {
  swings: number;
  casts: number;
  hits: number;
  sparks: number;
  projectiles: number;
  trails: number;
  telegraphs: number;
  statusLooks: number;
  deaths: number;
  monsters: number;
  acting: number;
  tinted: number;
  looping: number;
  effects: number;
  particles: number;
  flying: number;
  flyingArt: string[];
  telegraphsShown: number;
  shake: { kicks: number; peak: number; scale: number };
  tags: number;
  bars: number;
}

interface Tint {
  r: number;
  g: number;
  b: number;
  amount: number;
}

/** A frame at 60 frames a second, in milliseconds. */
const AT_60 = 1000 / 60;

type Debug = {
  mmorpgDebug: {
    stage: {
      view: { shake: { x: number; y: number } };
      resetFrameTimes(): void;
      frameTimes(): { frames: number; median: number; p90: number };
    };
    world: {
      net?: { you?: number };
      fightStats: Stats;
      drawnBodies(): Record<
        number,
        { kind: string; animation: string | undefined; opacity: number; tint: Tint | undefined }
      >;
      drawnLooks(): Record<number, { body?: { part: string } } | undefined>;
      fight: {
        bodyOf(e: number):
          | {
              action: string | null;
              dead: boolean;
              blinking: boolean;
              tint: Tint | null;
              sparks: number;
              statuses: string[];
            }
          | undefined;
        overheads: { tag(e: number): { text: string; hp: number; bar: boolean } | undefined };
      };
    };
  };
  /** What the page drew over its frames since the recorder was last cleared. */
  fightRecord?: { shake: number; tint: Record<number, number>; opacity: Record<number, number> };
};

const stats = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.fightStats);
const bodies = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.drawnBodies());
const bodyOf = (page: Page, e: number) =>
  page.evaluate((e) => (globalThis as unknown as Debug).mmorpgDebug.world.fight.bodyOf(e), e);
const tagOf = (page: Page, e: number) =>
  page.evaluate(
    (e) => (globalThis as unknown as Debug).mmorpgDebug.world.fight.overheads.tag(e),
    e,
  );
const you = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.net!.you!);
const looks = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.drawnLooks());

/**
 * Watches every frame the page draws: the camera's biggest shake, and each drawn body's
 * strongest colour and faintest opacity, so a flash or a shake that lasts a tenth of a
 * second is seen. `clear` starts again from now.
 */
async function record(page: Page, clear = false) {
  await page.evaluate((clear) => {
    const g = globalThis as unknown as Debug;
    if (g.fightRecord) {
      if (clear) g.fightRecord = { shake: 0, tint: {}, opacity: {} };
      return;
    }
    g.fightRecord = { shake: 0, tint: {}, opacity: {} };
    const page = globalThis as unknown as { requestAnimationFrame(fn: () => void): void };
    const raf = (fn: () => void) => page.requestAnimationFrame(fn);
    const frame = () => {
      const r = g.fightRecord!;
      const d = g.mmorpgDebug;
      r.shake = Math.max(r.shake, Math.hypot(d.stage.view.shake.x, d.stage.view.shake.y));
      for (const [e, b] of Object.entries(d.world.drawnBodies())) {
        const k = Number(e);
        r.tint[k] = Math.max(r.tint[k] ?? 0, b.tint?.amount ?? 0);
        r.opacity[k] = Math.min(r.opacity[k] ?? 1, b.opacity);
      }
      raf(frame);
    };
    raf(frame);
  }, clear);
}
const recorded = (page: Page) => page.evaluate(() => (globalThis as unknown as Debug).fightRecord!);

const at = (e: EntityId) => world.position(e)!;
const spaceOf = (e: EntityId) => world.spaceOf(e)!.id;
const angle = (from: EntityId, to: EntityId) =>
  Math.atan2(at(to).y - at(from).y, at(to).x - at(from).x);

describe('combat on screen (B5.9b)', () => {
  it(
    "one fight shows monsters drawn and named, another player's attacks, a projectile, a ground telegraph, hit sparks, screen shake, a status look, HP bars and a death",
    { timeout: 240_000 },
    async () => {
      const page = await join('ana@example.com', 'Anika');
      const other = await join('bo@example.com', 'Bowen');
      await page.locator('#world[data-others="1"]').waitFor({ timeout: 20_000 });
      const ana = await you(page);
      const bowen = await you(other);
      const start = at(ana);
      // Bowen stands east of Anika, the slime between them; the skeleton to the west.
      movement.teleport(bowen, start.x + 110, start.y);
      const slime = mobs.spawn(spaceOf(ana), SLIME, { x: start.x + 60, y: start.y })!;
      const skeleton = mobs.spawn(spaceOf(ana), SKELETON, { x: start.x - 120, y: start.y + 20 })!;
      expect(slime).toBeDefined();
      expect(skeleton).toBeDefined();

      // Monsters drawn with their own art (a whole sheet, a paper doll of LPC monster parts,
      // not a player stand-in), named, and animated.
      await expect
        .poll(
          async () => {
            const b = await bodies(page);
            return [b[slime]?.kind, b[skeleton]?.kind];
          },
          { timeout: 20_000 },
        )
        .toEqual(['sheet', 'doll']);
      expect((await looks(page))[skeleton]).toMatchObject({
        body: { part: 'lpc.male.body_skeleton' },
        head: { part: 'lpc.male.heads_skeleton' },
      });
      // Monsters are not players nearby.
      expect(await page.locator('#world').getAttribute('data-others')).toBe('1');
      await expect.poll(async () => (await stats(page)).tags, { timeout: 10_000 }).toBe(2);
      expect((await tagOf(page, slime))?.text).toBe('Lv.3 Slime');
      expect((await tagOf(page, skeleton))?.text).toBe('Lv.7 Skeleton');
      // A mini-boss's bar shows from the start; an unhurt slime's does not.
      expect((await tagOf(page, skeleton))?.bar).toBe(true);
      expect((await tagOf(page, slime))?.bar).toBe(false);
      expect((await bodies(page))[slime]?.animation).toBe('idle');

      // The slime bites Anika: her camera shakes, a spark plays on her, she blinks.
      await record(page);
      expect(fight.basicAttack(slime, { focus: ana, facing: angle(slime, ana) }).ok).toBe(true);
      await expect
        .poll(async () => (await bodyOf(page, ana))?.sparks ?? 0, { timeout: 10_000 })
        .toBeGreaterThan(0);
      expect((await bodyOf(page, ana))?.blinking).toBe(true);
      await expect
        .poll(async () => (await recorded(page)).shake, { timeout: 5000 })
        .toBeGreaterThan(1);
      const fullShake = (await recorded(page)).shake;
      expect((await stats(page)).shake.kicks).toBeGreaterThan(0);

      // Bowen's attacks: Anika's screen plays his swing on his paper doll, a spark and a
      // white flash on the slime, and its HP bar.
      await record(page, true);
      const swingsBefore = (await stats(page)).swings;
      expect(fight.basicAttack(bowen, { facing: angle(bowen, slime) }).ok).toBe(true);
      await expect
        .poll(async () => (await bodies(page))[bowen]?.animation, { timeout: 10_000 })
        .toBe('slash');
      expect((await stats(page)).swings).toBeGreaterThan(swingsBefore);
      await expect
        .poll(async () => (await bodyOf(page, slime))?.sparks ?? 0, { timeout: 10_000 })
        .toBeGreaterThan(0);
      await expect
        .poll(async () => (await recorded(page)).tint[slime] ?? 0, { timeout: 5000 })
        .toBeGreaterThan(0.8);
      await expect
        .poll(async () => (await tagOf(page, slime))?.bar, { timeout: 10_000 })
        .toBe(true);
      expect((await tagOf(page, slime))!.hp).toBeLessThan(1);
      expect((await stats(page)).bars).toBeGreaterThanOrEqual(2);
      // Hit, the slime fights back (its AI): it plays its sheet's attack when it bites.
      await expect
        .poll(async () => (await bodies(page))[slime]?.animation, { timeout: 15_000 })
        .toBe('slash');

      // A projectile from Bowen, south across open ground, flying on Anika's screen: its
      // art and a trail of sparks behind it.
      const trails = (await stats(page)).trails;
      fight.attack(bowen, {
        source: 'test',
        shape: { kind: 'circle', radius: 10 },
        spawn: 'projectile',
        projectile: { speed: 90, range: 260 },
        facing: Math.PI / 2,
      });
      await expect
        .poll(
          async () => {
            const s = await stats(page);
            return s.flying === 1 && s.flyingArt[0] === 'bolt' && s.trails > trails + 2;
          },
          { timeout: 10_000 },
        )
        .toBe(true);
      const shot = process.env.B5_9B_SHOT;
      if (shot) await page.screenshot({ path: shot.replace(/\.png$/, '-projectile.png') });

      // Bowen casts a skill: Anika's screen plays its own animation (from the skill's look)
      // and its own projectile art.
      const casts = (await stats(page)).casts;
      expect(skills.castAs(bowen, FIRE_THRUST, 1, { facing: -Math.PI / 2 }).ok).toBe(true);
      await expect
        .poll(async () => (await bodyOf(page, bowen))?.action, { timeout: 10_000 })
        .toBe('thrust');
      expect((await stats(page)).casts).toBe(casts + 1);
      await expect
        .poll(async () => (await bodies(page))[bowen]?.animation, { timeout: 10_000 })
        .toBe('thrust');
      await expect.poll(async () => (await stats(page)).projectiles, { timeout: 10_000 }).toBe(2);
      expect((await stats(page)).flyingArt).toContain('burn');

      // The skeleton's ground attack under Anika: its warning area, then the hit.
      const kicks = (await stats(page)).shake.kicks;
      fight.attack(skeleton, {
        source: 'test',
        shape: { kind: 'circle', radius: 64 },
        spawn: 'zone',
        zone: { delayMs: 3000, durationMs: 600 },
        origin: { x: at(ana).x, y: at(ana).y },
      });
      await expect
        .poll(async () => (await stats(page)).telegraphsShown, { timeout: 10_000 })
        .toBe(1);

      // Poison on the slime: its colour and its bubbling, for everyone who sees it.
      expect(statuses.apply(slime, 'poison')).toBe('applied');
      await expect
        .poll(async () => (await bodyOf(page, slime))?.statuses, { timeout: 10_000 })
        .toEqual(['poison']);
      await expect.poll(async () => (await stats(page)).looping, { timeout: 10_000 }).toBe(1);
      // Its own colour, #44cc66, on the drawn sheet monster.
      const poison = {
        r: expect.closeTo(0x44 / 255, 5),
        g: expect.closeTo(0xcc / 255, 5),
        b: expect.closeTo(0x66 / 255, 5),
        amount: expect.closeTo(0.32, 5),
      };
      expect((await bodyOf(page, slime))?.tint).toEqual(poison);
      await expect
        .poll(async () => (await bodies(page))[slime]?.tint, { timeout: 5000 })
        .toEqual(poison);

      // Everything at once on the screen (for a look at it: B5_9B_SHOT=<file>).
      if (shot) await page.screenshot({ path: shot });
      // And it costs a frame no more than the frame-rate budget: the CPU time of whole
      // frames (the world, the fight, the tags, the HUD) in one window of up to three, as
      // tests/e2e/frame-rate.test.ts measures (other work on the machine only adds time).
      let cpu = { frames: 0, median: Infinity, p90: Infinity };
      for (let i = 0; i < 3 && !(cpu.p90 < AT_60); i++) {
        await page.evaluate(() =>
          (globalThis as unknown as Debug).mmorpgDebug.stage.resetFrameTimes(),
        );
        await page.waitForTimeout(1500);
        cpu = await page.evaluate(() =>
          (globalThis as unknown as Debug).mmorpgDebug.stage.frameTimes(),
        );
      }
      expect(cpu.frames).toBeGreaterThan(20);
      expect(cpu.median).toBeLessThan(AT_60);
      expect(cpu.p90).toBeLessThan(AT_60);

      // The skeleton's zone lands on Anika: the hit shakes her screen.
      await expect
        .poll(async () => (await stats(page)).shake.kicks, { timeout: 10_000 })
        .toBeGreaterThan(kicks);

      // The slime dies: its sheet's death plays, its bar goes under its name, the body fades.
      fight.damage(slime, 10_000);
      await expect
        .poll(async () => (await bodies(page))[slime]?.animation, { timeout: 10_000 })
        .toBe('die');
      expect((await bodyOf(page, slime))?.dead).toBe(true);
      expect((await stats(page)).deaths).toBe(1);
      expect(await tagOf(page, slime)).toMatchObject({ text: 'Lv.3 Slime', bar: false });
      await expect
        .poll(async () => (await bodies(page))[slime]?.opacity ?? 1, { timeout: 5000 })
        .toBe(0);

      // The comfort switches (owner, effect-comfort-settings) work at once: a quarter of the
      // shake, and no flashes; kept on the device.
      expect((await stats(page)).shake.scale).toBe(1);
      await page.locator('#settings-button').click();
      await page.locator('#settings-tab-graphics').click();
      await page.getByLabel('Less screen shake').check();
      await page.getByLabel('No flashes').check();
      await page.locator('#settings-button').click();
      await expect.poll(async () => (await stats(page)).shake.scale, { timeout: 5000 }).toBe(0.25);
      expect(
        await page.evaluate(() => [
          localStorage.getItem('mmorpg:comfort.shake'),
          localStorage.getItem('mmorpg:comfort.flashes'),
        ]),
      ).toEqual(['reduced', 'reduced']);
      // Bowen hits the skeleton (again, should one miss): a spark, but no white flash on
      // Anika's screen.
      await record(page, true);
      const skeletonSparks = (await bodyOf(page, skeleton))?.sparks ?? 0;
      await expect
        .poll(
          async () => {
            fight.attack(bowen, {
              source: 'test',
              shape: { kind: 'circle', radius: 24 },
              origin: { x: at(skeleton).x, y: at(skeleton).y },
            });
            await page.waitForTimeout(150);
            return (await bodyOf(page, skeleton))?.sparks ?? 0;
          },
          { timeout: 10_000 },
        )
        .toBeGreaterThan(skeletonSparks);
      await page.waitForTimeout(300);
      expect((await recorded(page)).tint[skeleton] ?? 0).toBe(0);
      // The skeleton hits Anika (her blink long over): a quarter of the shake.
      await expect
        .poll(async () => (await bodyOf(page, ana))?.blinking, { timeout: 5000 })
        .toBe(false);
      const kicked = (await stats(page)).shake.kicks;
      await record(page, true);
      await expect
        .poll(
          async () => {
            fight.attack(skeleton, {
              source: 'test',
              shape: { kind: 'circle', radius: 24 },
              origin: { x: at(ana).x, y: at(ana).y },
            });
            await page.waitForTimeout(150);
            return (await stats(page)).shake.kicks;
          },
          { timeout: 10_000 },
        )
        .toBeGreaterThan(kicked);
      await page.waitForTimeout(300);
      const lessShake = (await recorded(page)).shake;
      expect(lessShake).toBeGreaterThan(0);
      expect(lessShake).toBeLessThan(fullShake / 2);
      expect(errors).toEqual([]);
    },
  );
});
