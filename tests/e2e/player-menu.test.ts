import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import { resourceDefs, statDefs } from '@mmorpg/module-characters';
import { jobs } from '@mmorpg/module-classes';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { itemDefs } from '@mmorpg/module-items';
import { mobDefs, type MobsApi } from '@mmorpg/module-mobs';
import type { PlayersApi } from '@mmorpg/module-players';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { ClassesApi } from '@mmorpg/module-classes';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * B7.6b's done-when in the browser: players see each other's name tags under their feet and
 * their own, on a computer (1280x720) and a phone (844x390, touch). A click or tap on another
 * player opens the menu with only the entries that apply (in a party together: no party
 * invite; friends: remove friend instead of add; blocked: unblock), each entry works, the
 * profile shows name, level, job, look and gear (and no gear when the player turned it off),
 * an entry a probe module registers shows only when its check says so, and the name
 * settings, the editor's look, staff colours, badges and a label ring show on the tags.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];

const SWORD = 1;
const SLIME = 1;
const KNIGHT = 1;

/** Each character's body on its map, and what the probe module reaches. */
const bodies = new Map<number, EntityId>();
const guilds = new Map<number, string>();
const badges = new Map<number, string>();
const rings = new Map<number, { frame?: string; color?: string }>();
let apis: {
  players: PlayersApi;
  inventory: InventoryApi;
  classes: ClassesApi;
  mobs: MobsApi;
  world: WorldApi;
  /** The part of factions this needs: a character's side, set once. */
  factions: { choose(characterId: number, factionId: number): Promise<unknown> };
};
const probe = defineModule({
  manifest: {
    id: 'player-menu-e2e-probe',
    version: '1.0.0',
    layer: 'social',
    requires: {
      players: '^0.1.0',
      inventory: '^0.1.0',
      classes: '^0.1.0',
      mobs: '^0.1.0',
      'core-world': '^0.1.0',
      factions: '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.mapChanged, (e) => {
      if (e.entity !== undefined) bodies.set(e.characterId, e.entity);
    });
  },
  start(c) {
    apis = {
      players: c.modules.api<PlayersApi>('players')!,
      inventory: c.modules.api<InventoryApi>('inventory')!,
      classes: c.modules.api<ClassesApi>('classes')!,
      mobs: c.modules.api<MobsApi>('mobs')!,
      world: c.modules.api<WorldApi>('core-world')!,
      factions: c.modules.api<(typeof apis)['factions']>('factions')!,
    };
    // What a guild, a rank and a label ring module will do (guilds B7.7, honor B8.1b, B6.13).
    apis.players.addFact('guild', (id) => guilds.get(id));
    apis.players.addBadge('probe.badge', (id) => badges.get(id));
    apis.players.addTagStyle('probe.ring', (id) => rings.get(id));
  },
});

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  // Factions are cut from the game (owner, 25 November) but still in the tree; the probe needs
  // them for the side it shows on a name tag, so they are loaded here.
  ts = testServer([...(await loadEnabledModules(sources, [...enabled, 'factions'])), probe], {
    autoTick: true,
  });
  await ts.server.start();
  await ts.server.seed();
  const a = { author: 'test' };
  const c = ts.server.content;
  await c.saveDraft(
    itemDefs,
    itemDefs.schema.parse({
      id: SWORD,
      kind: 'equipment',
      equip_type: 'weapon',
      look: [{ layer: 'weapon_main', part: 'lpc.{body}.weapon_sword_longsword.longsword' }],
    }),
    a,
  );
  // HP, so the slime can be fought and picked as a target.
  await c.saveDraft(
    statDefs,
    statDefs.schema.parse({ key: 'max_hp', kind: 'base', default_value: 100 }),
    a,
  );
  await c.saveDraft(resourceDefs, resourceDefs.schema.parse({ key: 'hp', max_stat: 'max_hp' }), a);
  await c.saveDraft(jobs, jobs.schema.parse({ id: 0, tier: 0 }), a);
  await c.saveDraft(jobs, jobs.schema.parse({ id: KNIGHT, tier: 0, name: 'Knight' }), a);
  await c.saveDraft(
    mobDefs,
    mobDefs.schema.parse({
      id: SLIME,
      name: 'mobs.name.slime',
      level: 3,
      hp: 400,
      sprite: 'body=lpc.male.body_skeleton head=lpc.male.heads_skeleton',
      wander_radius: 0,
      touch_damage: 0,
      leash: 0,
    }),
    a,
  );
  await ts.server.settings.set('targeting', { range: 300 });
  expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

