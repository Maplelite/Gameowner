import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import { chatWords } from '../src/index.js';
import { sayMessage } from '../src/client.js';
import type { TestServer } from '../../../tests/support/server.js';
import { until } from '../../../tests/support/wait.js';
import {
  account,
  join,
  reach,
  settle,
  start,
  ticksUntil,
  traders,
  type Player,
} from './support.js';

let ts: TestServer;
const clients: GameClient[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

/** Runs ticks (messages from clients are read in the tick) until the condition holds. */
const ticking = (cond: () => boolean, what: string) =>
  until(
    () => {
      ts.server.runTick();
      return cond();
    },
    3000,
    what,
  );

/** Waits until a player has heard a line whose text includes `text`. */
const hears = (p: Player, text: string, channel?: string) =>
  ticking(
    () => p.heard.lines.some((l) => l.text.includes(text) && (!channel || l.channel === channel)),
    `${p.name} hearing "${text}" (heard ${JSON.stringify(p.heard.lines.map((l) => l.text))}, refused ${JSON.stringify(p.heard.refused)})`,
  );

/** Waits until a player was refused with a key. */
const refused = async (p: Player, key: string, n = 1) => {
  await ticking(
    () => p.heard.refused.filter((r) => r.messageKey === key).length >= n,
    `${p.name} refused ${key} (refused ${JSON.stringify(p.heard.refused)})`,
  );
  return p.heard.refused.filter((r) => r.messageKey === key).at(-1)!;
};

/** Gives the server time to read and deliver anything still on its way. */
const quiet = () => settle(ts, 6);

/**
 * Waits for the gateway's own pace (chat.say: 3 a second, 6 at once) to fill again, so a
 * test that sends many lines tests chat's rules, not the gateway's.
 */
const rest = () => new Promise((r) => setTimeout(r, 2100));

const heardTexts = (p: Player) => p.heard.lines.map((l) => l.text);

/** Moves a player to map 2 and lets the map channel follow it. */
async function toMap2(p: Player) {
  reach.world.moveTo(p.entity, reach.world.field(2).id, { x: 100, y: 100 });
  await settle(ts);
}

async function gm(email: string) {
  await ts.server.executeCommand('accounts.role', { email, role: 'gm' });
}

describe('channels (B7.3)', () => {
  it('map chat reaches everyone on the map with the speaker for the bubble, and nobody elsewhere', async () => {
    ts = await start();
    const ana = await join(ts, 'ana@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    const cat = await join(ts, 'cat@example.com', clients);
    await toMap2(cat);
    ana.say('map', 'Hello there');
    await hears(bob, 'Hello there');
    await hears(ana, 'Hello there');
    const line = bob.heard.lines.find((l) => l.text === 'Hello there')!;
    expect(line).toMatchObject({
      channel: 'map',
      from: ana.characterId,
      name: 'Ana',
      entity: ana.entity,
      key: false,
      to: '',
    });
    expect(line.id).toBeGreaterThan(0);
    await quiet();
    expect(heardTexts(cat)).not.toContain('Hello there');
    // Cat's map has its own channel.
    cat.say('map', 'Anyone here?');
    await hears(cat, 'Anyone here?');
    await quiet();
    expect(heardTexts(ana)).not.toContain('Anyone here?');
    // The line is kept for a report (B7.4b), by its id, with its map.
    expect(reach.chat.lineById(line.id)).toMatchObject({
      text: 'Hello there',
      from: ana.characterId,
      spaceId: reach.world.field(1).id,
    });
    expect(reach.chat.recent({ characterId: cat.characterId }).map((l) => l.text)).toEqual([
      'Anyone here?',
    ]);
  });

  it('world chat reaches every map, and is paced harder than map chat', async () => {
    ts = await start();
    const ana = await join(ts, 'ana@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await toMap2(bob);
    // chat's paces read Date.now: stopped here, a slow machine cannot refill them mid-test.
    const now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    ana.say('world', 'Selling a sword');
    await hears(bob, 'Selling a sword', 'world');
    expect(bob.heard.lines.find((l) => l.text === 'Selling a sword')).toMatchObject({
      name: 'Ana',
      entity: 0,
    });
    // Two at once, then one each 10 s.
    ana.say('world', 'Second');
    await hears(bob, 'Second');
    ana.say('world', 'Third');
    const r = await refused(ana, 'chat.error.too_fast');
    expect(Number(r.params.seconds)).toBe(10);
    // Map chat takes five at once, then refuses the sixth.
    await rest();
    for (const t of ['one', 'two', 'three', 'four', 'five']) ana.say('map', t);
    await hears(ana, 'five', 'map');
    expect(ana.heard.refused.filter((x) => x.messageKey === 'chat.error.too_fast')).toHaveLength(1);
    ana.say('map', 'six');
    await refused(ana, 'chat.error.too_fast', 2);
  });

  it('whispers reach the named player only while online, come back to the sender, answer with /r, and are logged', async () => {
    ts = await start();
    const ana = await join(ts, 'ana@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    const cat = await join(ts, 'cat@example.com', clients);
    const dee = await account(ts, 'dee@example.com');
    ana.say('whisper', 'psst', 'bob');
    await hears(bob, 'psst', 'whisper');
    await hears(ana, 'psst', 'whisper');
    // Bob sees who from; Ana sees her own, to Bob.
    expect(bob.heard.lines.find((l) => l.text === 'psst')).toMatchObject({
      from: ana.characterId,
      name: 'Ana',
      to: 'Bob',
    });
    await quiet();
    expect(heardTexts(cat)).not.toContain('psst');
    // /r answers the last whisperer; /w and /tell whisper too.
    bob.say('map', '/r hi Ana');
    await hears(ana, 'hi Ana', 'whisper');
    cat.say('map', '/tell Ana hey');
    await hears(ana, 'hey', 'whisper');
    ana.say('map', '/r and you');
    await hears(cat, 'and you', 'whisper');
    // Offline (Dee was never in the world), unknown, oneself, and nobody to answer.
    ana.say('whisper', 'there?', 'Dee');
    expect((await refused(ana, 'chat.error.offline')).params).toEqual({ name: 'Dee' });
    ana.say('map', '/w Nobody hello');
    expect((await refused(ana, 'chat.error.offline', 2)).params).toEqual({ name: 'Nobody' });
    ana.say('map', '/w ana me');
    await refused(ana, 'chat.error.whisper_self');
    const eve = await join(ts, 'eve@example.com', clients);
    eve.say('map', '/r hello');
    await refused(eve, 'chat.error.no_reply');
    // Bob leaves: whispers to him are refused (offline mail is B6.4).
    const left = new Promise<void>((resolve) => bob.client.onClose(() => setTimeout(resolve, 50)));
    bob.client.close();
    await left;
    await settle(ts);
    ana.say('whisper', 'still there?', 'Bob');
    await refused(ana, 'chat.error.offline', 3);
    expect(dee.characterId).toBeGreaterThan(0);
    // Logged for reports, sender and target.
    const log = await ts.server.db.query<{ character_id: string; target_id: string; text: string }>(
      'SELECT character_id, target_id, text FROM chat_whisper_log ORDER BY id',
    );
    expect(log.map((r) => [Number(r.character_id), Number(r.target_id), r.text])).toEqual([
      [ana.characterId, bob.characterId, 'psst'],
      [bob.characterId, ana.characterId, 'hi Ana'],
      [cat.characterId, ana.characterId, 'hey'],
      [ana.characterId, cat.characterId, 'and you'],
    ]);
  });

  it('a group kind in characters’ groups is a channel for its members only, with its command (D4)', async () => {
    ts = await start();
    const ana = await join(ts, 'ana@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    const cat = await join(ts, 'cat@example.com', clients);
    const ids = (p: Player) => p.heard.channels.at(-1)!.map((c) => c.id);
    // Nobody is in a party: no party channel in the chat box.
    expect(ids(ana)).toEqual(['map', 'world', 'whisper', 'system']);
    ana.say('party', 'hello party');
    expect((await refused(ana, 'chat.error.no_group')).params).toEqual({ channel: 'Party' });
    // Ana and Bob are in a party (as parties will provide, B7.5); Cat is not.
    reach.parties.set('7', [ana.characterId, bob.characterId]);
    await toMap2(bob);
    // A module tells chat a group came; the party events do the same.
    reach.chat.refresh(ana.characterId);
    await ticking(() => ids(ana).includes('party'), 'party channel');
    expect(ana.heard.channels.at(-1)!.find((c) => c.id === 'party')).toEqual({
      id: 'party',
      label: 'chat.channel.party',
      color: '#7fd6ff',
      command: 'p',
      speak: true,
    });
    ana.say('party', 'to the boss');
    await hears(bob, 'to the boss', 'party');
    bob.say('map', '/p on my way');
    await hears(ana, 'on my way', 'party');
    await quiet();
    expect(heardTexts(cat)).not.toContain('to the boss');
    expect(heardTexts(cat)).not.toContain('on my way');
    cat.say('map', '/p let me in');
    await refused(cat, 'chat.error.no_group');
    // An offline member is skipped, never an error.
    reach.parties.set('7', [ana.characterId, bob.characterId, 999_999]);
    ana.say('party', 'still fine');
    await hears(bob, 'still fine');
  });

  it('takes a module’s own channel and slash commands; GM-only ones exist only for GMs; /help lists what the player may use', async () => {
    ts = await start();
    const ana = await join(ts, 'ana@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    // /roll is the probe module's, answered to the player alone.
    ana.say('map', '/roll');
    await hears(ana, 'probe.roll');
    expect(ana.heard.lines.find((l) => l.text === 'probe.roll')).toMatchObject({
      channel: 'system',
      key: true,
      params: [
        { key: 'name', value: 'Ana' },
        { key: 'value', value: '1' },
      ],
    });
    await quiet();
    expect(heardTexts(bob)).not.toContain('probe.roll');
    // A GM-only command is unknown to a player, and /help does not list it.
    ana.say('map', '/smite');
    expect((await refused(ana, 'chat.error.unknown_command')).params).toEqual({
      command: 'smite',
    });
    ana.say('map', '/help');
    await hears(ana, 'chat.usage.help');
    await quiet();
    const help = heardTexts(ana).filter((t) => t.startsWith('chat.') || t.startsWith('probe.'));
    expect(help).toContain('chat.usage.whisper');
    expect(help).toContain('probe.usage.roll');
    expect(help).not.toContain('probe.usage.smite');
    expect(help).not.toContain('chat.usage.mute');
    ana.say('map', '/nonsense');
    await refused(ana, 'chat.error.unknown_command', 2);
    // The module's channel: only its traders see it and speak; the rest are refused.
    ana.say('trade', 'wts sword');
    await refused(ana, 'chat.error.no_channel');
    traders.add(ana.characterId);
    traders.add(bob.characterId);
    reach.chat.refresh(ana.characterId);
    await ticking(() => ana.heard.channels.at(-1)!.some((c) => c.id === 'trade'), 'trade channel');
    ana.say('map', '/trade wts sword');
    await hears(bob, 'wts sword', 'trade');
    // Unknown channels are refused.
    await rest();
    ana.say('nowhere', 'hello');
    await refused(ana, 'chat.error.no_channel', 2);
  });

  it('sends system notices to the characters named, one map, or everyone', async () => {
    ts = await start();
    const ana = await join(ts, 'ana@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await toMap2(bob);
    reach.chat.notice([bob.characterId], 'probe.notice.one');
    await hears(bob, 'probe.notice.one', 'system');
    reach.chat.notice({ spaceId: reach.world.field(1).id }, 'probe.notice.map', { n: 2 });
    await hears(ana, 'probe.notice.map');
    expect(ana.heard.lines.find((l) => l.text === 'probe.notice.map')).toMatchObject({
      from: 0,
      key: true,
      params: [{ key: 'n', value: '2' }],
    });
    expect(
      (await ts.server.executeCommand('chat.announce', { text: 'Restart in 5 minutes' })).ok,
    ).toBe(true);
    await hears(ana, 'chat.notice.announce');
    await hears(bob, 'chat.notice.announce');
    await quiet();
    expect(heardTexts(ana)).not.toContain('probe.notice.one');
    expect(heardTexts(bob)).not.toContain('probe.notice.map');
    // Nobody speaks in the system channel.
    ana.say('system', 'I am the server');
    await refused(ana, 'chat.error.no_channel');
  });

  it('keeps a test play’s characters and the players apart in world chat, whispers and group channels (B4.8b)', async () => {
    ts = await start();
    const ana = await join(ts, 'ana@example.com', clients);
    const maya = await account(ts, 'maya@example.com');
    await ts.server.executeCommand('accounts.role', {
      email: 'maya@example.com',
      role: 'designer',
    });
    const res = await fetch(ts.server.url('/api/sessions/test-plays'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: maya.cookie },
      body: JSON.stringify({ map: 1, x: 160, y: 160 }),
    });
    expect(res.status).toBe(200);
    const { testPlay } = (await res.json()) as {
      testPlay: { characterId: number; name: string };
    };
    const tester = await join(ts, { ...maya, characterId: testPlay.characterId }, clients);
    tester.say('world', 'testing the world');
    await hears(tester, 'testing the world');
    ana.say('world', 'live world');
    await hears(ana, 'live world');
    await quiet();
    expect(heardTexts(ana)).not.toContain('testing the world');
    expect(heardTexts(tester)).not.toContain('live world');
    ana.say('whisper', 'hi', testPlay.name);
    await refused(ana, 'chat.error.offline');
    tester.say('whisper', 'hi', 'Ana');
    await refused(tester, 'chat.error.offline');
    // A group that names both (no group provider should, parties refuses it) still carries
    // nothing across: each side hears its own lines only.
    reach.parties.set('9', [ana.characterId, testPlay.characterId]);
    await rest();
    ana.say('party', 'live party line');
    await hears(ana, 'live party line', 'party');
    tester.say('party', 'test party line');
    await hears(tester, 'test party line', 'party');
    await quiet();
    expect(heardTexts(tester)).not.toContain('live party line');
    expect(heardTexts(ana)).not.toContain('test party line');
  });
});

describe('moderation (B7.3)', () => {
  it('refuses repeats and flags a player who keeps flooding for staff, without muting', async () => {
    ts = await start();
    await ts.server.settings.set('chat', { floodFlag: 3, map: { perSecond: 0.01, burst: 2 } });
    const ana = await join(ts, 'ana@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    // The same line a fourth time within 30 s is refused (in any case).
    for (const t of ['buy gold here', 'Buy gold here', 'buy gold here', 'BUY GOLD HERE']) {
      ana.say('whisper', t, 'Bob');
    }
    await refused(ana, 'chat.error.repeat');
    await quiet();
    expect(bob.heard.lines.filter((l) => /buy gold here/i.test(l.text))).toHaveLength(3);
    // Too fast: refused each time; the third refusal in a minute flags once.
    await rest();
    ana.say('map', 'one');
    ana.say('map', 'two');
    await hears(bob, 'two');
    for (const t of ['three', 'four', 'five', 'six']) ana.say('map', t);
    await refused(ana, 'chat.error.too_fast', 4);
    await ticking(() => reach.flags.some((f) => f.kind === 'chat.flood'), 'flood flag');
    expect(reach.flags.filter((f) => f.kind === 'chat.flood')).toEqual([
      expect.objectContaining({
        characterId: ana.characterId,
        detail: { refused: 3, channel: 'map' },
      }),
    ]);
    await quiet();
    expect(heardTexts(bob)).not.toContain('three');
    // Not muted: whispers still go.
    await rest();
    ana.say('whisper', 'sorry', 'Bob');
    await hears(bob, 'sorry');
  });

  it('counts a client flooding chat.say past the gateway’s pace into its flood score (core.flood, as security stores it)', async () => {
    ts = await start(undefined, undefined, { flagViolations: 4 });
    const ana = await join(ts, 'ana@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    // Twelve in one frame: six pass the gateway (chat then paces them), six are violations.
    for (let i = 0; i < 12; i++) {
      ana.client.send(sayMessage, { channel: 'map', to: '', text: `spam ${i}` });
    }
    ana.client.flush();
    await ticking(() => reach.flags.some((f) => f.kind === 'core.flood'), 'core.flood');
    expect(reach.flags.find((f) => f.kind === 'core.flood')).toMatchObject({
      characterId: ana.characterId,
      detail: { counts: { 'rate limit on chat.say': expect.any(Number) } },
    });
    await quiet();
    expect(bob.heard.lines.filter((l) => l.text.startsWith('spam'))).toHaveLength(5);
  });

  it('a GM mute stops every channel for every character of the account until it ends, and they still read', async () => {
    ts = await start();
    // Ana is a GM (the gm role has gm.*, so gm.chat).
    const anaAccount = await account(ts, 'ana@example.com');
    await gm('ana@example.com');
    const gmAna = await join(ts, anaAccount, clients);
    const ana = gmAna;
    const bob = await join(ts, 'bob@example.com', clients);
    reach.parties.set('1', [ana.characterId, bob.characterId]);
    // A player cannot mute: to Bob the command does not exist.
    bob.say('map', '/mute Ana 10 rude');
    await refused(bob, 'chat.error.unknown_command');
    gmAna.say('map', '/mute bob 10 spamming');
    await hears(gmAna, 'chat.notice.mute_done');
    await hears(bob, 'chat.notice.muted');
    expect(bob.heard.lines.find((l) => l.text === 'chat.notice.muted')!.params).toEqual([
      { key: 'minutes', value: '10' },
    ]);
    for (const [channel, to] of [
      ['map', ''],
      ['world', ''],
      ['whisper', 'Ana'],
      ['party', ''],
    ] as const) {
      bob.say(channel, `muted ${channel}`, to);
    }
    bob.say('map', '/me waves');
    await refused(bob, 'chat.error.muted', 5);
    expect(Number(bob.heard.refused.at(-1)!.params.minutes)).toBe(10);
    // He still reads.
    gmAna.say('map', 'behave');
    await hears(bob, 'behave');
    gmAna.say('party', 'party too');
    await hears(bob, 'party too');
    await quiet();
    expect(heardTexts(gmAna).filter((t) => t.startsWith('muted'))).toEqual([]);
    // Written down and in the audit log, as the GM's account.
    const audit = await ts.server.db.query<{ actor: string; action: string; target: string }>(
      "SELECT actor, action, target FROM core_audit_log WHERE action LIKE 'chat.%'",
    );
    const anaId = await reach.chars.service.accountOf(ana.characterId);
    expect(audit).toEqual([
      { actor: `account:${anaId}`, action: 'chat.mute', target: `character:${bob.characterId}` },
    ]);
    // Another character of Bob's account, entering later, is muted as well.
    const res = await fetch(ts.server.url('/api/characters'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: bob.cookie },
      body: JSON.stringify({ name: 'Bobby' }),
    });
    const bobby = ((await res.json()) as { character: { id: number } }).character.id;
    bob.client.close();
    await settle(ts);
    const alt = await join(ts, { ...bob, name: 'Bobby', characterId: bobby }, clients);
    alt.say('map', 'from the alt');
    await refused(alt, 'chat.error.muted');
    // The mute ends at its time.
    const later = Date.now() + 11 * 60_000;
    vi.spyOn(Date, 'now').mockImplementation(() => later);
    alt.say('map', 'free again');
    await hears(gmAna, 'free again');
    vi.restoreAllMocks();
    // A GM can end one early; the console can mute and list.
    expect(
      (await ts.server.executeCommand('chat.mute', { name: 'Bobby', minutes: 5, reason: 'alt' }))
        .ok,
    ).toBe(true);
    await hears(alt, 'chat.notice.muted');
    expect((await ts.server.executeCommand('chat.mutes', {})).ok).toBe(true);
    expect(await reach.chat.mutes()).toEqual([
      expect.objectContaining({ characterId: bobby, name: 'Bobby', reason: 'alt' }),
    ]);
    gmAna.say('map', '/unmute Bob');
    await hears(gmAna, 'chat.notice.unmute_done');
    await hears(alt, 'chat.notice.unmuted');
    alt.say('map', 'thanks');
    await hears(gmAna, 'thanks');
    // Refusals: no such player, a bad length of time, no name.
    await rest();
    gmAna.say('map', '/mute Zed 5');
    expect((await refused(gmAna, 'chat.error.no_such_player')).params).toEqual({ name: 'Zed' });
    gmAna.say('map', '/mute Bobby 0');
    await refused(gmAna, 'chat.error.mute_minutes');
    gmAna.say('map', '/mute Bobby soon');
    await refused(gmAna, 'chat.error.usage');
    gmAna.say('map', '/unmute Bobby');
    await hears(gmAna, 'chat.notice.not_muted');
  });

  it('stars out filtered words or refuses the line; a whole-word entry leaves longer words alone', async () => {
    ts = await start();
    for (const row of [
      { word: 'darn', action: 'mask', match: 'word' },
      { word: 'heck', action: 'mask', match: 'part' },
      { word: 'buygold', action: 'block', match: 'part' },
    ]) {
      await ts.server.content.saveDraft(chatWords, chatWords.schema.parse(row), { author: 'test' });
    }
    expect((await ts.server.content.publish({ author: 'test' })).ok).toBe(true);
    const ana = await join(ts, 'ana@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    ana.say('map', 'DARN it, darned heckle');
    await hears(bob, 'it,');
    expect(bob.heard.lines.at(-1)!.text).toBe('**** it, darned ****le');
    ana.say('whisper', 'visit BuyGold.example', 'Bob');
    await refused(ana, 'chat.error.filtered');
    await quiet();
    expect(heardTexts(bob).some((t) => t.includes('example'))).toBe(false);
    // The list is content: a word saved twice in another case is refused at publish.
    await ts.server.content.saveDraft(
      chatWords,
      chatWords.schema.parse({ word: 'DARN', action: 'block' }),
      { author: 'test' },
    );
    const again = await ts.server.content.publish({ author: 'test' });
    expect(again.ok).toBe(false);
    expect(again.issues.some((i) => /^the same word as (darn|DARN)$/.test(i.message))).toBe(true);
  });

  it('refuses lines too long, cleans unseen characters, and reports a client sending far too much', async () => {
    ts = await start(undefined, undefined, { flagViolations: 1 });
    await ts.server.settings.set('chat', { maxLength: 10 });
    const ana = await join(ts, 'ana@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    ana.say('map', 'x'.repeat(11));
    expect((await refused(ana, 'chat.error.too_long')).params).toEqual({ max: '10' });
    // Ten letters, one of them beyond the basic plane, pass.
    ana.say('map', `${'a'.repeat(9)}🙂`);
    await hears(bob, '🙂');
    // Direction marks and controls go; spaces close up; an empty line is nothing.
    ana.say('map', '  hi‮\u0007   you  ');
    await hears(bob, 'hi you');
    expect(bob.heard.lines.at(-1)!.text).toBe('hi you');
    ana.say('map', '   ​ ');
    await quiet();
    expect(ana.heard.refused).toHaveLength(1);
    // The channels message tells the client the longest line.
    expect(ana.heard.channels.length).toBeGreaterThan(0);
    // Far beyond any client's cap: a violation (flagged at once here), not a refusal.
    ana.say('map', 'y'.repeat(5000));
    await ticking(() => reach.flags.some((f) => f.kind === 'core.violations'), 'the violation');
    expect(reach.flags.find((f) => f.kind === 'core.violations')!.detail).toMatchObject({
      counts: { 'chat.say': 1 },
    });
    expect(ana.heard.refused).toHaveLength(1);
  });

  it('hides a blocked sender’s lines from the blocker and refuses their whispers (friends’ guard, B7.4)', async () => {
    ts = await start();
    const ana = await join(ts, 'ana@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    const cat = await join(ts, 'cat@example.com', clients);
    // Bob blocks Ana.
    reach.blocked.add(`${ana.characterId}>${bob.characterId}`);
    ana.say('map', 'can you hear me');
    await hears(cat, 'can you hear me');
    await hears(ana, 'can you hear me');
    await quiet();
    expect(heardTexts(bob)).not.toContain('can you hear me');
    ana.say('whisper', 'please', 'Bob');
    expect((await refused(ana, 'chat.error.whisper_blocked')).params).toEqual({ name: 'Bob' });
    // Bob can still speak to Ana (the block is his).
    bob.say('map', 'go away');
    await hears(ana, 'go away');
  });
});

describe('history (B7.3)', () => {
  it('shows a player who enters the recent map and world lines, not old ones, and each map its own', async () => {
    ts = await start();
    await ts.server.settings.set('chat', { historyLines: 3, historyMinutes: 5 });
    const ana = await join(ts, 'ana@example.com', clients);
    const far = await join(ts, 'far@example.com', clients);
    await toMap2(far);
    ana.say('map', 'old map line');
    ana.say('world', 'old world line');
    await hears(ana, 'old world line');
    // Six minutes later these are too old; the newer lines are kept, three per channel.
    const later = Date.now() + 6 * 60_000;
    vi.spyOn(Date, 'now').mockImplementation(() => later);
    await rest();
    for (const t of ['m1', 'm2', 'm3', 'm4']) ana.say('map', t);
    ana.say('world', 'w1');
    far.say('map', 'on map two');
    await hears(ana, 'w1');
    await hears(far, 'on map two');
    const bob = await join(ts, 'bob@example.com', clients);
    await ticking(() => bob.heard.history.length > 0, 'history');
    const first = bob.heard.history[0]!.map((l) => `${l.channel}:${l.text}`);
    expect(first.sort()).toEqual(['map:m2', 'map:m3', 'map:m4', 'world:w1'].sort());
    // Map two's lines come when Bob goes there.
    await toMap2(bob);
    await ticking(() => bob.heard.history.length > 1, 'map two history');
    expect(bob.heard.history[1]!.map((l) => l.text)).toEqual(['on map two']);
    // Whispers are never history: a newcomer on Ana's map, who blocks nobody, sees none.
    ana.say('whisper', 'secret', 'Far');
    await hears(far, 'secret');
    const dee = await join(ts, 'dee@example.com', clients);
    await ticking(() => dee.heard.history.length > 0, 'dee history');
    const deeSaw = dee.heard.history.flat().map((l) => l.text);
    expect(deeSaw.sort()).toEqual(['m2', 'm3', 'm4', 'w1'].sort());
    // A newcomer who blocks Ana sees her lines left out of the history; whispers never
    // are history.
    const cat = await account(ts, 'cat@example.com');
    reach.blocked.add(`${ana.characterId}>${cat.characterId}`);
    bob.say('world', 'from bob');
    await hears(bob, 'from bob');
    const catIn = await join(ts, cat, clients);
    await ticking(() => catIn.heard.history.length > 0, 'cat history');
    const seen = catIn.heard.history.flat().map((l) => l.text);
    expect(seen).toEqual(['from bob']);
  });
});

describe('records (B7.3)', () => {
  it('purges a character’s whispers and its account’s mute, and sweeps old ones', async () => {
    ts = await start();
    const ana = await join(ts, 'ana@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    ana.say('whisper', 'one', 'Bob');
    bob.say('whisper', 'two', 'Ana');
    await hears(ana, 'two');
    await reach.chat.mute('Bob', 5, { by: 'test' });
    await ts.server.db.query(
      "INSERT INTO chat_whisper_log (character_id, target_id, text, at) VALUES (1, 2, 'old', now() - interval '40 days')",
    );
    await ts.server.db.query(
      "INSERT INTO chat_mutes (account_id, character_id, until, muted_by) VALUES (424242, 3, now() - interval '1 minute', 'test')",
    );
    await reach.chat.sweep();
    const count = async (sql: string) =>
      Number((await ts.server.db.query<{ n: string }>(sql))[0]!.n);
    expect(await count('SELECT count(*) AS n FROM chat_whisper_log')).toBe(2);
    expect(await count('SELECT count(*) AS n FROM chat_mutes')).toBe(1);
    await reach.chat.purgeCharacter(ana.characterId);
    expect(await count('SELECT count(*) AS n FROM chat_whisper_log')).toBe(0);
    await reach.chat.purgeAccount(await reach.chars.service.accountOf(bob.characterId));
    expect(await count('SELECT count(*) AS n FROM chat_mutes')).toBe(0);
    await ticksUntil(ts, () => true, 'done');
  });
});
