import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { defineModule, MapGrid, type ContentRow, type EntityId } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  resourceDefs,
  startingKits,
  statDefs,
  type CharactersApi,
} from '@mmorpg/module-characters';
import classes, { jobs, type ClassesApi } from '@mmorpg/module-classes';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement from '@mmorpg/module-movement';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import combat, { weaponTypes, type CombatApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/**
 * A weapon's damage comes from the weapon, not the job (B5.1e; owner, 9 November: "99 attack
 * sword with max crit rate and I still do 1 damage?"; 11 November: "Stats aren't based on
 * job they are based on equipped weapons damage formula"). A weapon type names the stats
 * that `primary` and `secondary` mean in its damage formula; a weapon type that names none
 * leaves it to the job (its own, then the jobs it branches from); with neither the word
 * reads 0. A critical comes from the crit rate stat alone and shows in the damage. Publish
 * warns of a job whose hits with a weapon type would read 0.
 */

let ts: TestServer;
let api: CombatApi;
let worldApi: WorldApi;
let chars: CharactersApi;
let classesApi: ClassesApi;

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      combat: '^0.1.0',
      'core-world': '^0.1.0',
      characters: '^0.1.0',
      sessions: '^0.1.0',
      movement: '^0.1.0',
    },
    optional: { classes: '^0.1.0' },
  },
  start(c) {
    api = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    classesApi = c.modules.api<ClassesApi>('classes')!;
  },
});

const stat = (key: string, value: number) =>
  statDefs.schema.parse({ key, kind: 'base', default_value: value });
// The new fields are given as plain data, so this file also runs on the code before them.
const weapon = (row: Record<string, unknown> & { key: string }) =>
  weaponTypes.schema.parse({ attack_ms: 100, mastery_percent: 100, ...row }) as ContentRow<
    typeof weaponTypes
  >;

const NO_REACTIONS = { knockback: 0, flinchMs: 0, blinkMs: 0, reviveBlinkMs: 0 };
const FORMULA = 'a.stat(primary) * 2 + a.stat(secondary)';
/** Jobs: the Beginner names no stat; the Mage names its own; the Sage reads the Mage's. */
const BEGINNER = 0;
const MAGE = 1;
const SAGE = 2;
const author = { author: 'test' };

/** The world of every test here: a map, the stats and four weapon types. */
async function start(modules = [accounts, characters, classes, world, movement, sessions, combat]) {
  await resetDatabase();
  ts = testServer([...modules, probe]);
  await ts.server.start();
  const c = ts.server.content;
  await c.saveDraft(maps, maps.schema.parse({ id: 1, width: 20, height: 20 }), author);
  for (const row of chunkRows(1, new MapGrid({ width: 20, height: 20, tileSize: 32 }))) {
    await c.saveDraft(mapChunks, row, author);
  }
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 100, y: 100 }),
    author,
  );
  for (const s of [
    stat('str', 10),
    stat('dex', 5),
    stat('int', 7),
    stat('crit_rate', 0),
    stat('crit_damage', 0),
    stat('block_rate', 0),
    stat('max_hp', 50),
    stat('defense', 0),
    stat('hp_regen', 4),
  ]) {
    await c.saveDraft(statDefs, s, author);
  }
  await c.saveDraft(
    resourceDefs,
    resourceDefs.schema.parse({ key: 'hp', max_stat: 'max_hp', regen_stat: 'hp_regen' }),
    author,
  );
  await c.saveDraft(
    weaponTypes,
    weapon({ key: 'bare_hands', hands: 0, damage_max: 'a.stat(str)' }),
    author,
  );
  // The sword names its stats; the staff names none and leaves it to the job.
  await c.saveDraft(
    weaponTypes,
    weapon({ key: 'sword', primary_stat: 'str', secondary_stat: 'dex', damage_max: FORMULA }),
    author,
  );
  await c.saveDraft(weaponTypes, weapon({ key: 'staff', damage_max: FORMULA }), author);
  // The ram sets the attacker's main stat against the defender's.
  await c.saveDraft(
    weaponTypes,
    weapon({
      key: 'ram',
      primary_stat: 'str',
      damage_max: 'a.stat(primary) * 3 - d.stat(primary)',
    }),
    author,
  );
}

