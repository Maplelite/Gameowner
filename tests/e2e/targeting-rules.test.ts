import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type EntityId, type ModuleContext } from '@mmorpg/sdk';
import { resourceDefs, statDefs } from '@mmorpg/module-characters';
import { jobs } from '@mmorpg/module-classes';
import type { WorldApi } from '@mmorpg/module-core-world';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * Targeting rules in the browser (B5.5b), on a computer and on a touch phone, doing what a
 * player does: with nobody near, the attack and a skill do nothing and cost nothing (no MP,
 * no cooldown, no swing, and the hint says why); beside a monster the attack targets it
 * (the ring shows) and hits it; a heal cast alone lands on the caster; in a party of three
 * a party buff reaches the member beside the caster and not the far one.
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
  damage(target: number, amount: number): number;
  health(entity: number): { hp: number; max: number; dead: boolean } | undefined;
}
interface Skills {
  learn(characterId: number, skill: number): Promise<unknown>;
}
interface Mobs {
  spawn(spaceId: string, mob: number, at: { x: number; y: number }): EntityId | undefined;
  despawn(entity: EntityId): void;
}
interface Parties {
  invite(from: number, name: string): Promise<void>;
  accept(to: number, inviteId: number): Promise<void>;
  latestInvite(to: number): number | undefined;
}

const PC: BrowserContextOptions = { viewport: { width: 800, height: 480 } };
const PHONE: BrowserContextOptions = {
  viewport: { width: 844, height: 390 },
  isMobile: true,
  hasTouch: true,
};

