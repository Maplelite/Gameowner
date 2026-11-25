import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineModule, MapGrid, type ModuleDefinition } from '@mmorpg/sdk';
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
import mobs, { mobDefs, spawners, type MobDef, type MobsApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

/**
 * mobs with its optional dependencies off (design 2.9.5, 2.24.5): without skills monsters
 * use basic attacks; without combat they stand and wander and nothing breaks; a third
 * party's behaviour can take a state over.
 */
let ts: TestServer;
let api: MobsApi;
let worldApi: WorldApi;
let chars: CharactersApi;
let fight: CombatApi | undefined;

const probe = (withCombat: boolean) =>
  defineModule({
    manifest: {
      id: 'probe',
      version: '1.0.0',
      layer: 'gameplay',
      requires: { mobs: '^0.1.0', 'core-world': '^0.1.0', characters: '^0.1.0' },
      optional: withCombat ? { combat: '^0.1.0' } : {},
    },
    register(c) {
      // Stands guard: a behaviour that decides, so the built-in idle never wanders.
      c.modules.api<MobsApi>('mobs')!.behaviours.register('probe.stand', () => true);
    },
    start(c) {
      api = c.modules.api<MobsApi>('mobs')!;
      worldApi = c.modules.api<WorldApi>('core-world')!;
      chars = c.modules.api<CharactersApi>('characters')!;
      fight = withCombat ? c.modules.api<CombatApi>('combat') : undefined;
    },
  });

const a = { author: 'test' };
const mob = (id: number, extra: Partial<MobDef> = {}) =>
  mobDefs.schema.parse({ id, hp: 100, speed: 100, touch_damage: 0, ...extra });

async function boot(modules: ModuleDefinition[], withCombat: boolean) {
  await resetDatabase();
  ts = testServer([accounts, characters, world, movement, ...modules, mobs, probe(withCombat)]);
  await ts.server.start();
  const c = ts.server.content;
  const grid = new MapGrid({ width: 20, height: 20, tileSize: 32 });
  await c.saveDraft(maps, maps.schema.parse({ id: 1, width: 20, height: 20 }), a);
  for (const row of chunkRows(1, grid)) await c.saveDraft(mapChunks, row, a);
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 100, y: 100 }),
    a,
  );
  await c.saveDraft(
    statDefs,
    statDefs.schema.parse({ key: 'max_hp', kind: 'base', default_value: 1000 }),
    a,
  );
  await c.saveDraft(resourceDefs, resourceDefs.schema.parse({ key: 'hp', max_stat: 'max_hp' }), a);
  if (withCombat) {
    await c.saveDraft(
      weaponTypes,
      weaponTypes.schema.parse({
        key: 'bare_hands',
        hands: 0,
        damage_max: '10',
        mastery_percent: 100,
        attack_ms: 500,
        range: 24,
      }),
      a,
    );
  }
  return c;
}

let now = 0;
function tick(n = 1) {
  for (let i = 0; i < n; i++) {
    now += 50;
    ts.server.runTick();
  }
}
function startClock() {
  now = Date.now() + 60_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
}

async function player(x: number, y: number) {
  const cookie = await signUp(ts, 'pat@example.com');
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: 'pat' }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  await chars.stats.load(character.id);
  return worldApi.spawn(worldApi.field(1).id, { x, y }, character.id);
}

afterEach(async () => {
  vi.restoreAllMocks();
  await ts.server.stop();
});

describe('mobs with optional modules off', () => {
  it('without skills, a monster with a skill pool uses basic attacks (publish warns)', async () => {
    const c = await boot([combat], true);
    await c.saveDraft(
      mobDefs,
      mob(1, {
        aggro: 'aggressive',
        skills: [
          {
            skill: 9,
            level: 1,
            weight: 100,
            cooldown_ms: 0,
            min_range: 0,
            max_range: 0,
            hp_below: 100,
            phase: 0,
          },
        ],
      }),
      a,
    );
    const result = await c.publish(a);
    expect(result.ok).toBe(true);
    expect(result.issues.map((i) => i.message)).toContain(
      'skills is not enabled: the monster uses basic attacks only',
    );
    await ts.server.settings.set('combat', { critRate: 0, knockback: 0, flinchMs: 0, blinkMs: 0 });
    const pat = await player(300, 300);
    startClock();
    api.spawn(worldApi.field(1).id, 1, { x: 270, y: 300 });
    for (let i = 0; i < 100 && fight!.health(pat)!.hp === 1000; i++) tick();
    expect(fight!.health(pat)!.hp).toBe(990);
  });

  it('without combat, monsters spawn and wander, nothing can hurt them, and the server runs on', async () => {
    const c = await boot([], false);
    await c.saveDraft(mobDefs, mob(1, { aggro: 'aggressive', wander_radius: 64 }), a);
    await c.saveDraft(
      spawners,
      spawners.schema.parse({
        id: 1,
        map: 1,
        mob: 1,
        x: 200,
        y: 200,
        width: 100,
        height: 100,
        count: 3,
      }),
      a,
    );
    const result = await c.publish(a);
    expect(result.ok).toBe(true);
    expect(result.issues.map((i) => i.message)).toContain(
      'combat is not enabled: the monster cannot fight',
    );
    expect(ts.logs.some((l) => l.msg.startsWith('combat is not enabled'))).toBe(true);
    await player(260, 260);
    startClock();
    tick(400);
    const list = api.mobsIn(worldApi.field(1).id);
    expect(list).toHaveLength(3);
    for (const e of list) expect(api.mobOf(e)!.target).toBeNull();
    // They wandered (a monster moved from where it appeared).
    expect(
      list.some((e) => {
        const m = api.mobOf(e)!;
        const p = worldApi.position(e)!;
        return Math.hypot(p.x - m.home.x, p.y - m.home.y) > 1;
      }),
    ).toBe(true);
    expect(ts.logs.filter((l) => l.level === 'error')).toEqual([]);
  });

  it("a third party's behaviour can take a state over", async () => {
    const c = await boot([combat], true);
    await c.saveDraft(
      mobDefs,
      mob(1, { wander_radius: 64, behaviours: { idle: ['probe.stand'] } }),
      a,
    );
    expect((await c.publish(a)).ok).toBe(true);
    await player(500, 500);
    startClock();
    const guard = api.spawn(worldApi.field(1).id, 1, { x: 200, y: 200 })!;
    tick(400);
    expect(api.mobOf(guard)!.state).toBe('idle');
    expect(worldApi.position(guard)).toMatchObject({ x: 200, y: 200 });
  });
});
