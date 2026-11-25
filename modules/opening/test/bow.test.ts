import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type EntityId, type ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import { startingKits } from '@mmorpg/module-characters';
import { basicAttack, hitMessage, outOfAmmoMessage, weaponTypes } from '@mmorpg/module-combat';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import { ammoMessage, type InventoryApi } from '@mmorpg/module-inventory';
import { itemDefs } from '@mmorpg/module-items';
import type { MobsApi } from '@mmorpg/module-mobs';
import { shopEntries } from '@mmorpg/module-shops';
import { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import { ITEMS, MOBS, openingSettingsSchema, SHOPS, updateOpening } from '../src/index.js';
import { hitBounds, toLevelEight } from './damage-bounds.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { signUp } from '../../../tests/support/accounts.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { until } from '../../../tests/support/wait.js';

/**
 * The bow (owner, 8 November: "Im using a bow weapon and it only does melee damage? Do I
 * need arrows for a bow?"). The island's arrows needed level 10, so a level-1 bow character
 * could shoot nothing, the attack was refused with no word, and a new character had none.
 * Now: a bow shoots at range and uses one arrow a shot, the basic arrows and bolts need no
 * level, a character who picks the bow starts with arrows, the store sells them, and with
 * none the attack is refused with a notice ("No arrows."), not turned into something else.
 */

const root = resolve(import.meta.dirname, '../../..');
let ts: TestServer | undefined;
const clients: GameClient[] = [];
let apis: {
  world: WorldApi;
  mobs: MobsApi;
  combat: CombatApi;
  chars: CharactersApi;
  inventory: InventoryApi;
};
let openingCtx: ModuleContext;

const probe = defineModule({
  manifest: {
    id: 'bow-probe',
    version: '1.0.0',
    layer: 'social',
    requires: {
      'core-world': '^0.1.0',
      mobs: '^0.1.0',
      combat: '^0.1.0',
      characters: '^0.1.0',
      inventory: '^0.1.0',
      opening: '^0.1.0',
    },
  },
  start(c) {
    apis = {
      world: c.modules.api<WorldApi>('core-world')!,
      mobs: c.modules.api<MobsApi>('mobs')!,
      combat: c.modules.api<CombatApi>('combat')!,
      chars: c.modules.api<CharactersApi>('characters')!,
      inventory: c.modules.api<InventoryApi>('inventory')!,
    };
  },
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
  ts = undefined;
});

async function boot(): Promise<TestServer> {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  openingCtx = (ts.server as unknown as { loaded: Map<string, { ctx: ModuleContext }> }).loaded.get(
    'opening',
  )!.ctx;
  return ts;
}

const LOOK = {
  body: 'male',
  head: 'human',
  skin: 'skin-light',
  hair: 'hair-plain',
  hair_colour: 'hair-chestnut',
  shirt: 'shirt-blue',
  legs: 'pants',
  feet: 'shoes',
};

interface Player {
  id: number;
  entity: EntityId;
  client: GameClient;
  hits: { target: number; amount: number; missed: boolean; critical: boolean }[];
  notices: string[];
  /** The latest ammo line the server sent: the type, and how many are left. */
  ammo: { ammo: string; count: number } | undefined;
}

let names = 0;
/** A level-1 character made as the creation screen does with a weapon pick, in the world. */
async function join(t: TestServer, weapon: string): Promise<Player> {
  const cookie = await signUp(t, `bow${++names}@example.com`);
  const made = await fetch(t.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: `Archer${names}`, appearance: { ...LOOK, weapon } }),
  });
  const { character } = (await made.json()) as { character: { id: number } };
  const res = await fetch(t.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: '{}',
  });
  const { ticket } = (await res.json()) as { ticket: string };
  const client = new GameClient();
  clients.push(client);
  const p: Player = {
    id: character.id,
    entity: 0,
    client,
    hits: [],
    notices: [],
    ammo: undefined,
  };
  client.on(enteredWorld, (m) => (p.entity = m.entity));
  client.on(hitMessage, (m) => p.hits.push(m));
  client.on(outOfAmmoMessage, (m) => p.notices.push(m.ammo));
  client.on(ammoMessage, (m) => (p.ammo = { ammo: m.ammo, count: m.count }));
  client.register(enterWorld, basicAttack);
  await client.connect({ url: t.server.wsUrl(), clientBuild: 1, token: ticket });
  client.send(enterWorld, { characterId: character.id });
  client.flush();
  await until(() => p.entity !== 0, 5000, 'entered');
  return p;
}

/** The Driftshell Snail as a target: level 1 and its defense (`fields/monsters.ts`: 0.8 a level). */
const SNAIL = { level: 1, defense: 1 };

/** A snail `dx` pixels to the right of the player. */
function snailAt(p: Player, dx: number): EntityId {
  const space = apis.world.spaceOf(p.entity)!.id;
  const at = apis.world.position(p.entity)!;
  return apis.mobs.spawn(space, MOBS.snail, { x: at.x + dx, y: at.y })!;
}