const probe = defineModule({
  manifest: {
    id: 'targeting-rules-probe',
    version: '1.0.0',
    layer: 'social',
    requires: {
      combat: '^0.1.0',
      characters: '^0.1.0',
      skills: '^0.1.0',
      'core-world': '^0.1.0',
      mobs: '^0.1.0',
      parties: '^0.1.0',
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
const parties = () => ctx.modules.api<Parties>('parties')!;

const SLASH = 1;
const HEAL = 2;
const PARTY = 3;
const SLIME = 1;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  // Nobody heals by themselves while a test counts what a heal did.
  await ts.server.settings.set('combat', { regenIntervalMs: 3_600_000 });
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
  await c.saveDraft(jobs, jobs.schema.parse({ id: 0, tier: 0, primary_stat: 'max_hp' }), a);
  const skill = c.typeOf('skills.skill')!.def;
  const base = { job: 0, sp_per_level: 0, cost: { mp: 10 } };
  // A slash at an enemy (needs a target), a heal for one friend and a party buff, each with
  // a long cooldown, so a cast that was not refused shows on the slot.
  await c.saveDraft(
    skill,
    skill.schema.parse({
      ...base,
      id: SLASH,
      name: 'Slash',
      casting: { active_ms: [0], recovery_ms: 150 },
      timing: { cooldown_ms: 4000 },
      targeting: { shape: 'arc', range: 60 },
    }) as never,
    a,
  );
  await c.saveDraft(
    skill,
    skill.schema.parse({
      ...base,
      id: HEAL,
      name: 'Heal',
      category: 'buff',
      timing: { cooldown_ms: 4000 },
      targeting: { filter: 'ally', shape: 'circle', range: 150 },
      damage: { percent: 0 },
      effects: [{ type: 'combat.heal', params: { amount: 30 } }],
    }) as never,
    a,
  );
  await c.saveDraft(
    skill,
    skill.schema.parse({
      ...base,
      id: PARTY,
      name: 'Rally',
      category: 'buff',
      timing: { cooldown_ms: 4000 },
      targeting: { filter: 'party', shape: 'circle', range: 150, max_targets: 5 },
      damage: { percent: 0 },
      effects: [{ type: 'combat.heal', params: { amount: 20 } }],
    }) as never,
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
  options: BrowserContextOptions = PC,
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
    stage: {
      canvas: {
        getBoundingClientRect(): { left: number; top: number; width: number; height: number };
      };
      view: { project(p: { x: number; y: number }, z: number): { x: number; y: number } };
    };
    game: { getState(): { world: { characterId: number } | null } };
    world: {
      hud: { setSlot(slot: number, kind: string, ref: number): void };
      fight: {
        counts: { swings: number };
        bodyOf(entity: number): { action: string | null } | undefined;
      };
      net?: {
        you: number;
        self(): { x: number; y: number } | undefined;
        remote(id: number): { x: number; y: number; z: number } | undefined;
      };
      target?: {
        target: number;
        attacking: boolean;
        relation: string;
        ring: { visible: boolean };
      };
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
const swings = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.fight.counts.swings);
/** The animation the player's own body is playing now (null: standing, no swing). */
const ownAction = (page: Page) =>
  page.evaluate(() => {
    const w = (globalThis as unknown as Debug).mmorpgDebug.world;
    return w.fight.bodyOf(w.net!.you)?.action ?? null;
  });
const bar = async (page: Page, key: string) =>
  Number(
    await page.locator(`#hud-bar .hud-resource[data-key="${key}"]`).getAttribute('data-value'),
  );
const hp = (character: number) => combat().health(combat().entityOf(character)!)!.hp;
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

/** A key held for a moment, as a finger on a key is (a press and a release in one frame can be lost). */
async function tapKey(page: Page, key: string) {
  await page.keyboard.down(key);
  await page.waitForTimeout(120);
  await page.keyboard.up(key);
}

/** The control for slot `index`, and what pressing it is on this device. */
function controls(page: Page, touch: boolean) {
  return {
    attack: () => (touch ? page.locator('#touch-attack').tap() : page.keyboard.press('KeyJ')),
    slot: (index: number) =>
      touch
        ? page.locator(`.touch-slot[data-index="${index}"]`).tap()
        : tapKey(page, `Digit${index + 1}`),
    cooling: (index: number) =>
      page
        .locator(
          touch
            ? `.touch-slot[data-index="${index}"]`
            : `#skill-bar .hud-slot[data-slot="${index}"]`,
        )
        .getAttribute('data-cooling'),
  };
}

let run = 0;

for (const [label, options] of [
  ['a computer', PC],
  ['a touch phone', PHONE],
] as const) {
  describe(`targeting rules in the browser on ${label} (B5.5b)`, () => {
    it(
      'no target, no use; beside a monster the attack targets and hits it; a heal alone lands on the caster; a party buff reaches the near member only; a tap on a friend selects them, the heal lands on them, a second tap opens the menu',
      { timeout: 240_000 },
      async () => {
        const n = ++run;
        const touch = options.hasTouch === true;
        const page = await join(`ana${n}@example.com`, `Anika${n}`, options);
        const id = await characterIdOf(page);
        const me = combat().entityOf(id)!;
        const space = world().spaceOf(me as EntityId)!.id;
        const use = controls(page, touch);
        const put = (slot: number, ref: number) =>
          page.evaluate(
            ([s, r]) =>
              (globalThis as unknown as Debug).mmorpgDebug.world.hud.setSlot(s!, 'skill', r!),
            [slot, ref] as const,
          );
        for (const s of [SLASH, HEAL, PARTY]) await ctx.modules.api<Skills>('skills')!.learn(id, s);
        await put(0, SLASH);
        await put(1, HEAL);
        await put(2, PARTY);
        await expect.poll(() => bar(page, 'mp'), SOON).toBe(200);

        // Nobody near: the attack and the skill do nothing and cost nothing, and say why.
        await use.attack();
        await expect
          .poll(() => page.getByRole('status').textContent(), SOON)
          .toContain('No target');
        // No swing is played at nothing: the own body stays still after the key or the button.
        expect(await ownAction(page)).toBeNull();
        await use.slot(0);
        await page.waitForTimeout(600);
        expect(await ownAction(page)).toBeNull();
        expect(await bar(page, 'mp')).toBe(200);
        expect(await use.cooling(0)).toBe('false');
        expect(await swings(page)).toBe(0);
        expect(await target(page)).toMatchObject({ target: 0, ring: { visible: false } });

        // Beside a monster: the attack targets it (the ring shows) and hits it.
        const here = await selfAt(page);
        const slime = mobs().spawn(space, SLIME, { x: here.x + 24, y: here.y })!;
        await seen(page, slime);
        await use.attack();
        await expect.poll(async () => (await target(page))?.target, SOON).toBe(slime);
        expect(await target(page)).toMatchObject({ relation: 'enemy', ring: { visible: true } });
        await expect.poll(() => combat().health(slime)!.hp, SOON).toBeLessThan(5000);
        // The skill goes off on it: MP spent, the cooldown shows.
        await use.slot(0);
        await expect.poll(() => bar(page, 'mp'), SOON).toBe(190);
        expect(await use.cooling(0)).toBe('true');
        mobs().despawn(slime);

        // On a phone the Action button picks the nearest enemy first (it is the first to
        // act): a monster inside the selection range but past the weapon's reach is
        // targeted, and the status never says "No target".
        if (touch) {
          await page.waitForTimeout(1500);
          const far = mobs().spawn(space, SLIME, { x: here.x + 250, y: here.y })!;
          await seen(page, far);
          await use.attack();
          await expect.poll(async () => (await target(page))?.target, SOON).toBe(far);
          expect(await target(page)).toMatchObject({ relation: 'enemy', ring: { visible: true } });
          expect(await page.getByRole('status').textContent()).not.toContain('No target');
          mobs().despawn(far);
        }

        // A heal cast alone lands on the caster.
        combat().damage(me, 50);
        await expect.poll(() => hp(id), SOON).toBeLessThanOrEqual(55);
        await use.slot(1);
        await expect.poll(() => hp(id), SOON).toBeGreaterThanOrEqual(80);
        await expect.poll(() => bar(page, 'mp'), SOON).toBe(180);

        // A party of three: the buff reaches the member beside the caster, not the far one.
        const bo = await join(`bo${n}@example.com`, `Bowen${n}`);
        const cy = await join(`cy${n}@example.com`, `Cyrus${n}`);
        const boId = await characterIdOf(bo);
        const cyId = await characterIdOf(cy);
        for (const [who, name] of [
          [boId, `Bowen${n}`],
          [cyId, `Cyrus${n}`],
        ] as const) {
          await parties().invite(id, name);
          await parties().accept(who, parties().latestInvite(who)!);
        }
        const at = world().position(me as EntityId)!;
        world().moveTo(combat().entityOf(boId)! as EntityId, space, { x: at.x + 70, y: at.y });
        world().moveTo(combat().entityOf(cyId)! as EntityId, space, { x: at.x + 400, y: at.y });
        for (const who of [id, boId, cyId]) combat().damage(combat().entityOf(who)!, 60);
        const before = [hp(id), hp(boId), hp(cyId)];
        await use.slot(2);
        await expect.poll(() => hp(boId), SOON).toBeGreaterThanOrEqual(before[1]! + 20);
        expect(hp(id)).toBeGreaterThanOrEqual(before[0]! + 20);
        await page.waitForTimeout(500);
        expect(hp(cyId)).toBeLessThan(before[2]! + 10);

        // A heal with Bowen standing beside the caster and not selected lands on the caster:
        // Bowen's HP does not change.
        world().moveTo(combat().entityOf(boId)! as EntityId, space, { x: at.x + 70, y: at.y });
        await seen(page, combat().entityOf(boId)!);
        await expect.poll(() => use.cooling(1), { timeout: 15_000 }).toBe('false');
        const bowenBefore = hp(boId);
        const casterBefore = hp(id);
        await use.slot(1);
        await expect.poll(() => hp(id), SOON).toBeGreaterThanOrEqual(casterBefore + 30);
        await page.waitForTimeout(500);
        expect(hp(boId)).toBe(bowenBefore);

        // A tap or click on a friendly player selects them (the ring shows); the heal then
        // lands on them, not on the caster; a second tap on them opens the player menu.
        world().moveTo(combat().entityOf(boId)! as EntityId, space, { x: at.x + 70, y: at.y });
        const boEntity = combat().entityOf(boId)!;
        await seen(page, boEntity);
        await expect.poll(() => use.cooling(1), { timeout: 15_000 }).toBe('false');
        for (const who of [id, boId]) combat().damage(combat().entityOf(who)!, 40);
        const theirs = hp(boId);
        const tapOf = async (who: number) => {
          const spot = await page.evaluate((e) => {
            const d = (globalThis as unknown as Debug).mmorpgDebug;
            const p = d.world.net!.remote(e)!;
            const ndc = d.stage.view.project(p, p.z + 24);
            const rect = d.stage.canvas.getBoundingClientRect();
            return {
              x: rect.left + ((ndc.x + 1) / 2) * rect.width,
              y: rect.top + ((1 - ndc.y) / 2) * rect.height,
            };
          }, who);
          if (touch) await page.touchscreen.tap(spot.x, spot.y);
          else await page.mouse.click(spot.x, spot.y);
        };
        const tapBody = () => tapOf(boEntity);
        // Taps until the body is drawn where it now stands and the tap finds it.
        await expect
          .poll(
            async () => {
              if ((await target(page))?.target !== boEntity) await tapBody();
              await page.waitForTimeout(400);
              return (await target(page))?.target;
            },
            { timeout: 20_000 },
          )
          .toBe(boEntity);
        expect(await target(page)).toMatchObject({
          relation: 'friendly',
          ring: { visible: true },
        });
        expect(await page.locator('#player-menu').count()).toBe(0);
        await use.slot(1);
        await expect.poll(() => hp(boId), SOON).toBeGreaterThanOrEqual(theirs + 30);
        await tapBody();
        await page.locator('#player-menu').waitFor({ timeout: 10_000 });
        await page.keyboard.press('Escape');
        await page.locator('#player-menu').waitFor({ state: 'detached' });

        // The selected friend walks out of the heal's reach (still on screen): the selection is
        // dropped, the heal goes to the caster, and nothing is refused as too far.
        world().moveTo(boEntity as EntityId, space, { x: at.x + 380, y: at.y });
        await seen(page, boEntity);
        await expect.poll(() => use.cooling(1), { timeout: 15_000 }).toBe('false');
        const bowenFar = hp(boId);
        const casterNow = hp(id);
        await use.slot(1);
        await expect.poll(() => hp(id), SOON).toBeGreaterThanOrEqual(casterNow + 30);
        await expect.poll(async () => (await target(page))?.target ?? 0, SOON).toBe(0);
        expect(hp(boId)).toBe(bowenFar);

        // A friend past the selection range cannot be selected, but a tap still opens the
        // player menu, as it always did: Cyrus stands beyond a short range, on screen.
        await ts.server.settings.set('targeting', { range: 100 });
        const cyEntity = combat().entityOf(cyId)!;
        world().moveTo(cyEntity as EntityId, space, { x: at.x + 250, y: at.y - 20 });
        await seen(page, cyEntity);
        await expect
          .poll(
            async () => {
              if ((await page.locator('#player-menu').count()) === 0) await tapOf(cyEntity);
              await page.waitForTimeout(400);
              return page.locator('#player-menu').count();
            },
            { timeout: 20_000 },
          )
          .toBe(1);
        expect(await page.locator('#player-menu-title').textContent()).toContain(`Cyrus${n}`);
        expect((await target(page))?.target).not.toBe(cyEntity);
        await page.keyboard.press('Escape');
        await page.locator('#player-menu').waitFor({ state: 'detached' });

        // A right click (computer) or a long press (phone) on a friend opens the menu at
        // once and leaves the target as it was: Bowen is selected, Cyrus's menu opens.
        await ts.server.settings.set('targeting', { range: 500 });
        world().moveTo(boEntity as EntityId, space, { x: at.x + 70, y: at.y });
        await seen(page, boEntity);
        await expect
          .poll(
            async () => {
              if ((await target(page))?.target !== boEntity) await tapBody();
              await page.waitForTimeout(400);
              return (await target(page))?.target;
            },
            { timeout: 20_000 },
          )
          .toBe(boEntity);
        const holdOn = async (who: number) => {
          const spot = await page.evaluate((e) => {
            const d = (globalThis as unknown as Debug).mmorpgDebug;
            const p = d.world.net!.remote(e)!;
            const ndc = d.stage.view.project(p, p.z + 24);
            const rect = d.stage.canvas.getBoundingClientRect();
            return {
              x: rect.left + ((ndc.x + 1) / 2) * rect.width,
              y: rect.top + ((1 - ndc.y) / 2) * rect.height,
            };
          }, who);
          if (!touch) {
            await page.mouse.click(spot.x, spot.y, { button: 'right' });
            return;
          }
          const cdp = await page.context().newCDPSession(page);
          const points = [{ x: Math.round(spot.x), y: Math.round(spot.y), id: 1 }];
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points });
          await page.waitForTimeout(800);
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          await cdp.detach();
        };
        await expect
          .poll(
            async () => {
              if ((await page.locator('#player-menu').count()) === 0) await holdOn(cyEntity);
              await page.waitForTimeout(400);
              return page.locator('#player-menu').count();
            },
            { timeout: 20_000 },
          )
          .toBe(1);
        expect(await page.locator('#player-menu-title').textContent()).toContain(`Cyrus${n}`);
        expect((await target(page))?.target).toBe(boEntity);
        expect(errors).toEqual([]);
        await Promise.all([page, bo, cy].map((p) => p.context().close()));
      },
    );
  });
}
