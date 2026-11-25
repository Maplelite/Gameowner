import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import {
  defineModule,
  MapGrid,
  standardEvents,
  type EntityDamaged,
  type EntityId,
  type EntityKilled,
  type ModuleContext,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  resourceDefs,
  startingKits,
  statDefs,
  type CharactersApi,
} from '@mmorpg/module-characters';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement from '@mmorpg/module-movement';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import combat, {
  elements,
  hitMessage,
  weaponTypes,
  type AttackSpec,
  type CombatApi,
  type CombatantOptions,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

let ts: TestServer;
let ctx: ModuleContext;
let api: CombatApi;
let worldApi: WorldApi;
let chars: CharactersApi;
const damaged: EntityDamaged[] = [];
const healed: { target: EntityId; source: EntityId | null; amount: number }[] = [];
const killed: EntityKilled[] = [];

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
    },
  },
  register(c) {
    c.events.on(standardEvents.entityDamaged, (e) => void damaged.push(e));
    c.events.on(standardEvents.entityHealed, (e) => void healed.push(e));
    c.events.on(standardEvents.entityKilled, (e) => void killed.push(e));
  },
  start(c) {
    ctx = c;
    api = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    chars = c.modules.api<CharactersApi>('characters')!;
  },
});

/** The stats the new rules read (settings `stats`), all 0 unless a test raises them. */
const RULE_STATS = [
  'defense',
  'magic_defense',
  'ignore_defense',
  'boss_damage',
  'block_rate',
  'damage_reduction',
  'reflect',
  'lifesteal',
  'mana_shield',
  'attack_speed',
  'resist_fire',
  'resist_physical',
  'crit_rate',
  'crit_damage',
];

/** A hit of bare hands is exactly 100 (mastery 100), every 400 ms. */
async function publishGame(attackMs = 400) {
  const a = { author: 'test' };
  const c = ts.server.content;
  await c.saveDraft(maps, maps.schema.parse({ id: 1, width: 20, height: 20 }), a);
  for (const row of chunkRows(1, new MapGrid({ width: 20, height: 20, tileSize: 32 }))) {
    await c.saveDraft(mapChunks, row, a);
  }
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 100, y: 100 }),
    a,
  );
  for (const [key, value] of [
    ['max_hp', 1000],
    ['max_mp', 100],
    ...RULE_STATS.map((k) => [k, 0] as const),
  ] as const) {
    await c.saveDraft(
      statDefs,
      statDefs.schema.parse({ key, kind: 'base', default_value: value }),
      a,
    );
  }
  for (const key of ['hp', 'mp']) {
    await c.saveDraft(resourceDefs, resourceDefs.schema.parse({ key, max_stat: `max_${key}` }), a);
  }
  await c.saveDraft(
    weaponTypes,
    weaponTypes.schema.parse({
      key: 'bare_hands',
      hands: 0,
      damage_max: '100',
      mastery_percent: 100,
      attack_ms: attackMs,
    }),
    a,
  );
  await c.saveDraft(
    elements,
    elements.schema.parse({ key: 'fire', resist_stat: 'resist_fire' }),
    a,
  );
  await c.saveDraft(elements, elements.schema.parse({ key: 'holy' }), a);
  // Every physical hit meets the target's `resist_physical`.
  await c.saveDraft(
    elements,
    elements.schema.parse({ key: 'physical', resist_stat: 'resist_physical' }),
    a,
  );
  return c.publish(a);
}

// Hit reactions (B5.1c) are off here; modules/combat/test/reactions.test.ts tests them.
const NO_REACTIONS = { knockback: 0, flinchMs: 0, blinkMs: 0, reviveBlinkMs: 0 };

/** Settings replace the stored row: every test's own keys go on top of no crits. */
const settings = (extra: Record<string, unknown> = {}) =>
  ts.server.settings.set('combat', { ...NO_REACTIONS, critRate: 0, ...extra });

beforeEach(async () => {
  await resetDatabase();
  damaged.length = 0;
  healed.length = 0;
  killed.length = 0;
  ts = testServer([accounts, characters, world, movement, sessions, combat, probe]);
  await ts.server.start();
  expect((await publishGame()).issues).toEqual([]);
  await settings();
});

afterEach(async () => {
  await ts.server.stop();
});

const space = () => worldApi.field(1).id;

/** A monster on map 1 with 1000 HP unless said otherwise. */
function dummy(x: number, y: number, options: Partial<CombatantOptions> = {}): EntityId {
  const entity = worldApi.spawn(space(), { x, y });
  api.add(entity, { kind: 'monster', maxHp: 1000, radius: 12, ...options });
  return entity;
}

/** A character standing on map 1, with no client. */
async function player(email: string, x: number, y: number) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  await chars.stats.load(character.id);
  const entity = worldApi.spawn(space(), { x, y }, character.id);
  return { id: character.id, entity };
}

