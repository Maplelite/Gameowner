import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import { standardEvents, type Caller } from '@mmorpg/sdk';
import { ERROR_STRINGS } from '../src/index.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import {
  account,
  BLOCKED_WORD,
  CHAT_BLOCKED,
  emitGone,
  factOn,
  inventoryChanged,
  join,
  lastState,
  modulesFor,
  reach as r,
  refusal,
  settle,
  start,
  ticksUntil,
  type Player,
} from './support.js';

/**
 * guilds (B7.7, the first block): players found a guild, invite, join, leave, are removed
 * and disband it; the guild group (chat's guild channel), the guild line on name tags, the
 * state the window will show, the slash commands, the rules of a master who goes, a restart,
 * sides and the switch.
 */

let ts: TestServer;
const clients: GameClient[] = [];
/** Who joined and left a guild, as the events said: `joined:<id>` or `left:<id>`. */
let events: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

async function boot(options: { sides?: boolean; inventory?: boolean } = {}) {
  ts = await start(options);
  events = [];
  r.ctx.events.on(standardEvents.guildJoined, (e) => void events.push(`joined:${e.characterId}`));
  r.ctx.events.on(standardEvents.guildLeft, (e) => void events.push(`left:${e.characterId}`));
}

/** Saves guild settings and waits until the module has read them. */
async function settings(values: Record<string, unknown>) {
  await ts.server.settings.set('guilds', { atCenter: false, ...values });
  await settle(ts, 2);
}

const gold = (p: Player) => r.chars.gold.balance(p.characterId);
const give = (p: Player, amount: number) => r.chars.gold.change(p.characterId, amount, 'test');
const heardLine = (p: Player, key: string) => p.heard.lines.includes(key);
const NAME = 'Night Owls';

/** Ann founds Night Owls (founding from level 1, with the fee given to her). */
async function found(ann: Player, name = NAME) {
  await settings({ minLevel: 1 });
  await give(ann, 50_000);
  await r.guilds.create(ann.characterId, name);
}
/** `who` invites `to` and `to` accepts the newest invite. */
async function team(who: Player, to: Player) {
  await r.guilds.invite(who.characterId, to.name);
  await r.guilds.accept(to.characterId, r.guilds.latestInvite(to.characterId)!);
}
/** The players' facts are read again (as players' job does), and Viewer is told. */
const refreshFacts = () => r.players.refresh();

describe('founding', () => {
  it('needs the level and the fee, takes the fee, and checks the name like a character name', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await settings({});
    await give(ann, 60_000);
    expect(await refusal(r.guilds.create(ann.characterId, NAME))).toBe('guilds.error.level');
    await settings({ minLevel: 1 });
    await r.guilds.create(ann.characterId, NAME);
    expect(await gold(ann)).toBe(10_000);
    const rows = await ts.server.db.query<{ name: string }>('SELECT name FROM guilds_defs');
    expect(rows.map((x) => x.name)).toEqual([NAME]);
    expect(r.guilds.guildOf(ann.characterId)).toMatchObject({ name: NAME, rank: 1 });
    await ticksUntil(ts, () => (lastState(ann)?.id ?? 0) > 0, 'founded state');
    expect(lastState(ann)).toMatchObject({ name: NAME, rank: 1 });
    expect(lastState(ann)!.members).toHaveLength(1);
    refreshFacts();
    await ticksUntil(ts, () => factOn(bob, ann, 'guild') === NAME, 'the guild line');

    // Refused, with no gold taken.
    await give(bob, 60_000);
    for (const [name, key] of [
      ['night owls', 'guilds.error.name_taken'],
      ['ab', 'guilds.error.name_invalid'],
      ['Abcdefghijklmnopq', 'guilds.error.name_invalid'],
      ['Night  Owls', 'guilds.error.name_invalid'],
      [' ', 'guilds.error.name_invalid'],
      ['GMHall', 'guilds.error.name_invalid'],
      // Staff names and blocked words are found with the spaces taken out, too.
      ['Game Master', 'guilds.error.name_invalid'],
      ['Dev Team', 'guilds.error.name_invalid'],
      ['G M Hall', 'guilds.error.name_invalid'],
      // Staff words and the GM prefix count in any word of the name.
      ['Mod Team', 'guilds.error.name_invalid'],
      ['Owner Club', 'guilds.error.name_invalid'],
      ['System Notice', 'guilds.error.name_invalid'],
      ['Dev Squad', 'guilds.error.name_invalid'],
      ['The GM Hall', 'guilds.error.name_invalid'],
      [`Old ${BLOCKED_WORD} Hall`, 'guilds.error.name_invalid'],
    ] as const) {
      expect(await refusal(r.guilds.create(bob.characterId, name)), name).toBe(key);
    }
    expect(await gold(bob)).toBe(60_000);
    expect(await refusal(r.guilds.create(ann.characterId, 'Other Owls'))).toBe(
      'guilds.error.in_guild',
    );
    await give(bob, -10_001);
    expect(await refusal(r.guilds.create(bob.characterId, 'Bob Hall'))).toBe('guilds.error.fee');
    expect(await gold(bob)).toBe(49_999);
  });
});