/** The attack key, facing right, once the last swing is over. */
async function shoot(p: Player): Promise<void> {
  await new Promise((r) => setTimeout(r, 750));
  p.client.send(basicAttack, { tick: 0, facing: 3 });
  p.client.flush();
}

describe('the bow', () => {
  it(
    'shoots a monster 200 px away with one arrow, and one next to it, from level 1',
    { timeout: 120_000 },
    async () => {
      const t = await boot();
      const bow = await join(t, 'weapon-bow');
      expect((await apis.chars.progress.progress(bow.id)).level).toBe(1);
      await until(() => apis.combat.weaponOf(bow.entity).key === 'bow', 5000, 'the bow in hand');
      // The held weapon is read as a bow: its reach is the bow's, and it spends arrows.
      expect(apis.combat.weaponOf(bow.entity)).toMatchObject({ key: 'bow', ammo: 'arrow' });
      expect(apis.combat.basicReach(bow.entity)).toBeGreaterThanOrEqual(280);
      // A new bow character starts with arrows, and the client is told how many.
      const start = await apis.inventory.count(bow.id, ITEMS.woodenArrow);
      expect(start).toBe(300);
      await until(() => bow.ammo?.count === 300, 3000, 'the ammo count');
      expect(bow.ammo).toEqual({ ammo: 'arrow', count: 300 });

      for (const [dx, shots] of [
        [200, 1],
        [30, 2],
      ] as const) {
        const mob = snailAt(bow, dx);
        const hp = apis.combat.health(mob)!.hp;
        bow.hits.length = 0;
        await shoot(bow);
        await until(() => bow.hits.some((h) => h.target === mob), 3000, `a hit at ${dx} px`);
        const hit = bow.hits.find((h) => h.target === mob)!;
        expect(hit.missed).toBe(false);
        // What the bow's formula gives this archer on a snail (B5.1e), not just "something".
        const bounds = hitBounds(apis.chars, bow.id, 'bow', SNAIL);
        expect(hit.amount).toBeGreaterThanOrEqual(bounds.low);
        expect(hit.amount).toBeLessThanOrEqual(hit.critical ? bounds.critical : bounds.high);
        await until(() => apis.combat.health(mob)!.hp < hp, 3000, 'the monster hurt');
        // One arrow went with the shot, and the count the client shows follows.
        expect(await apis.inventory.count(bow.id, ITEMS.woodenArrow)).toBe(start - shots);
        await until(() => bow.ammo?.count === start - shots, 3000, 'the ammo count');
        // The monster a shot picked stays the bow's target (B5.5b): the next one is its own.
        apis.mobs.despawn(mob);
      }
      expect(bow.notices).toEqual([]);

      // The same archer at level 8, its AP in Finesse and Might (B5.1e; the owner's Beginner
      // hit for 1 with every practice weapon): the arrow does more than 1, as the formula says.
      await toLevelEight(apis.chars, bow.id, 'bow');
      const grown = hitBounds(apis.chars, bow.id, 'bow', SNAIL);
      expect(grown.low).toBeGreaterThan(1);
      // The snails shot earlier are gone (each was despawned after its shot): a fresh one,
      // since with targeting on a shot with nothing in reach is refused (B5.5b).
      const target = snailAt(bow, 30);
      bow.hits.length = 0;
      await shoot(bow);
      // (the snails strike back: only the hits the archer deals count).
      const dealt = () => bow.hits.filter((h) => h.target === target);
      await until(() => dealt().length > 0, 3000, 'a hit at level 8');
      const hit = dealt()[0]!;
      expect(hit.missed).toBe(false);
      expect(hit.amount).toBeGreaterThan(1);
      expect(hit.amount).toBeGreaterThanOrEqual(grown.low);
      expect(hit.amount).toBeLessThanOrEqual(hit.critical ? grown.critical : grown.high);
    },
  );

  it(
    'refuses the shot with no arrows and says so: no melee fallback, no arrow lost',
    { timeout: 120_000 },
    async () => {
      const t = await boot();
      const bow = await join(t, 'weapon-bow');
      const arrows = await apis.inventory.count(bow.id, ITEMS.woodenArrow);
      await apis.inventory.remove(bow.id, ITEMS.woodenArrow, arrows, { reason: 'test' });
      await until(() => bow.ammo?.count === 0, 3000, 'no arrows left');
      for (const dx of [200, 30]) {
        const mob = snailAt(bow, dx);
        const hp = apis.combat.health(mob)!.hp;
        bow.hits.length = 0;
        bow.notices.length = 0;
        await shoot(bow);
        await until(() => bow.notices.length > 0, 3000, `the notice at ${dx} px`);
        expect(bow.notices).toEqual(['arrow']);
        await new Promise((r) => setTimeout(r, 300));
        expect(bow.hits).toEqual([]);
        expect(apis.combat.health(mob)!.hp).toBe(hp);
        // Bare-handed reach is not used up close either: nothing is swung at all. The last
        // snail stays: with no target there is no shot to refuse for arrows (B5.5b).
        if (dx === 200) apis.mobs.despawn(mob);
      }
      expect(apis.combat.basicAttack(bow.entity, { facing: 0 })).toMatchObject({
        ok: false,
        reason: 'cost',
      });
      // Pressing on does not repeat the notice every swing.
      bow.notices.length = 0;
      for (let i = 0; i < 3; i++) bow.client.send(basicAttack, { tick: 0, facing: 3 });
      bow.client.flush();
      await new Promise((r) => setTimeout(r, 400));
      expect(bow.notices.length).toBeLessThanOrEqual(1);
    },
  );

  it(
    'needs no ammo for the club or the slingshot, and no level for the basic arrows and bolts',
    { timeout: 120_000 },
    async () => {
      const t = await boot();
      const snap = openingCtx.content.snapshot();
      expect(snap.get(weaponTypes, 'slingshot')!.ammo).toBe('');
      expect(snap.get(weaponTypes, 'club')!.ammo).toBe('');
      expect(snap.get(weaponTypes, 'crossbow')!.ammo).toBe('bolt');
      for (const id of [ITEMS.woodenArrow, ITEMS.woodenBolt]) {
        expect(snap.get(itemDefs, id)).toMatchObject({ kind: 'ammo', level: 0 });
        expect(snap.get(itemDefs, id)!.description).not.toMatch(/level/i);
      }
      // The store sells them to anyone, in bundles of 100 a new character's gold can buy.
      const entries = [...snap.all(shopEntries).values()].filter((e) => e.shop === SHOPS.store);
      for (const id of [ITEMS.woodenArrow, ITEMS.woodenBolt]) {
        const e = entries.find((x) => x.item === id)!;
        expect(e).toMatchObject({ bundle: 100, conditions: null, locked_text: '' });
        expect(e.price).toBeLessThanOrEqual(50);
      }
      // A club character gets no arrows and no ammo line; the bow's arrows come with the bow.
      const club = await join(t, 'weapon-club');
      expect(await apis.inventory.count(club.id, ITEMS.woodenArrow)).toBe(0);
      await new Promise((r) => setTimeout(r, 500));
      expect(apis.combat.weaponOf(club.entity).key).not.toBe('bow');
      expect(club.ammo?.ammo ?? '').toBe('');
    },
  );

  it(
    'mends a world made before: level 10 arrows, the level-10 shop entries and a kit without arrows',
    { timeout: 180_000 },
    async () => {
      const t = await boot();
      const content = t.server.content;
      const author = { author: 'old-seed' };
      // The world as the first seed left it.
      for (const d of await content.drafts(itemDefs)) {
        if (d.row.id === ITEMS.woodenArrow || d.row.id === ITEMS.woodenBolt) {
          await content.saveDraft(itemDefs, { ...d.row, level: 10 }, author);
        }
      }
      const level10 = { condition: 'characters.level', params: { min: 10 } };
      for (const d of await content.drafts(shopEntries)) {
        if (d.row.item === ITEMS.woodenArrow || d.row.item === ITEMS.woodenBolt) {
          await content.saveDraft(
            shopEntries,
            { ...d.row, price: 100, conditions: level10, locked_text: 'opening.shop.level_10' },
            author,
          );
        }
      }
      const [kit] = await content.drafts(startingKits);
      await content.saveDraft(
        startingKits,
        { ...kit!.row, items: kit!.row.items.filter((i) => i.item !== String(ITEMS.woodenArrow)) },
        author,
      );
      // The owner changed one price in the editor; that stays.
      const bolt = (await content.drafts(shopEntries)).find(
        (d) => d.row.item === ITEMS.woodenBolt,
      )!;
      await content.saveDraft(shopEntries, { ...bolt.row, price: 77 }, author);
      expect((await content.publish({ author: 'old-seed' })).ok).toBe(true);
      expect(openingCtx.content.snapshot().get(itemDefs, ITEMS.woodenArrow)!.level).toBe(10);

      const stored = await openingCtx.settings.get(openingSettingsSchema);
      await t.server.settings.set('opening', { ...stored, seed: true });
      await updateOpening(openingCtx);

      const snap = openingCtx.content.snapshot();
      expect(snap.get(itemDefs, ITEMS.woodenArrow)!.level).toBe(0);
      expect(snap.get(itemDefs, ITEMS.woodenBolt)!.level).toBe(0);
      const entries = [...snap.all(shopEntries).values()];
      const arrow = entries.find((e) => e.item === ITEMS.woodenArrow)!;
      expect(arrow).toMatchObject({ price: 30, conditions: null, locked_text: '' });
      expect(entries.find((e) => e.item === ITEMS.woodenBolt)).toMatchObject({
        price: 77,
        conditions: null,
      });
      expect(snap.get(startingKits, 'default')!.items).toContainEqual({
        item: String(ITEMS.woodenArrow),
        quantity: 300,
        only_with: 'weapon-bow',
      });
      // The iron star keeps its level.
      expect(entries.find((e) => e.item === ITEMS.ironStar)!.conditions).not.toBeNull();

      // Run again: nothing more to write.
      const versions = (await content.versions()).length;
      await t.server.settings.set('opening', { ...stored, seed: true });
      await updateOpening(openingCtx);
      expect((await content.versions()).length).toBe(versions);
    },
  );
});
