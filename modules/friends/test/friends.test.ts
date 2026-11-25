import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import friends, { FriendFailure } from '../src/index.js';
import type { TestServer } from '../../../tests/support/server.js';
import {
  FRIEND_BOOK,
  FRIEND_BOOK_TWICE,
  join,
  reach,
  refusal,
  settle,
  start,
  ticksUntil,
  type Player,
} from './support.js';

let ts: TestServer;
let clients: GameClient[];

beforeEach(async () => {
  clients = [];
  ts = await start();
});

afterEach(async () => {
  for (const c of clients) c.close();
  await ts.server.stop();
});

/** Three players in the world: Ana, Bo and Cy. */
async function trio() {
  const ana = await join(ts, 'ana@example.com', clients);
  const bo = await join(ts, 'bob@example.com', clients);
  const cy = await join(ts, 'cyd@example.com', clients);
  return { ana, bo, cy };
}

/** Waits for a player's window to show something. */
const shows = (p: Player, cond: (s: Player['friends']['state']) => boolean, what: string) =>
  ticksUntil(ts, () => cond(p.friends.state), what);

/** Ana asks Bo and Bo accepts; both windows show the friendship. */
async function befriend(a: Player, b: Player) {
  a.friends.request(b.name);
  await shows(b, (s) => s.asked.some((r) => r.id === a.characterId), 'the request');
  b.friends.accept(a.characterId);
  await shows(a, (s) => s.friends.some((f) => f.id === b.characterId), 'a friend');
  await shows(b, (s) => s.friends.some((f) => f.id === a.characterId), 'a friend');
}

const keys = (p: Player) => p.heard.notices.map((n) => n.messageKey);

