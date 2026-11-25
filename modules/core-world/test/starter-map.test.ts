import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineModule, floorAt, levelOf, STARTER_MAP, STARTER_LEVEL_SPAWN } from '@mmorpg/sdk';
import world, { maps, type WorldApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

let ts: TestServer;
let api: WorldApi;

const probe = defineModule({
  manifest: {
    id: 'starter-map-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { 'core-world': '^0.1.0' },
  },
  start(ctx) {
    api = ctx.modules.api<WorldApi>('core-world')!;
  },
});

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([world, probe]);
  await ts.server.start();
});

afterEach(async () => {
  await ts.server.stop();
});

describe('the starter map', () => {
  it('is seeded as a real map: map 1 carries its own lane and spawn', async () => {
    await ts.server.seed();
    const result = await ts.server.content.publish({ author: 'test' });
    expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
    const row = (await ts.server.content.drafts(maps)).find(
      (m) => m.row.id === STARTER_MAP.id,
    )!.row;
    expect(row).toBeDefined();
    expect(row.level.footholds).toEqual(STARTER_MAP.level.footholds);
    expect(row.level.ropes).toEqual(STARTER_MAP.level.ropes);
    expect(row.width).toBe(STARTER_MAP.width);
    expect(row.height).toBe(STARTER_MAP.height);
    expect(row.tile_size).toBe(STARTER_MAP.tileSize);
    expect(row.spawn_x).toBe(STARTER_MAP.spawn.x);
    // And it has a sky to stand in front of: the default bands, furthest first.
    expect(row.background.length).toBeGreaterThan(1);
    expect(row.background[0]!.parallax).toBeLessThan(1);
    // And the space the game runs on is built from that lane, not from a stand-in.
    const space = api.refresh(STARTER_MAP.id);
    expect(api.level(space.id)?.footholds.length).toBe(STARTER_MAP.level.footholds.length);
  });

  it('is walkable as stored: its lane holds the spawn up and the ground under it', async () => {
    await ts.server.seed();
    await ts.server.content.publish({ author: 'test' });
    const row = (await ts.server.content.drafts(maps)).find(
      (m) => m.row.id === STARTER_MAP.id,
    )!.row;
    const level = levelOf(row.level, row.width * row.tile_size, row.height * row.tile_size)!;
    expect(level).not.toBeNull();
    expect(floorAt(level, STARTER_LEVEL_SPAWN.x)).toBe(STARTER_LEVEL_SPAWN.z);
    // The whole ground run is solid, so a body walking west never leaves the map's floor.
    for (let x = 0; x <= 700; x += 50) expect(floorAt(level, x)).toBe(STARTER_LEVEL_SPAWN.z);
  });
});
