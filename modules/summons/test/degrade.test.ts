import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineModule, MapGrid, type EntityId } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  resourceDefs,
  startingKits,
  statDefs,
  type CharactersApi,
} from '@mmorpg/module-characters';
import combat, { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement, { type MovementApi } from '@mmorpg/module-movement';
import skills from '@mmorpg/module-skills';
import summons, { summonDefs, type SummonsApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

/**
 * summons with its optional dependencies off (design 2.9.5): without status-effects (and
 * without mobs, which it never needs) summons still appear, fight, take no harm when
 * invulnerable, and end.
 */
let ts: TestServer;
let api: SummonsApi;
let fight: CombatApi;
let worldApi: WorldApi;
let chars: CharactersApi;
let mv: MovementApi;

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      summons: '^0.1.0',
      combat: '^0.1.0',
      'core-world': '^0.1.0',
      characters: '^0.1.0',
      movement: '^0.1.0',
    },
  },
  start(c) {
    api = c.modules.api<SummonsApi>('summons')!;
    fight = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    mv = c.modules.api<MovementApi>('movement')!;
  },
});

const a = { author: 'test' };
let now = 0;
const tick = (n = 1) => {
  for (let i = 0; i < n; i++) {
    now += 50;
    ts.server.runTick();
  }
};

afterEach(async () => {
  vi.restoreAllMocks();
  await ts.server.stop();
});

describe('summons with optional modules off', () => {
  it('without status-effects and mobs a turret fights, an invulnerable one takes nothing, and both end', async () => {
    await resetDatabase();
    ts = testServer([accounts, characters, world, movement, combat, skills, summons, probe]);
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
    await c.saveDraft(
      resourceDefs,
      resourceDefs.schema.parse({ key: 'hp', max_stat: 'max_hp' }),
      a,
    );
    await c.saveDraft(
      weaponTypes,
      weaponTypes.schema.parse({
        key: 'bare_hands',
        hands: 0,
        damage_max: '10',
        mastery_percent: 100,
        attack_ms: 500,
        range: 32,
      }),
      a,
    );
    await c.saveDraft(summonDefs, summonDefs.schema.parse({ id: 1, lifespan_ms: 5000 }), a);
    await c.saveDraft(
      summonDefs,
      summonDefs.schema.parse({ id: 2, invulnerable: true, lifespan_ms: 5000 }),
      a,
    );
    expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
    await ts.server.settings.set('combat', { critRate: 0, knockback: 0, flinchMs: 0, blinkMs: 0 });

    const cookie = await signUp(ts, 'pat@example.com');
    const res = await fetch(ts.server.url('/api/characters'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'pat' }),
    });
    const { character } = (await res.json()) as { character: { id: number } };
    await chars.stats.load(character.id);
    now = Date.now() + 60_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const space = worldApi.field(1).id;
    const owner = worldApi.spawn(space, { x: 200, y: 200 }, character.id);
    mv.makeMover(owner, { radius: 8 });
    mv.setFacing(owner, 3);
    // A training dummy: a monster with HP.
    const dummy: EntityId = worldApi.spawn(space, { x: 260, y: 200 });
    fight.add(dummy, { kind: 'monster', maxHp: 1000, radius: 12 });

    const turret = (api.summon(owner, 1) as { entities: EntityId[] }).entities[0]!;
    const shield = (api.summon(owner, 2) as { entities: EntityId[] }).entities[0]!;
    for (let i = 0; i < 40 && fight.health(dummy)!.hp === 1000; i++) tick();
    expect(fight.health(dummy)!.hp).toBeLessThan(1000);
    expect(fight.damage(shield, 500)).toBe(0);
    expect(fight.damage(turret, 50)).toBe(50);
    tick(100);
    expect(worldApi.spaceOf(turret)).toBeUndefined();
    expect(worldApi.spaceOf(shield)).toBeUndefined();
    expect(fight.health(shield)).toBeUndefined();
  });
});
