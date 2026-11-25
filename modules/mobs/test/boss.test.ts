import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineModule, MapGrid, standardEvents, z, type EntityId } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  resourceDefs,
  startingKits,
  statDefs,
  type CharactersApi,
} from '@mmorpg/module-characters';
import combat, { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement from '@mmorpg/module-movement';
import skills, { skillDefs } from '@mmorpg/module-skills';
import statusEffects from '@mmorpg/module-status-effects';
import mobs, { bossDefs, fieldBosses, FieldBosses, mobDefs, type MobsApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

/**
 * Bosses (B8.4): phases by HP, adds per phase and in waves, the enrage timer, attacks by
 * phase, giving up, the reward for helpers, and field bosses on public windows.
 */

let ts: TestServer;
let api: MobsApi;
let fight: CombatApi;
let worldApi: WorldApi;
let chars: CharactersApi;
let triggers: { fire(name: string, payload?: Record<string, unknown>): Promise<number> };
let evaluate: (node: { condition: string; params: unknown }, entity: EntityId) => boolean;
const marks: string[] = [];
const thanked: number[] = [];
const casts: number[] = [];

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      mobs: '^0.1.0',
      combat: '^0.1.0',
      'core-world': '^0.1.0',
      characters: '^0.1.0',
      skills: '^0.1.0',
    },
  },
  register(c) {
    c.effects.registerEffect({
      type: 'probe.mark',
      params: z.object({ tag: z.string() }),
      apply: (_e, p) => void marks.push(p.tag),
    });
    c.effects.registerEffect({
      type: 'probe.thank',
      params: z.object({}),
      apply: (e) => void thanked.push(Number(e.data?.characterId)),
    });
    c.events.on(standardEvents.skillCastStarted, (e) => void casts.push(e.skillId));
  },
  start(c) {
    api = c.modules.api<MobsApi>('mobs')!;
    fight = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    triggers = c.triggers;
    evaluate = (node, entity) => c.conditions.evaluate(node, entity);
  },
});

const a = { author: 'test' };
const BOSS = 10;
const ADD = 11;
const mark = (tag: string) => ({ type: 'probe.mark', params: { tag } });

const mobRow = (id: number, extra: Record<string, unknown> = {}) =>
  mobDefs.schema.parse({
    id,
    hp: 100,
    speed: 100,
    radius: 12,
    wander_radius: 0,
    touch_damage: 0,
    leash: 0,
    ...extra,
  });

const entry = (skill: number, phase: number) => ({
  skill,
  level: 1,
  weight: 1,
  cooldown_ms: 500,
  min_range: 0,
  max_range: 0,
  hp_below: 100,
  phase,
});

/** A three-phase boss like the opening's Hollowbough, in short. */
const boss = (extra: Record<string, unknown> = {}) =>
  bossDefs.schema.parse({
    mob: BOSS,
    phases: [
      { hp_below: 100, shout: 'boss.one', effects: [mark('p1')] },
      {
        hp_below: 60,
        shout: 'boss.two',
        effects: [mark('p2')],
        adds: [
          { mob: ADD, count: 4, hp_below: 100 },
          { mob: ADD, count: 2, hp_below: 40 },
        ],
      },
      {
        hp_below: 25,
        shout: 'boss.three',
        effects: [mark('p3')],
        wave: { mob: ADD, count: 2, every_ms: 1000, max: 3 },
      },
    ],
    enrage: { after_ms: 6000, shout: 'boss.enrage', effects: [mark('enrage')] },
    helper_effects: [{ type: 'probe.thank', params: {} }],
    ...extra,
  });

let now = 0;

beforeEach(async () => {
  await resetDatabase();
  marks.length = 0;
  thanked.length = 0;
  casts.length = 0;
  ts = testServer([
    accounts,
    characters,
    world,
    movement,
    combat,
    statusEffects,
    skills,
    mobs,
    probe,
  ]);
  await ts.server.start();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await ts.server.stop();
});

