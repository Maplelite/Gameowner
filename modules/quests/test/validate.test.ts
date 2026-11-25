import { afterEach, describe, expect, it } from 'vitest';
import type { TestServer } from '../../../tests/support/server.js';
import { npcDefs } from '@mmorpg/module-npcs';
import { questDefs } from '../src/index.js';
import { content, start } from './support.js';

let ts: TestServer | undefined;

afterEach(async () => {
  await ts?.server.stop();
  ts = undefined;
});

const quest = (row: Record<string, unknown>): [typeof questDefs, Record<string, unknown>] => [
  questDefs,
  { name: 'x', ...row },
];

/** The text the test game's publish fails with. */
async function failure(
  extra: [typeof questDefs | typeof npcDefs, Record<string, unknown>][],
): Promise<string> {
  try {
    ts = await start([...content(), ...extra] as never);
  } catch (err) {
    return String((err as Error).message);
  }
  return 'published';
}

describe('publish checks (B7.1)', () => {
  it('finds a missing NPC, monster and item, a talk step without an NPC and a bad reward effect', async () => {
    const said = await failure([
      quest({
        id: 900,
        giver: 404,
        steps: [
          {
            objectives: [
              { kind: 'kill', mob: 405 },
              { kind: 'collect', item: 406 },
              { kind: 'talk' },
            ],
          },
        ],
        rewards: { items: [{ item: 407 }], effects: [{ type: 'no.such.effect' }] },
      }),
    ]);
    expect(said).toContain('NPC 404 does not exist');
    expect(said).toContain('mob 405 does not exist');
    expect(said).toContain('item 406 does not exist');
    expect(said).toContain('item 407 does not exist');
    expect(said).toContain('a talk objective needs an npc');
    expect(said).toContain('no.such.effect');
  });

  it('refuses a quest that a non-talking NPC (an animal) gives, takes or is talked to for', async () => {
    const said = await failure([
      [npcDefs, { id: 910, name: 'x', talk: false, roles: [{ role: 'quests', params: {} }] }],
      quest({
        id: 911,
        giver: 910,
        turn_in: 910,
        steps: [{ objectives: [{ kind: 'talk', npc: 910 }] }],
      }),
    ]);
    expect(said).toContain('giver: NPC 910 does not talk');
    expect(said).toContain('turn_in: NPC 910 does not talk');
    expect(said).toContain('step 1, objective 1: NPC 910 does not talk');
  });

  it('finds a loop of earlier quests, a quest that needs itself and backwards levels', async () => {
    const said = await failure([
      quest({ id: 901, prerequisites: { quests: [902] } }),
      quest({ id: 902, prerequisites: { quests: [901] } }),
      quest({ id: 903, prerequisites: { quests: [903], min_level: 9, max_level: 3 } }),
      quest({ id: 904, prerequisites: { quests: [905] } }),
    ]);
    expect(said).toContain('prerequisites loop');
    expect(said).toContain('a quest cannot need itself');
    expect(said).toContain('the levels are backwards');
    expect(said).toContain('quest 905 does not exist');
  });

  it('finds an unknown condition and a region step with no region', async () => {
    const said = await failure([
      quest({
        id: 910,
        prerequisites: { when: { condition: 'no.such.condition' } },
        steps: [{ objectives: [{ kind: 'region' }, { kind: 'use' }] }],
      }),
    ]);
    expect(said).toContain('no.such.condition');
    expect(said).toContain('a region objective needs a region id');
    expect(said).toContain('a use objective needs an item');
  });

  it('publishes the test game', async () => {
    expect(await failure([])).toBe('published');
  });
});