describe('requests', () => {
  it('asks by name, and a friend only after the other side accepts; both lists show it', async () => {
    const { ana, bo } = await trio();
    ana.friends.request(bo.name.toLowerCase());
    await shows(bo, (s) => s.asked.length === 1, 'the request');
    // Nobody is a friend yet; each side sees the request in its own list.
    expect(ana.friends.state.friends).toEqual([]);
    expect(ana.friends.state.sent).toEqual([{ id: bo.characterId, name: bo.name }]);
    expect(bo.friends.state.asked).toEqual([{ id: ana.characterId, name: ana.name }]);
    expect(keys(bo)).toContain('friends.notice.asked');
    expect(reach.friends.areFriends(ana.characterId, bo.characterId)).toBe(false);

    bo.friends.accept(ana.characterId);
    await shows(ana, (s) => s.friends.length === 1, 'accepted');
    await shows(bo, (s) => s.friends.length === 1, 'accepted');
    expect(ana.friends.state.sent).toEqual([]);
    expect(bo.friends.state.asked).toEqual([]);
    expect(ana.friends.state.friends[0]).toMatchObject({ id: bo.characterId, online: true });
    expect(bo.friends.state.friends[0]).toMatchObject({ id: ana.characterId, online: true });
    expect(keys(ana)).toContain('friends.notice.joined');
    expect(reach.friends.areFriends(bo.characterId, ana.characterId)).toBe(true);
  });

  it('turns down a request: the asker hears, nothing is made, and it can ask again', async () => {
    const { ana, bo } = await trio();
    ana.friends.request(bo.name);
    await shows(bo, (s) => s.asked.length === 1, 'the request');
    bo.friends.refuse(ana.characterId);
    await shows(ana, (s) => s.sent.length === 0, 'the refusal');
    expect(keys(ana)).toContain('friends.notice.refused');
    expect(bo.friends.state.asked).toEqual([]);
    expect(reach.friends.areFriends(ana.characterId, bo.characterId)).toBe(false);
    // She must wait a little before she asks again (to stop a griefer); then she can.
    ana.friends.request(bo.name);
    await ticksUntil(ts, () => keys(ana).includes('friends.error.ask_later'), 'wait to ask again');
    expect(bo.friends.state.asked).toEqual([]);
    await ts.server.settings.set('friends', { reaskSeconds: 0 });
    ana.friends.request(bo.name);
    await shows(bo, (s) => s.asked.length === 1, 'asked again');
  });

  it('makes the asker wait after taking a request back, until the wait is over', async () => {
    const { ana, bo } = await trio();
    ana.friends.request(bo.name);
    await shows(bo, (s) => s.asked.length === 1, 'the request');
    ana.friends.cancel(bo.characterId);
    await shows(bo, (s) => s.asked.length === 0, 'cancelled');
    ana.friends.request(bo.name);
    await ticksUntil(ts, () => keys(ana).includes('friends.error.ask_later'), 'refused');
    expect(reach.friends.areFriends(ana.characterId, bo.characterId)).toBe(false);
    // The other way round is no one's wait: Bo can ask her, and she accepts at once.
    bo.friends.request(ana.name);
    await shows(ana, (s) => s.asked.length === 1, 'Bo asks her');
    ana.friends.accept(bo.characterId);
    await shows(ana, (s) => s.friends.length === 1, 'friends');
  });

  it('limits the requests one player has waiting for an answer', async () => {
    const { ana, bo, cy } = await trio();
    await ts.server.settings.set('friends', { maxSentRequests: 1 });
    ana.friends.request(bo.name);
    await shows(bo, (s) => s.asked.length === 1, 'the first');
    ana.friends.request(cy.name);
    await ticksUntil(ts, () => keys(ana).includes('friends.error.too_many_sent'), 'refused');
    expect(cy.friends.state.asked).toEqual([]);
    // Taking one back makes room again (the wait only holds the same player).
    ana.friends.cancel(bo.characterId);
    await shows(ana, (s) => s.sent.length === 0, 'cancelled');
    ana.friends.request(cy.name);
    await shows(cy, (s) => s.asked.length === 1, 'room again');
  });

  it('refuses or cancels what is not there, and the chat commands do the same', async () => {
    const { ana, bo } = await trio();
    expect(await refusal(reach.friends.refuse(ana.characterId, bo.characterId))).toBe(
      'friends.error.no_request',
    );
    expect(await refusal(reach.friends.cancel(ana.characterId, bo.characterId))).toBe(
      'friends.error.no_request',
    );
    ana.say('map', `/frefuse ${bo.name}`);
    await ticksUntil(ts, () => heardLine(ana, 'friends.error.no_request'), 'a refusal line');
    // /frefuse turns a real request down, and /unfriend removes a friend.
    bo.friends.request(ana.name);
    await shows(ana, (s) => s.asked.length === 1, 'the request');
    ana.say('map', `/frefuse ${bo.name}`);
    await shows(bo, (s) => s.sent.length === 0, 'turned down');
    expect(keys(bo)).toContain('friends.notice.refused');
    await ts.server.settings.set('friends', { reaskSeconds: 0 });
    await befriend(ana, bo);
    ana.say('map', `/unfriend ${bo.name}`);
    await shows(ana, (s) => s.friends.length === 0, 'removed');
    await shows(bo, (s) => s.friends.length === 0, 'removed');
  });

  it('tells a friend who was removed', async () => {
    const { ana, bo } = await trio();
    await befriend(ana, bo);
    ana.friends.remove(bo.characterId);
    await ticksUntil(ts, () => keys(bo).includes('friends.notice.removed'), 'Bo is told');
    expect(bo.heard.notices.find((n) => n.messageKey === 'friends.notice.removed')?.params).toEqual(
      { name: ana.name },
    );
  });

  it('keeps a request across a reload from the database, and the sweep still ends it', async () => {
    const { ana, bo } = await trio();
    ana.friends.request(bo.name);
    await shows(bo, (s) => s.asked.length === 1, 'the request');
    await reach.friends.load();
    expect(await reach.friends.sweep(Date.now() + 13 * 86_400_000)).toBe(0);
    expect(await reach.friends.sweep(Date.now() + 15 * 86_400_000)).toBe(1);
    await shows(bo, (s) => s.asked.length === 0, 'ended');
  });

  it('never ends a request when requestDays is 0', async () => {
    const { ana, bo } = await trio();
    await ts.server.settings.set('friends', { requestDays: 0 });
    ana.friends.request(bo.name);
    await shows(bo, (s) => s.asked.length === 1, 'the request');
    expect(await reach.friends.sweep(Date.now() + 400 * 86_400_000)).toBe(0);
    expect(bo.friends.state.asked).toHaveLength(1);
  });

  it('lets the asker take a request back', async () => {
    const { ana, bo } = await trio();
    ana.friends.request(bo.name);
    await shows(bo, (s) => s.asked.length === 1, 'the request');
    ana.friends.cancel(bo.characterId);
    await shows(bo, (s) => s.asked.length === 0, 'cancelled');
    expect(ana.friends.state.sent).toEqual([]);
    // Bo can no longer accept what is gone.
    bo.friends.accept(ana.characterId);
    await ticksUntil(ts, () => keys(bo).includes('friends.error.no_request'), 'refused');
    expect(reach.friends.areFriends(ana.characterId, bo.characterId)).toBe(false);
  });

  it('becomes friends at once when both ask each other', async () => {
    const { ana, bo } = await trio();
    ana.friends.request(bo.name);
    await shows(bo, (s) => s.asked.length === 1, 'the request');
    bo.friends.request(ana.name);
    await shows(ana, (s) => s.friends.length === 1, 'friends');
    await shows(bo, (s) => s.friends.length === 1 && s.sent.length === 0, 'friends');
    expect(ana.friends.state.sent).toEqual([]);
    expect(ana.friends.state.asked).toEqual([]);
  });

  it('refuses yourself, strangers, repeats and friends already', async () => {
    const { ana, bo } = await trio();
    ana.friends.request(ana.name);
    ana.friends.request('Nobody');
    await ticksUntil(
      ts,
      () =>
        keys(ana).includes('friends.error.self') && keys(ana).includes('friends.error.not_found'),
      'refusals',
    );
    ana.friends.request(bo.name);
    await shows(bo, (s) => s.asked.length === 1, 'the request');
    ana.friends.request(bo.name);
    await ticksUntil(ts, () => keys(ana).includes('friends.error.already_requested'), 'repeat');
    bo.friends.accept(ana.characterId);
    await shows(ana, (s) => s.friends.length === 1, 'friends');
    ana.friends.request(bo.name);
    await ticksUntil(ts, () => keys(ana).includes('friends.error.already_friends'), 'friends');
    expect(
      ana.heard.notices
        .filter((n) => n.refused)
        .every((n) => n.messageKey.startsWith('friends.error')),
    ).toBe(true);
  });

  it('keeps a request for a player who is away, and an accept still works when the asker left', async () => {
    const { ana, bo } = await trio();
    ana.friends.request(bo.name);
    await shows(bo, (s) => s.asked.length === 1, 'the request');
    // The asker leaves the world before the answer.
    ana.client.close();
    await ticksUntil(ts, () => !reach.friends.isOnline(ana.characterId), 'Ana left');
    bo.friends.accept(ana.characterId);
    await shows(bo, (s) => s.friends.length === 1, 'accepted');
    expect(bo.friends.state.friends[0]).toMatchObject({
      id: ana.characterId,
      online: false,
      mapId: 0,
    });
    // She finds it when she comes back.
    const back = await join(ts, ana, clients);
    expect(back.friends.state.friends.map((f) => f.id)).toEqual([bo.characterId]);
  });

  it('ends a request after requestDays and tells both windows', async () => {
    const { ana, bo } = await trio();
    ana.friends.request(bo.name);
    await shows(bo, (s) => s.asked.length === 1, 'the request');
    expect(await reach.friends.sweep(Date.now() + 13 * 86_400_000)).toBe(0);
    expect(await reach.friends.sweep(Date.now() + 15 * 86_400_000)).toBe(1);
    await shows(bo, (s) => s.asked.length === 0, 'ended');
    await shows(ana, (s) => s.sent.length === 0, 'ended');
    const rows = await ts.server.db.query('SELECT 1 FROM friends_requests');
    expect(rows).toEqual([]);
  });

  it('limits the requests waiting for one player', async () => {
    const { ana, bo, cy } = await trio();
    await ts.server.settings.set('friends', { maxRequests: 1 });
    ana.friends.request(cy.name);
    await shows(cy, (s) => s.asked.length === 1, 'the first');
    bo.friends.request(cy.name);
    await ticksUntil(ts, () => keys(bo).includes('friends.error.too_many_requests'), 'refused');
    expect(cy.friends.state.asked).toHaveLength(1);
  });
});