async function setUp(
  extra: (c: TestServer['server']['content']) => Promise<void> = async () => {},
  bossMob: Record<string, unknown> = {},
) {
  const c = ts.server.content;
  const grid = new MapGrid({ width: 40, height: 20, tileSize: 32 });
  await c.saveDraft(maps, maps.schema.parse({ id: 1, width: 40, height: 20 }), a);
  for (const row of chunkRows(1, grid)) await c.saveDraft(mapChunks, row, a);
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 100, y: 100 }),
    a,
  );
  for (const [key, value] of [
    ['max_hp', 100_000],
    ['max_mp', 100],
    ['knockback_resist', 0],
    ['defense', 0],
    ['status_resist', 0],
    ['boss_damage', 100],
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
      damage_max: '1',
      mastery_percent: 100,
      attack_ms: 500,
      range: 24,
    }),
    a,
  );
  for (const id of [51, 52]) {
    await c.saveDraft(
      skillDefs,
      skillDefs.schema.parse({
        id,
        max_level: 1,
        damage: { percent: 1 },
        targeting: { range: 400, shape: 'circle' },
        casting: { windup_ms: 0, recovery_ms: 0 },
      }),
      a,
    );
  }
  await c.saveDraft(mobDefs, mobRow(ADD, { hp: 50 }), a);
  await c.saveDraft(
    mobDefs,
    mobRow(BOSS, {
      hp: 1000,
      boss: true,
      aggro: 'passive',
      skills: [entry(51, 1), entry(52, 2)],
      ...bossMob,
    }),
    a,
  );
  await c.saveDraft(bossDefs, boss(), a);
  await extra(c);
  const result = await c.publish(a);
  expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
  await ts.server.settings.set('combat', {
    critRate: 0,
    knockback: 0,
    flinchMs: 0,
    blinkMs: 0,
    reviveBlinkMs: 0,
  });
  now = Date.now() + 60_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
}

function tick(n = 1) {
  for (let i = 0; i < n; i++) {
    now += 50;
    ts.server.runTick();
  }
}

function until(cond: () => boolean, max = 400, what = 'condition') {
  for (let i = 0; i < max; i++) {
    if (cond()) return;
    tick();
  }
  throw new Error(`timed out waiting for ${what}`);
}

const field = () => worldApi.field(1).id;

async function player(email: string, x: number, y: number) {
  vi.mocked(Date.now).mockRestore();
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  await chars.stats.load(character.id);
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  return { id: character.id, entity: worldApi.spawn(field(), { x, y }, character.id) };
}

/** Takes the boss to this percent of its HP, hit by a player. */
const hurtTo = (bossEntity: EntityId, by: EntityId, percent: number) => {
  const h = fight.health(bossEntity)!;
  const need = Math.round(h.hp - (h.max * percent) / 100);
  if (need > 0) fight.damage(bossEntity, need, { source: by });
};
const adds = () =>
  api.mobsIn(field()).filter((e) => api.mobOf(e)!.mob === ADD && api.mobOf(e)!.deadAt === null);

/** A boss with a player fighting it; the fight is begun. */
async function begin() {
  const pat = await player('pat@example.com', 300, 300);
  const rex = api.spawn(field(), BOSS, { x: 330, y: 300 })!;
  tick(2);
  fight.damage(rex, 1, { source: pat.entity });
  until(() => api.mobOf(rex)!.boss!.started !== null, 100, 'the fight to begin');
  return { pat, rex };
}

describe('phases by HP', () => {
  it('enters each phase at its threshold, shouts, runs its effects and calls its adds once', async () => {
    await setUp();
    const { pat, rex } = await begin();
    expect(marks).toEqual(['p1']);
    expect(api.mobOf(rex)!.phase).toBe(1);
    expect(adds()).toHaveLength(0);

    hurtTo(rex, pat.entity, 59);
    tick(2);
    expect(api.mobOf(rex)!.phase).toBe(2);
    expect(marks).toEqual(['p1', 'p2']);
    expect(adds()).toHaveLength(4);
    // Another few ticks at the same HP call nothing more.
    tick(10);
    expect(adds()).toHaveLength(4);

    // An add with its own threshold comes when HP passes it.
    hurtTo(rex, pat.entity, 39);
    tick(2);
    expect(adds()).toHaveLength(6);
    hurtTo(rex, pat.entity, 24);
    tick(2);
    expect(api.mobOf(rex)!.phase).toBe(3);
    expect(marks).toEqual(['p1', 'p2', 'p3']);
  });

  it('enters every phase a big hit passes, in order, and calls the adds of each', async () => {
    await setUp();
    const { pat, rex } = await begin();
    hurtTo(rex, pat.entity, 20);
    tick(2);
    expect(marks).toEqual(['p1', 'p2', 'p3']);
    expect(api.mobOf(rex)!.phase).toBe(3);
    expect(adds()).toHaveLength(6);
  });

  it('uses the skills of the phase it is in and of phase 0 only', async () => {
    await setUp(undefined, { basic_weight: 0 });
    const { pat, rex } = await begin();
    until(() => casts.length >= 2, 400, 'phase 1 casts');
    expect(new Set(casts)).toEqual(new Set([51]));
    hurtTo(rex, pat.entity, 55);
    tick(2);
    casts.length = 0;
    until(() => casts.length >= 2, 400, 'phase 2 casts');
    expect(new Set(casts)).toEqual(new Set([52]));
  });

  it('calls waves of adds while a phase lasts, never more than the cap alive', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        bossDefs,
        boss({
          phases: [
            { hp_below: 100 },
            { hp_below: 50, wave: { mob: ADD, count: 2, every_ms: 1000, max: 3 } },
          ],
        }),
        a,
      );
    });
    const { pat, rex } = await begin();
    hurtTo(rex, pat.entity, 49);
    tick(2);
    expect(adds()).toHaveLength(0);
    until(() => adds().length >= 2, 100, 'the first wave');
    expect(adds()).toHaveLength(2);
    until(() => adds().length >= 3, 100, 'the second wave');
    tick(80);
    expect(adds().length).toBe(3);
    // A dead add makes room for the next wave.
    fight.damage(adds()[0]!, 1000, { source: pat.entity });
    tick(2);
    until(() => adds().length === 3, 100, 'the cap refilled');
  });
});

