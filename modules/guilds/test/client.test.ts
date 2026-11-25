import { afterEach, describe, expect, it } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import type { TestServer } from '../../../tests/support/server.js';
import { GuildClient } from '../src/client.js';
import { join, reach as r, settle, start, ticksUntil, type Player } from './support.js';

/** The browser half (b77b): GuildClient on a real server's connection. */

let ts: TestServer;
const clients: GameClient[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

const NAME = 'Night Owls';

describe('GuildClient', () => {
  it('founds, invites, joins, reads rights, removes, leaves and disbands through the server', async () => {
    ts = await start();
    await ts.server.settings.set('guilds', { atCenter: false, minLevel: 1 });
    await settle(ts, 2);
    const ana: Player = await join(ts, 'ana@example.com', clients);
    const boris: Player = await join(ts, 'boris@example.com', clients);
    await r.chars.gold.change(ana.characterId, 50_000, 'test');
    let clock = 1_000;
    const a = new GuildClient(ana.client);
    const b = new GuildClient(boris.client, () => clock);
    const notices: string[] = [];
    a.onNotice((n) => notices.push(`${n.refused}:${n.messageKey}`));

    a.create('ab');
    await ticksUntil(ts, () => notices.length > 0, 'refusal');
    expect(notices[0]).toBe('true:guilds.error.name_invalid');

    a.create(NAME);
    await ticksUntil(ts, () => a.state.id > 0, 'founded');
    expect(a.state).toMatchObject({ name: NAME, rank: 1, on: true });
    expect(a.rankOf(ana.characterId)).toBe(1);

    a.invite('Boris');
    await ticksUntil(ts, () => b.invites.length > 0, 'invite');
    expect(b.invites[0]).toMatchObject({ from: 'Ana', guild: NAME });
    expect(b.live()).toHaveLength(1);
    b.accept(b.invites[0]!.id);
    await ticksUntil(
      ts,
      () => a.state.members.length === 2 && b.state.members.length === 2,
      'both see two',
    );
    expect(a.mayInvite(ana.characterId)).toBe(true);
    expect(b.mayInvite(boris.characterId)).toBe(false);
    expect(a.mayKick(ana.characterId, boris.characterId)).toBe(true);
    expect(b.mayKick(boris.characterId, ana.characterId)).toBe(false);
    await ts.server.settings.set('guilds', { atCenter: false, minLevel: 1, inviteRank: 5 });
    await ticksUntil(ts, () => b.state.inviteRank === 5, 'settings');
    expect(b.mayInvite(boris.characterId)).toBe(true);

    // Removed, re-invited; an invite past its seconds is gone on the client's clock.
    a.kick(boris.characterId);
    await ticksUntil(ts, () => b.state.id === 0 && a.state.members.length === 1, 'removed');
    a.invite('Boris');
    await ticksUntil(ts, () => b.invites.length > 0, 'second invite');
    clock += 61_000;
    expect(b.live()).toHaveLength(0);

    // The server still holds it (its own clock): accepting it joins.
    b.accept(r.guilds.latestInvite(boris.characterId)!);
    await ticksUntil(ts, () => b.state.id === a.state.id, 'joined again');
    b.leave();
    await ticksUntil(ts, () => b.state.id === 0 && a.state.members.length === 1, 'left');

    a.disband('night owls');
    await ticksUntil(ts, () => a.state.id === 0, 'disbanded');
    a.dispose();
    b.dispose();
  });
});