/** The three jobs; the Beginner may wear `beginnerWears` (empty: any weapon). */
async function saveJobs(beginnerWears: string[] = []) {
  const c = ts.server.content;
  await c.saveDraft(
    jobs,
    jobs.schema.parse({ id: BEGINNER, tier: 0, weapons: beginnerWears }),
    author,
  );
  await c.saveDraft(
    jobs,
    jobs.schema.parse({
      id: MAGE,
      tier: 1,
      parent: BEGINNER,
      primary_stat: 'int',
      secondary_stat: 'dex',
      weapons: ['staff', 'sword'],
    }),
    author,
  );
  await c.saveDraft(jobs, jobs.schema.parse({ id: SAGE, tier: 2, parent: MAGE }), author);
}

afterEach(async () => {
  await ts.server.stop();
});

const tick = (cond: () => boolean, what: string) =>
  until(
    () => {
      ts.server.runTick();
      return cond();
    },
    3000,
    what,
  );

function dummy(x: number, y: number, stats: Record<string, number> = {}): EntityId {
  const entity = worldApi.spawn(worldApi.field(1).id, { x, y });
  api.add(entity, { kind: 'monster', maxHp: 100_000, radius: 12, stats });
  return entity;
}

let held = new Map<number, string>();

/** Signs up, creates a character and enters the world; `hold` puts a weapon type in its hand. */
async function enter(name: string) {
  const cookie = await signUp(ts, `${name.toLowerCase()}@example.com`);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  const ticket = (
    (await (
      await fetch(ts.server.url('/api/accounts/ticket'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: '{}',
      })
    ).json()) as { ticket: string }
  ).ticket;
  const client = new GameClient();
  let entered: { entity: number } | undefined;
  client.on(enteredWorld, (m) => (entered = m));
  client.register(enterWorld);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
  client.send(enterWorld, { characterId: character.id });
  client.flush();
  await tick(() => entered !== undefined, 'entered');
  return { client, characterId: character.id, entity: entered!.entity as EntityId };
}

/** One basic attack to the right, after the last swing's wait: the damage of its first hit. */
async function swing(entity: EntityId): Promise<{ amount: number; critical: boolean }> {
  await new Promise((r) => setTimeout(r, 110));
  const r = api.basicAttack(entity, { facing: 0 });
  if (!r.ok) throw new Error(`the swing was refused: ${r.reason}`);
  expect(r.hits).toHaveLength(1);
  expect(r.hits[0]).toMatchObject({ missed: false, blocked: false });
  return { amount: r.hits[0]!.amount, critical: r.hits[0]!.critical };
}