describe('capacity', () => {
  it('refuses a full list on either side, and an expansion adds places up to its cap', async () => {
    const { ana, bo, cy } = await trio();
    await ts.server.settings.set('friends', { maxFriends: 1, maxExtraFriends: 2 });
    await befriend(ana, bo);
    // Ana is full: she cannot ask; Cy cannot ask her either.
    ana.friends.request(cy.name);
    await ticksUntil(ts, () => keys(ana).includes('friends.error.you_full'), 'Ana full');
    cy.friends.request(ana.name);
    await ticksUntil(ts, () => keys(cy).includes('friends.error.their_full'), 'her list is full');
    expect(cy.heard.notices.at(-1)?.params.name).toBe(ana.name);

    expect(await reach.friends.expand(ana.characterId, 1)).toBe(2);
    expect(ana.friends.state.capacity).toBe(1);
    await shows(ana, (s) => s.capacity === 2, 'the new capacity');
    cy.friends.request(ana.name);
    await shows(ana, (s) => s.asked.length === 1, 'a request fits');
    // The cap on expansions holds, and a bad amount is refused.
    expect(await reach.friends.expand(ana.characterId, 50)).toBe(3);
    expect(await refusal(reach.friends.expand(ana.characterId, 0))).toBe(
      'friends.error.bad_amount',
    );
    // At the cap nothing can be added: it refuses, so an expansion item is kept.
    expect(await refusal(reach.friends.expand(ana.characterId, 1))).toBe(
      'friends.error.list_at_max',
    );
    expect(reach.friends.capacityOf(ana.characterId)).toBe(3);
    // The extra places are saved.
    expect(await ts.server.db.query('SELECT extra FROM friends_extra')).toEqual([{ extra: 2 }]);
  });

  it('grows the list with an item made in the editor, and keeps the item at the cap', async () => {
    const { ana } = await trio();
    await ts.server.settings.set('friends', { maxFriends: 1, maxExtraFriends: 3 });
    const { inventory } = reach;
    await inventory.add(ana.characterId, [{ item: FRIEND_BOOK, quantity: 3 }], { reason: 'test' });
    await inventory.use(ana.characterId, { item: FRIEND_BOOK });
    expect(reach.friends.capacityOf(ana.characterId)).toBe(3);
    await shows(ana, (s) => s.capacity === 3, 'the window shows 3 places');
    expect(keys(ana)).toContain('friends.notice.expanded');
    // The next one adds the last place (2 of 3 then 3 of 3: it is cut to the cap).
    await inventory.use(ana.characterId, { item: FRIEND_BOOK });
    expect(reach.friends.capacityOf(ana.characterId)).toBe(4);
    expect(await inventory.count(ana.characterId, FRIEND_BOOK)).toBe(1);
    // At the cap the use is refused and the item is not used up.
    await inventory.use(ana.characterId, { item: FRIEND_BOOK }).then(
      () => expect.unreachable('the use should be refused'),
      () => undefined,
    );
    expect(await inventory.count(ana.characterId, FRIEND_BOOK)).toBe(1);
    expect(reach.friends.capacityOf(ana.characterId)).toBe(4);
    expect(await ts.server.db.query('SELECT extra FROM friends_extra')).toEqual([{ extra: 3 }]);
  });

  it('writes an item’s expansion in the use’s transaction: a refused use changes nothing', async () => {
    const { ana } = await trio();
    await ts.server.settings.set('friends', { maxFriends: 1, maxExtraFriends: 2 });
    await reach.inventory.add(ana.characterId, [{ item: FRIEND_BOOK_TWICE, quantity: 1 }], {
      reason: 'test',
    });
    // The first effect adds 2; the second finds the list at its cap and refuses, so the
    // first is rolled back with the use.
    await reach.inventory.use(ana.characterId, { item: FRIEND_BOOK_TWICE }).then(
      () => expect.unreachable('the use should be refused'),
      () => undefined,
    );
    expect(await reach.inventory.count(ana.characterId, FRIEND_BOOK_TWICE)).toBe(1);
    expect(await ts.server.db.query('SELECT extra FROM friends_extra')).toEqual([]);
    expect(reach.friends.capacityOf(ana.characterId)).toBe(1);
  });

  it('lets only one of two accepts through when a single place is left', async () => {
    const { ana, bo, cy } = await trio();
    await ts.server.settings.set('friends', { maxFriends: 1 });
    // Bo and Cy both ask Ana, who has room for one.
    bo.friends.request(ana.name);
    cy.friends.request(ana.name);
    await shows(ana, (s) => s.asked.length === 2, 'two requests');
    ana.friends.accept(bo.characterId);
    ana.friends.accept(cy.characterId);
    await settle(ts, 8);
    expect(reach.friends.friendsOf(ana.characterId)).toHaveLength(1);
    expect(keys(ana)).toContain('friends.error.you_full');
    // The other request is still waiting; nothing was half made.
    expect(ana.friends.state.asked).toHaveLength(1);
    const links = await ts.server.db.query('SELECT 1 FROM friends_links');
    expect(links).toHaveLength(2);
  });
});