/** A character in the world through a real client, which sees every `combat.hit` on map 1. */
async function enter(email: string) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  const issued = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: '{}',
  });
  const { ticket } = (await issued.json()) as { ticket: string };
  const client = new GameClient();
  const seen = {
    entered: undefined as { entity: number } | undefined,
    hits: [] as {
      source: number;
      target: number;
      amount: number;
      critical: boolean;
      missed: boolean;
      blocked: boolean;
      reflected: boolean;
      absorbed: number;
    }[],
  };
  client.on(enteredWorld, (m) => (seen.entered = m));
  client.on(hitMessage, (m) => void seen.hits.push(m));
  client.register(enterWorld);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
  client.send(enterWorld, { characterId: character.id });
  client.flush();
  await tick(() => seen.entered !== undefined, 'entered');
  return { client, seen, id: character.id, entity: seen.entered!.entity as EntityId };
}

/** Waits for a condition, running ticks: messages go out as a tick ends. */
const tick = (cond: () => boolean, what: string) =>
  until(
    () => {
      ts.server.runTick();
      return cond();
    },
    3000,
    what,
  );

/** Raises a player's stat, as a buff or gear would (a stat modifier through characters). */
const raise = (characterId: number, stat: string, value: number, source = 'test') =>
  chars.stats.addModifier(characterId, { source, stat, stage: 'flat', value });

/** One attack on whatever stands where `target` is: a small circle there. */
function hitOn(attacker: EntityId, target: EntityId, spec: Partial<AttackSpec> = {}) {
  const at = worldApi.position(target)!;
  return api.attack(attacker, {
    source: 'test',
    shape: { kind: 'circle', radius: 4 },
    origin: { x: at.x, y: at.y },
    ...spec,
  });
}

/** The amount of the one hit an attack made. */
function amountOf(result: ReturnType<CombatApi['attack']>): number {
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  expect(result.hits).toHaveLength(1);
  return result.hits[0]!.amount;
}

const hp = (e: EntityId) => api.health(e)!.hp;
const mp = (characterId: number) => chars.stats.resource(characterId, 'mp').value;

