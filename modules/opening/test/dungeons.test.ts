import { afterEach, describe, expect, it } from 'vitest';
import type { ModuleContext } from '@mmorpg/sdk';
import { portals } from '@mmorpg/module-core-world';
import type { CombatApi } from '@mmorpg/module-combat';
import type { DungeonsApi } from '@mmorpg/module-dungeons';
import type { MobsApi } from '@mmorpg/module-mobs';
import { readWorld } from '../src/world/build.js';
import { apis, boot, join, mapOf, stopAll } from './bot.js';
import { until } from '../../../tests/support/wait.js';

/**
 * The world's dungeons and raids (the world doc's D and R maps, 19 November) are copies for each
 * party: the portal in makes the party's own copy, its boss is in it, and the run clears when
 * the boss dies.
 */

afterEach(stopAll);

describe('a world dungeon', () => {
  it(
    'opens a copy of its own for the player, with its boss, and clears when the boss dies',
    { timeout: 180_000 },
    async () => {
      const t = await boot();
      const ctx = (
        t.server as unknown as { loaded: Map<string, { ctx: ModuleContext }> }
      ).loaded.get('opening')!.ctx;
      const dungeons = ctx.modules.api<DungeonsApi>('dungeons')!;
      const mobs = ctx.modules.api<MobsApi>('mobs')!;
      const combat = ctx.modules.api<CombatApi>('combat')!;
      const world = readWorld();
      const glacier = world.maps.find((m) => m.name === 'Whitecrown: Hollow Glacier')!;
      const boss = glacier.monsters.find((m) => m.rank === 'boss')!;
      const bot = await join(t, { level: 60 });
      // The portal into the dungeon, from the map before it.
      const door = [...t.server.content.snapshot().all(portals).values()].find(
        (p) => p.target_map === glacier.id,
      )!;
      const outer = apis.world.field(door.map);
      apis.world.moveTo(bot.entity, outer.id, { x: door.x, y: door.y });
      const result = await apis.world.usePortalRouted(bot.entity, door.id);
      expect(result).toMatchObject({ ok: true, mapId: glacier.id });
      expect(mapOf(bot)).toBe(glacier.id);
      const space = apis.world.spaceOf(bot.entity)!.id;
      // Its own copy, not the shared map.
      expect(space).not.toBe(apis.world.field(glacier.id).id);
      const run = dungeons.runOf(space)!;
      expect(run).toBeDefined();
      await until(
        () => mobs.mobsIn(space).some((e) => mobs.mobOf(e)?.mob === boss.id),
        20_000,
        'the boss in the copy',
      );
      const giant = mobs.mobsIn(space).find((e) => mobs.mobOf(e)?.mob === boss.id)!;
      combat.damage(giant, 1e9, { source: bot.entity });
      await until(() => run.state === 'cleared', 10_000, 'the clear');
    },
  );
});