describe('the fee on the screen', () => {
  it('tells inventory the founder gold changed (the client shows the purse), and only when a fee was taken', async () => {
    await boot({ inventory: true });
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await found(ann);
    expect(inventoryChanged).toEqual([ann.characterId]);
    await settings({ minLevel: 1, createFee: 0 });
    await r.guilds.create(bob.characterId, 'Free Birds');
    expect(inventoryChanged).toEqual([ann.characterId]);
  });
});

describe('inviting and joining', () => {
  it('an invite is told, accepted, gives the channel and the line, and is refused for each reason', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    const cyd = await join(ts, 'cyd@example.com', clients);
    await found(ann);
    await r.guilds.invite(ann.characterId, 'Bob');
    await ticksUntil(ts, () => bob.heard.invited.length > 0, 'invited');
    expect(bob.heard.invited[0]).toMatchObject({ guild: NAME, from: 'Ann' });
    await ticksUntil(ts, () => heardLine(bob, 'guilds.notice.invited_you'), 'the invite line');
    await r.guilds.accept(bob.characterId, r.guilds.latestInvite(bob.characterId)!);
    for (const p of [ann, bob]) {
      await ticksUntil(ts, () => lastState(p)?.members.length === 2, `${p.name}'s state`);
      expect(lastState(p)!.members.map((m) => [m.name, m.rank])).toEqual([
        ['Ann', 1],
        ['Bob', 5],
      ]);
    }
    expect(events).toContain(`joined:${bob.characterId}`);
    await ticksUntil(ts, () => bob.heard.channels.includes('guild'), 'the guild channel');
    bob.say('guild', 'hello');
    await ticksUntil(ts, () => ann.heard.lines.includes('Bob: hello'), 'the guild line in chat');
    expect(cyd.heard.lines).not.toContain('Bob: hello');
    refreshFacts();
    await ticksUntil(ts, () => factOn(cyd, bob, 'guild') === NAME, 'the line on Bob');

    const dee = await account(ts, 'dee@example.com');
    expect(await refusal(r.guilds.invite(ann.characterId, dee.name))).toBe('guilds.error.offline');
    expect(await refusal(r.guilds.invite(ann.characterId, 'Ann'))).toBe('guilds.error.self');
    expect(await refusal(r.guilds.invite(ann.characterId, 'Bob'))).toBe('guilds.error.in_guild');
    expect(await refusal(r.guilds.invite(bob.characterId, 'Cyd'))).toBe('guilds.error.not_allowed');
    await settings({ minLevel: 1, inviteRank: 5 });
    await r.guilds.invite(bob.characterId, 'Cyd');
    expect(await refusal(r.guilds.invite(bob.characterId, 'Cyd'))).toBe(
      'guilds.error.already_invited',
    );
    // Bob cannot take Cyd's invite; it still waits for Cyd.
    const cydInvite = r.guilds.latestInvite(cyd.characterId)!;
    expect(await refusal(r.guilds.accept(bob.characterId, cydInvite))).toBe(
      'guilds.error.invite_gone',
    );
    expect(r.guilds.latestInvite(cyd.characterId)).toBe(cydInvite);
    // Past its time, it is gone.
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 61_000);
    expect(await refusal(r.guilds.accept(cyd.characterId, cydInvite))).toBe(
      'guilds.error.invite_gone',
    );
    vi.restoreAllMocks();
    // Eve blocks Ann (the real friends module): Ann's invite is refused.
    const eve = await join(ts, 'eve@example.com', clients);
    await r.friends.block(eve.characterId, 'Ann');
    expect(await refusal(r.guilds.invite(ann.characterId, 'Eve'))).toBe('guilds.error.blocked');
  });

  it('an invite ends when its sender is removed, and is refused once the sender may no longer invite', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    const cyd = await join(ts, 'cyd@example.com', clients);
    const dee = await join(ts, 'dee@example.com', clients);
    await found(ann);
    await settings({ minLevel: 1, inviteRank: 5 });
    await team(ann, bob);
    // Removed: Bob's open invite ends, and Cyd is told.
    await r.guilds.invite(bob.characterId, 'Cyd');
    const cydInvite = r.guilds.latestInvite(cyd.characterId)!;
    await r.guilds.kick(ann.characterId, bob.characterId);
    await ticksUntil(ts, () => cyd.heard.gone.includes(cydInvite), 'the invite ends for Cyd');
    expect(await refusal(r.guilds.accept(cyd.characterId, cydInvite))).toBe(
      'guilds.error.invite_gone',
    );
    expect(r.guilds.guildOf(cyd.characterId)).toBeUndefined();
    // No longer of the rank to invite: the invite Bob sent before is refused.
    await team(ann, bob);
    await r.guilds.invite(bob.characterId, 'Dee');
    await settings({ minLevel: 1, inviteRank: 1 });
    expect(
      await refusal(r.guilds.accept(dee.characterId, r.guilds.latestInvite(dee.characterId)!)),
    ).toBe('guilds.error.invite_gone');
    expect(r.guilds.guildOf(dee.characterId)).toBeUndefined();
  });

  it('a guild of two places is full after the first accept', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    const cyd = await join(ts, 'cyd@example.com', clients);
    await settings({ minLevel: 1, startSlots: 2 });
    await give(ann, 50_000);
    await r.guilds.create(ann.characterId, NAME);
    await r.guilds.invite(ann.characterId, 'Bob');
    await r.guilds.invite(ann.characterId, 'Cyd');
    await r.guilds.accept(bob.characterId, r.guilds.latestInvite(bob.characterId)!);
    expect(
      await refusal(r.guilds.accept(cyd.characterId, r.guilds.latestInvite(cyd.characterId)!)),
    ).toBe('guilds.error.full');
  });
});