describe('combat III (B5.1b)', () => {
  it('elements: weakness, resistance and immunity; the kind counts as an element; resist stats', async () => {
    const pat = await player('pat@example.com', 100, 100);
    const weak = dummy(200, 100, { resistances: { fire: -50 } });
    const half = dummy(260, 100, { resistances: { fire: 50 } });
    const immune = dummy(320, 100, { resistances: { fire: 100 } });
    const plain = dummy(380, 100);
    const stone = dummy(440, 100, { resistances: { physical: 100 } });
    const tough = dummy(500, 100, { resistances: { physical: 50 } });
    const nearly = dummy(560, 100, { resistances: { fire: 99.9 } });
    ts.server.runTick();

    expect(amountOf(hitOn(pat.entity, weak, { element: 'fire' }))).toBe(150);
    expect(amountOf(hitOn(pat.entity, half, { element: 'fire' }))).toBe(50);
    expect(amountOf(hitOn(pat.entity, plain, { element: 'fire' }))).toBe(100);
    // Without an element only the kind's resistance counts.
    expect(amountOf(hitOn(pat.entity, weak))).toBe(100);
    // A hit always does at least 1, unless the target is immune.
    expect(amountOf(hitOn(pat.entity, nearly, { element: 'fire' }))).toBe(1);
    // Immune: it lands, angers and runs its effects, but deals nothing.
    const shield = [{ type: 'combat.shield', params: { amount: 5 } }];
    expect(hitOn(pat.entity, immune, { element: 'fire', effects: shield })).toEqual({
      ok: true,
      hits: [
        {
          target: immune,
          amount: 0,
          critical: false,
          missed: false,
          blocked: false,
          killed: false,
        },
      ],
    });
    expect(api.threat(immune)).toEqual([{ entity: pat.entity, threat: 0 }]);
    await expect.poll(() => api.health(immune)!.shield).toBe(5);
    expect(hp(immune)).toBe(1000);

    // `physical` and `magic` resist every hit of that kind; an element named the same as
    // the kind counts once.
    expect(amountOf(hitOn(pat.entity, stone))).toBe(0);
    expect(amountOf(hitOn(pat.entity, stone, { kind: 'magic' }))).toBe(100);
    expect(amountOf(hitOn(pat.entity, tough, { element: 'physical' }))).toBe(50);

    // Resist stats: a player's `resist_fire` (gear, buffs), and a monster's, add to its table.
    const imp = dummy(100, 160);
    const salamander = dummy(160, 160, {
      stats: { resist_fire: 20 },
      resistances: { fire: 10 },
    });
    ts.server.runTick();
    raise(pat.id, 'resist_fire', 25);
    expect(amountOf(hitOn(imp, pat.entity, { element: 'fire' }))).toBe(75);
    expect(amountOf(hitOn(pat.entity, salamander, { element: 'fire' }))).toBe(70);
    // `holy` has no resist stat: only tables count.
    expect(amountOf(hitOn(imp, pat.entity, { element: 'holy' }))).toBe(100);
    // The `physical` row's resist stat counts on every physical hit, and the kind and the
    // element multiply: 100 * 0.6 * 0.75.
    raise(pat.id, 'resist_physical', 40);
    expect(amountOf(hitOn(imp, pat.entity))).toBe(60);
    expect(amountOf(hitOn(imp, pat.entity, { element: 'fire' }))).toBe(45);
    expect(amountOf(hitOn(imp, pat.entity, { kind: 'magic' }))).toBe(100);
    // Tables multiply too: half for the kind, half for fire, a quarter left.
    const both = dummy(220, 160, { resistances: { physical: 50, fire: 50 } });
    ts.server.runTick();
    expect(amountOf(hitOn(pat.entity, both, { element: 'fire' }))).toBe(25);

    // A resist stat that is not a stat is refused at publish.
    const a = { author: 'test' };
    await ts.server.content.saveDraft(
      elements,
      elements.schema.parse({ key: 'ice', resist_stat: 'resist_ice' }),
      a,
    );
    expect((await ts.server.content.publish(a)).issues).toEqual([
      expect.objectContaining({
        severity: 'error',
        message: 'resist_stat resist_ice is not a stat',
        key: 'ice',
      }),
    ]);
  });

  it('damage effects and the damage API meet resistance to their kind and element; true damage does not', async () => {
    const pat = await player('pat@example.com', 100, 100);
    const ward = dummy(200, 100, { resistances: { magic: 100 } });
    const ent = dummy(260, 100, { resistances: { fire: -50 } });
    ts.server.runTick();
    const hurt = (target: EntityId, params: Record<string, unknown>) =>
      ctx.effects.run([{ type: 'combat.damage', params: { amount: 100, ...params } }], {
        source: pat.entity,
        target,
      });

    await hurt(ward, { kind: 'magic' });
    expect(hp(ward)).toBe(1000);
    await hurt(ward, {});
    expect(hp(ward)).toBe(900);
    await hurt(ent, { kind: 'physical', element: 'fire' });
    expect(hp(ent)).toBe(850);
    expect(damaged.at(-1)).toMatchObject({
      target: ent,
      source: pat.entity,
      amount: 150,
      kind: 'physical',
      element: 'fire',
    });
    // `damage` is physical unless told otherwise.
    expect(api.damage(ent, 100, { element: 'fire' })).toBe(150);
    expect(api.damage(ent, 100, { kind: 'true', element: 'fire' })).toBe(100);
    // A player's resist stats count the same way: 100 * 0.5 for fire.
    raise(pat.id, 'resist_fire', 50);
    expect(api.damage(pat.entity, 100, { kind: 'magic', element: 'fire' })).toBe(50);
  });

  it('defense ignore: the attacker stat and the attack percent multiply; boss damage counts on bosses only', async () => {
    const pat = await player('pat@example.com', 100, 100);
    const knight = dummy(200, 100, { stats: { defense: 100, magic_defense: 300 } });
    const boss = dummy(260, 100, { boss: true });
    const minion = dummy(320, 100);
    ts.server.runTick();

    // The sample mitigation: 100 * 100 / (100 + defense).
    expect(amountOf(hitOn(pat.entity, knight))).toBe(50);
    expect(amountOf(hitOn(pat.entity, knight, { ignoreDefense: 50 }))).toBe(67);
    raise(pat.id, 'ignore_defense', 50);
    expect(amountOf(hitOn(pat.entity, knight))).toBe(67);
    // 50 and 50 leave a quarter of the defense: 100 * 100 / 125.
    expect(amountOf(hitOn(pat.entity, knight, { ignoreDefense: 50 }))).toBe(80);
    expect(amountOf(hitOn(pat.entity, knight, { ignoreDefense: 100 }))).toBe(100);
    // Only defense above 0 is ignored: a debuffed target's -50 still doubles the damage.
    const brittle = dummy(380, 100, { stats: { defense: -50 } });
    ts.server.runTick();
    expect(amountOf(hitOn(pat.entity, brittle))).toBe(200);
    expect(amountOf(hitOn(pat.entity, brittle, { ignoreDefense: 100 }))).toBe(200);
    // Magic hits ignore magic defense the same way: 300 * 0.5 = 150.
    expect(amountOf(hitOn(pat.entity, knight, { kind: 'magic' }))).toBe(40);
    // An attack's own bonuses can raise the stat for that one attack.
    expect(
      amountOf(
        hitOn(pat.entity, knight, {
          bonuses: [{ stat: 'ignore_defense', stage: 'flat', value: 50 }],
        }),
      ),
    ).toBe(100);

    raise(pat.id, 'boss_damage', 50);
    expect(amountOf(hitOn(pat.entity, boss))).toBe(150);
    expect(amountOf(hitOn(pat.entity, minion))).toBe(100);
  });

  it('a damage cap limits one hit after crits, boss damage and weakness; 0 is no cap; damage over time is not a hit', async () => {
    const pat = await player('pat@example.com', 100, 100);
    const target = dummy(200, 100, { maxHp: 100_000 });
    ts.server.runTick();
    await settings({ critRate: 100, critDamage: 100, damageCap: 120 });
    expect(hitOn(pat.entity, target)).toMatchObject({
      ok: true,
      hits: [{ amount: 120, critical: true }],
    });
    // Every hit of a multi-hit attack is capped on its own.
    const multi = hitOn(pat.entity, target, { hits: 3 });
    expect(multi.ok && multi.hits.map((h) => h.amount)).toEqual([120, 120, 120]);
    expect(api.damage(target, 500)).toBe(500);
    await settings({ critRate: 100, critDamage: 100, damageCap: 0 });
    expect(amountOf(hitOn(pat.entity, target))).toBe(200);

    // The cap comes last: after boss damage and a weakness too.
    raise(pat.id, 'boss_damage', 50);
    const boss = dummy(260, 100, { maxHp: 100_000, boss: true });
    const weak = dummy(320, 100, { maxHp: 100_000, resistances: { fire: -50 } });
    ts.server.runTick();
    await settings({ damageCap: 120 });
    expect(amountOf(hitOn(pat.entity, boss))).toBe(120);
    expect(amountOf(hitOn(pat.entity, weak, { element: 'fire' }))).toBe(120);
    await settings({ damageCap: 0 });
    expect(amountOf(hitOn(pat.entity, boss))).toBe(150);
    expect(amountOf(hitOn(pat.entity, weak, { element: 'fire' }))).toBe(150);
  });

  it('block: the hit lands but does nothing; it shows as a block, angers, and runs no effects', async () => {
    const pat = await enter('pat@example.com');
    const wall = dummy(200, 100, { stats: { block_rate: 100 } });
    const plain = dummy(260, 100);
    ts.server.runTick();
    const shield = [{ type: 'combat.shield', params: { amount: 5 } }];
    expect(hitOn(pat.entity, wall, { effects: shield })).toEqual({
      ok: true,
      hits: [
        { target: wall, amount: 0, critical: false, missed: false, blocked: true, killed: false },
      ],
    });
    expect(api.threat(wall)).toEqual([{ entity: pat.entity, threat: 0 }]);
    await tick(() => pat.seen.hits.length === 1, 'the block');
    expect(pat.seen.hits[0]).toMatchObject({
      source: pat.entity,
      target: wall,
      amount: 0,
      missed: false,
      blocked: true,
    });
    // A blocked stun does nothing either.
    expect(hitOn(pat.entity, wall, { damagePercent: 0, effects: shield })).toMatchObject({
      hits: [{ amount: 0, blocked: true }],
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(api.health(wall)).toMatchObject({ hp: 1000, shield: 0 });
    expect(hitOn(pat.entity, plain)).toMatchObject({ hits: [{ amount: 100, blocked: false }] });

    // The `blockRate` setting blocks for everyone; a miss is a miss, never a block.
    await settings({ blockRate: 100 });
    expect(hitOn(pat.entity, plain)).toMatchObject({ hits: [{ amount: 0, blocked: true }] });
    await settings({ blockRate: 100, hitChance: '0' });
    expect(hitOn(pat.entity, plain)).toMatchObject({
      hits: [{ amount: 0, missed: true, blocked: false }],
    });
    pat.client.close();
  });

  it('damage reduction takes its share off any damage taken, before shields, up to maxReduction', async () => {
    const pat = await player('pat@example.com', 100, 100);
    const imp = dummy(160, 100);
    ts.server.runTick();
    raise(pat.id, 'damage_reduction', 30);
    expect(amountOf(hitOn(imp, pat.entity))).toBe(70);
    // Damage effects and damage over time too, whatever their kind.
    expect(api.damage(pat.entity, 50, { kind: 'true' })).toBe(35);
    await ctx.effects.run([{ type: 'combat.damage', params: { amount: 100 } }], {
      source: imp,
      target: pat.entity,
    });
    expect(hp(pat.entity)).toBe(1000 - 70 - 35 - 70);
    // Before shields: 100 is cut to 50, the shield takes 20, HP the other 30.
    raise(pat.id, 'damage_reduction', 20);
    api.shield(pat.entity, 20);
    expect(amountOf(hitOn(imp, pat.entity))).toBe(30);
    // At most `maxReduction` (90) counts.
    raise(pat.id, 'damage_reduction', 1000);
    expect(amountOf(hitOn(imp, pat.entity))).toBe(10);
    await settings({ maxReduction: 50 });
    expect(amountOf(hitOn(imp, pat.entity))).toBe(50);
  });

  it('damage taken goes reduction, shields, mana shield, then HP; loot and EXP shares count HP only', async () => {
    const pat = await player('pat@example.com', 100, 100);
    const imp = dummy(160, 100);
    ts.server.runTick();
    raise(pat.id, 'damage_reduction', 50);
    raise(pat.id, 'mana_shield', 50);
    api.shield(pat.entity, 20);
    // 200 is cut to 100, the shield takes 20, MP half of the 80 left, HP the other 40.
    expect(amountOf(hitOn(imp, pat.entity, { damagePercent: 200 }))).toBe(40);
    expect([hp(pat.entity), mp(pat.id), api.health(pat.entity)!.shield]).toEqual([960, 60, 0]);
    // Threat counts it all: HP, shield and MP.
    expect(api.threat(pat.entity)).toEqual([{ entity: imp, threat: 100 }]);

    // Loot and EXP shares count HP only: what a shield took is not the attacker's.
    const frail = dummy(220, 100, { maxHp: 30 });
    ts.server.runTick();
    api.shield(frail, 20);
    expect(hitOn(pat.entity, frail)).toMatchObject({ hits: [{ amount: 30, killed: true }] });
    expect(killed.at(-1)).toMatchObject({
      target: frail,
      contributors: [{ entity: pat.entity, damage: 30 }],
    });
    // Nor what MP paid: sam has 40 HP; of 100, MP pays 50 and HP the last 40.
    const sam = await player('sam@example.com', 300, 100);
    const wolf = dummy(360, 100);
    ts.server.runTick();
    api.damage(sam.entity, 960);
    raise(sam.id, 'mana_shield', 50);
    expect(hitOn(wolf, sam.entity)).toMatchObject({ hits: [{ amount: 40, killed: true }] });
    expect(mp(sam.id)).toBe(50);
    expect(killed.at(-1)).toMatchObject({
      target: sam.entity,
      contributors: [{ entity: wolf, damage: 40 }],
    });
  });

  it('reflect: a share of each hit goes back to the attacker; it never reflects again, and a reflect that kills counts once', async () => {
    const pat = await player('pat@example.com', 100, 100);
    const imp = dummy(160, 100);
    const mirror = dummy(220, 100, { stats: { reflect: 50 } });
    const frail = dummy(100, 160, { maxHp: 30 });
    const glass = dummy(280, 100, { maxHp: 50, stats: { reflect: 100 } });
    ts.server.runTick();
    raise(pat.id, 'reflect', 50);

    expect(amountOf(hitOn(imp, pat.entity))).toBe(100);
    expect([hp(pat.entity), hp(imp)]).toEqual([900, 950]);
    // Reflected damage is the defender's: it counts for loot and threat, shows as reflected.
    expect(api.threat(imp)).toEqual([{ entity: pat.entity, threat: 50 }]);
    expect(damaged.at(-1)).toMatchObject({
      target: imp,
      source: pat.entity,
      amount: 50,
      kind: 'true',
      critical: false,
    });

    // Two reflectors: pat's hit comes back, and pat's reflect does not send that back.
    expect(amountOf(hitOn(pat.entity, mirror))).toBe(100);
    expect([hp(pat.entity), hp(mirror)]).toEqual([850, 900]);

    // A reflect that kills the attacker: one death, and its other hits stop.
    const hits = hitOn(frail, pat.entity, { hits: 3 });
    expect(hits.ok && hits.hits).toEqual([
      {
        target: pat.entity,
        amount: 100,
        critical: false,
        missed: false,
        blocked: false,
        killed: false,
      },
    ]);
    expect(api.health(frail)).toMatchObject({ hp: 0, dead: true });
    expect(hp(pat.entity)).toBe(750);
    expect(killed).toEqual([
      expect.objectContaining({
        target: frail,
        killer: pat.entity,
        contributors: [{ entity: pat.entity, damage: 30 }],
      }),
    ]);
    expect(hitOn(frail, pat.entity)).toEqual({ ok: false, reason: 'dead' });

    // The dead reflect nothing: a hit that kills its target comes back as nothing.
    expect(hitOn(pat.entity, glass)).toMatchObject({ hits: [{ amount: 50, killed: true }] });
    expect(hp(pat.entity)).toBe(750);
    expect(killed).toHaveLength(2);

    // A projectile reflects like any hit. One whose attacker died on the way still lands,
    // as it was made (B5.2); the reflect finds the attacker dead, so it dies once.
    const archer = dummy(100, 260);
    ts.server.runTick();
    const arrow: AttackSpec = {
      source: 'arrow',
      shape: { kind: 'circle', radius: 4 },
      spawn: 'projectile',
      projectile: { speed: 600, range: 300 },
      facing: -Math.PI / 2,
    };
    expect(api.attack(archer, arrow)).toMatchObject({ ok: true });
    await tick(() => hp(pat.entity) < 750, 'the first arrow');
    expect([hp(pat.entity), hp(archer)]).toEqual([650, 950]);
    expect(api.attack(archer, arrow)).toMatchObject({ ok: true });
    api.damage(archer, 10_000);
    await tick(() => hp(pat.entity) < 650, 'the second arrow');
    expect(hp(pat.entity)).toBe(550);
    expect(killed.filter((k) => k.target === archer)).toHaveLength(1);
  });

  it('reflected damage meets the reduction and shields of the attacker; the reflector steals no life from it', async () => {
    const pat = await player('pat@example.com', 100, 100);
    const thorns = dummy(160, 100, { stats: { reflect: 50, lifesteal: 50 } });
    ts.server.runTick();
    api.damage(thorns, 500);
    raise(pat.id, 'damage_reduction', 50);
    api.shield(pat.entity, 10);
    expect(amountOf(hitOn(pat.entity, thorns))).toBe(100);
    // 50 comes back: reduction cuts it to 25, the shield takes 10, HP 15. The thorns'
    // lifesteal counts its own hits only, never what it reflects.
    expect([hp(pat.entity), api.health(pat.entity)!.shield, hp(thorns)]).toEqual([985, 0, 400]);
    expect(healed).toEqual([]);
  });

  it('zones left behind: those of a dead caster still land; nothing comes back to a caster on another map', async () => {
    // A priest's heal zone keeps healing after the priest dies.
    const pat = await player('pat@example.com', 100, 100);
    const sam = await player('sam@example.com', 300, 300);
    ts.server.runTick();
    api.damage(pat.entity, 500);
    // A zone on the target that hits once a tick from the next tick on, for `durationMs`.
    const zone = (attacker: EntityId, target: EntityId, durationMs: number, spec = {}) =>
      hitOn(attacker, target, {
        source: 'zone',
        shape: { kind: 'circle', radius: 20 },
        spawn: 'zone',
        zone: { delayMs: 50, durationMs, tickMs: 50 },
        ...spec,
      });
    const mend = [{ type: 'combat.heal', params: { amount: 10 } }];
    expect(
      zone(sam.entity, pat.entity, 0, { targets: 'friendly', damagePercent: 0, effects: mend }),
    ).toMatchObject({ ok: true });
    api.damage(sam.entity, 10_000);
    ts.server.runTick();
    await expect.poll(() => hp(pat.entity)).toBe(510);

    // Lifesteal and reflect from a zone pat left on another map do not follow pat there.
    const mirror = dummy(200, 200, { stats: { reflect: 50 } });
    ts.server.runTick();
    raise(pat.id, 'lifesteal', 20);
    expect(zone(pat.entity, mirror, 10_000)).toMatchObject({ ok: true });
    // Here: one tick of 100, 20 back from lifesteal, then 50 reflected.
    ts.server.runTick();
    expect([hp(mirror), hp(pat.entity)]).toEqual([900, 480]);
    worldApi.moveTo(pat.entity, worldApi.createInstance(1).id, { x: 100, y: 100 });
    const before = [damaged.length, healed.length];
    ts.server.runTick();
    ts.server.runTick();
    // The zone keeps hitting the mirror, and nothing comes back.
    expect([hp(mirror), hp(pat.entity)]).toEqual([700, 480]);
    expect(damaged.slice(before[0]).map((d) => d.target)).toEqual([mirror, mirror]);
    expect(healed.slice(before[1]).filter((h) => h.target === pat.entity)).toEqual([]);
  });

  it('lifesteal heals the attacker a share of what the hit did; heals never crit', async () => {
    const pat = await player('pat@example.com', 100, 100);
    const target = dummy(200, 100, { maxHp: 100_000 });
    const small = dummy(260, 100, { maxHp: 30 });
    const warded = dummy(320, 100);
    ts.server.runTick();
    raise(pat.id, 'lifesteal', 20);
    api.damage(pat.entity, 500);

    expect(amountOf(hitOn(pat.entity, target))).toBe(100);
    expect(hp(pat.entity)).toBe(520);
    expect(healed.at(-1)).toEqual({
      spaceId: space(),
      target: pat.entity,
      source: pat.entity,
      amount: 20,
    });
    // A crit doubles the hit, not the heal: 20 percent of 200.
    await settings({ critRate: 100, critDamage: 100 });
    expect(hitOn(pat.entity, target)).toMatchObject({ hits: [{ amount: 200, critical: true }] });
    expect(hp(pat.entity)).toBe(560);
    // A heal by effect never rolls a crit either.
    const mend = [{ type: 'combat.heal', params: { amount: 10 } }];
    await ctx.effects.run(mend, { source: pat.entity, target: pat.entity });
    expect(hp(pat.entity)).toBe(570);
    await settings();

    // What the hit did: no more than the target had, and shields count.
    expect(hitOn(pat.entity, small)).toMatchObject({ hits: [{ amount: 30, killed: true }] });
    expect(hp(pat.entity)).toBe(576);
    api.shield(warded, 60);
    expect(amountOf(hitOn(pat.entity, warded))).toBe(40);
    expect(hp(pat.entity)).toBe(596);
    // Never above the maximum.
    raise(pat.id, 'lifesteal', 1000);
    expect(amountOf(hitOn(pat.entity, target))).toBe(100);
    expect(hp(pat.entity)).toBe(1000);
  });

  it('a mana shield pays its share from MP through characters; what MP cannot pay falls to HP', async () => {
    const pat = await player('pat@example.com', 100, 100);
    const imp = dummy(160, 100);
    const golem = dummy(220, 100, { stats: { mana_shield: 100 } });
    ts.server.runTick();
    raise(pat.id, 'mana_shield', 60);

    expect(amountOf(hitOn(imp, pat.entity))).toBe(40);
    expect([hp(pat.entity), mp(pat.id)]).toEqual([960, 40]);
    // MP runs short: it pays the 40 it has, HP the rest.
    expect(amountOf(hitOn(imp, pat.entity))).toBe(60);
    expect([hp(pat.entity), mp(pat.id)]).toEqual([900, 0]);
    expect(amountOf(hitOn(imp, pat.entity))).toBe(100);
    // Threat counts the whole hit, MP included.
    expect(api.threat(pat.entity)).toEqual([{ entity: imp, threat: 300 }]);
    // Damage over time and damage effects too.
    chars.stats.restore(pat.id, 'mp', 100);
    expect(api.damage(pat.entity, 50, { kind: 'true' })).toBe(20);
    expect(mp(pat.id)).toBe(70);

    // A game whose mana shield spends a resource it does not have: HP takes it all.
    await settings({ manaShieldResource: 'energy' });
    expect(amountOf(hitOn(imp, pat.entity))).toBe(100);
    expect(mp(pat.id)).toBe(70);
    // Monsters have no MP.
    expect(amountOf(hitOn(pat.entity, golem))).toBe(100);
  });

  it('reflect, lifesteal and a mana shield work together on one hit', async () => {
    // The defender: a player with a client, reflecting half and shielding half with MP.
    const pat = await enter('pat@example.com');
    raise(pat.id, 'reflect', 50);
    raise(pat.id, 'mana_shield', 50);
    // The attacker: a monster with 40 percent lifesteal and only 30 HP left. It would die to
    // the reflected 50 if lifesteal did not come first.
    const vampire = dummy(160, 100, { stats: { lifesteal: 40 } });
    ts.server.runTick();
    api.damage(vampire, 970);
    damaged.length = 0;

    const result = hitOn(vampire, pat.entity);
    // 100 damage: the mana shield pays 50 from MP, HP the other 50.
    expect(result).toEqual({
      ok: true,
      hits: [
        {
          target: pat.entity,
          amount: 50,
          critical: false,
          missed: false,
          blocked: false,
          killed: false,
        },
      ],
    });
    expect([hp(pat.entity), mp(pat.id)]).toEqual([950, 50]);
    // Lifesteal: 40 percent of the 100 the hit did, MP included; then the reflect: 50 back.
    expect(api.health(vampire)).toMatchObject({ hp: 30 + 40 - 50, dead: false });
    expect(healed).toEqual([{ spaceId: space(), target: vampire, source: vampire, amount: 40 }]);
    expect(damaged.map((d) => [d.target, d.source, d.amount, d.kind])).toEqual([
      [pat.entity, vampire, 50, 'physical'],
      [vampire, pat.entity, 50, 'true'],
    ]);
    // Threat counts the whole hit; the vampire's heal angers whoever fights it.
    expect(api.threat(pat.entity)).toEqual([{ entity: vampire, threat: 100 + 40 * 0.5 }]);
    expect(api.threat(vampire)).toEqual([{ entity: pat.entity, threat: 50 }]);
    // Clients see two numbers: the hit (50 to HP, 50 absorbed) and the reflected 50.
    await tick(() => pat.seen.hits.length >= 3, 'the hits');
    expect(pat.seen.hits.slice(-2)).toEqual([
      expect.objectContaining({
        source: vampire,
        target: pat.entity,
        amount: 50,
        absorbed: 50,
        reflected: false,
        blocked: false,
      }),
      expect.objectContaining({
        source: pat.entity,
        target: vampire,
        amount: 50,
        absorbed: 0,
        reflected: true,
      }),
    ]);

    // A player that hits a reflector takes the reflected damage like any other: its own
    // mana shield pays half, and nothing comes back again.
    const sam = await player('sam@example.com', 300, 300);
    const thorns = dummy(360, 300, { stats: { reflect: 50 } });
    ts.server.runTick();
    api.damage(sam.entity, 100);
    raise(sam.id, 'mana_shield', 50);
    raise(sam.id, 'lifesteal', 10);
    expect(amountOf(hitOn(sam.entity, thorns))).toBe(100);
    // Lifesteal 10, then the reflected 50: 25 from MP, 25 from HP.
    expect([hp(sam.entity), mp(sam.id), hp(thorns)]).toEqual([900 + 10 - 25, 75, 900]);
    pat.client.close();
  });

  it('attack speed from buffs shortens the time between basic attacks, down to minAttackMs; a buff that ends mid-gap leaves no shorter wait', async () => {
    const a = { author: 'test' };
    await ts.server.content.saveDraft(
      weaponTypes,
      weaponTypes.schema.parse({
        key: 'bare_hands',
        hands: 0,
        damage_max: '100',
        mastery_percent: 100,
        attack_ms: 1000,
      }),
      a,
    );
    expect((await ts.server.content.publish(a)).issues).toEqual([]);
    const pat = await player('pat@example.com', 100, 100);
    const target = dummy(130, 100, { maxHp: 100_000 });
    ts.server.runTick();
    // combat reads the time from Date.now: each call runs at T0 + ms on a fake clock, so no
    // real wait (or a slow moment of the machine) changes what is checked.
    const T0 = Date.now();
    const at = <T>(ms: number, run: () => T): T => {
      const clock = vi.spyOn(Date, 'now').mockReturnValue(T0 + ms);
      try {
        return run();
      } finally {
        clock.mockRestore();
      }
    };
    const swing = (ms: number) => at(ms, () => api.basicAttack(pat.entity, { facing: 0 }));
    const cooldown = { ok: false, reason: 'cooldown' };
    expect(api.attackTime(pat.entity)).toBe(1000);
    // A haste buff: a stat modifier, as status-effects adds one. The sample formula:
    // attack_ms * 100 / (100 + attack_speed).
    raise(pat.id, 'attack_speed', 100, 'status:haste:1');
    expect(api.attackTime(pat.entity)).toBe(500);
    expect(swing(0)).toMatchObject({ ok: true, hits: [{ target, amount: 100 }] });
    expect(swing(499)).toEqual(cooldown);
    expect(swing(500)).toMatchObject({ ok: true });

    // The buff ends mid-gap: the wait is the slower time now, 1000 from the last swing.
    chars.stats.removeBySource(pat.id, 'status:haste:1');
    expect(api.attackTime(pat.entity)).toBe(1000);
    expect(swing(1000)).toEqual(cooldown);
    expect(swing(1499)).toEqual(cooldown);
    expect(swing(1500)).toMatchObject({ ok: true });
    // A buff that starts mid-gap does not cut the wait fixed at the swing.
    raise(pat.id, 'attack_speed', 100, 'status:haste:2');
    expect(swing(2000)).toEqual(cooldown);
    expect(swing(2499)).toEqual(cooldown);
    expect(swing(2500)).toMatchObject({ ok: true });
    // Leaving the world after a hasted swing once the buff ended: the slower time is kept,
    // even past the hasted one, when someone else leaving clears out what has run out.
    chars.stats.removeBySource(pat.id, 'status:haste:2');
    const sam = await player('sam@example.com', 300, 100);
    at(2600, () => api.removePlayer(pat.id));
    expect(api.health(pat.entity)).toBeUndefined();
    at(3100, () => api.removePlayer(sam.id));
    api.addPlayer(pat.entity, pat.id);
    expect(swing(3200)).toEqual(cooldown);
    expect(swing(3500)).toMatchObject({ ok: true });

    // Never below minAttackMs (100), and a weapon type quicker than that keeps its own.
    raise(pat.id, 'attack_speed', 1000);
    expect(api.attackTime(pat.entity)).toBe(100);
    await settings({ minAttackMs: 2000 });
    expect(api.attackTime(pat.entity)).toBe(1000);
    // Slowed: the sample formula counts down to -50 at most, twice the time.
    raise(pat.id, 'attack_speed', -2000);
    await settings();
    expect(api.attackTime(pat.entity)).toBe(2000);
    // Monsters read their own stats.
    expect(api.attackTime(dummy(300, 300, { stats: { attack_speed: 25 } }))).toBe(800);

    // The formula is a setting; a stored one that does not compile (a hand-made row: the
    // settings screen refuses it) keeps the one before.
    await settings({ attackTime: 'attack_ms / 2' });
    expect(api.attackTime(pat.entity)).toBe(500);
    await settings({ attackTime: 'attack_ms +' });
    expect(api.attackTime(pat.entity)).toBe(500);
    expect(ts.logs.some((l) => l.msg === 'combat setting formula is invalid')).toBe(true);
  });
});