describe("a weapon's damage comes from the weapon, not the job (B5.1e)", () => {
  beforeEach(async () => {
    held = new Map();
    await start();
    await saveJobs();
    expect((await ts.server.content.publish(author)).ok).toBe(true);
    await ts.server.settings.set('combat', { ...NO_REACTIONS, critRate: 0 });
    chars.equipment.register('test.weapon', (id) => held.get(id));
  });

  it('a weapon type that names its stats deals damage from them for a job that names none', async () => {
    const { client, entity, characterId } = await enter('Ann');
    dummy(130, 100);
    ts.server.runTick();
    // The Beginner names no stat. The sword names str and dex: 10 * 2 + 5.
    held.set(characterId, 'sword');
    expect(await swing(entity)).toEqual({ amount: 25, critical: false });
    // The staff names none and neither does the job: the words read 0, and a hit shows 1.
    held.set(characterId, 'staff');
    expect(await swing(entity)).toEqual({ amount: 1, critical: false });
    client.close();
  });

  it('a weapon type that names none falls back to the job, then to the jobs it branches from', async () => {
    const { client, entity, characterId } = await enter('Bea');
    dummy(130, 100);
    ts.server.runTick();
    await classesApi.service.setJob(characterId, MAGE);
    // The Mage names int and dex: 7 * 2 + 5.
    held.set(characterId, 'staff');
    expect(await swing(entity)).toEqual({ amount: 19, critical: false });
    // The weapon comes first: the sword's str and dex, not the Mage's int.
    held.set(characterId, 'sword');
    expect(await swing(entity)).toEqual({ amount: 25, critical: false });
    // The Sage names none: its hits with the staff read the Mage's.
    await classesApi.service.setJob(characterId, SAGE);
    held.set(characterId, 'staff');
    expect(await swing(entity)).toEqual({ amount: 19, critical: false });
    client.close();
  });

  it("the words are each side's own; outside a damage formula they mean the job's", async () => {
    const { client, entity, characterId } = await enter('Cyra');
    const target = dummy(130, 100, { str: 4 });
    ts.server.runTick();
    // The ram: the attacker's str (10) * 3 less the defender's own `primary`, which the
    // dummy (no weapon, no job) does not name: 0, not the attacker's str nor its own str (4).
    held.set(characterId, 'ram');
    expect(await swing(entity)).toEqual({ amount: 30, critical: false });
    // Outside a damage formula the words mean the job's, never the weapon's: the Beginner
    // names none, so they read 0 with the sword in hand.
    held.set(characterId, 'sword');
    expect(api.statOf(entity, 'primary')).toBe(0);
    expect(api.statOf(entity, 'secondary')).toBe(0);
    expect(api.power('c.stat(primary) * 2 + c.stat(secondary)', entity, target)).toBe(0);
    // The Mage names int (7) and dex (5), whatever it holds.
    await classesApi.service.setJob(characterId, MAGE);
    expect(api.statOf(entity, 'primary')).toBe(7);
    expect(api.statOf(entity, 'secondary')).toBe(5);
    expect(api.power('c.stat(primary) * 2 + c.stat(secondary)', entity, target)).toBe(19);
    await classesApi.service.setJob(characterId, BEGINNER);
    // A bonus on `primary` for one attack (a skill's) lands on the stat the weapon names.
    await new Promise((r) => setTimeout(r, 110));
    const boosted = api.attack(entity, {
      source: 'test',
      shape: { kind: 'circle', radius: 60 },
      bonuses: [{ stat: 'primary', stage: 'flat', value: 5 }],
    });
    expect(boosted).toMatchObject({ ok: true, hits: [{ amount: 35 }] });
    // With the staff and a job that names nothing, every reading is 0.
    held.set(characterId, 'staff');
    expect(api.statOf(entity, 'primary')).toBe(0);
    expect(api.power('c.stat(primary) * 2 + c.stat(secondary)', entity, target)).toBe(0);
    client.close();
  });

  it('a monster reads the stats its weapon type names; one that carries the words itself (a summon) reads those', async () => {
    const space = worldApi.field(1).id;
    const target = dummy(330, 300);
    const add = (weaponKey: string, stats: Record<string, number>) => {
      const e = worldApi.spawn(space, { x: 300, y: 300 });
      api.add(e, { kind: 'monster', maxHp: 50, radius: 12, stats, weapon: weaponKey });
      return e;
    };
    const hit = (e: EntityId) => {
      const r = api.attack(e, {
        source: 'test',
        shape: { kind: 'circle', radius: 80 },
        targets: 'any',
        focus: target,
      });
      if (!r.ok) throw new Error(r.reason);
      return r.hits.find((h) => h.target === target)?.amount;
    };
    ts.server.runTick();
    // The sword names str and dex: 6 * 2 + 2.
    const knight = add('sword', { str: 6, dex: 2 });
    ts.server.runTick();
    expect(hit(knight)).toBe(14);
    api.remove(knight);
    // A summon carries its owner's main and second stat under the words themselves.
    const pet = add('sword', { primary: 4, secondary: 1, str: 50 });
    ts.server.runTick();
    expect(hit(pet)).toBe(9);
    api.remove(pet);
    // The staff names nothing and a monster has no job: 0, shown as 1.
    const husk = add('staff', { str: 6, dex: 2 });
    ts.server.runTick();
    expect(hit(husk)).toBe(1);
  });

  it('crit chance comes from the crit rate stat alone: 100 always crits and shows in the damage, 0 never', async () => {
    await ts.server.settings.set('combat', { ...NO_REACTIONS, critRate: 0, critDamage: 50 });
    const { client, entity, characterId } = await enter('Dee');
    dummy(130, 100);
    ts.server.runTick();
    // Bare hands read a.stat(str) alone (10), so only the critical flag and its multiplier
    // are in question here, not the primary and secondary words. (Crit chance itself was
    // right before B5.1e; what the owner could not see was which hits were critical.)
    held.set(characterId, 'bare_hands');
    // The stat as gear gives it: a flat modifier (the owner's sword had Crit rate 90).
    chars.stats.addModifier(characterId, {
      source: 'equip:test',
      stat: 'crit_rate',
      stage: 'flat',
      value: 100,
    });
    for (let i = 0; i < 12; i++) {
      // 10 and half as much again.
      expect(await swing(entity)).toEqual({ amount: 15, critical: true });
    }
    chars.stats.removeBySource(characterId, 'equip:test');
    for (let i = 0; i < 12; i++) {
      expect(await swing(entity)).toEqual({ amount: 10, critical: false });
    }
    client.close();
  });

  it("the stats window shows the crit chance a hit really has: the stat plus the game's base (B5.1f)", async () => {
    const { client, characterId } = await enter('Eve');
    const critLine = async () =>
      (await chars.stats.view(characterId)).stats.find((s) => s.key === 'crit_rate')!;
    // The base chance (the combat setting critRate) is added when a hit is rolled, so the
    // window adds it too, as a line of the breakdown; the stat itself stays as it is.
    await ts.server.settings.set('combat', { ...NO_REACTIONS, critRate: 7 });
    chars.stats.addModifier(characterId, {
      source: 'equip:test',
      stat: 'crit_rate',
      stage: 'flat',
      value: 3,
    });
    expect((await critLine()).value).toBe(10);
    expect((await critLine()).modifiers).toEqual([
      { source: 'equip:test', stage: 'flat', value: 3 },
      { source: 'combat.stat.base', stage: 'flat', value: 7 },
    ]);
    expect(chars.stats.value(characterId, 'crit_rate')).toBe(3);
    // A changed setting shows at once; a base chance of 0 adds no line.
    await ts.server.settings.set('combat', { ...NO_REACTIONS, critRate: 0 });
    expect((await critLine()).value).toBe(3);
    expect((await critLine()).modifiers).toEqual([
      { source: 'equip:test', stage: 'flat', value: 3 },
    ]);
    // The same for crit damage and block chance, the other stats a setting adds to.
    await ts.server.settings.set('combat', {
      ...NO_REACTIONS,
      critRate: 0,
      critDamage: 40,
      blockRate: 12,
    });
    const line = async (key: string) =>
      (await chars.stats.view(characterId)).stats.find((s) => s.key === key)!;
    const damage = await line('crit_damage');
    expect(damage.value).toBe(chars.stats.value(characterId, 'crit_damage') + 40);
    expect(damage.modifiers).toContainEqual({
      source: 'combat.stat.base',
      stage: 'flat',
      value: 40,
    });
    const block = await line('block_rate');
    expect(block.value).toBe(chars.stats.value(characterId, 'block_rate') + 12);
    expect(block.modifiers).toContainEqual({
      source: 'combat.stat.base',
      stage: 'flat',
      value: 12,
    });
    client.close();
  });
});

