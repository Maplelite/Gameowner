import { afterEach, describe, expect, it } from 'vitest';
import { defineModule } from '@mmorpg/sdk';
import type { CombatApi } from '@mmorpg/module-combat';
import mobs, { mobDefs, type MobsApi } from '@mmorpg/module-mobs';
import {
  content,
  expOf,
  MODULES,
  player,
  POTION,
  probe,
  RING,
  start,
  SWORD,
  type Reach,
} from '../../modules/loot/test/support.js';
import type { TestServer } from '../support/server.js';

/**
 * B5.7 with mobs (Review D1): mobs names its loot table and calls loot as its monster dies,
 * so a kill gives EXP by damage and drops around the body; mobs checks the table's name at
 * publish.
 */
let ts: TestServer;
let r: Reach;
let mobsApi: MobsApi;

const mobsProbe = defineModule({
  manifest: {
    id: 'mobs-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { mobs: '^0.1.0', combat: '^0.1.0' },
  },
  start(c) {
    mobsApi = c.modules.api<MobsApi>('mobs')!;
  },
});

afterEach(async () => {
  await ts.server.stop();
});

const slime = (extra: Record<string, unknown> = {}) =>
  mobDefs.schema.parse({
    id: 1,
    hp: 100,
    level: 2,
    exp: 100,
    loot_table: 'slime',
    pack: 'slime',
    wander_radius: 0,
    touch_damage: 0,
    ...extra,
  });

describe('a monster’s kill (mobs and loot)', () => {
  it('drops its table around the body, owned by the top damage dealer, and splits its EXP', async () => {
    ts = await start(
      [...MODULES, mobs, mobsProbe, probe((x) => (r = x))],
      [...content(), [mobDefs, slime()]],
    );
    await ts.server.settings.set('combat', { critRate: 0, knockback: 0, flinchMs: 0, blinkMs: 0 });
    const ana = await player(ts, r, 'ana@example.com', { x: 300, y: 300 });
    const boris = await player(ts, r, 'boris@example.com', { x: 320, y: 300 });
    const space = r.world.field(1).id;
    const mob = mobsApi.spawn(space, 1, { x: 310, y: 320 })!;
    const fight: CombatApi = r.combat;
    fight.damage(mob, 30, { source: ana.entity });
    fight.damage(mob, 70, { source: boris.entity });
    expect(fight.health(mob)?.dead).toBe(true);
    await expect.poll(() => r.loot.groundIn(space).length, { timeout: 5000 }).toBe(4);
    await r.loot.idle();
    const ground = r.loot.groundIn(space);
    // The slime's sword, potions and gold, and the slime family's ring, at the body.
    expect(ground.map((g) => g.stack?.item ?? 0).sort()).toEqual([0, SWORD, POTION, RING].sort());
    expect(ground.every((g) => g.owners.length === 1 && g.owners[0] === boris.id)).toBe(true);
    expect(Math.min(...ground.map((g) => g.x))).toBeLessThan(310);
    expect(ground.every((g) => g.y === 320)).toBe(true);
    await expect.poll(() => expOf(r, ana.id)).toBe(30);
    expect(await expOf(r, boris.id)).toBe(70);
  });

  it('checks the table a monster names at publish', async () => {
    ts = await start([...MODULES, mobs, mobsProbe, probe((x) => (r = x))]);
    await ts.server.content.saveDraft(mobDefs, slime({ loot_table: 'nowhere' }), {
      author: 'test',
    });
    const result = await ts.server.content.publish({ author: 'test' });
    expect(result.issues.map((i) => `${i.key}: ${i.message}`)).toContain(
      '1: loot_table: nowhere is not a loot table',
    );
  });
});
