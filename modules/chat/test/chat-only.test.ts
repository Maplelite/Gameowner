import { afterEach, describe, expect, it } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import accounts from '@mmorpg/module-accounts';
import audio from '@mmorpg/module-audio';
import characters from '@mmorpg/module-characters';
import classes from '@mmorpg/module-classes';
import world from '@mmorpg/module-core-world';
import movement from '@mmorpg/module-movement';
import p2d from '@mmorpg/module-p2d';
import paperdoll from '@mmorpg/module-paperdoll';
import sessions from '@mmorpg/module-sessions';
import chat from '../src/index.js';
import type { TestServer } from '../../../tests/support/server.js';
import { until } from '../../../tests/support/wait.js';
import { join, start } from './support.js';

let ts: TestServer;
const clients: GameClient[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

/**
 * The done-when's chat-only game (design 2.9.5 and 2.14.6: "a game with chat only boots,
 * and map and whisper chat work"): the foundation modules and chat, nothing else, no
 * parties, guilds, friends or combat.
 */
describe('a chat-only game (B7.3)', () => {
  it('boots with the foundation modules and chat, and two players talk on the map and in whispers', async () => {
    const modules = [
      accounts,
      characters,
      classes,
      paperdoll,
      p2d,
      audio,
      world,
      movement,
      sessions,
      chat,
    ];
    ts = await start(modules);
    const health = (await (await fetch(ts.server.url('/healthz'))).json()) as {
      modules: string[];
    };
    expect(health.modules.sort()).toEqual(modules.map((m) => m.manifest.id).sort());
    const ana = await join(ts, 'ana@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    // No group kinds without parties or guilds: map, world, whisper and system.
    expect(ana.heard.channels.at(-1)!.map((c) => c.id)).toEqual([
      'map',
      'world',
      'whisper',
      'system',
    ]);
    const heard = (who: typeof ana, text: string) =>
      until(
        () => {
          ts.server.runTick();
          return who.heard.lines.some((l) => l.text === text);
        },
        3000,
        `${who.name} hearing ${text}`,
      );
    ana.say('map', 'Is this a chat room?');
    await heard(bob, 'Is this a chat room?');
    expect(bob.heard.lines.at(-1)).toMatchObject({ channel: 'map', name: 'Ana' });
    bob.say('map', '/w Ana it is');
    await heard(ana, 'it is');
    expect(ana.heard.lines.at(-1)).toMatchObject({ channel: 'whisper', name: 'Bob', to: 'Ana' });
    ana.say('map', '/r nice');
    await heard(bob, 'nice');
    // A party channel needs parties: refused, not broken.
    ana.say('party', 'anyone?');
    await until(
      () => {
        ts.server.runTick();
        return ana.heard.refused.some((r) => r.messageKey === 'chat.error.no_channel');
      },
      3000,
      'the party refusal',
    );
  });
});