describe('groups, notes and removing', () => {
  it('keeps each side’s own group and note, saved', async () => {
    const { ana, bo } = await trio();
    await befriend(ana, bo);
    ana.friends.group(bo.characterId, '  Hunting   crew ');
    ana.friends.note(bo.characterId, 'Owes me\n a potion');
    await shows(ana, (s) => s.friends[0]?.note === 'Owes me a potion', 'the note');
    expect(ana.friends.state.friends[0]).toMatchObject({ group: 'Hunting crew' });
    // Bo's own view of Ana is untouched.
    expect(bo.friends.state.friends[0]).toMatchObject({ group: '', note: '' });
    const rows = await ts.server.db.query(
      'SELECT character_id, group_name, note FROM friends_links ORDER BY character_id',
    );
    expect(rows).toEqual([
      { character_id: ana.characterId, group_name: 'Hunting crew', note: 'Owes me a potion' },
      { character_id: bo.characterId, group_name: '', note: '' },
    ]);
    // A reload from the database gives the same lists.
    await reach.friends.load();
    expect(reach.friends.friendsOf(ana.characterId)).toEqual([
      { id: bo.characterId, group: 'Hunting crew', note: 'Owes me a potion' },
    ]);
  });

  it('cuts long names and notes and limits the groups', async () => {
    const { ana, bo, cy } = await trio();
    await ts.server.settings.set('friends', { maxGroups: 1, groupNameLength: 5, noteLength: 4 });
    await befriend(ana, bo);
    await befriend(ana, cy);
    ana.friends.group(bo.characterId, 'Long group name');
    ana.friends.note(bo.characterId, 'abcdefgh');
    await shows(
      ana,
      (s) => {
        const f = s.friends.find((x) => x.id === bo.characterId);
        return f?.group === 'Long' && f.note !== '';
      },
      'cut',
    );
    expect(ana.friends.state.friends.find((f) => f.id === bo.characterId)?.note).toBe('abcd');
    // Leading spaces do not use up the length, and a cut never splits a character in two.
    ana.friends.note(bo.characterId, '   wxyz tail');
    await shows(
      ana,
      (s) => s.friends.find((f) => f.id === bo.characterId)?.note === 'wxyz',
      'trimmed first',
    );
    ana.friends.note(bo.characterId, '😀😀😀😀😀');
    await shows(
      ana,
      (s) => s.friends.find((f) => f.id === bo.characterId)?.note === '😀😀😀😀',
      'cut by letters',
    );
    // The window knows the limits, so its fields can stop at them.
    expect(ana.friends.state).toMatchObject({ groupNameLength: 5, noteLength: 4 });
    // A second group is refused; the same group is fine.
    ana.friends.group(cy.characterId, 'Other');
    await ticksUntil(ts, () => keys(ana).includes('friends.error.too_many_groups'), 'refused');
    ana.friends.group(cy.characterId, 'Long');
    await shows(ana, (s) => s.friends.every((f) => f.group === 'Long'), 'same group');
  });

  it('refuses a group or note on someone who is not a friend', async () => {
    const { ana, bo } = await trio();
    ana.friends.group(bo.characterId, 'x');
    ana.friends.note(bo.characterId, 'x');
    ana.friends.remove(bo.characterId);
    await ticksUntil(
      ts,
      () => keys(ana).filter((k) => k === 'friends.error.not_a_friend').length === 3,
      'refused',
    );
  });

  it('lets either side remove, and the other window changes', async () => {
    const { ana, bo } = await trio();
    await befriend(ana, bo);
    bo.friends.remove(ana.characterId);
    await shows(ana, (s) => s.friends.length === 0, 'removed');
    await shows(bo, (s) => s.friends.length === 0, 'removed');
    expect(await ts.server.db.query('SELECT 1 FROM friends_links')).toEqual([]);
    // They are not friends: no more presence.
    expect(reach.friends.presence(ana.characterId, bo.characterId)).toBeUndefined();
  });
});

