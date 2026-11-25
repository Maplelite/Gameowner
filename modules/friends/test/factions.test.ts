import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import type { TestServer } from '../../../tests/support/server.js';
import { join, reach, refusal, settle, start, ticksUntil, type Player } from './support.js';

/**
 * The owner's faction-separation rule: chat and whispers are shared across the two sides, so
 * friends on different sides can still be friends, see each other's state and talk; parties
 * and mail stay within a side (factions' own checks refuse them).
 */

let ts: TestServer;
let clients: GameClient[];

beforeEach(async () => {
  clients = [];
  ts = await start({ sides: true });
  await ts.server.settings.set('factions', { minLevel: 1 });
  await ts.server.settings.set('mail', { postage: 0 });
});

afterEach(async () => {
  for (const c of clients) c.close();
  await ts.server.stop();
});

const heardLine = (p: Player, text: string) => p.heard.lines.some((l) => l.includes(text));

describe('friends on different sides', () => {
  it('become friends, see each other online with the map, and whisper; a party and mail are refused', async () => {
    const ana = await join(ts, 'ana@example.com', clients);
    const bo = await join(ts, 'bob@example.com', clients);
    expect((await reach.factions!.choose(ana.characterId, 1)).factionId).toBe(1);
    expect((await reach.factions!.choose(bo.characterId, 2)).factionId).toBe(2);
    expect(reach.factions!.sideOf(ana.characterId)).not.toBe(
      reach.factions!.sideOf(bo.characterId),
    );

    // A request and an accept across the sides work.
    ana.friends.request(bo.name);
    await ticksUntil(ts, () => bo.friends.state.asked.length === 1, 'the request');
    bo.friends.accept(ana.characterId);
    await ticksUntil(
      ts,
      () => ana.friends.state.friends.length === 1 && bo.friends.state.friends.length === 1,
      'friends',
    );

    // Presence shows online state and map across the sides.
    expect(ana.friends.state.friends[0]).toMatchObject({ online: true });
    expect(ana.friends.state.friends[0]!.mapId).toBeGreaterThan(0);
    expect(reach.friends.presence(ana.characterId, bo.characterId)).toMatchObject({
      online: true,
    });

    // A whisper arrives both ways.
    ana.say('whisper', 'across the border', bo.name);
    await ticksUntil(ts, () => heardLine(bo, 'across the border'), 'Bo hears Ana');
    bo.say('whisper', 'and back', ana.name);
    await ticksUntil(ts, () => heardLine(ana, 'and back'), 'Ana hears Bo');

    // Parties and mail stay within a side: factions' own checks refuse them, not the block.
    const invite = await reach.parties.invite(ana.characterId, bo.name).then(
      () => 'no refusal',
      (err: { key?: string }) => err.key,
    );
    expect(invite).toBe('parties.error.wrong_faction');
    const letter = { subject: 's', body: 'b', gold: 0, attachments: [] };
    expect(
      await refusal(reach.mail.sendPlayer(ana.characterId, 'r1', { ...letter, to: bo.name })),
    ).toBe('factions.error.other_side');
    await settle(ts, 2);
  });
});