const PHONE: BrowserContextOptions = {
  viewport: { width: 844, height: 390 },
  isMobile: true,
  hasTouch: true,
};

/** Signs up, makes a character and plays; `role` gives the account a staff role first. */
async function join(
  email: string,
  name: string,
  options: BrowserContextOptions = { viewport: { width: 1280, height: 720 } },
  role?: string,
): Promise<Page> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  const press = (l: Locator) => (options.hasTouch ? l.tap() : l.click());
  await page.goto(client.url);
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
  // The staff role is read when the character enters the world.
  if (role) await ts.server.executeCommand('accounts.role', { email, role });
  await press(row.getByRole('button', { name: 'Play' }));
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  return page;
}

type TagView = {
  text: string;
  color: string;
  sub: string;
  nameHidden: boolean;
  box: string;
  size: string;
  frame: string;
  badges: string[];
};
type Debug = {
  mmorpgDebug: {
    stage: {
      canvas: {
        getBoundingClientRect(): { left: number; top: number; width: number; height: number };
      };
      view: { project(at: { x: number; y: number }, z: number): { x: number; y: number } };
    };
    world: {
      net: {
        you: number;
        self(): { x: number; y: number; z: number };
        remote(id: number): { x: number; y: number; z: number } | undefined;
      };
      target: { target: number } | undefined;
      players: {
        tagOf(entity: number): TagView | undefined;
        playerOf(entity: number): Record<string, unknown> | undefined;
      };
    };
    playerActions: {
      add(a: {
        id: string;
        label: string;
        order: number;
        applies(p: { facts: Record<string, string> }): boolean;
        run(p: unknown): void;
      }): () => void;
    };
    playerBadges: { add(b: { id: string; text: string; color: string }): () => void };
  };
};

const idOf = async (name: string) =>
  (
    await ts.server.db.query<{ id: number }>('SELECT id FROM characters WHERE name = $1', [name])
  )[0]!.id;

/** The tag over a player's body as the page draws it. */
const tagOf = (page: Page, entity: number) =>
  page.evaluate(
    (e) => (globalThis as unknown as Debug).mmorpgDebug.world.players.tagOf(e) ?? null,
    entity,
  );

/** Where on the page a body's chest and feet are drawn (own body too). */
const screenOf = (page: Page, entity: number) =>
  page.evaluate((e) => {
    const { stage, world } = (globalThis as unknown as Debug).mmorpgDebug;
    const at = world.net.remote(e) ?? world.net.self();
    const rect = stage.canvas.getBoundingClientRect();
    const px = (z: number) => {
      const n = stage.view.project(at, at.z + z);
      return {
        x: rect.left + ((n.x + 1) / 2) * rect.width,
        y: rect.top + ((1 - n.y) / 2) * rect.height,
      };
    };
    return { chest: px(24), feet: px(0), map: { x: at.x, y: at.y } };
  }, entity);

/** Where on the page a point of the map (and a height) is drawn. */
const screenAt = (page: Page, at: { x: number; y: number }, z: number) =>
  page.evaluate(
    ([p, h]) => {
      const { stage } = (globalThis as unknown as Debug).mmorpgDebug;
      const n = stage.view.project(p as { x: number; y: number }, h as number);
      const rect = stage.canvas.getBoundingClientRect();
      return {
        x: rect.left + ((n.x + 1) / 2) * rect.width,
        y: rect.top + ((1 - n.y) / 2) * rect.height,
      };
    },
    [at, z] as const,
  );