describe('leaving, removing, disbanding', () => {
  it('each goes with its events and news, and a disband needs the name typed again', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    const cyd = await join(ts, 'cyd@example.com', clients);
    await found(ann);
    await team(ann, bob);
    refreshFacts();
    await ticksUntil(ts, () => factOn(cyd, bob, 'guild') === NAME, 'the line on Bob');
    await ticksUntil(ts, () => bob.heard.channels.includes('guild'), 'the channel');

    await r.guilds.leave(bob.characterId);
    expect(events).toContain(`left:${bob.characterId}`);
    refreshFacts();
    await ticksUntil(ts, () => factOn(cyd, bob, 'guild') === undefined, 'the line goes');
    await ticksUntil(ts, () => !bob.heard.channels.includes('guild'), 'the channel goes');
    await ticksUntil(ts, () => lastState(ann)?.members.length === 1, 'one member left');

    await team(ann, bob);
    expect(await refusal(r.guilds.leave(ann.characterId))).toBe('guilds.error.master_leaves');
    expect(await refusal(r.guilds.kick(bob.characterId, ann.characterId))).toBe(
      'guilds.error.not_allowed',
    );
    await r.guilds.kick(ann.characterId, bob.characterId);
    await ticksUntil(ts, () => heardLine(bob, 'guilds.notice.removed'), 'removed');
    expect(r.guilds.guildOf(bob.characterId)).toBeUndefined();

    await team(ann, cyd);
    ann.say('map', '/gdisband Owls');
    await ticksUntil(ts, () => heardLine(ann, 'guilds.error.confirm_name'), 'confirm the name');
    events = [];
    ann.say('map', '/gdisband night owls');
    await ticksUntil(ts, () => r.guilds.guildOf(ann.characterId) === undefined, 'disbanded');
    expect(events.sort()).toEqual([`left:${ann.characterId}`, `left:${cyd.characterId}`].sort());
    for (const p of [ann, cyd]) {
      await ticksUntil(ts, () => lastState(p)?.id === 0, `${p.name} has no guild`);
    }
    expect(await ts.server.db.query('SELECT 1 FROM guilds_defs')).toEqual([]);
    expect(await ts.server.db.query('SELECT 1 FROM guilds_members')).toEqual([]);
    const log = await ts.server.db.query<{ kind: string }>('SELECT kind FROM guilds_log');
    expect(log.map((l) => l.kind)).toContain('disbanded');
    // The name is free again; a master alone leaving ends the guild.
    await give(ann, 50_000);
    await r.guilds.create(ann.characterId, NAME);
    await r.guilds.leave(ann.characterId);
    expect(r.guilds.guildOf(ann.characterId)).toBeUndefined();
    expect(await ts.server.db.query('SELECT 1 FROM guilds_defs')).toEqual([]);
  });
});

describe('what a refusal tells the player', () => {
  it('a master who cannot leave is told to hand the guild over or disband it (b77c)', () => {
    const text = ERROR_STRINGS['guilds.error.master_leaves']!;
    expect(text).toMatch(/hand/i);
    expect(text).toMatch(/disband/i);
  });
});

describe('ranks', () => {
  it('with kickRank 5, a rank-5 member removes neither another rank-5 member nor the master', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    const cyd = await join(ts, 'cyd@example.com', clients);
    await found(ann);
    await team(ann, bob);
    await team(ann, cyd);
    await settings({ minLevel: 1, kickRank: 5 });
    expect(await refusal(r.guilds.kick(bob.characterId, cyd.characterId))).toBe(
      'guilds.error.outranks',
    );
    expect(await refusal(r.guilds.kick(bob.characterId, ann.characterId))).toBe(
      'guilds.error.outranks',
    );
    expect(r.guilds.guildOf(ann.characterId)).toMatchObject({ rank: 1 });
    expect(r.guilds.guildOf(cyd.characterId)).toMatchObject({ rank: 5 });
  });
});