describe('presence', () => {
  it('shows online state, map and level to friends only', async () => {
    const { ana, bo, cy } = await trio();
    await befriend(ana, bo);
    // Cy asked Ana but is not a friend: no state of Ana reaches Cy.
    cy.friends.request(ana.name);
    await shows(ana, (s) => s.asked.length === 1, 'Cy asked');
    expect(reach.friends.presence(cy.characterId, ana.characterId)).toBeUndefined();
    expect(reach.friends.presence(ana.characterId, bo.characterId)).toMatchObject({
      online: true,
      mapId: 1,
      mapName: 'friends.test.meadow',
    });
    expect(ana.friends.state.friends[0]).toMatchObject({
      online: true,
      mapId: 1,
      mapName: 'friends.test.meadow',
      level: 1,
    });
    // What Ana sees of Cy's request has a name, nothing more.
    expect(Object.keys(ana.friends.state.asked[0]!).sort()).toEqual(['id', 'name']);

    // Bo changes map: Ana hears, Cy hears nothing.
    const before = cy.heard.presence.length;
    reach.world.moveTo(bo.entity, reach.world.field(2).id, { x: 100, y: 100 });
    await ticksUntil(ts, () => ana.friends.state.friends[0]?.mapId === 2, 'Bo on map 2');
    expect(ana.friends.state.friends[0]).toMatchObject({ mapId: 2, mapName: '' });
    expect(cy.heard.presence.length).toBe(before);
    expect(cy.heard.presence).toEqual([]);

    // Bo leaves: Ana sees him away.
    bo.client.close();
    await shows(ana, (s) => s.friends[0]?.online === false, 'Bo away');
    expect(ana.friends.state.friends[0]).toMatchObject({ mapId: 0 });
    expect(cy.heard.presence).toEqual([]);
  });
});

/** The lines a player heard of a channel, and the refusal strings of the chat. */
const heardLine = (p: Player, text: string) => p.heard.lines.some((l) => l.includes(text));

