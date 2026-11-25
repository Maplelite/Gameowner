import { afterEach, describe, expect, it } from 'vitest';
import type { TestServer } from '../../../tests/support/server.js';
import { npcDefs } from '@mmorpg/module-npcs';
import {
  craftingProfessions,
  craftingRecipes,
  disassemblyTables,
  gatheringNodes,
  nodePlacements,
} from '../src/index.js';
import { ALCHEMY, BAR, content, MINING, ORE, SMITH, start } from './support.js';

let ts: TestServer | undefined;

afterEach(async () => {
  await ts?.server.stop();
  ts = undefined;
});

/** The error text a publish of the test game plus these rows ends with. */
async function problem(extra: [unknown, Record<string, unknown>][]): Promise<string> {
  try {
    ts = await start([...content(), ...extra.map(([d, r]) => [d, r] as never)]);
    return 'published';
  } catch (err) {
    return String(err);
  }
}

describe('the publish checks (B6.10)', () => {
  it('accepts the test game', async () => {
    ts = await start();
    const result = await ts.server.content.publish({ author: 'test' });
    expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('warns about a craft-and-break-down loop', async () => {
    ts = await start();
    const result = await ts.server.content.publish({ author: 'test' });
    // The test game's ring (2 bars) breaks into bars and a gem: more than it cost.
    const loop = result.issues.filter(
      (i) => i.severity === 'warning' && i.message.includes('items from nothing'),
    );
    expect(loop.map((i) => i.key)).toEqual(['6']);
  });

  it('refuses a recipe with a missing item, profession or grade', async () => {
    const recipe = { id: 50, profession: SMITH, product: BAR, ingredients: [{ item: ORE }] };
    expect(
      await problem([[craftingRecipes, { ...recipe, ingredients: [{ item: 999 }] }]]),
    ).toContain('ingredient 999 does not exist');
    expect(await problem([[craftingRecipes, { ...recipe, product: 999 }]])).toContain(
      'product 999 does not exist',
    );
    expect(await problem([[craftingRecipes, { ...recipe, profession: 99 }]])).toContain(
      'profession 99 does not exist',
    );
    expect(await problem([[craftingRecipes, { ...recipe, grade: 'nope' }]])).toContain(
      'grade nope does not exist',
    );
  });

  it('refuses a recipe on a gathering profession, a node on a crafting one, and levels past the top', async () => {
    const recipe = { id: 50, profession: SMITH, product: BAR, ingredients: [{ item: ORE }] };
    expect(await problem([[craftingRecipes, { ...recipe, profession: MINING }]])).toContain(
      'is not a crafting one',
    );
    expect(await problem([[gatheringNodes, { id: 50, profession: ALCHEMY, item: ORE }]])).toContain(
      'is not a gathering one',
    );
    expect(await problem([[craftingRecipes, { ...recipe, level: 6 }]])).toContain('top level 5');
    expect(
      await problem([[gatheringNodes, { id: 50, profession: MINING, item: ORE, level: 6 }]]),
    ).toContain('top level 5');
  });

  it('refuses an ingredient listed twice, an ingredient that is the product, and a node range', async () => {
    const recipe = { id: 50, profession: SMITH, product: BAR };
    expect(
      await problem([
        [craftingRecipes, { ...recipe, ingredients: [{ item: ORE }, { item: ORE }] }],
      ]),
    ).toContain('listed twice');
    expect(
      await problem([[craftingRecipes, { ...recipe, ingredients: [{ item: BAR }] }]]),
    ).toContain('the product itself');
    expect(
      await problem([
        [gatheringNodes, { id: 50, profession: MINING, item: ORE, min_amount: 5, max_amount: 2 }],
      ]),
    ).toContain('max_amount is below min_amount');
  });

  it('refuses a placement of a missing node or map, and unknown conditions', async () => {
    expect(await problem([[nodePlacements, { id: 50, node: 99, map: 1 }]])).toContain(
      'node 99 does not exist',
    );
    expect(await problem([[nodePlacements, { id: 50, node: 1, map: 1, x: 5000 }]])).toContain(
      'outside the map',
    );
    expect(await problem([[nodePlacements, { id: 50, node: 1, map: 77 }]])).toContain(
      'map 77 does not exist',
    );
    expect(
      await problem([
        [
          craftingRecipes,
          {
            id: 50,
            profession: SMITH,
            product: BAR,
            ingredients: [{ item: ORE }],
            conditions: { condition: 'nobody.knows' },
          },
        ],
      ]),
    ).toContain('conditions');
  });

  it('refuses a disassembly table with a missing item or an upside-down level range', async () => {
    expect(await problem([[disassemblyTables, { id: 50, results: [{ item: 999 }] }]])).toContain(
      'result 999 does not exist',
    );
    expect(
      await problem([
        [disassemblyTables, { id: 50, min_level: 9, max_level: 3, results: [{ item: ORE }] }],
      ]),
    ).toContain('max_level is below min_level');
  });

  it('refuses a crafter NPC that names no profession, or a gathering one', async () => {
    const npc = (profession: string) => [
      npcDefs,
      { id: 9, name: 'x', roles: [{ role: 'crafting', params: { profession } }] },
    ];
    expect(await problem([npc('99') as never])).toContain('profession 99 does not exist');
    expect(await problem([npc(String(MINING)) as never])).toContain('is not a crafting one');
    expect(craftingProfessions.id).toBe('crafting.profession');
  });
});