describe('ranks, rights, handing over and the notice (b77c)', () => {
  it('a rank is given only below the giver, with the right, and is kept in the tables', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    const cyd = await join(ts, 'cyd@example.com', clients);
    await found(ann);
    await team(ann, bob);
    await team(ann, cyd);
    // A rank-5 member has no right to change ranks by default.
    expect(await refusal(r.guilds.setRank(bob.characterId, cyd.characterId, 4))).toBe(
      'guilds.error.not_allowed',
    );
    expect(await refusal(r.guilds.setRank(ann.characterId, bob.characterId, 1))).toBe(
      'guilds.error.bad_rank',
    );
    await r.guilds.setRank(ann.characterId, bob.characterId, 2);
    expect(r.guilds.guildOf(bob.characterId)).toMatchObject({ rank: 2 });
    // Rank 2 may now change ranks, but only below itself, and never the master's.
    expect(await refusal(r.guilds.setRank(bob.characterId, cyd.characterId, 2))).toBe(
      'guilds.error.bad_rank',
    );
    expect(await refusal(r.guilds.setRank(bob.characterId, ann.characterId, 3))).toBe(
      'guilds.error.outranks',
    );
    await r.guilds.setRank(bob.characterId, cyd.characterId, 3);
    const rows = await ts.server.db.query<{ rank: number }>(
      'SELECT rank FROM guilds_members WHERE character_id = $1',
      [cyd.characterId],
    );
    expect(Number(rows[0]!.rank)).toBe(3);
    await ticksUntil(ts, () => lastState(cyd)?.rank === 3, 'the state');
    expect(heardLine(cyd, 'guilds.notice.promoted')).toBe(true);
  });

  it('the master hands the guild over, becomes rank 2, and may then leave', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await found(ann);
    await team(ann, bob);
    expect(await refusal(r.guilds.handOver(bob.characterId, ann.characterId))).toBe(
      'guilds.error.not_allowed',
    );
    expect(await refusal(r.guilds.handOver(ann.characterId, ann.characterId))).toBe(
      'guilds.error.self',
    );
    await r.guilds.handOver(ann.characterId, bob.characterId);
    expect(r.guilds.guildOf(bob.characterId)).toMatchObject({ rank: 1 });
    expect(r.guilds.guildOf(ann.characterId)).toMatchObject({ rank: 2 });
    const masters = await ts.server.db.query<{ character_id: string }>(
      'SELECT character_id FROM guilds_members WHERE rank = 1',
    );
    expect(masters.map((m) => Number(m.character_id))).toEqual([bob.characterId]);
    await r.guilds.leave(ann.characterId);
    expect(r.guilds.guildOf(ann.characterId)).toBeUndefined();
  });

  it('the master names the ranks and sets their rights; the rights decide who may invite', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    const cyd = await join(ts, 'cyd@example.com', clients);
    await found(ann);
    await team(ann, bob);
    expect(await refusal(r.guilds.invite(bob.characterId, cyd.name))).toBe(
      'guilds.error.not_allowed',
    );
    expect(
      await refusal(r.guilds.setRanks(bob.characterId, ['', '', '', '', ''], [0, 0, 0, 0, 0])),
    ).toBe('guilds.error.not_allowed');
    expect(
      await refusal(
        r.guilds.setRanks(ann.characterId, ['', 'Admin', '', '', 'GM Helper'], [0, 0, 0, 0, 1]),
      ),
    ).toBe('guilds.error.rank_name_invalid');
    // Rank 5 "Recruit" may invite (bit 1); rank 1's rights stay all whatever is sent.
    await r.guilds.setRanks(ann.characterId, ['x', 'Officer', '', '', 'Recruit'], [0, 15, 0, 0, 1]);
    await ticksUntil(ts, () => lastState(bob)?.rankNames[4] === 'Recruit', 'the state');
    expect(lastState(bob)!.rankNames[0]).toBe('');
    expect(lastState(bob)!.rights[0]).toBe(63);
    await r.guilds.invite(bob.characterId, cyd.name);
    await r.guilds.accept(cyd.characterId, r.guilds.latestInvite(cyd.characterId)!);
    expect(r.guilds.guildOf(cyd.characterId)?.name).toBe(NAME);
    // Read back after a restart of the guild rows.
    const [row] = await ts.server.db.query<{ rank_names: string[]; rights: number[] }>(
      'SELECT rank_names, rights FROM guilds_defs',
    );
    expect(row!.rank_names[4]).toBe('Recruit');
    expect(row!.rights.map(Number)).toEqual([63, 15, 0, 0, 1]);
  });

  it('the notice: with the right, one line, at most noticeLength, through the word filter', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await found(ann);
    await team(ann, bob);
    await settings({ minLevel: 1, noticeLength: 20 });
    expect(await refusal(r.guilds.setNotice(bob.characterId, 'hi'))).toBe(
      'guilds.error.not_allowed',
    );
    expect(await refusal(r.guilds.setNotice(ann.characterId, 'x'.repeat(21)))).toBe(
      'guilds.error.notice_long',
    );
    // Chat's word filter has the last word, as for mail.
    expect(await refusal(r.guilds.setNotice(ann.characterId, `a ${CHAT_BLOCKED} b`))).toBe(
      'guilds.error.notice_blocked',
    );
    await r.guilds.setNotice(ann.characterId, 'Raid at\nnine');
    await ticksUntil(ts, () => lastState(bob)?.notice === 'Raid at nine', 'the state');
    expect(heardLine(bob, 'guilds.notice.notice')).toBe(true);
  });
});

describe('places (b77e)', () => {
  it('the master buys places at a rising price up to the most, with the gold taken', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await found(ann);
    await team(ann, bob);
    await settings({ minLevel: 1, slotFee: 1000, slotStep: 5, maxSlots: 18 });
    expect(await refusal(r.guilds.buySlots(bob.characterId))).toBe('guilds.error.not_allowed');
    expect(await refusal(r.guilds.buySlots(ann.characterId))).toBe('guilds.error.slot_fee');
    await give(ann, 3000);
    await ticksUntil(ts, () => lastState(ann)?.slotPrice === 1000, 'the state');
    await r.guilds.buySlots(ann.characterId);
    expect(r.guilds.guildOf(ann.characterId)!.slots).toBe(15);
    expect(await gold(ann)).toBe(2000);
    await r.guilds.buySlots(ann.characterId);
    expect(r.guilds.guildOf(ann.characterId)!.slots).toBe(18);
    expect(await gold(ann)).toBe(0);
    expect(await refusal(r.guilds.buySlots(ann.characterId))).toBe('guilds.error.max_slots');
    await ticksUntil(
      ts,
      () => lastState(bob)?.slots === 18 && lastState(bob)?.slotPrice === 0,
      'the state',
    );
  });
});