describe('the block guard', () => {
  it('stops a whisper, a party invite and a mail to the blocker, and nothing the other way', async () => {
    const { ana, bo, cy } = await trio();
    await ts.server.settings.set('mail', { postage: 0 });
    ana.friends.block(bo.name);
    await shows(ana, (s) => s.blocked.length === 1, 'blocked');
    expect(ana.friends.state.blocked).toEqual([{ id: bo.characterId, name: bo.name }]);

    // Whisper (chat's own guard call).
    bo.say('whisper', 'hello there', ana.name);
    await ticksUntil(ts, () => bo.heard.refused.includes('chat.error.whisper_blocked'), 'refused');
    await settle(ts);
    expect(heardLine(ana, 'hello there')).toBe(false);
    // The blocker can still reach out: the block is one way.
    ana.say('whisper', 'I can say this', bo.name);
    await ticksUntil(ts, () => heardLine(bo, 'I can say this'), 'Bo hears Ana');

    // Party invite (parties' own guard call).
    await reach.parties.invite(bo.characterId, ana.name).then(
      () => expect.unreachable('the invite should be refused'),
      (err: { key?: string }) => expect(err.key).toBe('parties.error.blocked'),
    );
    await reach.parties.invite(ana.characterId, bo.name);
    expect(reach.parties.latestInvite(bo.characterId)).toBeDefined();

    // Mail (mail's own guard call).
    const letter = { subject: 's', body: 'b', gold: 0, attachments: [] };
    expect(
      await refusal(reach.mail.sendPlayer(bo.characterId, 'r1', { ...letter, to: ana.name })),
    ).toBe('refused');
    expect(
      await refusal(reach.mail.sendPlayer(ana.characterId, 'r2', { ...letter, to: bo.name })),
    ).not.toBe('refused');

    // Trade and guild invites, which are built later, ask through the same guard: a module
    // that never calls friends (the probe) sends its own invites and is refused.
    const { guards } = reach.chars;
    expect(() => reach.probe.tradeRequest(bo.characterId, ana.characterId)).toThrow(
      'trade refused',
    );
    expect(() => reach.probe.guildInvite(bo.characterId, ana.characterId)).toThrow(
      'guild.invite refused',
    );
    expect(() => reach.probe.tradeRequest(ana.characterId, bo.characterId)).not.toThrow();
    expect(() => reach.probe.guildInvite(cy.characterId, ana.characterId)).not.toThrow();
    for (const kind of ['trade', 'guild.invite', 'whisper', 'mail', 'party.invite']) {
      expect(guards.check(bo.characterId, ana.characterId, kind)).toBe(false);
      expect(guards.check(ana.characterId, bo.characterId, kind)).toBe(true);
    }
    // A stranger is not stopped, and a kind outside the setting is not either.
    expect(guards.check(cy.characterId, ana.characterId, 'trade')).toBe(true);
    await ts.server.settings.set('friends', { blockKinds: ['whisper'] });
    expect(guards.check(bo.characterId, ana.characterId, 'trade')).toBe(true);
    expect(guards.check(bo.characterId, ana.characterId, 'whisper')).toBe(false);
    expect(() => reach.probe.tradeRequest(bo.characterId, ana.characterId)).not.toThrow();
    // Even with no kind listed, a friend request is always stopped.
    await ts.server.settings.set('friends', { blockKinds: [] });
    expect(guards.check(bo.characterId, ana.characterId, 'whisper')).toBe(true);
    expect(guards.check(bo.characterId, ana.characterId, 'friend.request')).toBe(false);
  });

  it('hides a blocked player’s map chat from the blocker only', async () => {
    const { ana, bo, cy } = await trio();
    ana.friends.block(bo.name);
    await shows(ana, (s) => s.blocked.length === 1, 'blocked');
    bo.say('map', 'loud words');
    await ticksUntil(ts, () => heardLine(cy, 'loud words'), 'Cy hears Bo');
    await settle(ts);
    expect(heardLine(ana, 'loud words')).toBe(false);
  });

  it('ends the friendship and every request, and refuses new ones both ways', async () => {
    const { ana, bo, cy } = await trio();
    await befriend(ana, bo);
    cy.friends.request(ana.name);
    ana.friends.request(cy.name);
    await shows(ana, (s) => s.friends.length === 2, 'both friends (they asked each other)');
    ana.friends.block(bo.name);
    await shows(ana, (s) => s.friends.length === 1 && s.blocked.length === 1, 'blocked');
    await shows(bo, (s) => s.friends.length === 0, 'Bo lost the friend');
    expect(reach.friends.isBlocked(ana.characterId, bo.characterId)).toBe(true);
    // Bo cannot ask her; she cannot ask him until she unblocks.
    bo.friends.request(ana.name);
    await ticksUntil(ts, () => keys(bo).includes('friends.error.blocked'), 'Bo refused');
    ana.friends.request(bo.name);
    await ticksUntil(ts, () => keys(ana).includes('friends.error.you_blocked'), 'Ana refused');
    expect(await ts.server.db.query('SELECT 1 FROM friends_requests')).toEqual([]);

    ana.friends.unblock(bo.characterId);
    await shows(ana, (s) => s.blocked.length === 0, 'unblocked');
    expect(reach.chars.guards.check(bo.characterId, ana.characterId, 'whisper')).toBe(true);
    ana.friends.request(bo.name);
    await shows(bo, (s) => s.asked.length === 1, 'can ask again');
  });

  it('blocks a player who is away, never a stranger or yourself, and stops at the limit', async () => {
    const { ana, bo, cy } = await trio();
    bo.client.close();
    await ticksUntil(ts, () => !reach.friends.isOnline(bo.characterId), 'Bo left');
    ana.friends.block(bo.name);
    await shows(ana, (s) => s.blocked.length === 1, 'blocked while away');
    ana.friends.block(ana.name);
    ana.friends.block('Nobody');
    await ticksUntil(
      ts,
      () =>
        keys(ana).includes('friends.error.self') && keys(ana).includes('friends.error.not_found'),
      'refusals',
    );
    await ts.server.settings.set('friends', { maxBlocked: 1 });
    ana.friends.block(cy.name);
    await ticksUntil(ts, () => keys(ana).includes('friends.error.block_full'), 'limit');
    // Blocking again someone already blocked is fine.
    ana.friends.block(bo.name);
    await settle(ts);
    expect(ana.friends.state.blocked).toHaveLength(1);
    expect(await ts.server.db.query('SELECT 1 FROM friends_blocks')).toHaveLength(1);
  });

  it('keeps blocks across a reload from the database', async () => {
    const { ana, bo } = await trio();
    ana.friends.block(bo.name);
    await shows(ana, (s) => s.blocked.length === 1, 'blocked');
    await reach.friends.load();
    expect(reach.friends.blockedOf(ana.characterId)).toEqual([bo.characterId]);
    expect(reach.chars.guards.check(bo.characterId, ana.characterId, 'mail')).toBe(false);
  });
});