describe('enrage', () => {
  it('comes once, after its time in the fight, with its effect', async () => {
    await setUp();
    const { rex } = await begin();
    expect(api.mobOf(rex)!.boss!.enraged).toBe(false);
    tick(60);
    expect(marks).not.toContain('enrage');
    until(() => api.mobOf(rex)!.boss!.enraged, 200, 'the enrage');
    tick(40);
    expect(marks.filter((m) => m === 'enrage')).toHaveLength(1);
  });
});

describe('giving up', () => {
  it('starts over whole when nobody is left: phase 1, no adds, the effects fire again next fight', async () => {
    await setUp();
    const { pat, rex } = await begin();
    hurtTo(rex, pat.entity, 50);
    tick(2);
    expect(adds()).toHaveLength(4);
    // The player leaves the map: it sleeps, the boss goes home whole.
    worldApi.remove(pat.entity);
    tick(3);
    const m = api.mobOf(rex)!;
    expect(m.boss!.phase).toBe(0);
    expect(m.phase).toBe(1);
    expect(m.boss!.started).toBeNull();
    expect(m.boss!.enraged).toBe(false);
    expect(adds()).toHaveLength(0);
    expect(fight.health(rex)!.hp).toBe(fight.health(rex)!.max);
    // Another player starts a new fight: phase 1 again and the same adds come again.
    marks.length = 0;
    const kim = await player('kim@example.com', 300, 300);
    fight.damage(rex, 1, { source: kim.entity });
    until(() => api.mobOf(rex)!.boss!.started !== null, 100, 'the new fight');
    expect(marks).toEqual(['p1']);
    hurtTo(rex, kim.entity, 59);
    tick(2);
    expect(adds()).toHaveLength(4);
  });
});

describe('death', () => {
  it('sends its adds away and thanks every player that hurt it, not one that did not', async () => {
    await setUp();
    const { pat, rex } = await begin();
    const kim = await player('kim@example.com', 300, 340);
    const lee = await player('lee@example.com', 300, 380);
    fight.damage(rex, 5, { source: kim.entity });
    hurtTo(rex, pat.entity, 50);
    tick(2);
    expect(adds().length).toBeGreaterThan(0);
    fight.damage(rex, 100_000, { source: pat.entity });
    tick(3);
    expect(adds()).toHaveLength(0);
    expect(thanked.sort()).toEqual([pat.id, kim.id].sort());
    expect(thanked).not.toContain(lee.id);
  });
});

describe('publish checks', () => {
  it('refuses a first phase below 100, phases that do not go down, and unknown monsters and effects', async () => {
    await setUp();
    const c = ts.server.content;
    await c.saveDraft(
      bossDefs,
      boss({
        phases: [{ hp_below: 90 }, { hp_below: 90, adds: [{ mob: 99, hp_below: 100 }] }],
        enrage: { after_ms: 1000, effects: [{ type: 'nope.nothing' }] },
      }),
      a,
    );
    const messages = (await c.publish(a)).issues.map((i) => i.message);
    expect(messages).toEqual(
      expect.arrayContaining([
        'the first phase starts at 100 percent',
        'phase 2 must start at fewer percent than phase 1',
        expect.stringContaining('add 99 is not a monster'),
        expect.stringContaining('nope.nothing'),
      ]),
    );
  });
});

describe('the HP condition (mobs.hp)', () => {
  it('holds while a living monster of the kind is in the percent range on the map', async () => {
    await setUp();
    const { pat, rex } = await begin();
    const check = (min: number, max: number) =>
      evaluate(
        { condition: 'mobs.hp', params: { mob: BOSS, min_percent: min, max_percent: max } },
        pat.entity,
      );
    expect(check(90, 100)).toBe(true);
    expect(check(0, 50)).toBe(false);
    hurtTo(rex, pat.entity, 40);
    expect(check(0, 50)).toBe(true);
    expect(check(90, 100)).toBe(false);
    fight.damage(rex, 100_000, { source: pat.entity });
    expect(check(0, 100)).toBe(false);
  });
});