describe('the master away or changing side (b77d)', () => {
  it('a master away longer than awayDays passes the guild to the best rank who played', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    const cyd = await join(ts, 'cyd@example.com', clients);
    await found(ann);
    await team(ann, bob);
    await team(ann, cyd);
    await r.guilds.setRank(ann.characterId, cyd.characterId, 2);
    const away = (p: Player) =>
      ticksUntil(
        ts,
        () => lastState(bob)?.members.find((m) => m.id === p.characterId)?.online === false,
        'away',
      );
    ann.client.close();
    await away(ann);
    const day = 86_400_000;
    await ts.server.db.query(
      "UPDATE characters SET last_login = now() - interval '40 days' WHERE id = $1",
      [ann.characterId],
    );
    // Within the days nothing happens.
    await r.guilds.checkAway(Date.now() - 20 * day);
    expect(r.guilds.guildOf(ann.characterId)).toMatchObject({ rank: 1 });
    await r.guilds.checkAway();
    expect(r.guilds.guildOf(cyd.characterId)).toMatchObject({ rank: 1 });
    expect(r.guilds.guildOf(ann.characterId)).toMatchObject({ rank: 2 });
    await ticksUntil(ts, () => heardLine(bob, 'guilds.notice.master_away'), 'the state');
    // Off (0): never.
    await settings({ minLevel: 1, awayDays: 0 });
    await ts.server.db.query(
      "UPDATE characters SET last_login = now() - interval '400 days' WHERE id = $1",
      [cyd.characterId],
    );
    cyd.client.close();
    await away(cyd);
    await r.guilds.checkAway();
    expect(r.guilds.guildOf(cyd.characterId)).toMatchObject({ rank: 1 });
  });

  it('follows its master’s side: members of the other side leave, those with none stay (owner, 18 November)', async () => {
    await boot({ sides: true });
    await ts.server.settings.set('factions', { minLevel: 1 });
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    const cyd = await join(ts, 'cyd@example.com', clients);
    // An island guild: nobody has a side yet.
    await found(ann);
    await team(ann, bob);
    await team(ann, cyd);
    // Cyd picks a side while the master has none: the guild has no side to leave yet.
    await r.factions!.choose(cyd.characterId, 2);
    await settle(ts, 2);
    expect(r.guilds.guildOf(cyd.characterId)?.name).toBe(NAME);
    // The master picks the other side: the guild follows her; Cyd leaves, Bob (no side) stays.
    await r.factions!.choose(ann.characterId, 1);
    await ticksUntil(ts, () => r.guilds.guildOf(cyd.characterId) === undefined, 'Cyd removed');
    expect(r.guilds.guildOf(bob.characterId)?.name).toBe(NAME);
    await ticksUntil(ts, () => heardLine(bob, 'guilds.notice.side_follow'), 'the notice');
    // Bob then picks the other side too: he leaves.
    await r.factions!.choose(bob.characterId, 2);
    await ticksUntil(ts, () => r.guilds.guildOf(bob.characterId) === undefined, 'Bob removed');
    expect(r.guilds.guildOf(ann.characterId)?.rank).toBe(1);
  });
});

describe('the Guild Center (owner, 18 November)', () => {
  it('founds and applies only at the center, lists only the side, and an officer accepts', async () => {
    await boot({ sides: true });
    await ts.server.settings.set('factions', { minLevel: 1 });
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    const cyd = await join(ts, 'cyd@example.com', clients);
    await ts.server.settings.set('guilds', { minLevel: 1, createFee: 0 });
    await settle(ts, 2);
    for (const [p, side] of [
      [ann, 1],
      [bob, 1],
      [cyd, 2],
    ] as const) {
      await r.factions!.choose(p.characterId, side);
    }
    expect(await refusal(r.guilds.create(ann.characterId, NAME))).toBe('guilds.error.center');
    await r.guilds.openCenter(ann.characterId);
    await r.guilds.create(ann.characterId, NAME);
    const id = r.guilds.guildOf(ann.characterId)!.id;
    // Applying needs the center too; the other side cannot.
    expect(await refusal(r.guilds.apply(bob.characterId, id, 'hi'))).toBe('guilds.error.center');
    await r.guilds.openCenter(bob.characterId);
    await r.guilds.openCenter(cyd.characterId);
    expect(await refusal(r.guilds.apply(cyd.characterId, id, ''))).toBe(
      'guilds.error.wrong_faction',
    );
    await r.guilds.apply(bob.characterId, id, 'hi');
    expect(await refusal(r.guilds.apply(bob.characterId, id, ''))).toBe('guilds.error.applied');
    await ticksUntil(
      ts,
      () => ann.heard.states.at(-1)?.applications.length === 1,
      'the application shown',
    );
    expect(ann.heard.states.at(-1)!.applications[0]).toMatchObject({
      id: bob.characterId,
      note: 'hi',
    });
    // Bob, a joiner, may not answer; Ann accepts.
    await r.guilds.answer(ann.characterId, bob.characterId, true);
    expect(r.guilds.guildOf(bob.characterId)?.name).toBe(NAME);
    expect(await refusal(r.guilds.answer(ann.characterId, bob.characterId, true))).toBe(
      'guilds.error.no_application',
    );
  });
});

