import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type EntityId, type ModuleContext } from '@mmorpg/sdk';
import { statDefs, type CharactersApi } from '@mmorpg/module-characters';
import { jobs } from '@mmorpg/module-classes';
import { basicAttack, hitMessage, weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { mobDefs, type MobsApi } from '@mmorpg/module-mobs';
import { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import {
  BASE_JOB_SPECS,
  damageFormula,
  JOBS,
  MOBS,
  openingSettingsSchema,
  updateOpening,
  WEAPONS,
} from '../src/index.js';
import { PRACTICE } from '../src/parts/island-items.js';
import { hitBounds, toLevelEight, weaponStats } from './damage-bounds.js';
import { resetDatabase, withClient } from '../../../tests/support/db.js';
import { signUp } from '../../../tests/support/accounts.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { until } from '../../../tests/support/wait.js';

/**
 * A weapon's damage comes from the weapon, not the job (B5.1e; owner, 9 November: "99
 * attack sword with max crit rate and I still do 1 damage?"). The test game's weapon
 * formulas read `primary` and `secondary`, which meant the stats of the character's job,
 * and the Beginner names none: every practice weapon hit for 1. Now each weapon type names
 * its two stats (those of the base job that owns it), so a Beginner's hits are what the
 * formula gives, and a world seeded before the change gets the stats at its next start with
 * the owner's edits untouched.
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

const probe = defineModule({
  manifest: {
    id: 'weapon-damage-probe',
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

const openingCtx = (t: TestServer): ModuleContext =>
  (t.server as unknown as { loaded: Map<string, { ctx: ModuleContext }> }).loaded.get('opening')!
    .ctx;

/** A server with every enabled module on the test database as it is. */
async function startServer(): Promise<TestServer> {
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  return ts;
}

/** A new game with the opening seeded and published. */
async function boot(): Promise<TestServer> {
  await resetDatabase();
  const t = await startServer();
  await t.server.settings.set('opening', { seed: true });
  expect(await t.server.seedIfEmpty()).toBeGreaterThan(0);
  return t;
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
  hits: {
    target: number;
    amount: number;
    missed: boolean;
    blocked?: boolean;
    critical: boolean;
  }[];
}

let names = 0;
/** A level-1 Beginner made as the creation screen does with a weapon pick, in the world. */
async function join(t: TestServer, option: string, weapon: string): Promise<Player> {
  const cookie = await signUp(t, `hit${++names}@example.com`);
  const made = await fetch(t.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: `Hitter${names}`, appearance: { ...LOOK, weapon: option } }),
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
  const p: Player = { id: character.id, entity: 0, client, hits: [] };
  client.on(enteredWorld, (m) => (p.entity = m.entity));
  client.on(hitMessage, (m) => p.hits.push(m));
  client.register(enterWorld, basicAttack);
  await client.connect({ url: t.server.wsUrl(), clientBuild: 1, token: ticket });
  client.send(enterWorld, { characterId: character.id });
  client.flush();
  await until(() => p.entity !== 0, 5000, 'entered');
  await until(() => apis.combat.weaponOf(p.entity).key === weapon, 5000, `the ${weapon} in hand`);
  expect(apis.chars.stats.ifLoaded(p.id)!.jobId).toBe(JOBS.beginner);
  return p;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The attack key, facing right, at a monster put 26 px away just before each swing (so it has
 * not wandered off and a hit that kills it does not end the test): the first `times` hits
 * that landed. A hit shows at most the HP the monster had, so each is a new, whole one.
 */
async function hitsOn(p: Player, mob: number, times: number): Promise<Player['hits']> {
  const landed: Player['hits'] = [];
  for (let i = 0; i < times * 4 && landed.length < times; i++) {
    // The last swing is over (the slowest practice weapon waits 800 ms).
    await sleep(900);
    const space = apis.world.spaceOf(p.entity)!.id;
    const at = apis.world.position(p.entity)!;
    const target = apis.mobs.spawn(space, mob, { x: at.x + 26, y: at.y })!;
    p.hits.length = 0;
    // The server sees a new monster on its next tick, and looks back 200 ms for a hit.
    await sleep(350);
    p.client.send(basicAttack, { tick: 0, facing: 3 });
    p.client.flush();
    for (let waited = 0; waited < 1500 && !p.hits.some((h) => h.target === target); waited += 25) {
      await sleep(25);
    }
    landed.push(...p.hits.filter((h) => h.target === target && !h.missed && !h.blocked));
    apis.mobs.despawn(target);
  }
  expect(landed.length, 'swings that landed').toBeGreaterThanOrEqual(times);
  return landed.slice(0, times);
}

/** A monster's level and the defense a weapon type meets on it. */
function monster(t: TestServer, mob: number, weapon: string) {
  const def = openingCtx(t).content.snapshot().get(mobDefs, mob)!;
  const magic = WEAPONS.find((w) => w.key === weapon)!.kind === 'magic';
  const key = magic ? 'magic_defense' : 'defense';
  return {
    level: def.level,
    defense: def.stats.find((s) => s.stat === key)?.value ?? 0,
    hp: def.hp,
  };
}

/** The weapon types a job may wear, as items decides it: the nearest list up the tree. */
function wearable(
  job: { id: number; parent: number | null; weapons: string[] },
  all: ReadonlyMap<string, { id: number; parent: number | null; weapons: string[] }>,
  types: string[],
): string[] {
  for (let j: typeof job | undefined = job, depth = 0; j && depth < 64; depth++) {
    if (j.weapons.length > 0) return j.weapons;
    j = j.parent === null ? undefined : all.get(String(j.parent));
  }
  return types;
}

describe('the weapon types name their stats', () => {
  it(
    'every weapon type of the five bases names the two stats of the base job that owns it, and keeps its formula',
    { timeout: 120_000 },
    async () => {
      const t = await boot();
      const snap = openingCtx(t).content.snapshot();
      const stats = new Set(snap.all(statDefs).keys());
      for (const w of WEAPONS) {
        const row = snap.get(weaponTypes, w.key)! as unknown as Record<string, string>;
        const job = BASE_JOB_SPECS.find((j) => j.weapons.includes(w.key))!;
        expect([w.key, row.primary_stat, row.secondary_stat]).toEqual([
          w.key,
          job.primary,
          job.secondary,
        ]);
        expect(stats.has(row.primary_stat!)).toBe(true);
        expect(stats.has(row.secondary_stat!)).toBe(true);
        // The multipliers are the design's: nothing but the stats changed.
        expect(row.damage_max).toBe(damageFormula(w));
      }
    },
  );

  it(
    'for every job and every weapon type it may wear, the main and second stat a formula reads are real stats',
    { timeout: 120_000 },
    async () => {
      const t = await boot();
      const snap = openingCtx(t).content.snapshot();
      const stats = new Set(snap.all(statDefs).keys());
      const allJobs = snap.all(jobs);
      const types = [...snap.all(weaponTypes).values()] as unknown as (Record<string, string> & {
        key: string;
      })[];
      const named = (job: { id: number; parent: number | null }, field: string) => {
        for (let j: typeof job | undefined = job, depth = 0; j && depth < 64; depth++) {
          const stat = (j as unknown as Record<string, string>)[field];
          if (stat) return stat;
          j = j.parent === null ? undefined : allJobs.get(String(j.parent));
        }
        return '';
      };
      const unresolved: string[] = [];
      let checked = 0;
      for (const job of allJobs.values()) {
        const wears = new Set([
          'bare_hands',
          ...wearable(
            job,
            allJobs,
            types.map((w) => w.key),
          ),
        ]);
        for (const w of types) {
          if (!wears.has(w.key)) continue;
          for (const [word, field] of [
            ['primary', 'primary_stat'],
            ['secondary', 'secondary_stat'],
          ] as const) {
            if (!new RegExp(`a\\.stat\\(\\s*${word}\\s*\\)`).test(w.damage_max!)) continue;
            checked++;
            const stat = w[field] || named(job, field);
            if (!stats.has(stat)) unresolved.push(`job ${job.id} with ${w.key}: ${word}`);
          }
        }
      }
      expect(unresolved).toEqual([]);
      // The Beginner alone wears five types whose formulas read both words.
      expect(checked).toBeGreaterThanOrEqual(10);
      // Publish has nothing to warn of in the weapon types.
      const issues = await t.server.content.validate();
      expect(issues.filter((i) => i.contentType === weaponTypes.id)).toEqual([]);
    },
  );
});

describe("a Beginner's practice weapons", () => {
  it(
    'each of the five hits a level 1 and a level 2 monster for more than 1, inside what its formula gives',
    { timeout: 300_000 },
    async () => {
      const t = await boot();
      for (const practice of PRACTICE) {
        const p = await join(t, practice.option, practice.weapon);
        await toLevelEight(apis.chars, p.id, practice.weapon);
        expect(apis.chars.stats.ifLoaded(p.id)!.jobId).toBe(JOBS.beginner);
        for (const mob of [MOBS.snail, MOBS.hen]) {
          const target = monster(t, mob, practice.weapon);
          const bounds = hitBounds(apis.chars, p.id, practice.weapon, target);
          // The test is worth something only if the formula itself gives more than 1, and a
          // whole monster can show it (a hit shows at most the HP that was left).
          expect(bounds.low, `${practice.weapon}: the lowest hit by the formula`).toBeGreaterThan(
            1,
          );
          expect(bounds.low).toBeLessThanOrEqual(target.hp);
          const hits = await hitsOn(p, mob, 4);
          // The kills give EXP, and Classic's early table can take the player up a level
          // during the hits (its AP spent as it levels): the upper bound is the one after.
          const after = hitBounds(apis.chars, p.id, practice.weapon, target);
          for (const hit of hits) {
            const what = `${practice.weapon} on monster ${mob}: ${hit.amount}`;
            expect(hit.amount, what).toBeGreaterThan(1);
            expect(hit.amount, what).toBeGreaterThanOrEqual(bounds.low);
            expect(hit.amount, what).toBeLessThanOrEqual(
              hit.critical ? after.critical : after.high,
            );
          }
        }
        p.client.close();
      }
    },
  );
});

describe("a new level-1 Beginner's practice weapons", () => {
  // KNOWN GAP, not proof of item 5d: at level 1 (Might 4, Finesse 5, practice weapons at
  // attack 7 or so, k kept) the formula itself gives only about 1.5 to 3 at most, so a hit
  // on a snail can still show 1 until AP is spent on the weapon's stats; the owner decides
  // the practice weapons' attack or the starting stats. This test only keeps each hit inside
  // what the formula gives (so a hit that ignores the weapon's stats is still seen); it sets
  // no upper bound, so raising the level-1 damage will not fail it.
  it(
    'each of the five hits inside what its formula gives at level 1',
    { timeout: 300_000 },
    async () => {
      const t = await boot();
      for (const practice of PRACTICE) {
        const p = await join(t, practice.option, practice.weapon);
        const target = monster(t, MOBS.snail, practice.weapon);
        const bounds = hitBounds(apis.chars, p.id, practice.weapon, target);
        expect(bounds.high, `${practice.weapon}: the formula gives something`).toBeGreaterThan(0);
        for (const hit of await hitsOn(p, MOBS.snail, 2)) {
          const what = `${practice.weapon} on a snail at level 1: ${hit.amount}`;
          expect(hit.amount, what).toBeGreaterThanOrEqual(bounds.low);
          expect(hit.amount, what).toBeLessThanOrEqual(
            hit.critical ? bounds.critical : bounds.high,
          );
        }
        p.client.close();
      }
    },
  );
});

describe('a world seeded before the weapon types named their stats', () => {
  it(
    'gets the stats at the next start, published on the live rows, with the owner’s edits untouched',
    { timeout: 300_000 },
    async () => {
      const first = await boot();
      const author = { author: 'owner' };
      const draftOf = async (t: TestServer, key: string) =>
        (await t.server.content.draft(weaponTypes, key))!.row;

      // The owner's edits before the update: a faster sword, published; a longer bow, still
      // a draft.
      await first.server.content.saveDraft(
        weaponTypes,
        { ...(await draftOf(first, 'sword')), attack_ms: 555 },
        author,
      );
      expect((await first.server.content.publish(author)).ok).toBe(true);
      await first.server.content.saveDraft(
        weaponTypes,
        { ...(await draftOf(first, 'bow')), range: 333 },
        author,
      );
      await first.server.stop();
      ts = undefined;

      // The world as server-2026.11.09 left it: weapon type rows of schema version 3, saved
      // before the two fields existed, drafts and published alike. The owner has since
      // given the spear a main stat of their own (Vigor), on a row of today's version.
      await withClient(async (c) => {
        await c.query(
          `UPDATE combat_weapon_types SET primary_stat = NULL, secondary_stat = NULL, schema_version = 3
           WHERE key <> 'spear'`,
        );
      });

      const t = await startServer();
      const ctx = openingCtx(t);
      // The owner's spear, edited in the editor as an owner does (the content audit names them).
      await t.server.content.saveDraft(
        weaponTypes,
        { ...(await draftOf(t, 'spear')), primary_stat: 'vigor', secondary_stat: '' },
        author,
      );
      // Only the spear: the owner's bow stays an unpublished draft.
      expect(
        (
          await t.server.content.publishRows({
            ...author,
            rows: [{ def: weaponTypes, key: 'spear' }],
          })
        ).ok,
      ).toBe(true);
      // Before the seed runs, the old rows read as naming nothing.
      expect(ctx.content.snapshot().get(weaponTypes, 'sword')).toMatchObject({
        primary_stat: '',
        secondary_stat: '',
        attack_ms: 555,
      });
      const versions = (await t.server.content.versions()).length;
      const { seed: _seed, ...stored } = await ctx.settings.get(openingSettingsSchema);
      await t.server.settings.set('opening', { ...stored, seed: true });
      await updateOpening(ctx);

      // Every type has its stats, live; the owner's own choice for the spear stays, and its
      // blank second stat is filled.
      const snap = ctx.content.snapshot();
      for (const w of WEAPONS) {
        const expected = weaponStats(w.key);
        expect([w.key, snap.get(weaponTypes, w.key)]).toEqual([
          w.key,
          expect.objectContaining({
            primary_stat: w.key === 'spear' ? 'vigor' : expected.primary,
            secondary_stat: expected.secondary,
            damage_max: damageFormula(w),
          }),
        ]);
      }
      expect((await t.server.content.versions()).length).toBe(versions + 1);
      // The owner's published edit is as it was; the draft edit is still only a draft, with
      // the stats added to it.
      expect(snap.get(weaponTypes, 'sword')!.attack_ms).toBe(555);
      expect(snap.get(weaponTypes, 'bow')!.range).toBe(280);
      expect(await draftOf(t, 'bow')).toMatchObject({
        range: 333,
        primary_stat: 'finesse',
        secondary_stat: 'might',
      });
      // Types with no base (bare hands, the monsters' own) are left alone.
      expect(snap.get(weaponTypes, 'bare_hands')).toMatchObject({
        primary_stat: '',
        secondary_stat: '',
      });

      // The Beginner's sword hits for more than 1 now.
      const p = await join(t, 'weapon-sword', 'sword');
      await toLevelEight(apis.chars, p.id, 'sword');
      const bounds = hitBounds(apis.chars, p.id, 'sword', monster(t, MOBS.snail, 'sword'));
      expect(bounds.low).toBeGreaterThan(1);
      for (const hit of await hitsOn(p, MOBS.snail, 3)) {
        expect(hit.amount).toBeGreaterThanOrEqual(bounds.low);
        expect(hit.amount).toBeLessThanOrEqual(hit.critical ? bounds.critical : bounds.high);
      }

      // The next start has nothing more to add.
      await t.server.settings.set('opening', { ...stored, seed: true });
      await updateOpening(ctx);
      expect((await t.server.content.versions()).length).toBe(versions + 1);
    },
  );
});
