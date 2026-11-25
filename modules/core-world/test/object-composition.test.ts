import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import world, { objectSets } from '../src/index.js';
import { resetDatabase, withClient } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

let ts: TestServer;
const a = { author: 'test' };
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([world]);
  await ts.server.start();
});

afterEach(async () => {
  await ts.server.stop();
});

const made = (composition: unknown, width = 64, height = 64) =>
  objectSets.schema.parse({
    key: 'made-bush',
    name: 'Bush',
    image: HASH_A,
    width,
    height,
    composition,
    objects: [
      {
        id: 'made-bush',
        sprite: { x: 0, y: 0, w: width, h: height },
        foot: { x: width / 2, y: height },
      },
    ],
  });

const composition = {
  cols: 2,
  rows: 2,
  cells: [
    { x: 0, y: 0, source: HASH_A, bx: 1, by: 2 },
    { x: 1, y: 1, source: HASH_B, bx: 0, by: 0 },
  ],
};

describe('object sets made in the object creator', () => {
  it('saves a composition and gives it back', async () => {
    await ts.server.content.saveDraft(objectSets, made(composition), a);
    const [row] = await ts.server.content.drafts(objectSets);
    expect(row!.row.composition).toEqual(composition);
  });

  it('loads a row stored before compositions with none', async () => {
    const v1 = objectSets.migrations![1]!({
      key: 'old',
      image: HASH_A,
      width: 64,
      height: 64,
      objects: [],
    });
    expect(objectSets.schema.parse(v1).composition).toBeNull();
    await ts.server.content.saveDraft(objectSets, made(null), a);
    await withClient((db) => db.query(`UPDATE core_world_object_sets SET schema_version = 1`));
    await ts.server.content.loadActive();
    const [row] = await ts.server.content.drafts(objectSets);
    expect(row!.row.composition).toBeNull();
  });

  it('checks the composition against the image', async () => {
    await ts.server.content.saveDraft(objectSets, made(composition, 96, 64), a);
    const issues = (await ts.server.content.validate()).map((i) => i.message);
    expect(issues.some((m) => m.includes('does not match the size'))).toBe(true);
  });

  it('refuses cells outside the object or listed twice', async () => {
    const bad = made({
      ...composition,
      cells: [
        { x: 2, y: 0, source: HASH_A, bx: 0, by: 0 },
        { x: 1, y: 1, source: HASH_A, bx: 0, by: 0 },
        { x: 1, y: 1, source: HASH_B, bx: 0, by: 0 },
      ],
    });
    await ts.server.content.saveDraft(objectSets, bad, a);
    const issues = (await ts.server.content.validate()).map((i) => i.message);
    expect(issues).toContain('composition cell 2,0 is outside the object');
    expect(issues).toContain('composition cell 1,1 is listed twice');
  });
});
