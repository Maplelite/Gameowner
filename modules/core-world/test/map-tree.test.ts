import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MapGrid, type ContentRow } from '@mmorpg/sdk';
import world, { chunkRows, mapChunks, maps } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

let ts: TestServer;

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([world]);
  await ts.server.start();
});

afterEach(async () => {
  await ts.server.stop();
});

const map = (id: number, extra: Partial<ContentRow<typeof maps>> = {}) =>
  maps.schema.parse({ id, width: 8, height: 8, ...extra });

async function publish(rows: ContentRow<typeof maps>[]) {
  const c = ts.server.content;
  const a = { author: 'test' };
  for (const r of rows) {
    await c.saveDraft(maps, r, a);
    for (const ch of chunkRows(r.id, new MapGrid({ width: 8, height: 8, tileSize: 32 }))) {
      await c.saveDraft(mapChunks, ch, a);
    }
  }
  return (await c.publish(a)).issues.map((i) => `${i.key}: ${i.message}`);
}

describe('the map tree', () => {
  it('puts a map at the top level, in order 0, when it names no parent', () => {
    expect(map(1)).toMatchObject({ parent: null, sort: 0 });
    expect(maps.schema.parse({ id: 2, width: 8, height: 8, parent: 1, sort: 3 })).toMatchObject({
      parent: 1,
      sort: 3,
    });
  });

  it('accepts maps inside maps', async () => {
    expect(await publish([map(1), map(2, { parent: 1 }), map(3, { parent: 2, sort: 1 })])).toEqual(
      [],
    );
  });

  it('refuses a parent that does not exist', async () => {
    const messages = await publish([map(1, { parent: 9 })]);
    expect(messages).toEqual(['1: the map is listed inside map 9, which does not exist']);
  });

  it('refuses a map that is inside itself', async () => {
    const own = await publish([map(1, { parent: 1 })]);
    expect(own.join()).toMatch(/1: the map is listed inside itself/);
  });

  it('refuses maps that are inside each other through others', async () => {
    const loop = await publish([
      map(1, { parent: 3 }),
      map(2, { parent: 1 }),
      map(3, { parent: 2 }),
    ]);
    expect(loop.length).toBe(3);
    expect(loop.every((m) => /listed inside itself/.test(m))).toBe(true);
  });
});