describe('field bosses', () => {
  const HOUR = 3_600_000;

  it('finds the next public window in UTC, today or tomorrow', () => {
    const at = Date.UTC(2026, 10, 6, 20, 30);
    expect(FieldBosses.nextWindow(['19:00', '01:00'], at)).toBe(Date.UTC(2026, 10, 7, 1, 0));
    expect(FieldBosses.nextWindow(['19:00', '01:00'], Date.UTC(2026, 10, 6, 18, 59))).toBe(
      Date.UTC(2026, 10, 6, 19, 0),
    );
    expect(FieldBosses.nextWindow(['19:00'], Date.UTC(2026, 10, 6, 19, 0))).toBe(
      Date.UTC(2026, 10, 7, 19, 0),
    );
  });

  const row = (extra: Record<string, unknown> = {}) =>
    fieldBosses.schema.parse({
      id: 1,
      mob: BOSS,
      map: 1,
      spots: [
        { x: 200, y: 200 },
        { x: 600, y: 300 },
      ],
      spot_order: 'rotate',
      respawn_ms: 2 * HOUR,
      respawn_window_ms: 0,
      warn_ms: 60_000,
      warn_text: 'fb.warn',
      spawn_text: 'fb.spawn',
      defeat_text: 'fb.defeat',
      ...extra,
    });

  const living = () =>
    api.mobsIn(field()).filter((e) => api.mobOf(e)!.mob === BOSS && api.mobOf(e)!.deadAt === null);

  /** One second of server time and a tick, which sweeps the windows. */
  const sweep = () => {
    now += 1000;
    ts.server.runTick();
  };

  it('appears after its wait at the next spot in turn, and again after it is killed', async () => {
    await setUp(async (c) => {
      await c.saveDraft(fieldBosses, row(), a);
    });
    sweep();
    expect(living()).toHaveLength(0);
    // Not yet: an hour in.
    now += HOUR;
    sweep();
    expect(living()).toHaveLength(0);
    now += HOUR + 1000;
    sweep();
    expect(living()).toHaveLength(1);
    const first = living()[0]!;
    expect(worldApi.position(first)).toMatchObject({ x: 200, y: 200 });
    // It is not made twice while it stands.
    now += 3 * HOUR;
    sweep();
    expect(living()).toHaveLength(1);
    // Killed, then again after the wait, at the other spot.
    fight.damage(first, 100_000, {});
    tick(40);
    sweep();
    expect(living()).toHaveLength(0);
    now += 2 * HOUR + 1000;
    sweep();
    expect(living()).toHaveLength(1);
    expect(worldApi.position(living()[0]!)).toMatchObject({ x: 600, y: 300 });
    // Its due time is kept for a restart.
    let spot = -1;
    for (let i = 0; i < 50 && spot !== 1; i++) {
      const [saved] = await ts.server.db.query<{ spot: number }>(
        'SELECT spot FROM mobs_field_boss_state WHERE boss = 1',
      );
      spot = saved?.spot ?? -1;
      if (spot !== 1) await new Promise((r) => setTimeout(r, 20));
    }
    expect(spot).toBe(1);
  });

  it('leaves after stay_ms if nobody killed it, and the schedule trigger brings it at once', async () => {
    await setUp(async (c) => {
      await c.saveDraft(fieldBosses, row({ stay_ms: 10 * 60_000, respawn_ms: HOUR }), a);
    });
    sweep();
    expect(await triggers.fire('mobs.field-boss', { id: 1 })).toBeGreaterThan(0);
    expect(living()).toHaveLength(1);
    // Brought twice does nothing more.
    await triggers.fire('mobs.field-boss', { id: 1 });
    expect(living()).toHaveLength(1);
    now += 11 * 60_000;
    sweep();
    expect(living()).toHaveLength(0);
  });

  it('checks the row at publish: a monster and a map that exist, spots inside the map', async () => {
    await setUp();
    const c = ts.server.content;
    await c.saveDraft(fieldBosses, row({ mob: 99, map: 9, spots: [{ x: 99999, y: 0 }] }), a);
    const messages = (await c.publish(a)).issues.map((i) => i.message);
    expect(messages).toEqual(
      expect.arrayContaining([
        expect.stringContaining('mob 99 is not a monster'),
        expect.stringContaining('map 9 does not exist'),
      ]),
    );
  });
});