describe('chat commands, renames and purges', () => {
  it('runs /friend, /faccept, /block and /unblock from chat', async () => {
    const { ana, bo } = await trio();
    ana.say('map', `/friend ${bo.name}`);
    await shows(bo, (s) => s.asked.length === 1, 'the request');
    bo.say('map', `/faccept ${ana.name}`);
    await shows(ana, (s) => s.friends.length === 1, 'friends');
    bo.say('map', `/block ${ana.name}`);
    await shows(bo, (s) => s.blocked.length === 1 && s.friends.length === 0, 'blocked');
    bo.say('map', `/unblock ${ana.name}`);
    await shows(bo, (s) => s.blocked.length === 0, 'unblocked');
    bo.say('map', '/friend Nobody');
    await ticksUntil(ts, () => heardLine(bo, 'friends.error.not_found'), 'a refusal line');
  });

  it('shows a new name in the lists at once', async () => {
    const { ana, bo } = await trio();
    await befriend(ana, bo);
    reach.friends.renamed(bo.characterId, 'Bobby');
    await shows(ana, (s) => s.friends[0]?.name === 'Bobby', 'the new name');
  });

  it('removes a purged character from every list and table', async () => {
    const { ana, bo, cy } = await trio();
    await befriend(ana, bo);
    cy.friends.request(bo.name);
    bo.friends.block(ana.name);
    await shows(bo, (s) => s.blocked.length === 1, 'blocked');
    await reach.friends.purged(bo.characterId);
    await shows(cy, (s) => s.sent.length === 0, 'Cy’s request is gone');
    await shows(ana, (s) => s.friends.length === 0, 'Ana lost her friend');
    for (const table of ['friends_links', 'friends_requests', 'friends_blocks']) {
      expect(await ts.server.db.query(`SELECT 1 FROM ${table}`)).toEqual([]);
    }
    expect(reach.chars.guards.check(bo.characterId, ana.characterId, 'whisper')).toBe(true);
  });
});

describe('the service', () => {
  it('refuses actions with a FriendFailure that names its string key', async () => {
    const { ana } = await trio();
    const err = await reach.friends.request(ana.characterId, 'Nobody').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FriendFailure);
    expect((err as FriendFailure).key).toBe('friends.error.not_found');
  });
});

describe('settings', () => {
  it('shows in the editor’s settings screen with its defaults, and a save applies at once', async () => {
    const group = await ts.server.configAdmin.group('friends');
    expect(group).toBeDefined();
    expect(group!.value).toMatchObject({ maxFriends: 20, maxBlocked: 50, requestDays: 14 });
    expect(Object.keys(group!.value)).toContain('blockKinds');
    const { ana } = await trio();
    expect(reach.friends.capacityOf(ana.characterId)).toBe(20);
    const saved = await ts.server.configAdmin.save(
      'friends',
      { maxFriends: 5 },
      { by: 'test', revision: group!.revision },
    );
    expect(saved.ok).toBe(true);
    expect(reach.friends.capacityOf(ana.characterId)).toBe(5);
    // The window that is open hears the new size without anything else happening.
    await shows(ana, (s) => s.capacity === 5, 'the window shows 5 places');
    // blockKinds is a choice of the known kinds: a wrong word is refused when it is saved.
    const typo = await ts.server.configAdmin.save(
      'friends',
      { blockKinds: ['party invite'] },
      { by: 'test', revision: group!.revision + 1 },
    );
    expect(typo.ok).toBe(false);
    // A value outside the limits is refused by the schema.
    const bad = await ts.server.configAdmin.save(
      'friends',
      { maxFriends: 0 },
      { by: 'test', revision: group!.revision + 1 },
    );
    expect(bad.ok).toBe(false);
    expect(Object.keys(group!.value)).toEqual(
      expect.arrayContaining(['maxSentRequests', 'reaskSeconds']),
    );
  });
});