/** Waits until a body stands still, then gives where it is drawn. */
async function still(page: Page, entity: number) {
  let last = await screenOf(page, entity);
  await expect
    .poll(
      async () => {
        await page.waitForTimeout(150);
        const now = await screenOf(page, entity);
        const same = Math.hypot(now.map.x - last.map.x, now.map.y - last.map.y) < 0.01;
        last = now;
        return same;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  return last;
}

/**
 * Clicks or taps a player's body: the first selects them (B5.5b), the next one, on the
 * selected player, opens that player's menu.
 */
async function open(page: Page, entity: number, touch = false) {
  const at = (await still(page, entity)).chest;
  const press = () => (touch ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y));
  await press();
  const menu = page.locator('#player-menu');
  if (
    !(await menu.waitFor({ timeout: 1500 }).then(
      () => true,
      () => false,
    ))
  ) {
    await press();
    await menu.waitFor({ timeout: 10_000 });
  }
}

/** The entries the open menu lists, by id. */
const entries = (page: Page) =>
  page
    .locator('#player-menu [data-action]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-action')));

/** Opens a player's menu until it lists what is wanted (facts and friends take a moment). */
async function menuOf(page: Page, entity: number, expected: string[]) {
  let seen: (string | null)[] = [];
  await expect
    .poll(
      async () => {
        await open(page, entity);
        seen = await entries(page);
        if (JSON.stringify(seen) !== JSON.stringify(expected)) await page.keyboard.press('Escape');
        return seen;
      },
      { timeout: 20_000 },
    )
    .toEqual(expected);
}

const target = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.target?.target ?? 0);

/** The name tags the page draws, with where each box sits. */
const drawnTags = (page: Page) =>
  page.locator('#player-tags .overhead').evaluateAll((els) =>
    els
      .filter((el) => !(el.getAttribute('style') ?? '').includes('display: none'))
      .map((el) => ({
        text: el.textContent ?? '',
        top: el.getBoundingClientRect().top,
        left: el.getBoundingClientRect().left,
        width: el.getBoundingClientRect().width,
      })),
  );

let ana: Page;
let bob: Page;
let anaId: number;
let bobId: number;
let anaBody: EntityId;
let bobBody: EntityId;

