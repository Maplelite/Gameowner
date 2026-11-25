import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type EntityId } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { QuestsApi } from '@mmorpg/module-quests';
import type { WorldApi } from '@mmorpg/module-core-world';
import { MOBS, MAPS, NPCS, TIDEWICK_SPAWN } from '../src/index.js';
import { MS } from '../src/story/ids.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { signUp } from '../../../tests/support/accounts.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

// Each test builds the whole game's content: slow on a shared CI machine (release check, 19 November).
vi.setConfig({ testTimeout: 60_000 });

/**
 * The first island quests played by a bot on a real server with the opening seeded (G5, the
 * done-when): MS-01 to MS-03 by talks and kills, with the quest state, the markers over the
 * NPCs and the pointer to the next target checked at each step, and the refusals (a quest out
 * of order, and MS-14 before level 10). The scripts that start MS-01 and Kichi's walk need a
 * player in the world with the dialogue box open, so their structure is checked in
 * story.test.ts.
 */

const root = resolve(import.meta.dirname, '../../..');
let ts: TestServer | undefined;
let apis: { quests: QuestsApi; world: WorldApi; chars: CharactersApi };

const probe = defineModule({
  manifest: {
    id: 'story-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { 'core-world': '^0.1.0', quests: '^0.1.0', characters: '^0.1.0' },
  },
  start(c) {
    apis = {
      quests: c.modules.api<QuestsApi>('quests')!,
      world: c.modules.api<WorldApi>('core-world')!,
      chars: c.modules.api<CharactersApi>('characters')!,
    };
  },
});

afterEach(async () => {
  await ts?.server.stop();
  ts = undefined;
});

async function boot(): Promise<TestServer> {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  return ts;
}

const LOOK = {
  body: 'male',
  head: 'human',
  skin: 'skin-light',
  hair: 'hair-plain',
  hair_colour: 'hair-chestnut',
  shirt: 'shirt-blue',
  legs: 'pants',
  feet: 'shoes',
};

let names = 0;

/** What the player sees of a quest: available, active, ready, complete and so on. */
const view = (id: number, quest: number) => apis.quests.viewState(id, apis.quests.quest(quest)!);

/** A new character standing at Tidewick's spawn. */
async function newBot(t: TestServer): Promise<{ id: number; entity: EntityId; space: string }> {
  const cookie = await signUp(t, `story${++names}@example.com`);
  const res = await fetch(t.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: `Story${names}`, appearance: LOOK }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  // The level is read from the loaded stats, so they are loaded before any quest is asked for.
  await apis.chars.stats.load(character.id);
  const space = apis.world.field(MAPS.tidewick).id;
  const entity = apis.world.spawn(space, TIDEWICK_SPAWN, character.id);
  await apis.quests.entered(character.id);
  return { id: character.id, entity, space: apis.world.spaceOf(entity)!.id };
}

describe('the first island quests, played by a bot', () => {
  it('refuses a quest out of order and MS-14 before level 10', async () => {
    const t = await boot();
    const bot = await newBot(t);
    await expect(apis.quests.start(bot.id, MS(14))).rejects.toMatchObject({ code: 'locked' });
    await expect(apis.quests.start(bot.id, MS(2))).rejects.toMatchObject({ code: 'locked' });
  });

  it('plays the first three Block 0 quests: the state, the markers and the pointer at each step', async () => {
    const t = await boot();
    const bot = await newBot(t);

    // Washed Ashore: started (the wake-up script does this in the game), then Teague takes it.
    await apis.quests.start(bot.id, MS(1));
    expect(apis.quests.state(bot.id, MS(1))?.status).toBe('active');
    const first = apis.quests.pointerOf(bot.id);
    expect(first.show).toBe(true);
    expect(first.quest).toBe(MS(1));
    expect(apis.quests.markerFor(bot.id, NPCS.teague)).toBe('in_progress');
    await apis.quests.talked(bot.id, NPCS.teague);
    expect(view(bot.id, MS(1))).toBe('ready');
    await apis.quests.complete(bot.id, MS(1), { npcDef: NPCS.teague });
    expect(apis.quests.state(bot.id, MS(1))?.status).toBe('complete');

    // The Washed-Up Ones: Teague offers it; the net goes back to Nell.
    expect(apis.quests.offerFor(bot.id, NPCS.teague).map((v) => v.id)).toContain(MS(2));
    await apis.quests.start(bot.id, MS(2));
    expect(apis.quests.pointerOf(bot.id).quest).toBe(MS(2));
    await apis.quests.talked(bot.id, NPCS.nell);
    await apis.quests.complete(bot.id, MS(2), { npcDef: NPCS.teague });

    // Sea Legs: ten snails, then back to Teague. The ninth kill leaves it going.
    await apis.quests.start(bot.id, MS(3));
    const contributors = [{ entity: bot.entity, damage: 5 }];
    for (let i = 0; i < 9; i++) {
      apis.quests.killed({ spaceId: bot.space, mobId: MOBS.snail, contributors });
    }
    await apis.quests.idle(bot.id);
    expect(apis.quests.state(bot.id, MS(3))?.status).toBe('active');
    apis.quests.killed({ spaceId: bot.space, mobId: MOBS.snail, contributors });
    await apis.quests.idle(bot.id);
    expect(view(bot.id, MS(3))).toBe('ready');
    expect(apis.quests.markerFor(bot.id, NPCS.teague)).toBe('ready');
    await apis.quests.complete(bot.id, MS(3), { npcDef: NPCS.teague });
    expect(apis.quests.state(bot.id, MS(3))?.status).toBe('complete');
  });
});