describe('the symbol (b77h)', () => {
  /** 16x16 RGBA: one red pixel at (x, y), the rest clear. */
  const dot = (x = 0, y = 0) => {
    const px = new Uint8Array(1024);
    px.set([200, 10, 10, 255], (y * 16 + x) * 4);
    return Buffer.from(px).toString('base64');
  };
  it('is drawn with the right, checked, paid for, waits its hours, and reaches name tags', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await found(ann);
    await team(ann, bob);
    await settings({ minLevel: 1, symbolFee: 500, symbolHours: 24 });
    expect(await refusal(r.guilds.setSymbol(bob.characterId, dot()))).toBe(
      'guilds.error.not_allowed',
    );
    // Not 16x16, half-clear, or clear with colour left in it: refused.
    const bad = [
      Buffer.alloc(1020).toString('base64'),
      Buffer.from(new Uint8Array(1024).fill(128)).toString('base64'),
      Buffer.from(Uint8Array.from({ length: 1024 }, (_, i) => (i % 4 === 0 ? 9 : 0))).toString(
        'base64',
      ),
      'not base64!',
    ];
    for (const b of bad) {
      expect(await refusal(r.guilds.setSymbol(ann.characterId, b))).toBe(
        'guilds.error.symbol_invalid',
      );
    }
    expect(await refusal(r.guilds.setSymbol(ann.characterId, dot()))).toBe(
      'guilds.error.symbol_fee',
    );
    await give(ann, 600);
    await r.guilds.setSymbol(ann.characterId, dot());
    expect(await gold(ann)).toBe(100);
    const hash = r.guilds.symbolFact(bob.characterId)!;
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
    expect(r.guilds.symbolPixels(hash)).toBe(dot());
    await ticksUntil(ts, () => lastState(bob)?.symbol === hash, 'the state');
    expect(lastState(ann)!.symbolWait).toBeGreaterThan(23 * 3600);
    await refreshFacts();
    await ticksUntil(ts, () => factOn(bob, ann, 'guildSymbol') === hash, 'the name tag');
    // Within its hours: refused; after them, a new one (version 2).
    await give(ann, 500);
    expect(await refusal(r.guilds.setSymbol(ann.characterId, dot(1)))).toBe(
      'guilds.error.symbol_soon',
    );
    await r.guilds.setSymbol(ann.characterId, dot(1), Date.now() + 25 * 3_600_000);
    const [row] = await ts.server.db.query<{ version: number; editor_id: string }>(
      'SELECT version, editor_id FROM guilds_symbols',
    );
    expect(Number(row!.version)).toBe(2);
    expect(Number(row!.editor_id)).toBe(ann.characterId);
  });

  it('a GM resets it or blocks the guild; symbols off hides it', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    await found(ann);
    await settings({ minLevel: 1, symbolFee: 0 });
    await r.guilds.setSymbol(ann.characterId, dot());
    const id = r.guilds.guildOf(ann.characterId)!.id;
    const console_ = { kind: 'console', roles: [] } as unknown as Caller;
    await ts.server.commands.execute('guilds.symbol-block', { name: NAME }, console_);
    expect(await refusal(r.guilds.setSymbol(ann.characterId, dot(2), Date.now() + 1e9))).toBe(
      'guilds.error.symbol_blocked',
    );
    await ts.server.commands.execute('guilds.symbol-reset', { guild: id }, console_);
    expect(r.guilds.symbolFact(ann.characterId)).toBeUndefined();
    expect(await ts.server.db.query('SELECT 1 FROM guilds_symbols')).toHaveLength(0);
    await ts.server.commands.execute(
      'guilds.symbol-block',
      { guild: id, blocked: false },
      console_,
    );
    await r.guilds.setSymbol(ann.characterId, dot(3));
    expect(r.guilds.symbolFact(ann.characterId)).toBeDefined();
    await settings({ minLevel: 1, symbols: false });
    expect(r.guilds.symbolFact(ann.characterId)).toBeUndefined();
    expect(await refusal(r.guilds.setSymbol(ann.characterId, dot(4)))).toBe(
      'guilds.error.symbols_off',
    );
  });
});

