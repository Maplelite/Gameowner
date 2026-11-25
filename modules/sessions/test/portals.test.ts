import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { defineModule, MapGrid, z } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { startingKits } from '@mmorpg/module-characters';
import world, {
  chunkRows,
  mapChunks,
  maps,
  portalRefused,
  portals,
  usePortal,
} from '@mmorpg/module-core-world';
import movement, { moveSnapshot } from '@mmorpg/module-movement';
import sessions, { enteredWorld, enterWorld, mapEntered } from '../src/index.js';
import { resetDatabase, withClient } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

let ts: TestServer;

/** Stands in for quests: a condition nobody meets, for a locked door. */
const locks = defineModule({
  manifest: { id: 'locks', version: '1.0.0', layer: 'gameplay' },
  register(ctx) {
    ctx.conditions.register({ name: 'locks.never', params: z.object({}), check: () => false });
  },
});

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([accounts, characters, world, movement, sessions, locks]);
  await ts.server.start();
  const a = { author: 'test' };
  const c = ts.server.content;
  for (const id of [1, 2]) {
    await c.saveDraft(maps, maps.schema.parse({ id, width: 20, height: 20 }), a);
    for (const row of chunkRows(id, new MapGrid({ width: 20, height: 20, tileSize: 32 }))) {
      await c.saveDraft(mapChunks, row, a);
    }
  }
  // A gate on map 1 by the spawn, a way back on map 2, and a locked door to map 2.
  const portal = (o: Record<string, unknown>) => portals.schema.parse(o);
  await c.saveDraft(
    portals,
    portal({ id: 1, map: 1, x: 110, y: 100, target_map: 2, target_x: 300, target_y: 200 }),
    a,
  );
  await c.saveDraft(
    portals,
    portal({ id: 2, map: 2, x: 300, y: 220, target_map: 1, target_x: 400, target_y: 400 }),
    a,
  );
  await c.saveDraft(
    portals,
    portal({
      id: 3,
      map: 1,
      x: 100,
      y: 120,
      target_map: 2,
      target_x: 50,
      target_y: 50,
      requirement: { condition: 'locks.never', params: {} },
    }),
    a,
  );
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 100, y: 100 }),
    a,
  );
  expect((await c.publish(a)).issues).toEqual([]);
});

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

describe('portals in play (B3.14)', () => {
  it('takes a player to the target map and back; refuses one too far away', async () => {
    const cookie = await signUp(ts, 'pat@example.com');
    const post = (path: string, body: unknown) =>
      fetch(ts.server.url(path), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify(body),
      }).then((r) => r.json() as Promise<Record<string, never>>);
    const { character } = (await post('/api/characters', { name: 'Pat' })) as unknown as {
      character: { id: number };
    };
    const { ticket } = (await post('/api/accounts/ticket', {})) as unknown as { ticket: string };

    const client = new GameClient();
    let entered: { entity: number; mapId: number; mapHash: string } | undefined;
    const maps: { mapId: number; x: number; y: number; mapHash: string }[] = [];
    const refused: string[] = [];
    let teleports = -1;
    client.on(enteredWorld, (m) => (entered = m));
    client.on(mapEntered, (m) => void maps.push(m));
    client.on(portalRefused, (m) => void refused.push(m.messageKey));
    client.on(moveSnapshot, (s) => (teleports = s.teleports));
    client.register(enterWorld, usePortal);
    await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
    client.send(enterWorld, { characterId: character.id });
    client.flush();
    await tick(() => entered !== undefined && teleports >= 0, 'entered');
    expect(entered!.mapId).toBe(1);
    const before = teleports;

    // The locked door is in reach but its requirement is not met.
    client.send(usePortal, { portal: 3 });
    client.flush();
    await tick(() => refused.length === 1, 'locked');
    expect(refused).toEqual(['core-world.portal.requirement_unmet']);

    // Through the gate: the client hears the new map and drops its prediction.
    client.send(usePortal, { portal: 1 });
    client.flush();
    await tick(() => maps.length === 1 && teleports !== before, 'arrived on map 2');
    // With the hash of what draws the map, as its route serves it (B3.10b).
    const hashOf = async (id: number) =>
      (
        (await (await fetch(ts.server.url(`/api/core-world/maps/${id}`))).json()) as {
          hash: string;
        }
      ).hash;
    expect(maps[0]).toEqual({ mapId: 2, x: 300, y: 200, mapHash: await hashOf(2) });
    expect(entered!.mapHash).toBe(await hashOf(1));

    // The way back is 20 pixels away, inside its radius of 24.
    client.send(usePortal, { portal: 2 });
    client.flush();
    await tick(() => maps.length === 2, 'back on map 1');
    expect(maps[1]).toEqual({ mapId: 1, x: 400, y: 400, mapHash: entered!.mapHash });

    // Map 1's gate is far from (400, 400) now.
    client.send(usePortal, { portal: 1 });
    client.send(usePortal, { portal: 2 });
    client.flush();
    await tick(() => refused.length === 3, 'refused');
    expect(refused.slice(1)).toEqual(['core-world.portal.too_far', 'core-world.portal.not_here']);
    expect(maps).toHaveLength(2);

    // Leaving saves where the character is.
    client.close();
    await expect
      .poll(
        async () =>
          (
            await withClient((db) =>
              db.query<{ map_id: number; x: number }>(
                'SELECT map_id, x FROM characters WHERE id = $1',
                [character.id],
              ),
            )
          ).rows[0],
        { timeout: 5000 },
      )
      .toEqual({ map_id: 1, x: 400 });
  });
});