describe('publish warns of hits that would read 0 (B5.1e)', () => {
  const warnings = async () =>
    (await ts.server.content.validate()).filter(
      (i) => i.severity === 'warning' && i.contentType === weaponTypes.id,
    );

  it('warns for a job with no stats and a weapon type with none, and not once the weapon type names them', async () => {
    await start();
    // The Beginner may wear the sword and the staff; with nothing in hand, bare hands.
    await saveJobs(['sword', 'staff']);
    const first = await warnings();
    // The staff: the Beginner names nothing. The Mage names its own and the Sage reads the
    // Mage's, so neither is warned of. The sword and the ram name theirs.
    // One warning for each word the staff leaves unnamed.
    expect(first.map((w) => w.key)).toEqual(['staff', 'staff']);
    const main = first.find((w) => /no Main stat/.test(w.message))!;
    const second = first.find((w) => /no Second stat/.test(w.message))!;
    // Named as the owner reads them (the key here: the test has no text), not by a row
    // number inside brackets, and only the Beginner is named.
    expect(main.message).toMatch(/^job 0: hits with the staff will do 1 damage/);
    expect(main.message).not.toMatch(/job [12]\b/);
    expect(main.message).toMatch(/Weapon types/);
    expect(main.message).toMatch(/Classes/);
    expect(second.message).not.toMatch(/Main stat/);
    // A warning never stops a publish.
    expect((await ts.server.content.publish(author)).ok).toBe(true);

    // The staff names its stats: nothing to warn of.
    await ts.server.content.saveDraft(
      weaponTypes,
      weapon({ key: 'staff', primary_stat: 'int', secondary_stat: 'dex', damage_max: FORMULA }),
      author,
    );
    expect(await warnings()).toEqual([]);
  });

  it('follows what a job may wear: an empty list up the tree is any weapon, a list leaves the rest out', async () => {
    await start();
    // No list anywhere: the Beginner may wear every type, the staff too.
    await saveJobs([]);
    expect((await warnings()).map((w) => w.key)).toEqual(['staff', 'staff']);
    // The Beginner may wear only the sword: the staff is no weapon of a job without stats.
    await saveJobs(['sword']);
    expect(await warnings()).toEqual([]);
    // A weapon type that names only its main stat, read by a job with none: the second is 0.
    await ts.server.content.saveDraft(
      weaponTypes,
      weapon({ key: 'sword', primary_stat: 'str', damage_max: FORMULA }),
      author,
    );
    const second = await warnings();
    expect(second.map((w) => w.key)).toEqual(['sword']);
    expect(second[0]!.message).toMatch(/Second stat/);
    expect(second[0]!.message).not.toMatch(/Main stat/);
  });

  it('reads only the attacker: a defender stat named primary is no gap, and a stat that is not a stat is an error', async () => {
    await start();
    await saveJobs(['sword', 'staff']);
    await ts.server.content.saveDraft(
      weaponTypes,
      weapon({ key: 'staff', damage_max: 'a.stat(str) - d.stat(primary) - d.stat(secondary)' }),
      author,
    );
    expect(await warnings()).toEqual([]);
    await ts.server.content.saveDraft(
      weaponTypes,
      weapon({ key: 'sword', primary_stat: 'migth', secondary_stat: 'dex', damage_max: FORMULA }),
      author,
    );
    const errors = (await ts.server.content.validate()).filter(
      (i) => i.severity === 'error' && i.contentType === weaponTypes.id,
    );
    expect(errors.map((e) => e.message)).toEqual(['Main stat migth is not a stat']);
    expect(errors[0]!.key).toBe('sword');
  });

  it('says nothing when classes is off: there are no jobs to warn of', async () => {
    await start([accounts, characters, world, movement, sessions, combat]);
    expect(await warnings()).toEqual([]);
  });
});