describe('the player menu in the browser (B7.6b)', () => {
  beforeAll(async () => {
    ana = await join('ana@example.com', 'Ana');
    bob = await join('bob@example.com', 'Bob');
    anaId = await idOf('Ana');
    bobId = await idOf('Bob');
    anaBody = bodies.get(anaId)!;
    bobBody = bodies.get(bobId)!;
    await ana.locator('#world[data-others="1"]').waitFor({ timeout: 20_000 });
    // Everyone enters on the same spot: Bob walks east so the two bodies can be told apart.
    const start = await ana.evaluate(
      () => (globalThis as unknown as Debug).mmorpgDebug.world.net.self().x,
    );
    await bob.keyboard.down('KeyD');
    for (let n = 0; n < 100; n++) {
      if ((await screenOf(ana, bobBody)).map.x - start > 96) break;
      await ana.waitForTimeout(150);
    }
    await bob.keyboard.up('KeyD');
  }, 180_000);

  it(
    'draws a name tag under every player’s feet, the player’s own too, at 100% interface size',
    { timeout: 60_000 },
    async () => {
      for (const [page, mine, theirs, mineBody, theirBody] of [
        [ana, 'Ana', 'Bob', anaBody, bobBody],
        [bob, 'Bob', 'Ana', bobBody, anaBody],
      ] as const) {
        await expect
          .poll(() => tagOf(page, mineBody), { timeout: 15_000 })
          .toMatchObject({ text: mine });
        await expect
          .poll(() => tagOf(page, theirBody), { timeout: 15_000 })
          .toMatchObject({ text: theirs });
        // Own name in the game's own colour, others in theirs; the boxes are dark and see-through.
        expect((await tagOf(page, mineBody))!.color).toBe('#ffe9a8');
        expect((await tagOf(page, theirBody))!.color).toBe('#f4f1e8');
        expect((await tagOf(page, theirBody))!.box).toBe('rgba(12, 14, 20, 0.62)');
        // Under the feet: the tag's box starts below where the feet are drawn.
        for (const [entity, text] of [
          [mineBody, mine],
          [theirBody, theirs],
        ] as const) {
          const feet = (await screenOf(page, entity)).feet;
          const tag = (await drawnTags(page)).find((t) => t.text === text)!;
          expect(tag.top).toBeGreaterThanOrEqual(feet.y - 1);
          expect(tag.top).toBeLessThan(feet.y + 40);
          expect(Math.abs(tag.left + tag.width / 2 - feet.x)).toBeLessThan(30);
        }
      }
      await writeFile(resolve(dir, 'name-tags.png'), await ana.screenshot());
    },
  );

  it(
    'a click selects the player, a click on the selected one opens the menu, and nothing is attacked',
    { timeout: 60_000 },
    async () => {
      await open(ana, bobBody);
      expect(await ana.locator('#player-menu-title').textContent()).toBe('Bob Lv.1');
      // Nobody is in a party, nobody is a friend, nobody is blocked: the entries that apply.
      expect(await entries(ana)).toEqual([
        'players.profile',
        'chat.whisper',
        'friends.add',
        'trade.request',
        'parties.invite',
        'friends.block',
      ]);
      expect(await target(ana)).toBe(bobBody);
      await writeFile(resolve(dir, 'player-menu.png'), await ana.screenshot());
      // Escape closes it.
      await ana.keyboard.press('Escape');
      await ana.locator('#player-menu').waitFor({ state: 'detached' });
      // A click outside closes it.
      await open(ana, bobBody);
      await ana.mouse.click(40, 600);
      await ana.locator('#player-menu').waitFor({ state: 'detached' });
      // Walking away closes it.
      await open(ana, bobBody);
      await ana.keyboard.down('KeyA');
      await ana.locator('#player-menu').waitFor({ state: 'detached', timeout: 10_000 });
      await ana.keyboard.up('KeyA');
      // A click on a monster still does what it did: it picks the monster, with no menu.
      const at = (await still(ana, anaBody)).map;
      const slime = apis.mobs.spawn(apis.world.spaceOf(anaBody)!.id, SLIME, {
        x: at.x,
        y: at.y + 60,
      })!;
      const spot = await screenAt(ana, { x: at.x, y: at.y + 60 }, 16 + 12);
      // The slime is drawn once its look is in (its tag shows).
      await ana.locator('#overheads .overhead').first().waitFor({ timeout: 15_000 });
      await ana.waitForTimeout(300);
      // Clicks again until the body is drawn and the click finds it.
      await expect
        .poll(
          async () => {
            await ana.mouse.click(spot.x, spot.y);
            await ana.waitForTimeout(400);
            return target(ana);
          },
          { timeout: 20_000 },
        )
        .toBe(slime);
      expect(await ana.locator('#player-menu').count()).toBe(0);
      apis.mobs.despawn(slime);
      await ana.keyboard.press('Escape');
    },
  );

  it('whispers from the menu, and adds a friend', { timeout: 90_000 }, async () => {
    await open(ana, bobBody);
    await ana.locator('#player-menu [data-action="chat.whisper"]').click();
    expect(await ana.locator('#chat-input').inputValue()).toBe('/w Bob ');
    await ana.locator('#chat-input').fill('/w Bob first hello');
    await ana.locator('#chat-input').press('Enter');
    await bob.locator('#chat-lines').getByText('first hello').waitFor({ timeout: 15_000 });

    await open(ana, bobBody);
    await ana.locator('#player-menu [data-action="friends.add"]').click();
    // The request is pending: no Add friend (and no Remove friend yet).
    await menuOf(ana, bobBody, [
      'players.profile',
      'chat.whisper',
      'trade.request',
      'parties.invite',
      'friends.block',
    ]);
    await ana.keyboard.press('Escape');
    // Bob's friends window shows the request; he accepts.
    await bob.keyboard.press('KeyB');
    await bob.locator('.friend-asked[data-name="Ana"] .friend-accept').click({ timeout: 15_000 });
    // Friends: Remove friend instead of Add, and the name in the friends' colour.
    await menuOf(ana, bobBody, [
      'players.profile',
      'chat.whisper',
      'trade.request',
      'friends.remove',
      'parties.invite',
      'friends.block',
    ]);
    await ana.keyboard.press('Escape');
    await expect
      .poll(async () => (await tagOf(ana, bobBody))?.color, { timeout: 10_000 })
      .toBe('#8dff8d');
    await bob.keyboard.press('KeyB');
  });

  it(
    'invites to a party from the menu, and then offers no invite to a partner',
    { timeout: 90_000 },
    async () => {
      await open(ana, bobBody);
      await ana.locator('#player-menu [data-action="parties.invite"]').click();
      await bob.locator('#party-invite').waitFor({ timeout: 15_000 });
      await bob.locator('#party-accept').click();
      // In a party together: no Party invite for either; the party colour wins over the friends'.
      await menuOf(ana, bobBody, [
        'players.profile',
        'chat.whisper',
        'trade.request',
        'friends.remove',
        'friends.block',
      ]);
      await ana.keyboard.press('Escape');
      await menuOf(bob, anaBody, [
        'players.profile',
        'chat.whisper',
        'trade.request',
        'friends.remove',
        'friends.block',
      ]);
      await bob.keyboard.press('Escape');
      await expect
        .poll(async () => (await tagOf(ana, bobBody))?.color, { timeout: 10_000 })
        .toBe('#7fd6ff');
    },
  );

  it(
    'shows the profile: name, level, job, look and gear; no gear when turned off',
    { timeout: 90_000 },
    async () => {
      const worn = await apis.inventory.add(bobId, [{ item: SWORD }], { reason: 'test' });
      await apis.inventory.equip(bobId, 'equipment', worn.value![0]!.slot, undefined);
      await apis.classes.service.setJob(bobId, KNIGHT);
      await open(ana, bobBody);
      await ana.locator('#player-menu [data-action="players.profile"]').click();
      await ana.locator('#profile-window').waitFor();
      await expect.poll(() => ana.locator('#profile-name').textContent()).toBe('Bob');
      expect(await ana.locator('#profile-level').textContent()).toBe('Lv.1');
      await expect.poll(() => ana.locator('#profile-job').textContent()).toBe('Knight');
      await ana.locator('#profile-look[data-drawn="yes"]').waitFor({ timeout: 15_000 });
      await ana.locator('#profile-gear [data-slot]').first().waitFor();
      expect(await ana.locator('#profile-gear [data-slot]').count()).toBe(1);
      await writeFile(resolve(dir, 'profile.png'), await ana.screenshot());
      await ana.locator('#profile-close').click();

      // Bob turns "Others may see my gear" off; Ana sees no gear.
      await bob.locator('#settings-button').click();
      await bob.locator('#settings-tab-gameplay').click();
      await bob.locator('#settings-share-gear').uncheck();
      await expect.poll(() => apis.players.shares(bobId)).toBe(false);
      await bob.locator('#settings-button').click();
      await open(ana, bobBody);
      await ana.locator('#player-menu [data-action="players.profile"]').click();
      await ana.locator('#profile-gear-hidden').waitFor({ timeout: 15_000 });
      expect(await ana.locator('#profile-gear').count()).toBe(0);
      await ana.locator('#profile-close').click();
    },
  );

  it(
    'shows an entry a probe module registers only when its check says so',
    { timeout: 60_000 },
    async () => {
      await ana.evaluate(() => {
        const d = (globalThis as unknown as Debug).mmorpgDebug;
        // A guild module's entry: when the player may invite, and the other is in no guild.
        d.playerActions.add({
          id: 'probe.guild',
          label: 'Guild invite',
          order: 50,
          applies: (p) =>
            (globalThis as unknown as { probeMayInvite?: boolean }).probeMayInvite === true &&
            p.facts.guild === undefined,
          run: () => undefined,
        });
      });
      await menuOf(ana, bobBody, [
        'players.profile',
        'chat.whisper',
        'trade.request',
        'friends.remove',
        'friends.block',
      ]);
      await ana.keyboard.press('Escape');
      await ana.evaluate(
        () => ((globalThis as unknown as { probeMayInvite: boolean }).probeMayInvite = true),
      );
      await menuOf(ana, bobBody, [
        'players.profile',
        'chat.whisper',
        'trade.request',
        'friends.remove',
        'probe.guild',
        'friends.block',
      ]);
      expect(await ana.locator('#player-menu [data-action="probe.guild"]').textContent()).toBe(
        'Guild invite',
      );
      await ana.keyboard.press('Escape');
      // Bob joins a guild: the entry goes (and the guild is the second line of his tag).
      guilds.set(bobId, 'Night Owls');
      apis.players.refresh();
      await menuOf(ana, bobBody, [
        'players.profile',
        'chat.whisper',
        'trade.request',
        'friends.remove',
        'friends.block',
      ]);
      await ana.keyboard.press('Escape');
      await expect
        .poll(async () => (await tagOf(ana, bobBody))?.sub, { timeout: 10_000 })
        .toBe('Night Owls');
      guilds.delete(bobId);
      await ana.evaluate(
        () => ((globalThis as unknown as { probeMayInvite: boolean }).probeMayInvite = false),
      );
      apis.players.refresh();
      await expect.poll(async () => (await tagOf(ana, bobBody))?.sub, { timeout: 10_000 }).toBe('');
    },
  );

  it('hides and shows the tags with the name settings', { timeout: 60_000 }, async () => {
    await ana.locator('#settings-button').click();
    await ana.locator('#settings-tab-gameplay').click();
    for (const [box, entity, name] of [
      ['#settings-show-other-names', bobBody, 'Bob'],
      ['#settings-show-my-name', anaBody, 'Ana'],
    ] as const) {
      expect(await ana.locator(box).isChecked()).toBe(true);
      await ana.locator(box).uncheck();
      await expect.poll(() => tagOf(ana, entity), { timeout: 10_000 }).toBeNull();
      await ana.locator(box).check();
      await expect
        .poll(() => tagOf(ana, entity), { timeout: 10_000 })
        .toMatchObject({ text: name });
    }
    await ana.locator('#settings-button').click();
  });

  it(
    'follows the editor’s tag look, staff colours, badges and a label ring',
    { timeout: 150_000 },
    async () => {
      await ts.server.settings.set('players', {
        nameTags: {
          textSize: 16,
          boxColor: '#102030',
          boxOpacity: 0.5,
          showLevel: true,
          guildColor: '#00ff00',
        },
      });
      await expect
        .poll(async () => (await tagOf(ana, bobBody))?.text, { timeout: 15_000 })
        .toBe('Lv.1 Bob');
      const look = (await tagOf(ana, bobBody))!;
      expect(look.box).toBe('rgba(16, 32, 48, 0.5)');
      expect(look.size).toContain('16px');

      // A game master: his own colours, and others get the colours only, never the role.
      const dan = await join('dan@example.com', 'Dan', undefined, 'gm');
      const danId = await idOf('Dan');
      const danBody = bodies.get(danId)!;
      await expect
        .poll(async () => (await tagOf(ana, danBody))?.color, { timeout: 20_000 })
        .toBe('#8dffb0');
      expect((await tagOf(ana, danBody))!.box).toBe('rgba(11, 51, 32, 0.5)');
      const entry = await ana.evaluate(
        (e) =>
          JSON.stringify((globalThis as unknown as Debug).mmorpgDebug.world.players.playerOf(e)),
        danBody,
      );
      expect(entry).not.toMatch(/"gm"|admin|example\.com/);
      // The editor changes the role's colours and they follow, for everyone at once.
      await ts.server.settings.set('players', {
        staff: [{ role: 'gm', textColor: '#aa0000', boxColor: '#000011', badge: '' }],
      });
      await expect
        .poll(async () => (await tagOf(ana, danBody))?.color, { timeout: 15_000 })
        .toBe('#aa0000');
      await expect
        .poll(async () => (await tagOf(bob, danBody))?.color, { timeout: 15_000 })
        .toBe('#aa0000');

      // A badge a module gave (the client knows how the id looks), on and off.
      await ana.evaluate(() =>
        (globalThis as unknown as Debug).mmorpgDebug.playerBadges.add({
          id: 'probe.badge',
          text: 'R3',
          color: '#ffd24a',
        }),
      );
      badges.set(bobId, 'probe.badge');
      apis.players.refresh();
      await expect
        .poll(async () => (await tagOf(ana, bobBody))?.badges, { timeout: 15_000 })
        .toEqual(['R3']);
      // The editor turns badges off for the whole game, and a player can hide them too.
      await ts.server.settings.set('players', { badgesOn: false });
      await expect
        .poll(async () => (await tagOf(ana, bobBody))?.badges, { timeout: 15_000 })
        .toEqual([]);
      await ts.server.settings.set('players', { badgesOn: true });
      await expect
        .poll(async () => (await tagOf(ana, bobBody))?.badges, { timeout: 15_000 })
        .toEqual(['R3']);
      await ana.locator('#settings-button').click();
      await ana.locator('#settings-tab-gameplay').click();
      await ana.locator('#settings-show-badges').uncheck();
      await expect
        .poll(async () => (await tagOf(ana, bobBody))?.badges, { timeout: 10_000 })
        .toEqual([]);
      await ana.locator('#settings-show-badges').check();
      await ana.locator('#settings-button').click();
      badges.delete(bobId);

      // A worn label ring: a frame picture and the name's colour, for one player.
      rings.set(bobId, { frame: 'assets/ui/ring.png', color: '#ff00ff' });
      apis.players.refresh();
      await expect
        .poll(async () => (await tagOf(ana, bobBody))?.color, { timeout: 15_000 })
        .toBe('#ff00ff');
      expect((await tagOf(ana, bobBody))!.frame).toContain('assets/ui/ring.png');
      expect((await tagOf(ana, anaBody))!.frame).toBe('');
      rings.delete(bobId);
      apis.players.refresh();
      await expect
        .poll(async () => (await tagOf(ana, bobBody))?.frame, { timeout: 15_000 })
        .toBe('');
      await dan.context().close();
      await ts.server.settings.set('players', {
        nameTags: { textSize: 11, boxColor: '#0c0e14', boxOpacity: 0.62, showLevel: false },
      });
    },
  );

  it(
    'blocks and unblocks from the menu, and a block stops whispers',
    { timeout: 90_000 },
    async () => {
      await open(ana, bobBody);
      await ana.locator('#player-menu [data-action="friends.block"]').click();
      await menuOf(ana, bobBody, [
        'players.profile',
        'chat.whisper',
        'trade.request',
        'friends.unblock',
      ]);
      await ana.keyboard.press('Escape');
      // Bob's whisper to Ana does not reach her.
      await bob.locator('#chat-input').fill('/w Ana after the block');
      await bob.locator('#chat-input').press('Enter');
      await bob.waitForTimeout(1500);
      expect(await ana.locator('#chat-lines').getByText('after the block').count()).toBe(0);
      await open(ana, bobBody);
      await ana.locator('#player-menu [data-action="friends.unblock"]').click();
      await menuOf(ana, bobBody, [
        'players.profile',
        'chat.whisper',
        'friends.add',
        'trade.request',
        'friends.block',
      ]);
      await ana.keyboard.press('Escape');
      await bob.locator('#chat-input').fill('/w Ana after the unblock');
      await bob.locator('#chat-input').press('Enter');
      await ana.locator('#chat-lines').getByText('after the unblock').waitFor({ timeout: 15_000 });
    },
  );

  it(
    'works by tap on a phone: tags under the feet, a finger-sized sheet near the bottom',
    { timeout: 120_000 },
    async () => {
      const cat = await join('cat@example.com', 'Cat', PHONE);
      const catId = await idOf('Cat');
      const catBody = bodies.get(catId)!;
      await expect
        .poll(() => tagOf(cat, catBody), { timeout: 20_000 })
        .toMatchObject({ text: 'Cat' });
      await expect
        .poll(() => tagOf(cat, anaBody), { timeout: 20_000 })
        .toMatchObject({ text: 'Ana' });
      const feet = (await screenOf(cat, anaBody)).feet;
      const tag = (await drawnTags(cat)).find((t) => t.text === 'Ana')!;
      expect(tag.top).toBeGreaterThanOrEqual(feet.y - 1);
      await open(cat, anaBody, true);
      const sheet = (await cat.locator('#player-menu').boundingBox())!;
      expect(sheet.x).toBeGreaterThanOrEqual(0);
      expect(sheet.x + sheet.width).toBeLessThanOrEqual(844);
      expect(sheet.y + sheet.height).toBeLessThanOrEqual(390);
      // Ana is in a party, so there is no Party invite. Near the bottom, with buttons a finger can hit.
      expect(sheet.y + sheet.height).toBeGreaterThan(390 * 0.6);
      for (const box of await cat.locator('#player-menu [data-action]').all()) {
        expect((await box.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      expect(await entries(cat)).toEqual([
        'players.profile',
        'chat.whisper',
        'friends.add',
        'trade.request',
        'friends.block',
      ]);
      await writeFile(resolve(dir, 'player-menu-phone.png'), await cat.screenshot());
      await cat.locator('#player-menu [data-action="players.profile"]').tap();
      await cat.locator('#profile-name').waitFor({ timeout: 15_000 });
      expect(await cat.locator('#profile-name').textContent()).toBe('Ana');
      expect(errors).toEqual([]);
    },
  );

  // Last: it puts Ana and Bob on two sides for good.
  it(
    'targets a player of the other side, and opens no menu for them (owner, 8 November)',
    { timeout: 90_000 },
    async () => {
      const c = ts.server.content;
      const a = { author: 'test' };
      const faction = c.typeOf('factions.faction')!.def;
      for (const [id, color] of [
        [1, '#2fa39a'],
        [2, '#e0aa2e'],
      ] as const) {
        await c.saveDraft(faction, faction.schema.parse({ id, color }) as never, a);
      }
      expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
      await ts.server.settings.set('factions', { minLevel: 1 });
      await apis.factions.choose(anaId, 1);
      await apis.factions.choose(bobId, 2);
      // Ana's page hears both sides.
      await expect
        .poll(
          () =>
            ana.evaluate(
              ([b, me]) =>
                (
                  globalThis as unknown as {
                    mmorpgDebug: { world: { factions: { rivals(a: number, b: number): boolean } } };
                  }
                ).mmorpgDebug.world.factions.rivals(b, me),
              [bobBody, anaBody] as const,
            ),
          { timeout: 20_000 },
        )
        .toBe(true);
      // A click on Bob picks him as the target; no menu opens.
      const at = (await still(ana, bobBody)).chest;
      await expect
        .poll(
          async () => {
            await ana.mouse.click(at.x, at.y);
            await ana.waitForTimeout(400);
            return target(ana);
          },
          { timeout: 20_000 },
        )
        .toBe(bobBody);
      expect(await ana.locator('#player-menu').count()).toBe(0);
      // And the other way round, on Bob's page.
      const back = (await still(bob, anaBody)).chest;
      await bob.mouse.click(back.x, back.y);
      await expect.poll(() => target(bob), { timeout: 20_000 }).toBe(anaBody);
      expect(await bob.locator('#player-menu').count()).toBe(0);
      expect(errors).toEqual([]);
    },
  );
});
