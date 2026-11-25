import { afterEach, describe, expect, it, vi } from 'vitest';
import { lootTables } from '@mmorpg/module-loot';
import type { GameClient } from '@mmorpg/client-core';
import {
  channelsMessage,
  lineMessage,
  sayMessage,
  type ChannelView,
  type ChatLine,
} from '@mmorpg/module-chat/client';
import type { TestServer } from '../../../tests/support/server.js';
import { PartyClient } from '../src/client.js';
import parties from '../src/index.js';
import {
  account,
  content,
  join,
  MODULES,
  probe,
  settle,
  start,
  ticksUntil,
  type Joined,
  type Reach,
} from './support.js';
import {
  acceptMessage,
  disbandMessage,
  kickMessage,
  leadMessage,
  leaveMessage,
  lootRuleMessage,
  inviteMessage,
} from '../src/client.js';

let ts: TestServer;
let r: Reach;
const clients: GameClient[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

const boot = async (modules = MODULES, rows = content()) => {
  ts = await start([...modules, probe((x) => (r = x))], rows);
};

/** What a player heard in chat. */
const chat = new WeakMap<Joined, { lines: ChatLine[]; channels: ChannelView[][] }>();

const enter = async (email: string): Promise<Joined> => {
  const p = await join(ts, email, clients);
  const heard = { lines: [] as ChatLine[], channels: [] as ChannelView[][] };
  if (r.chat) {
    p.client.on(lineMessage, (m) => void heard.lines.push(m));
    p.client.on(channelsMessage, (m) => void heard.channels.push(m.channels));
    p.client.register(sayMessage);
  }
  chat.set(p, heard);
  return p;
};

const say = (p: Joined, channel: string, text: string) => {
  p.client.send(sayMessage, { channel, to: '', text });
  p.client.flush();
};

const last = <T>(list: T[]): T => list.at(-1)!;

/** Ana invites Boris by a message, Boris accepts; both hear the party. */
const form = async (a: Joined, b: Joined) => {
  const seen = b.heard.invites.length;
  a.send(inviteMessage, { name: b.name });
  a.client.flush();
  await ticksUntil(ts, () => b.heard.invites.length > seen, 'invite heard');
  b.send(acceptMessage, { id: last(b.heard.invites).id });
  b.client.flush();
  await ticksUntil(
    ts,
    () => (last(a.heard.states)?.members.length ?? 0) === 2 && (last(b.heard.states)?.id ?? 0) > 0,
    'party formed',
  );
};

describe('the party over the wire', () => {
  it('invites, accepts and shows both players the party with level, HP, map and online', async () => {
    await boot();
    const ana = await enter('ana@example.com');
    const bo = await enter('boris@example.com');
    ana.send(inviteMessage, { name: 'Boris' });
    ana.client.flush();
    await ticksUntil(ts, () => bo.heard.invites.length > 0, 'invite');
    expect(bo.heard.invites[0]).toMatchObject({ from: 'Ana', seconds: 30 });
    expect(ana.heard.notices.at(-1)).toMatchObject({
      messageKey: 'parties.notice.invited',
      refused: false,
      params: { name: 'Boris' },
    });
    bo.send(acceptMessage, { id: bo.heard.invites[0]!.id });
    bo.client.flush();
    await ticksUntil(
      ts,
      () => (last(bo.heard.states)?.id ?? 0) > 0 && (last(ana.heard.states)?.id ?? 0) > 0,
      'state heard',
    );
    for (const p of [ana, bo]) {
      const state = last(p.heard.states);
      expect(state).toMatchObject({ lootRule: 'shared', max: 6 });
      expect(state.members).toEqual([
        {
          id: ana.id,
          name: 'Ana',
          level: 1,
          job: 0,
          mapId: 1,
          hp: 100,
          online: true,
          leader: true,
          entity: ana.entity,
        },
        {
          id: bo.id,
          name: 'Boris',
          level: 1,
          job: 0,
          mapId: 1,
          hp: 100,
          online: true,
          leader: false,
          entity: bo.entity,
        },
      ]);
    }
  });

  it('sends changed HP and levels, and only when something changed', async () => {
    await boot();
    const ana = await enter('ana@example.com');
    const bo = await enter('boris@example.com');
    await form(ana, bo);
    r.combat.damage(bo.entity, 250);
    await r.chars.progress.setLevel(bo.id, 7);
    r.parties.flush();
    await ticksUntil(ts, () => last(ana.heard.states).members[1]!.level === 7, 'level 7');
    expect(last(ana.heard.states).members[1]).toMatchObject({ hp: 75, level: 7 });
    // The same again sends nothing new.
    const count = ana.heard.states.length;
    r.parties.flush();
    r.parties.flush();
    await settle(ts, 4);
    expect(ana.heard.states).toHaveLength(count);
  });

  it('tells a player why an action was refused', async () => {
    await boot();
    const ana = await enter('ana@example.com');
    const bo = await enter('boris@example.com');
    ana.send(inviteMessage, { name: 'Nobody' });
    ana.client.flush();
    await ticksUntil(ts, () => ana.heard.notices.length > 0, 'refusal');
    expect(ana.heard.notices[0]).toEqual({
      messageKey: 'parties.error.not_found',
      refused: true,
      params: { name: 'Nobody' },
    });
    // Not the leader: Boris cannot kick or hand over.
    await form(ana, bo);
    bo.send(kickMessage, { character: ana.id });
    bo.send(leadMessage, { character: bo.id });
    bo.send(lootRuleMessage, { rule: 'free' });
    bo.send(disbandMessage, undefined);
    bo.client.flush();
    await ticksUntil(
      ts,
      () => bo.heard.notices.filter((n) => n.refused).length >= 4,
      'four refusals',
    );
    expect(bo.heard.notices.filter((n) => n.refused).map((n) => n.messageKey)).toEqual([
      'parties.error.not_leader',
      'parties.error.not_leader',
      'parties.error.not_leader',
      'parties.error.not_leader',
    ]);
  });

  it('leaves, kicks, passes the lead and sets the loot rule by messages', async () => {
    await boot();
    const ana = await enter('ana@example.com');
    const bo = await enter('boris@example.com');
    await form(ana, bo);
    ana.send(lootRuleMessage, { rule: 'leader' });
    ana.client.flush();
    await ticksUntil(ts, () => last(bo.heard.states).lootRule === 'leader', 'loot rule');
    ana.send(leadMessage, { character: bo.id });
    ana.client.flush();
    await ticksUntil(
      ts,
      () => last(ana.heard.states).members.find((m) => m.leader)?.id === bo.id,
      'lead passed',
    );
    // Boris disbands: both hear an empty party.
    bo.send(disbandMessage, undefined);
    bo.client.flush();
    await ticksUntil(
      ts,
      () => last(ana.heard.states).id === 0 && last(bo.heard.states).id === 0,
      'ended',
    );
    expect(last(ana.heard.notices).messageKey).toBe('parties.notice.disbanded');
    // Leave and kick through messages in a party of three.
    const cy = await enter('cyril@example.com');
    await form(ana, bo);
    ana.send(inviteMessage, { name: 'Cyril' });
    ana.client.flush();
    await ticksUntil(ts, () => cy.heard.invites.length > 0, 'cyril invited');
    cy.send(acceptMessage, { id: cy.heard.invites[0]!.id });
    cy.client.flush();
    await ticksUntil(ts, () => last(cy.heard.states)?.id > 0, 'cyril in');
    const leader = r.parties.partyOf(ana.id)!.leader;
    const lead = leader === ana.id ? ana : bo;
    const other = lead === ana ? bo : ana;
    lead.send(kickMessage, { character: cy.id });
    lead.client.flush();
    await ticksUntil(ts, () => last(cy.heard.states).id === 0, 'cyril kicked');
    expect(last(cy.heard.notices).messageKey).toBe('parties.notice.you_kicked');
    other.send(leaveMessage, undefined);
    other.client.flush();
    await ticksUntil(ts, () => r.parties.all().length === 0, 'ended by leaving');
  });

  it('ends an unanswered invite on the client too', async () => {
    await boot();
    const ana = await enter('ana@example.com');
    const bo = await enter('boris@example.com');
    ana.send(inviteMessage, { name: 'Boris' });
    ana.client.flush();
    await ticksUntil(ts, () => bo.heard.invites.length > 0, 'invite');
    await r.parties.sweep(Date.now() + 31_000);
    await ticksUntil(ts, () => bo.heard.gone.length > 0, 'gone');
    expect(bo.heard.gone[0]).toBe(bo.heard.invites[0]!.id);
  });

  it('tells a member the offline rules took out so on its next login, once', async () => {
    await boot();
    const ana = await enter('ana@example.com');
    const bo = await enter('boris@example.com');
    const made = await account(ts, 'cyril@example.com');
    const cy = await join(ts, made, clients);
    await form(ana, bo);
    await r.parties.invite(ana.id, 'Cyril');
    await r.parties.accept(cy.id, r.parties.latestInvite(cy.id)!);
    cy.client.close();
    await ticksUntil(ts, () => !r.parties.isOnline(cy.id), 'Cyril left');
    // Away 14 days: he leaves the party, Ana and Boris stay together.
    await r.parties.sweep(Date.now() + 15 * 24 * 3600_000);
    expect(r.parties.partyOf(cy.id)).toBeUndefined();
    expect(r.parties.partyOf(ana.id)!.members).toEqual([ana.id, bo.id]);
    const again = await join(ts, made, clients);
    await ticksUntil(
      ts,
      () => again.heard.notices.some((n) => n.messageKey === 'parties.notice.removed_away'),
      'the note',
    );
    expect(last(again.heard.notices)).toMatchObject({ refused: false, params: {} });
    // Said once: the next login hears nothing of it.
    again.client.close();
    await ticksUntil(ts, () => !r.parties.isOnline(cy.id), 'Cyril left again');
    const third = await join(ts, made, clients);
    await settle(ts, 6);
    expect(third.heard.notices).toEqual([]);
  });

  it('keeps an invite and the inviter’s name across a hot reload', async () => {
    await boot();
    const ana = await enter('ana@example.com');
    const bo = await enter('boris@example.com');
    // Ana is in no party: her name is known only from the invite.
    ana.send(inviteMessage, { name: 'Boris' });
    ana.client.flush();
    await ticksUntil(ts, () => bo.heard.invites.length > 0, 'invite');
    await ts.server.reloadModule('parties', parties);
    bo.send(acceptMessage, { id: bo.heard.invites[0]!.id });
    bo.client.flush();
    await ticksUntil(ts, () => (last(bo.heard.states)?.id ?? 0) > 0, 'in the party');
    expect(last(bo.heard.states).members.map((m) => m.name)).toEqual(['Ana', 'Boris']);
    expect(bo.heard.notices.find((n) => n.messageKey === 'parties.notice.joined')?.params).toEqual({
      name: 'Ana',
    });
  });

  it('keeps a PartyClient up to date, with its invites running out on its own clock', async () => {
    await boot();
    const ana = await enter('ana@example.com');
    const bo = await enter('boris@example.com');
    let now = 1000;
    const view = new PartyClient(bo.client, () => now);
    ana.send(inviteMessage, { name: 'Boris' });
    ana.client.flush();
    await ticksUntil(ts, () => view.invites.length > 0, 'invite');
    expect(view.live()).toHaveLength(1);
    now += 31_000;
    expect(view.live()).toEqual([]);
    await r.parties.sweep(Date.now() + 31_000);
    ana.send(inviteMessage, { name: 'Boris' });
    ana.client.flush();
    await ticksUntil(ts, () => view.invites.length > 0, 'second invite');
    view.accept(view.invites[0]!.id);
    await ticksUntil(ts, () => view.state.id > 0, 'in the party');
    expect(view.isLeader(bo.id)).toBe(false);
    expect(view.isLeader(ana.id)).toBe(true);
    expect(view.state.members.map((m) => m.name)).toEqual(['Ana', 'Boris']);
    view.dispose();
  });
});

describe('chat and parties', () => {
  it('opens the party channel for members only, through the group', async () => {
    await boot();
    const ana = await enter('ana@example.com');
    const bo = await enter('boris@example.com');
    const cy = await enter('cyril@example.com');
    expect(last(chat.get(ana)!.channels).some((c) => c.id === 'party')).toBe(false);
    await form(ana, bo);
    await ticksUntil(
      ts,
      () => last(chat.get(bo)!.channels).some((c) => c.id === 'party' && c.speak),
      'party channel',
    );
    say(ana, 'party', 'hello team');
    await ticksUntil(ts, () => chat.get(bo)!.lines.some((l) => l.text === 'hello team'), 'heard');
    expect(chat.get(bo)!.lines.find((l) => l.text === 'hello team')).toMatchObject({
      channel: 'party',
      name: 'Ana',
    });
    // Cyril is in no party and hears nothing; /p works as the command.
    say(bo, 'map', '/p second line');
    await ticksUntil(ts, () => chat.get(ana)!.lines.some((l) => l.text === 'second line'), '/p');
    await settle(ts, 4);
    expect(chat.get(cy)!.lines.some((l) => l.channel === 'party')).toBe(false);
    // Leaving closes the channel.
    bo.send(leaveMessage, undefined);
    bo.client.flush();
    await ticksUntil(
      ts,
      () => !last(chat.get(bo)!.channels).some((c) => c.id === 'party'),
      'channel closed',
    );
  });

  it('adds slash commands to chat: /invite, /paccept, /pkick, /plead, /pleave', async () => {
    await boot();
    const ana = await enter('ana@example.com');
    const bo = await enter('boris@example.com');
    const cy = await enter('cyril@example.com');
    say(ana, 'map', '/invite boris');
    await ticksUntil(ts, () => bo.heard.invites.length > 0, 'invited by command');
    say(bo, 'map', '/paccept');
    await ticksUntil(ts, () => r.parties.all().length === 1, 'accepted by command');
    say(ana, 'map', '/pinvite cyril');
    await ticksUntil(ts, () => cy.heard.invites.length > 0, 'pinvite');
    say(cy, 'map', '/paccept');
    await ticksUntil(ts, () => r.parties.partyOf(cy.id) !== undefined, 'cyril in');
    say(ana, 'map', '/plead boris');
    await ticksUntil(ts, () => r.parties.partyOf(ana.id)!.leader === bo.id, 'lead passed');
    say(bo, 'map', '/pkick cyril');
    await ticksUntil(ts, () => r.parties.partyOf(cy.id) === undefined, 'kicked');
    say(ana, 'map', '/pleave');
    await ticksUntil(ts, () => r.parties.all().length === 0, 'left');
    // A refusal comes back as a system line in chat.
    say(ana, 'map', '/invite nobody');
    await ticksUntil(
      ts,
      () => chat.get(ana)!.lines.some((l) => l.key && l.text === 'parties.error.not_found'),
      'refusal line',
    );
    say(ana, 'map', '/pleave');
    await ticksUntil(
      ts,
      () => chat.get(ana)!.lines.some((l) => l.key && l.text === 'parties.error.no_party'),
      'no party line',
    );
  });

  it('works without chat and without loot', async () => {
    await boot(
      MODULES.filter((m) => !['chat', 'loot'].includes(m.manifest.id)),
      content().filter(([def]) => def !== lootTables),
    );
    // Neither is there; the party still forms and its group is read through characters.
    expect(r.chat).toBeUndefined();
    expect(r.loot).toBeUndefined();
    const ana = await enter('ana@example.com');
    const bo = await enter('boris@example.com');
    await form(ana, bo);
    expect(r.chars.groups.of(ana.id, 'party')!.members).toEqual([ana.id, bo.id]);
  });
});