describe('the friends channel, deleted characters and hot reload', () => {
  it('lets a player speak to its friends in chat, and to no one else', async () => {
    const { ana, bo, cy } = await trio();
    await befriend(ana, bo);
    ana.say('friends', 'secret hello');
    await ticksUntil(ts, () => heardLine(bo, 'secret hello'), 'Bo hears Ana');
    await settle(ts);
    expect(heardLine(cy, 'secret hello')).toBe(false);
    // Bo answers; Cy is nobody's friend and has no friends channel to speak in.
    bo.say('friends', 'hi back');
    await ticksUntil(ts, () => heardLine(ana, 'hi back'), 'Ana hears Bo');
    expect(reach.chars.groups.of(cy.characterId, 'friends')).toBeUndefined();
    expect(reach.chars.groups.same(ana.characterId, bo.characterId, 'friends')).toBe(true);
  });

  it('hides a deleted character from the lists until it is restored', async () => {
    const { ana, bo } = await trio();
    await befriend(ana, bo);
    // As after a restart: nothing is known of the names, and Bo is deleted in the database.
    reach.friends.takeOver({ online: new Map(), known: new Map() });
    await ts.server.db.query('UPDATE characters SET deleted_at = now() WHERE id = $1', [
      bo.characterId,
    ]);
    reach.friends.deleted(bo.characterId);
    await shows(ana, (s) => s.friends.length === 0, 'Bo hidden');
    expect(JSON.stringify(ana.friends.state)).not.toContain('#');
    // A friend count of the list still keeps his place (he is restorable); the tie is kept.
    expect(reach.friends.areFriends(ana.characterId, bo.characterId)).toBe(true);
    await ts.server.db.query('UPDATE characters SET deleted_at = NULL WHERE id = $1', [
      bo.characterId,
    ]);
    reach.friends.restored(bo.characterId);
    await shows(ana, (s) => s.friends.some((f) => f.name === bo.name), 'Bo is back');
  });

  it('sends a player the newest window even when an older one is slower to build', async () => {
    const { ana, bo, cy } = await trio();
    await befriend(ana, bo);
    // The names are not known (as after a restart), so each window reads them.
    reach.friends.takeOver({ online: reach.friends.serialize().online, known: new Map() });
    const before = bo.heard.states.length;
    reach.friends.sendState(bo.characterId);
    cy.friends.request(bo.name);
    await shows(bo, (s) => s.asked.some((r) => r.id === cy.characterId), 'the newer window');
    await settle(ts, 6);
    // Whatever order the reads finished in, the last window Bo got has Cy's request.
    expect(bo.heard.states.length).toBeGreaterThan(before);
    expect(bo.heard.states.at(-1)!.asked.map((r) => r.id)).toEqual([cy.characterId]);
  });

  it('keeps who is online and the names across a hot reload of the module', async () => {
    const { ana, bo } = await trio();
    await befriend(ana, bo);
    await ts.server.reloadModule('friends', friends);
    reach.friends = reach.probe.friends();
    expect(reach.friends.isOnline(bo.characterId)).toBe(true);
    expect(reach.friends.presence(ana.characterId, bo.characterId)).toMatchObject({
      online: true,
      mapId: 1,
    });
    expect(reach.friends.areFriends(ana.characterId, bo.characterId)).toBe(true);
    // The guard and the actions work on the new service.
    ana.friends.block(bo.name);
    await shows(ana, (s) => s.blocked.length === 1, 'blocked after the reload');
    expect(reach.chars.guards.check(bo.characterId, ana.characterId, 'mail')).toBe(false);
  });

  it('shows a rename and a level from the characters module in the friend’s window', async () => {
    const { ana, bo } = await trio();
    await befriend(ana, bo);
    await reach.chars.service.rename(bo.characterId, 'Bobby', { actor: 'test', reason: 'test' });
    await shows(ana, (s) => s.friends[0]?.name === 'Bobby', 'the new name');
    const levels = bo.heard.presence.length;
    await reach.chars.progress.give(bo.characterId, 1_000_000);
    const level = (await reach.chars.progress.progress(bo.characterId)).level;
    if (level > 1) {
      await shows(ana, (s) => s.friends[0]?.level === level, 'the new level');
      expect(ana.heard.presence.some((p) => p.level === level)).toBe(true);
    }
    expect(levels).toBe(bo.heard.presence.length);
  });
});