describe('guild points and skills (b77f, b77g)', () => {
  it('members earn points; a rank with the right buys skill levels; members get the stat', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await found(ann);
    await team(ann, bob);
    await settings({ minLevel: 1, pointsPerLevel: 7, pointsPerQuest: 4, maxPoints: 40 });
    const attack = (p: Player) => r.chars.stats.value(p.characterId, 'attack');
    expect(attack(bob)).toBe(0);
    r.ctx.events.emit(standardEvents.characterLeveled, {
      characterId: bob.characterId,
      level: 2,
      previousLevel: 1,
    });
    r.ctx.events.emit(standardEvents.questCompleted, { characterId: bob.characterId, questId: 1 });
    await ticksUntil(ts, () => (lastState(ann)?.points ?? 0) >= 7 + 4, 'points');
    const points = lastState(ann)!.points;
    const [row] = await ts.server.db.query<{ points: number }>('SELECT points FROM guilds_defs');
    expect(Number(row!.points)).toBe(points);
    expect(lastState(ann)!.skills).toEqual([
      { key: 'might', name: 'Might', description: '', level: 0, max: 2, cost: 10 },
    ]);
    // A Member has no skills right; a missing skill is refused.
    expect(await refusal(r.guilds.learnSkill(bob.characterId, 'might'))).toBe(
      'guilds.error.not_allowed',
    );
    expect(await refusal(r.guilds.learnSkill(ann.characterId, 'nope'))).toBe(
      'guilds.error.no_skill',
    );
    await r.guilds.learnSkill(ann.characterId, 'might');
    expect(attack(bob)).toBe(3);
    expect(attack(ann)).toBe(3);
    // Level 2 costs 20: more than is left until enough is earned, capped at maxPoints.
    for (let i = 0; i < 10; i++) await r.guilds.earn(bob.characterId, 'quest');
    await ticksUntil(ts, () => lastState(ann)?.points === 40, 'capped');
    await r.guilds.learnSkill(ann.characterId, 'might');
    expect(attack(bob)).toBe(6);
    expect(await refusal(r.guilds.learnSkill(ann.characterId, 'might'))).toBe(
      'guilds.error.skill_max',
    );
    // Leaving takes the skill away; the switch off takes it from everyone.
    await r.guilds.leave(bob.characterId);
    expect(attack(bob)).toBe(0);
    await settings({ minLevel: 1, enabled: false });
    expect(attack(ann)).toBe(0);
    await settings({ minLevel: 1, enabled: true });
    expect(attack(ann)).toBe(6);
  });
});

describe('a master who goes', () => {
  it('a purge passes the mastership in the tables and reads the guild again', async () => {
    await boot();
    const ann = await account(ts, 'ann@example.com');
    const bob = await account(ts, 'bob@example.com');
    const cyd = await account(ts, 'cyd@example.com');
    // Written behind the running server: Ann the master, Cyd joined first, Bob (rank 2) later.
    const [g] = await ts.server.db.query<{ id: string }>(
      "INSERT INTO guilds_defs (game_id, name, slots) VALUES ($1, 'Old Guard', 10) RETURNING id",
      [r.ctx.gameId],
    );
    const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s));
    for (const [id, rank, when] of [
      [ann.characterId, 1, 0],
      [cyd.characterId, 5, 1],
      [bob.characterId, 2, 2],
    ] as const) {
      await ts.server.db.query(
        'INSERT INTO guilds_members (character_id, guild_id, rank, joined_at) VALUES ($1, $2, $3, $4)',
        [id, g!.id, rank, at(when)],
      );
    }
    await ts.server.db.query(
      "INSERT INTO guilds_log (guild_id, kind, character_id, other_id) VALUES ($1, 'joined', $2, $3)",
      [g!.id, bob.characterId, ann.characterId],
    );
    emitGone('purged', ann.characterId);
    await ticksUntil(
      ts,
      () => r.guilds.guildOf(bob.characterId)?.rank === 1,
      'Bob is the master in memory',
    );
    const ranks = await ts.server.db.query<{ character_id: string; rank: number }>(
      'SELECT character_id, rank FROM guilds_members ORDER BY rank',
    );
    expect(ranks.map((x) => [Number(x.character_id), x.rank])).toEqual([
      [bob.characterId, 1],
      [cyd.characterId, 5],
    ]);
    const log = await ts.server.db.query<{ kind: string }>('SELECT kind FROM guilds_log');
    expect(log.map((l) => l.kind)).toContain('master');
    const named = await ts.server.db.query(
      'SELECT 1 FROM guilds_log WHERE character_id = $1 OR other_id = $1',
      [ann.characterId],
    );
    expect(named).toEqual([]);
  });

  it('a purge is done when the purge event has been waited for', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await found(ann);
    await team(ann, bob);
    await r.ctx.events.emitAndWait(standardEvents.characterPurged, {
      characterId: bob.characterId,
      accountId: 0,
    });
    // Right after: characters' purge waits for it, so a failure would be retried.
    expect(
      await ts.server.db.query('SELECT 1 FROM guilds_members WHERE character_id = $1', [
        bob.characterId,
      ]),
    ).toEqual([]);
    expect(
      await ts.server.db.query(
        'SELECT 1 FROM guilds_log WHERE character_id = $1 OR other_id = $1',
        [bob.characterId],
      ),
    ).toEqual([]);
  });

  it('a guild whose only member is deleted ends, and its name is free', async () => {
    await boot();
    const eve = await join(ts, 'eve@example.com', clients);
    const ann = await join(ts, 'ann@example.com', clients);
    await found(eve, 'Lone Wolves');
    emitGone('deleted', eve.characterId);
    await ticksUntil(ts, () => r.guilds.all().length === 0, 'the guild ends');
    await give(ann, 50_000);
    await r.guilds.create(ann.characterId, 'Lone Wolves');
  });
});

