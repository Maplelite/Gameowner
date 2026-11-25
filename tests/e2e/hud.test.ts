import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, MapGrid, type EntityId, type ModuleContext } from '@mmorpg/sdk';
import { resourceDefs, statDefs, type CharactersApi } from '@mmorpg/module-characters';
import { jobs } from '@mmorpg/module-classes';
import { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * The HUD in the browser (B5.9, the done-when "the HUD updates"): the bottom bar's HP, MP
 * and EXP bars follow the server, a skill on the skill bar casts from its key, repeats while
 * held and stops when let go, paying MP each time until the slot shades; a cooldown sweeps
 * its slot for its whole length and holds a held key until it ends; a skill with charges
 * counts them; hits and heals show numbers in their styles; and a death shows the death box
 * with the EXP it cost, holds the player still, and its button wakes the player in the
 * nearest town with full HP. A phone gets the phone layout, not the PC bottom bar.
 */

const root = resolve(import.meta.dirname, '../..');
/** Waits on a server round trip: the machine may be busy with other tests. */
const SOON = { timeout: 10_000 };
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
let ctx: ModuleContext;
const errors: string[] = [];

/** What the test asks of combat and skills (their packages are not the tests' to import). */
interface Combat {
  entityOf(characterId: number): number | undefined;
  damage(target: number, amount: number, options?: { source?: number | null }): number;
  heal(target: number, amount: number, source?: number | null): number;
  health(entity: number): { hp: number; max: number; dead: boolean } | undefined;
}
interface Skills {
  learn(characterId: number, skill: number): Promise<unknown>;
}

/** A phone held sideways, as the owner plays (phone-orientation). */
const PHONE: BrowserContextOptions = {
  viewport: { width: 844, height: 390 },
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
const chars = () => ctx.modules.api<CharactersApi>('characters')!;
const world = () => ctx.modules.api<WorldApi>('core-world')!;

const TOWN = 2;
const SLASH = 1;
const SMASH = 2;
const DASH = 3;
const COOLDOWN_MS = 2500;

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
  // The starter field (map 1) returns to a town of its own.
  const field = (await c.drafts(maps)).find((d) => d.row.id === 1)!.row;
  await c.saveDraft(maps, { ...field, return_map: TOWN }, a);
  await c.saveDraft(
    maps,
    maps.schema.parse({ id: TOWN, width: 20, height: 20, spawn_x: 160, spawn_y: 170 }),
    a,
  );
  for (const row of chunkRows(TOWN, new MapGrid({ width: 20, height: 20, tileSize: 32 }))) {
    await c.saveDraft(mapChunks, row, a);
  }
  // A beginner with three skills: the main attack, no cooldown, 10 MP a cast (owner,
  // combat-fight-rhythm); one with a cooldown; one with two charges.
  await c.saveDraft(jobs, jobs.schema.parse({ id: 0, tier: 0, primary_stat: 'max_hp' }), a);
  const skill = c.typeOf('skills.skill')!.def;
  const skills = [
    { id: SLASH, name: 'Slash', cost: { mp: 10 }, casting: { active_ms: [0], recovery_ms: 150 } },
    { id: SMASH, name: 'Smash', cost: { mp: 10 }, timing: { cooldown_ms: COOLDOWN_MS } },
    { id: DASH, name: 'Dash', timing: { charges: 2, recharge_ms: 3000 } },
  ];
  for (const s of skills) {
    await c.saveDraft(
      skill,
      skill.schema.parse({
        job: 0,
        sp_per_level: 0,
        casting: { active_ms: [0] },
        targeting: { shape: 'arc', range: 60 },
        ...s,
      }) as never,
      a,
    );
  }
  // Blows do not push the monster out of the skills' reach while the bar is held down.
  await ts.server.settings.set('combat', { knockback: 0, flinchMs: 0 });
  // A monster that stands still and hits nobody: skills at enemies need a target (B5.5b).
  const mob = c.typeOf('mobs.mob')!.def;
  await c.saveDraft(
    mob,
    mob.schema.parse({
      id: 1,
      hp: 50_000,
      wander_radius: 0,
      touch_damage: 0,
      basic_weight: 0,
    }) as never,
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

async function join(
  email: string,
  name: string,
  options: BrowserContextOptions = { viewport: { width: 800, height: 480 } },
): Promise<Page> {
  const context = await browser.newContext(options);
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

/** A bar's numbers as the page shows them. */
const bar = async (page: Page, key: string) => {
  const el = page.locator(`#hud-bar .hud-resource[data-key="${key}"]`);
  return {
    value: Number(await el.getAttribute('data-value')),
    max: Number(await el.getAttribute('data-max')),
  };
};

type Debug = {
  mmorpgDebug: {
    game: { getState(): { world: { characterId: number } | null } };
    world: {
      hud: { setSlot(slot: number, kind: string, ref: number): void };
      numbers: { shown: { taken: number; heal: number }; count: number };
      net?: { self(): { x: number; y: number } | undefined };
    };
  };
};

const characterIdOf = (page: Page) =>
  page.evaluate(
    () => (globalThis as unknown as Debug).mmorpgDebug.game.getState().world!.characterId,
  );
const shown = (page: Page) =>
  page.evaluate(() => ({ ...(globalThis as unknown as Debug).mmorpgDebug.world.numbers.shown }));
/** Where the page has its own player (its prediction). */
const selfAt = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.net!.self()!);
const mp = async (page: Page) => (await bar(page, 'mp')).value;
const slotOf = (page: Page, index: number) =>
  page.locator(`#skill-bar .hud-slot[data-slot="${index}"]`);

/**
 * The cooldown sweep over a slot as the page runs it: its length, and where its end falls on
 * the page clock next to the cooldown's own end (a sweep shortened by a redraw ends early).
 */
const sweep = async (page: Page, index: number) => {
  const [found] = await slotOf(page, index)
    .locator('.hud-cooldown')
    .evaluateAll((els) =>
      els.map((e) => {
        const el = e as unknown as {
          dataset: Record<string, string>;
          getAnimations(): {
            startTime: number | null;
            effect: { getComputedTiming(): { duration: unknown; endTime: unknown } } | null;
          }[];
        };
        const a = el.getAnimations()[0];
        if (!a?.effect || a.startTime === null) return null;
        const t = a.effect.getComputedTiming();
        return {
          ms: Number(el.dataset.ms),
          duration: Number(t.duration),
          // Off from the cooldown's end by this much (page clock).
          off: a.startTime + Number(t.endTime) - Number(el.dataset.ready),
        };
      }),
    );
  return found ?? null;
};

describe('the HUD in the browser (B5.9)', () => {
  it(
    'the bars follow HP, MP and EXP; the skill bar casts, repeats, stops, sweeps cooldowns and counts charges; numbers show; death shows the box, holds still and wakes in town',
    { timeout: 180_000 },
    async () => {
      const page = await join('ana@example.com', 'Anika');
      const id = await characterIdOf(page);
      const entity = combat().entityOf(id)!;
      // The bottom bar: HP and MP full, level 1, no EXP.
      await expect.poll(() => bar(page, 'hp'), SOON).toEqual({ value: 100, max: 100 });
      expect(await bar(page, 'mp')).toEqual({ value: 200, max: 200 });
      await expect.poll(() => page.locator('#hud-bar').getAttribute('data-level'), SOON).toBe('1');
      expect(await page.locator('#hud-exp').getAttribute('data-exp')).toBe('0');

      // The skills on the bar (dragged there from the skill window, B6.12; here the HUD asks).
      // A monster beside the player to aim the skills at (they are refused with no target).
      const here = world().position(entity as EntityId)!;
      ctx.modules
        .api<{
          spawn(space: string, mob: number, at: { x: number; y: number }): unknown;
        }>('mobs')!
        .spawn(world().spaceOf(entity as EntityId)!.id, 1, { x: here.x + 24, y: here.y });
      const learn = ctx.modules.api<Skills>('skills')!;
      for (const s of [SLASH, SMASH, DASH]) await learn.learn(id, s);
      const put = (slot: number, ref: number) =>
        page.evaluate(
          ([s, r]) =>
            (globalThis as unknown as Debug).mmorpgDebug.world.hud.setSlot(s!, 'skill', r!),
          [slot, ref],
        );
      await put(0, SLASH);
      await put(1, SMASH);
      await put(3, DASH);
      const slot = slotOf(page, 0);
      await expect.poll(() => slot.getAttribute('data-ref'), SOON).toBe(String(SLASH));
      await expect.poll(() => slotOf(page, 1).getAttribute('data-ref'), SOON).toBe(String(SMASH));
      await expect.poll(() => slotOf(page, 3).getAttribute('data-ref'), SOON).toBe(String(DASH));
      expect(await slot.getAttribute('aria-label')).toContain('Slash');
      expect(await slot.getAttribute('data-short')).toBe('false');
      // The PC bar holds its 12 slots on an 800-pixel screen.
      expect(await page.locator('#hud-bar').getAttribute('data-layout')).toBe('pc');
      const last = (await slotOf(page, 11).boundingBox())!;
      expect(last.x + last.width).toBeLessThanOrEqual(800);

      // One press, one cast: 10 MP.
      await page.keyboard.press('Digit1');
      await expect.poll(() => mp(page), SOON).toBe(190);
      // Held, it casts again and again at the server's pace; let go, it stops. One cast may
      // be on its way as the key goes up, never more: a repeat that went on would drain the
      // MP while the test waits twice as long as the casts so far took.
      const held = performance.now();
      await page.keyboard.down('Digit1');
      await expect.poll(() => mp(page), SOON).toBeLessThanOrEqual(160);
      await page.keyboard.up('Digit1');
      const pace = Math.max(1000, (performance.now() - held) * 2);
      const atUp = await mp(page);
      await page.waitForTimeout(pace);
      const after = await mp(page);
      expect(after).toBeGreaterThanOrEqual(atUp - 10);
      await page.waitForTimeout(pace / 2);
      expect(await mp(page)).toBe(after);

      // A cooldown: the slot sweeps for the cooldown's whole length, and a redraw of the bar
      // (each HP or MP change redraws it) neither shortens nor restarts the sweep.
      const smash = slotOf(page, 1);
      let left = await mp(page);
      await page.keyboard.press('Digit2');
      await expect.poll(() => mp(page), SOON).toBe(left - 10);
      left -= 10;
      await expect.poll(() => smash.getAttribute('data-cooling'), SOON).toBe('true');
      await expect.poll(() => sweep(page, 1), SOON).not.toBeNull();
      const first = (await sweep(page, 1))!;
      expect(first.ms).toBeGreaterThan(COOLDOWN_MS - 200);
      expect(first.ms).toBeLessThanOrEqual(COOLDOWN_MS);
      expect(first.duration).toBe(first.ms);
      expect(Math.abs(first.off)).toBeLessThan(500);
      await page.waitForTimeout(600);
      combat().damage(entity, 1);
      await expect.poll(async () => (await bar(page, 'hp')).value, SOON).toBe(99);
      const redrawn = (await sweep(page, 1))!;
      expect(redrawn).toEqual(first);
      // It ends with the cooldown.
      await expect.poll(() => smash.getAttribute('data-cooling'), SOON).toBe('false');
      expect(await smash.locator('.hud-cooldown').count()).toBe(0);
      // Held, it casts, waits out the cooldown, and casts again by itself.
      await page.keyboard.down('Digit2');
      await expect.poll(() => mp(page), SOON).toBe(left - 10);
      const cast = performance.now();
      await expect.poll(() => smash.getAttribute('data-cooling'), SOON).toBe('true');
      await expect.poll(() => mp(page), { timeout: 15_000 }).toBe(left - 20);
      expect(performance.now() - cast).toBeGreaterThan(COOLDOWN_MS - 500);
      await page.keyboard.up('Digit2');

      // Charges: the slot counts them down and back up as each comes back.
      const dash = slotOf(page, 3);
      expect(await dash.getAttribute('data-charges')).toBe('2');
      await page.keyboard.press('Digit4');
      await expect.poll(() => dash.getAttribute('data-charges'), SOON).toBe('1');
      await expect.poll(() => dash.getAttribute('data-charges'), SOON).toBe('2');

      // Held until the MP runs out; then the slot is shaded.
      await page.keyboard.down('Digit1');
      await expect.poll(() => mp(page), { timeout: 15_000 }).toBe(0);
      await page.keyboard.up('Digit1');
      await expect.poll(() => slot.getAttribute('data-short'), SOON).toBe('true');

      // Dragged onto another slot, they change places; dragged off the bar, it empties.
      await slot.dragTo(smash);
      await expect.poll(() => smash.getAttribute('data-ref'), SOON).toBe(String(SLASH));
      expect(await slot.getAttribute('data-ref')).toBe(String(SMASH));
      await smash.dragTo(page.locator('#stage'), { targetPosition: { x: 200, y: 120 } });
      await expect.poll(() => smash.getAttribute('data-kind'), SOON).toBe('empty');
      expect(await slot.getAttribute('data-ref')).toBe(String(SMASH));

      // A hit taken shows its number in the damage-taken style; a heal its own.
      const before = await shown(page);
      combat().damage(entity, 29);
      await expect.poll(async () => (await bar(page, 'hp')).value, SOON).toBe(70);
      await expect.poll(async () => (await shown(page)).taken, SOON).toBe(before.taken + 1);
      await expect
        .poll(() => page.locator('#numbers span[data-style="taken"]').allTextContents(), SOON)
        .toContain('29');
      combat().heal(entity, 10, entity);
      await expect.poll(async () => (await bar(page, 'hp')).value, SOON).toBe(80);
      await expect.poll(async () => (await shown(page)).heal, SOON).toBe(before.heal + 1);

      // Alive, the walking key walks (the control for the dead below).
      const standing = await selfAt(page);
      await page.keyboard.down('KeyD');
      await expect
        .poll(async () => (await selfAt(page)).x - standing.x, { timeout: 15_000 })
        .toBeGreaterThan(16);
      await page.keyboard.up('KeyD');

      // EXP on the bar; then a death costs 10% of the level's EXP, shown in the death box.
      await chars().progress.give(id, 5);
      await expect.poll(() => page.locator('#hud-exp').getAttribute('data-exp'), SOON).toBe('5');
      combat().damage(entity, 999);
      const box = page.locator('#death');
      await box.waitFor({ timeout: 10_000 });
      await expect.poll(() => box.getAttribute('data-exp-lost'), SOON).toBe('1');
      expect(await box.textContent()).toContain('You lost 1 EXP.');
      await expect.poll(() => page.locator('#hud-exp').getAttribute('data-exp'), SOON).toBe('4');
      expect(await bar(page, 'hp')).toEqual({ value: 0, max: 100 });
      expect(await page.locator('#world').getAttribute('data-map')).toBe('1');
      // The dead lie still: the walking key moves nothing on the page, nor on the server.
      const fell = await selfAt(page);
      const server = { ...world().position(entity as never)! };
      await page.keyboard.down('KeyD');
      await page.waitForTimeout(1000);
      expect(await selfAt(page)).toMatchObject({ x: fell.x, y: fell.y });
      await page.keyboard.up('KeyD');
      expect(world().position(entity as never)).toMatchObject({ x: server.x, y: server.y });

      // Its button: the town, full HP, the box gone.
      await page.getByRole('button', { name: 'Wake up in town' }).click();
      await page.locator(`#world[data-map="${TOWN}"]`).waitFor({ timeout: 20_000 });
      await expect.poll(async () => (await bar(page, 'hp')).value, SOON).toBe(100);
      await box.waitFor({ state: 'detached', timeout: 10_000 });
      expect(combat().health(entity)).toMatchObject({ hp: 100, dead: false });
      expect(world().instance(world().spaceOf(entity as never)!.id)!.mapId).toBe(TOWN);
      expect(errors).toEqual([]);
    },
  );

  it(
    'a phone keeps the phone layout: the level and bars in a row along the top, EXP along the bottom edge, no PC bottom bar',
    { timeout: 120_000 },
    async () => {
      const page = await join('bo@example.com', 'Bowen', PHONE);
      const hud = page.locator('#hud-bar');
      await expect.poll(() => hud.getAttribute('data-layout'), SOON).toBe('phone');
      await expect.poll(() => bar(page, 'hp'), SOON).toEqual({ value: 100, max: 100 });
      expect(await bar(page, 'mp')).toEqual({ value: 200, max: 200 });
      // No skill bar: touch buttons hold the skills on a phone (B5.9c).
      expect(await page.locator('#skill-bar').count()).toBe(0);
      const box = (await hud.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(PHONE.viewport!.width);
      expect(box.y + box.height).toBeLessThanOrEqual(PHONE.viewport!.height);
      // TWOM's arrangement (B5.9d): the level, HP and MP in one row along the top, with no
      // box and with their numbers; the thin EXP bar runs along the very bottom edge.
      expect(box.y).toBeLessThan(24);
      const look = (await page.evaluate(
        `(() => { const s = getComputedStyle(document.getElementById('hud-bar')); return [s.backgroundColor, s.borderTopWidth]; })()`,
      )) as string[];
      expect(look).toEqual(['rgba(0, 0, 0, 0)', '0px']);
      const level = (await page.locator('#hud-level').boundingBox())!;
      const hp = (await page.locator('.hud-resource[data-key="hp"]').boundingBox())!;
      const mp = (await page.locator('.hud-resource[data-key="mp"]').boundingBox())!;
      expect(Math.abs(level.y + level.height / 2 - (hp.y + hp.height / 2))).toBeLessThan(8);
      expect(hp.x).toBeGreaterThan(level.x);
      expect(mp.x).toBeGreaterThan(hp.x + hp.width - 2);
      expect(Math.abs(mp.y - hp.y)).toBeLessThan(2);
      expect(await page.locator('.hud-resource[data-key="hp"]').textContent()).toContain('100/100');
      const exp = (await page.locator('#hud-exp').boundingBox())!;
      expect(exp.height).toBeLessThan(20);
      expect(exp.y + exp.height).toBeGreaterThan(PHONE.viewport!.height - 16);
      // Between the D-pad and the skill arc, as in TWOM's picture (B5.9h; phone-hud.test.ts
      // measures it against the reference).
      const dpad = (await page.locator('[data-slot="dpad"]').boundingBox())!;
      const arc = (await page.locator('[data-slot="arc-0"]').boundingBox())!;
      expect(exp.x).toBeGreaterThanOrEqual(dpad.x + dpad.width - 1);
      expect(exp.x + exp.width).toBeLessThan(arc.x);
      expect(exp.width).toBeGreaterThan(PHONE.viewport!.width * 0.25);
      expect(await page.locator('#hud-exp').textContent()).toMatch(/^\d+\.\d\d%$/);
      expect(errors).toEqual([]);
    },
  );
});