describe('a guild read again', () => {
  it('keeps every member in the guild group while the tables are read again', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    const cy = await join(ts, 'cyd@example.com', clients);
    await found(ann);
    await team(ann, bob);
    await team(ann, cy);
    const real = ts.server.db.query.bind(ts.server.db);
    const during: (string | undefined)[] = [];
    vi.spyOn(ts.server.db, 'query').mockImplementation(((sql: string, ...rest: unknown[]) => {
      // The guild is read again: a chat line to the guild must still find the others.
      if (
        /guilds_defs d JOIN guilds_members m ON m.guild_id = d.id[\s\S]*WHERE d.id = \$1/.test(sql)
      ) {
        during.push(r.guilds.group(ann.characterId)?.id, r.guilds.group(bob.characterId)?.id);
      }
      return (real as (...a: unknown[]) => unknown)(sql, ...rest);
    }) as never);
    emitGone('deleted', cy.characterId);
    await ticksUntil(ts, () => during.length > 0, 'the guild is read again');
    await settle(ts, 3);
    expect(during.every((id) => id !== undefined)).toBe(true);
  });
});

describe('a restart', () => {
  it('reads the guild, its members and ranks back; a member entering sees the master away', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await account(ts, 'bob@example.com');
    const bobIn = await join(ts, bob, clients);
    await found(ann);
    await team(ann, bobIn);
    for (const c of clients.splice(0)) c.close();
    await ts.server.stop();
    ts = testServer(modulesFor());
    await ts.server.start();
    expect(r.guilds.guildOf(ann.characterId)).toMatchObject({ name: NAME, rank: 1 });
    expect(r.guilds.guildOf(bob.characterId)).toMatchObject({ name: NAME, rank: 5 });
    const back = await join(ts, bob, clients);
    expect(lastState(back)!.members.map((m) => [m.name, m.rank, m.online])).toEqual([
      ['Ann', 1, false],
      ['Bob', 5, true],
    ]);
  });
});

describe('sides', () => {
  it('a guild stays within its master side', async () => {
    await boot({ sides: true });
    const ann = await join(ts, 'ann@example.com', clients);
    const dee = await join(ts, 'dee@example.com', clients);
    const eve = await join(ts, 'eve@example.com', clients);
    const choose = async (p: Player, faction: number) => {
      await r.chars.progress.setLevel(p.characterId, 10);
      const caller: Caller = {
        kind: 'script',
        roles: [],
        script: {
          runId: 'run',
          source: 'test',
          characterId: p.characterId,
          entity: p.entity,
          spaceId: null,
        },
      };
      await ts.server.commands.execute('faction.choose', { faction }, caller);
    };
    await choose(ann, 1);
    await choose(dee, 2);
    await choose(eve, 1);
    await found(ann);
    expect(await refusal(r.guilds.invite(ann.characterId, 'Dee'))).toBe(
      'guilds.error.wrong_faction',
    );
    await team(ann, eve);
    expect(r.guilds.guildOf(eve.characterId)?.name).toBe(NAME);
  });
});

describe('the switch', () => {
  it('off: nothing can be done and the line, the group and the channel go; on: all back', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    const cyd = await join(ts, 'cyd@example.com', clients);
    await found(ann);
    await team(ann, bob);
    await ticksUntil(ts, () => bob.heard.channels.includes('guild'), 'the channel');
    await settings({ minLevel: 1, enabled: false });
    await give(cyd, 50_000);
    expect(await refusal(r.guilds.create(cyd.characterId, 'Other Owls'))).toBe('guilds.error.off');
    expect(await refusal(r.guilds.invite(ann.characterId, 'Cyd'))).toBe('guilds.error.off');
    refreshFacts();
    await ticksUntil(ts, () => factOn(cyd, bob, 'guild') === undefined, 'no line');
    expect(r.chars.groups.of(bob.characterId, 'guild')).toBeUndefined();
    await ticksUntil(ts, () => !bob.heard.channels.includes('guild'), 'no channel');
    await settings({ minLevel: 1, enabled: true });
    expect(r.guilds.guildOf(bob.characterId)).toMatchObject({ name: NAME, rank: 5 });
    await ticksUntil(ts, () => bob.heard.channels.includes('guild'), 'the channel is back');
    refreshFacts();
    await ticksUntil(ts, () => factOn(cyd, bob, 'guild') === NAME, 'the line is back');
  });
});

describe('slash commands', () => {
  it('/gcreate, /ginvite, /gaccept and /gleave do what the api does; a refusal is a line', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await settings({ minLevel: 1 });
    await give(ann, 50_000);
    ann.say('map', `/gcreate ${NAME}`);
    await ticksUntil(ts, () => r.guilds.guildOf(ann.characterId) !== undefined, '/gcreate');
    ann.say('map', '/ginvite Bob');
    await ticksUntil(ts, () => bob.heard.invited.length > 0, '/ginvite');
    bob.say('map', '/gaccept');
    await ticksUntil(ts, () => r.guilds.guildOf(bob.characterId) !== undefined, '/gaccept');
    bob.say('map', '/gleave');
    await ticksUntil(ts, () => r.guilds.guildOf(bob.characterId) === undefined, '/gleave');
    bob.say('map', '/gleave');
    await ticksUntil(ts, () => heardLine(bob, 'guilds.error.no_guild'), 'a refusal line');
  });
});
