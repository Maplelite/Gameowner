import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import { placements } from '@mmorpg/module-npcs';
import events, { eventPages, mapEvents } from '../src/index.js';
import type { TestServer } from '../../../tests/support/server.js';
import {
  ASKER,
  BELL,
  CALLER,
  carried,
  character,
  CHEST,
  CHEST_AT,
  clock,
  content,
  DOOR,
  DOOR_AT,
  DEEP,
  eventEntity,
  GATE,
  GEM,
  join,
  KEY,
  LONG,
  LOOP,
  PLATE,
  reach,
  settle,
  SIGN,
  SLOW,
  start,
  SWITCH_FESTIVAL,
  SWITCH_QUEST,
  TALKER,
  ticksUntil,
  VAR_KILLS,
  WELCOME,
  type Player,
} from './support.js';

let ts: TestServer;
const clients: GameClient[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

async function publish() {
  const result = await ts.server.content.publish({ author: 'test' });
  expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
  return result;
}

const space = (map = 1) => reach.world.field(map).id;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A player in the world once the map's events stand there. */
async function player(email: string): Promise<Player> {
  const p = await join(ts, await character(ts, email), clients);
  await ticksUntil(ts, () => reach.events.eventsIn(space()).length > 0, 'events on the map');
  return p;
}

const pageOf = (p: Player, event: number) =>
  reach.events.pageOf(p.characterId, eventEntity(p, event))?.page;

/** Stands a player at a point and lets the server see it. */
async function stand(p: Player, x: number, y: number) {
  reach.movement.teleport(p.entity, x, y);
  await settle(ts, 1);
}

describe('pages (B6.8)', () => {
  it('puts each event of a map there, telling each player its page with its look', async () => {
    ts = await start();
    await publish();
    const p = await player('ana@example.com');
    expect(
      reach.events
        .eventsIn(space())
        .map((e) => reach.events.eventOf(e)!.row.id)
        .sort((a, b) => a - b),
    ).toEqual([1, 2, 3, 4, 5, 6, 9, 10, 11, 12, 13, 14]);
    // Where it stands, and what the client is told: page 1, the closed chest from the set.
    const chest = eventEntity(p, CHEST);
    expect(reach.world.position(chest)).toMatchObject(CHEST_AT);
    await ticksUntil(ts, () => p.seen(CHEST) !== undefined, 'the chest seen');
    expect(p.seen(CHEST)).toMatchObject({
      entity: chest,
      name: 'events.name.chest',
      size: 32,
      page: 1,
      look: 'object:props/chest',
      solid: true,
      priority: 1,
      trigger: 1,
      range: 32,
      art: {
        key: 'props/chest',
        url: expect.stringMatching(/^\/assets\/a{64}\.png$/),
        width: 128,
        height: 128,
        sprite: { x: 0, y: 0, w: 32, h: 48 },
        foot: { x: 16, y: 46 },
      },
    });
    // A pressure plate lies below characters and is touched; a sprite look has no art.
    expect(p.seen(PLATE)).toMatchObject({ priority: 0, trigger: 2, solid: false, look: '' });
    expect(p.seen(SIGN)).toMatchObject({ look: 'sheet:slime', art: undefined });
    // Map 2's events are not on map 1, and nobody is on map 2: none there.
    expect(reach.events.eventsIn(reach.world.field(2).id)).toEqual([]);
  });

  it('the active page is the highest whose conditions hold, for each player apart', async () => {
    ts = await start();
    await publish();
    const a = await player('ana@example.com');
    const b = await player('bowen@example.com');
    expect([pageOf(a, SIGN), pageOf(b, SIGN)]).toEqual([1, 1]);
    // The whole server's switch: page 2 for everyone.
    await reach.events.setSwitch(SWITCH_FESTIVAL, true);
    expect([pageOf(a, SIGN), pageOf(b, SIGN)]).toEqual([2, 2]);
    // Ana's own switch: her page 7 needs both switches; Bo still sees page 2.
    await reach.events.setSwitch(SWITCH_QUEST, true, a.characterId);
    expect([pageOf(a, SIGN), pageOf(b, SIGN)]).toEqual([7, 2]);
    await reach.events.setSwitch(SWITCH_FESTIVAL, false);
    expect([pageOf(a, SIGN), pageOf(b, SIGN)]).toEqual([3, 1]);
    // A variable from its initial 2 to 5 (page 4 needs at least 5), Bo's only.
    expect(reach.events.variable(VAR_KILLS, b.characterId)).toBe(2);
    await reach.events.setVariable(VAR_KILLS, 4, b.characterId);
    expect(pageOf(b, SIGN)).toBe(1);
    await reach.events.setVariable(VAR_KILLS, 5, b.characterId);
    expect([pageOf(a, SIGN), pageOf(b, SIGN)]).toEqual([3, 4]);
    // Bo's self switch B: page 5, his only.
    await reach.events.setSelfSwitch(SIGN, 'B', true, b.characterId);
    expect([pageOf(a, SIGN), pageOf(b, SIGN)]).toEqual([3, 5]);
    // A registered condition (as quests will add): page 6 for Ana.
    reach.quest.add(a.characterId);
    expect(pageOf(a, SIGN)).toBe(6);
    // The map sees everyone's values only: page 1 (no player's switch, self switch or quest).
    expect(reach.events.mapPageOf(eventEntity(a, SIGN))?.page).toBe(1);
    // Each client is told its own page; Ana's quest page once events looks again.
    reach.events.refresh(a.characterId);
    await ticksUntil(
      ts,
      () => a.seen(SIGN)?.page === 6 && b.seen(SIGN)?.page === 5,
      'each told its page',
    );
    // A value that does not exist, and one that is each player's with no player, are refused.
    await expect(reach.events.setSwitch(99, true)).rejects.toThrow(/does not exist/);
    await expect(reach.events.setSwitch(SWITCH_QUEST, true)).rejects.toThrow(/each player/);
    await expect(reach.events.setVariable(VAR_KILLS, 1.5, a.characterId)).rejects.toThrow(
      /whole numbers/,
    );
  });

  it('keeps values: the whole server’s and each player’s saved, read again at start and on entering', async () => {
    ts = await start();
    await publish();
    const who = await character(ts, 'ana@example.com');
    const a = await join(ts, who, clients);
    await ticksUntil(ts, () => reach.events.eventsIn(space()).length > 0, 'events');
    expect(
      (await ts.server.executeCommand('events.set-switch', { id: SWITCH_FESTIVAL, on: true })).ok,
    ).toBe(true);
    expect(
      await ts.server.executeCommand('events.set-variable', {
        id: VAR_KILLS,
        value: 9,
        character: a.characterId,
      }),
    ).toMatchObject({ ok: true });
    expect(
      await ts.server.executeCommand('events.set-self-switch', {
        event: GATE,
        letter: 'C',
        on: true,
      }),
    ).toMatchObject({ ok: true });
    // A player's value without a player is refused.
    expect(
      await ts.server.executeCommand('events.set-switch', { id: SWITCH_QUEST, on: true }),
    ).toMatchObject({ ok: false });
    a.client.close();
    await ticksUntil(ts, () => !reach.events.state.loaded(a.characterId), 'Ana left');
    // A new server on the same database reads the whole server's values at start.
    await ts.server.stop();
    const { testServer } = await import('../../../tests/support/server.js');
    const { MODULES } = await import('./support.js');
    ts = testServer(MODULES);
    await ts.server.start();
    expect(reach.events.switchOn(SWITCH_FESTIVAL)).toBe(true);
    expect(reach.events.selfSwitchOn(GATE, 'C')).toBe(true);
    // Ana's own come back as she enters.
    const again = await join(ts, who, clients);
    expect(reach.events.variable(VAR_KILLS, again.characterId)).toBe(9);
    // A purge takes them away.
    await reach.events.state.purge(again.characterId);
    const left = await ts.server.db.query(
      'SELECT 1 FROM events_state_player WHERE character_id = $1',
      [again.characterId],
    );
    expect(left).toEqual([]);
  });
});

describe('the chest each player opens once (B6.8 done-when)', () => {
  it('gives its item and stays open for the player who opened it, shut for another', async () => {
    ts = await start();
    await publish();
    const a = await player('ana@example.com');
    const b = await player('bowen@example.com');
    const chest = eventEntity(a, CHEST);
    // Both stand by it (24 pixels from its square).
    await stand(a, 240, 200);
    await stand(b, 260, 200);
    a.act(chest);
    await ticksUntil(ts, () => carried(a.characterId, GEM) === 1, 'Ana got a gem');
    await ticksUntil(ts, () => a.seen(CHEST)?.page === 2, 'Ana sees it open');
    expect(a.seen(CHEST)).toMatchObject({ look: 'object:props/chest-open', solid: true });
    // Bo's is still shut, and his to open.
    expect(pageOf(b, CHEST)).toBe(1);
    expect(b.seen(CHEST)?.page).toBe(1);
    expect(carried(b.characterId, GEM)).toBe(0);
    // Ana again: the open chest has nothing to give.
    await pause(300);
    a.act(chest);
    await settle(ts, 5);
    expect(carried(a.characterId, GEM)).toBe(1);
    expect(reach.events.runs(a.characterId)).toEqual([]);
    // Bo opens his.
    b.act(chest);
    await ticksUntil(ts, () => carried(b.characterId, GEM) === 1, 'Bo got a gem');
    await ticksUntil(ts, () => b.seen(CHEST)?.page === 2, 'Bo sees it open');
    // Saved per character: the self switch rows.
    const rows = await ts.server.db.query<{ character_id: string; letter: string }>(
      'SELECT character_id, letter FROM events_state_self WHERE event_id = $1 ORDER BY character_id',
      [CHEST],
    );
    expect(rows.map((r) => Number(r.character_id))).toEqual(
      [a.characterId, b.characterId].sort((x, y) => x - y),
    );
  });

  it('opens once even when asked twice at once', async () => {
    ts = await start();
    await publish();
    const a = await player('ana@example.com');
    const chest = eventEntity(a, CHEST);
    await stand(a, 240, 200);
    a.act(chest);
    a.act(chest);
    await ticksUntil(ts, () => carried(a.characterId, GEM) === 1, 'one gem');
    await ticksUntil(ts, () => pageOf(a, CHEST) === 2, 'open');
    await settle(ts, 5);
    expect(carried(a.characterId, GEM)).toBe(1);
    // The second ask was refused: the first run held her.
    expect(a.heard.refused.map((r) => r.messageKey)).toEqual(['events.error.busy']);
  });

  it('a full bag keeps the chest shut: the give is refused and the rest is not run', async () => {
    ts = await start();
    await publish();
    const a = await player('ana@example.com');
    const chest = eventEntity(a, CHEST);
    await stand(a, 240, 200);
    // Fill the bag's materials tab with gems (100 to a stack), to the last one.
    const add = (quantity: number) =>
      reach.inventory
        .add(a.characterId, [{ item: GEM, quantity }], { reason: 'test' })
        .then(() => true)
        .catch(() => false);
    while (await add(100));
    while (await add(1));
    const full = carried(a.characterId, GEM);
    a.act(chest);
    await ticksUntil(ts, () => a.heard.refused.length === 1, 'refused');
    expect(a.heard.refused[0]).toMatchObject({ entity: chest, messageKey: 'events.error.failed' });
    expect(a.heard.refused[0]!.text).not.toBe('');
    expect(carried(a.characterId, GEM)).toBe(full);
    expect(pageOf(a, CHEST)).toBe(1);
  });
});

describe('the door that needs a key (B6.8 done-when)', () => {
  it('blocks a player without the key; with it, it opens and walking in goes inside', async () => {
    ts = await start();
    await publish();
    const a = await player('ana@example.com');
    const b = await player('bowen@example.com');
    // Ana has no key: the door is solid for her, and she stops against it.
    await stand(a, 340, 200);
    reach.movement.tryMove(a.entity, 120, 0);
    const blocked = reach.world.position(a.entity)!;
    expect(blocked.x).toBeLessThanOrEqual(DOOR_AT.x - 16 - 8 + 0.01);
    expect(blocked.x).toBeGreaterThan(DOOR_AT.x - 16 - 8 - 2);
    await settle(ts, 3);
    expect(reach.world.spaceOf(a.entity)!.id).toBe(space(1));
    // Bo picks up the key: his page 2 shows at once (the open door, passable, touched).
    await reach.inventory.add(b.characterId, [{ item: KEY, quantity: 1 }], { reason: 'test' });
    await ticksUntil(ts, () => b.seen(DOOR)?.page === 2, 'Bo sees the open door');
    expect(b.seen(DOOR)).toMatchObject({ look: 'object:props/door-open', solid: false });
    expect(a.seen(DOOR)).toMatchObject({ page: 1, look: 'object:props/door', solid: true });
    // He walks into it, a step a tick, and is taken into the house.
    await stand(b, 340, 200);
    await ticksUntil(
      ts,
      () => {
        if (reach.world.spaceOf(b.entity)?.id === space(1)) reach.movement.tryMove(b.entity, 6, 0);
        return reach.world.spaceOf(b.entity)?.id === space(2);
      },
      'Bo inside',
    );
    expect(reach.world.position(b.entity)).toMatchObject({ x: 100, y: 120 });
    // Ana still cannot pass.
    reach.movement.tryMove(a.entity, 120, 0);
    expect(reach.world.position(a.entity)!.x).toBeLessThan(DOOR_AT.x - 16);
  });

  it('a page that turns solid around a player never traps them', async () => {
    ts = await start();
    await publish();
    const a = await player('ana@example.com');
    // Standing in the door's square (as one would after it shut behind them).
    await stand(a, DOOR_AT.x, DOOR_AT.y);
    reach.movement.tryMove(a.entity, -40, 0);
    expect(reach.world.position(a.entity)!.x).toBeLessThan(DOOR_AT.x - 30);
  });
});

describe('triggers (B6.8)', () => {
  it('the action key: refused from too far, for what is no event, while busy and from the dead', async () => {
    ts = await start();
    await publish();
    const a = await player('ana@example.com');
    const refusals = (n: number) =>
      ticksUntil(ts, () => a.heard.refused.length === n, `refusal ${n}`);
    const chest = eventEntity(a, CHEST);
    // 33 pixels from its square with a range of 32.
    await stand(a, 240, 224 - 33);
    a.act(chest);
    await refusals(1);
    expect(a.heard.refused[0]).toMatchObject({ entity: chest, messageKey: 'events.error.too_far' });
    // The player's own entity is no event.
    a.act(a.entity);
    await refusals(2);
    expect(a.heard.refused[1]!.messageKey).toBe('events.error.not_here');
    // A page with no action trigger (the plate is touched) is nothing to use.
    await pause(600);
    await stand(a, 240, 370);
    a.act(eventEntity(a, PLATE));
    await refusals(3);
    expect(a.heard.refused[2]!.messageKey).toBe('events.error.not_here');
    // Busy: a run waiting for her answer holds her other events.
    await stand(a, 500, 470);
    a.act(eventEntity(a, ASKER));
    await ticksUntil(
      ts,
      () =>
        reach.events.runs(a.characterId)[0]?.promptUntil !== 0 &&
        reach.events.runs(a.characterId).length === 1,
      'asking',
    );
    await pause(300);
    await stand(a, 240, 200);
    a.act(chest);
    await refusals(4);
    expect(a.heard.refused[3]!.messageKey).toBe('events.error.busy');
    // The dead: and their run ends.
    const asking = reach.events.runs(a.characterId)[0]!;
    reach.combat.damage(a.entity, 10_000);
    await ticksUntil(ts, () => reach.events.runs(a.characterId).length === 0, 'run ended');
    expect(asking.ended).toBe('dead');
    await pause(300);
    a.act(chest);
    await refusals(5);
    expect(a.heard.refused[4]!.messageKey).toBe('events.error.dead');
    expect(carried(a.characterId, GEM)).toBe(0);
  });

  it('a touch starts once each time the player steps in', async () => {
    ts = await start();
    await publish();
    const a = await player('ana@example.com');
    await stand(a, 240, 360);
    expect(reach.counted).toBe(0);
    // Onto the plate (its square is 384 to 416): one count, however long she stays.
    await stand(a, 240, 400);
    await settle(ts, 6);
    expect(reach.counted).toBe(1);
    // Off and on again: another.
    await stand(a, 240, 300);
    await stand(a, 240, 395);
    await settle(ts, 4);
    expect(reach.counted).toBe(2);
  });

  it('autorun runs once for each player as the page turns active, then turns itself off', async () => {
    ts = await start();
    await publish();
    const a = await player('ana@example.com');
    const b = await player('bowen@example.com');
    reach.world.moveTo(a.entity, space(2), { x: 100, y: 100 });
    await ticksUntil(ts, () => carried(a.characterId, GEM) === 1, 'Ana welcomed');
    await settle(ts, 12);
    expect(carried(a.characterId, GEM)).toBe(1);
    expect(carried(b.characterId, GEM)).toBe(0);
    expect(reach.events.selfSwitchOn(WELCOME, 'A', a.characterId)).toBe(true);
    expect(reach.events.selfSwitchOn(WELCOME, 'A', b.characterId)).toBe(false);
    reach.world.moveTo(b.entity, space(2), { x: 120, y: 100 });
    await ticksUntil(ts, () => carried(b.characterId, GEM) === 1, 'Bo welcomed');
    // Back and in again: Ana was welcomed already.
    reach.world.moveTo(a.entity, space(1), { x: 240, y: 200 });
    await settle(ts, 2);
    reach.world.moveTo(a.entity, space(2), { x: 100, y: 100 });
    await settle(ts, 12);
    expect(carried(a.characterId, GEM)).toBe(1);
  });

  it('a parallel page runs for the map in the background, without holding players, until its page goes', async () => {
    ts = await start();
    await publish();
    const a = await player('ana@example.com');
    reach.world.moveTo(a.entity, space(2), { x: 100, y: 100 });
    await ticksUntil(ts, () => reach.counted >= 3, 'the bell rang three times');
    // The player is not held: her own runs go on beside it (the welcome gave her a gem).
    await ticksUntil(ts, () => carried(a.characterId, GEM) === 1, 'welcomed meanwhile');
    const bell = reach.events.runs().find((r) => r.eventId === BELL)!;
    expect(bell).toMatchObject({ characterId: null, foreground: false, trigger: 'parallel' });
    // The festival turns its page off: it stops once its run ends.
    await reach.events.setSwitch(SWITCH_FESTIVAL, true);
    await ticksUntil(
      ts,
      () => !reach.events.runs().some((r) => r.eventId === BELL),
      'bell stopped',
    );
    const rang = reach.counted;
    await settle(ts, 12);
    expect(reach.counted).toBe(rang);
  });

  it('an NPC that names an event runs its page for the player in place of the greeting', async () => {
    ts = await start();
    await publish();
    const a = await player('ana@example.com');
    await ticksUntil(ts, () => reach.npcs.npcsIn(space()).length === 3, 'NPCs there');
    const npcAt = (placement: number) =>
      reach.npcs.npcsIn(space()).find((e) => reach.npcs.npcOf(e)!.placement.id === placement)!;
    await stand(a, 330, 400);
    a.talk(npcAt(1));
    await ticksUntil(ts, () => carried(a.characterId, KEY) === 1, 'the key given');
    await ticksUntil(ts, () => pageOf(a, TALKER) === 2, 'talked');
    expect(a.heard.dialogues).toEqual([]);
    // Its page 2 has nothing to run: the greeting shows.
    await pause(300);
    a.talk(npcAt(1));
    await ticksUntil(ts, () => a.heard.dialogues.length === 1, 'the greeting');
    expect(a.heard.dialogues[0]!.text).toBe('npcs.greeting.keeper');
    // A common event, each time.
    await pause(300);
    await stand(a, 360, 400);
    a.talk(npcAt(2));
    await ticksUntil(ts, () => carried(a.characterId, GEM) === 1, 'the gift');
    // An NPC with no event greets as before.
    await pause(300);
    await stand(a, 420, 400);
    a.talk(npcAt(3));
    await ticksUntil(ts, () => a.heard.dialogues.length === 2, 'the plain greeting');
  });
});

describe('the interpreter (B6.8)', () => {
  it('carries out at most the budget a tick: a long list goes on over the next ticks', async () => {
    ts = await start();
    await publish();
    const a = await player('ana@example.com');
    await stand(a, 700, 470);
    a.act(eventEntity(a, LONG));
    // Its first tick: 100 commands, and no more until the next.
    await ticksUntil(ts, () => reach.counted > 0, 'started');
    await pause(20);
    expect(reach.counted).toBe(100);
    const tick = async () => {
      ts.server.runTick();
      await pause(20);
    };
    await tick();
    expect(reach.counted).toBe(200);
    await tick();
    expect(reach.counted).toBe(250);
    await tick();
    expect(reach.events.runs(a.characterId)).toEqual([]);
  });

  it('stops a run that uses its whole budget too many ticks in a row without waiting', async () => {
    ts = await start();
    await publish();
    await ts.server.settings.set('events', { budget: 10, runawayTicks: 3 });
    const a = await player('ana@example.com');
    await stand(a, 900, 470);
    a.act(eventEntity(a, LOOP));
    await ticksUntil(ts, () => reach.counted > 0, 'started');
    const run = reach.events.runs(a.characterId)[0]!;
    for (let i = 0; i < 4; i++) {
      ts.server.runTick();
      await pause(20);
    }
    expect(reach.events.runs(a.characterId)).toEqual([]);
    expect(run.ended).toBe('runaway');
    // Three ticks of ten commands: fifteen counts and fifteen loops.
    expect(reach.counted).toBe(15);
    // The player is free again.
    await pause(300);
    await stand(a, 240, 200);
    a.act(eventEntity(a, CHEST));
    await ticksUntil(ts, () => carried(a.characterId, GEM) === 1, 'free again');
  });

  it('runs a called list and comes back, ends on an exit, and stops calls that nest too deep', async () => {
    ts = await start();
    await publish();
    const a = await player('ana@example.com');
    await stand(a, 1000, 670);
    a.act(eventEntity(a, CALLER));
    await ticksUntil(ts, () => reach.counted === 3, 'three counts');
    await settle(ts, 3);
    // Two in the called list, one after it; the exit came before the last.
    expect(reach.counted).toBe(3);
    expect(reach.events.runs(a.characterId)).toEqual([]);
    await pause(300);
    await stand(a, 1100, 670);
    a.act(eventEntity(a, DEEP));
    await ticksUntil(ts, () => a.heard.refused.length === 1, 'refused');
    expect(a.heard.refused[0]).toMatchObject({
      messageKey: 'events.error.failed',
      text: 'calls nest deeper than 32',
    });
  });

  it('a player who leaves mid-run gets nothing, and the event is theirs to use again', async () => {
    ts = await start();
    await publish();
    const who = await character(ts, 'ana@example.com');
    const a = await join(ts, who, clients);
    await ticksUntil(ts, () => reach.events.eventsIn(space()).length > 0, 'events');
    await stand(a, 130, 200);
    a.act(eventEntity(a, SLOW));
    await ticksUntil(
      ts,
      () =>
        reach.events.runs(a.characterId)[0]?.waitUntil !== 0 &&
        reach.events.runs(a.characterId).length === 1,
      'waiting',
    );
    const run = reach.events.runs(a.characterId)[0]!;
    a.client.close();
    await ticksUntil(ts, () => reach.events.runs(a.characterId).length === 0, 'run ended');
    expect(run.ended).toBe('left');
    await pause(500);
    await settle(ts, 4);
    const back = await join(ts, who, clients);
    await ticksUntil(ts, () => reach.events.eventsIn(space()).length > 0, 'events');
    expect(carried(back.characterId, GEM)).toBe(0);
    expect(pageOf(back, SLOW)).toBe(1);
    expect(reach.events.selfSwitchOn(SLOW, 'A', back.characterId)).toBe(false);
  });

  it('waits for the player’s answer, and ends a run nobody answers', async () => {
    ts = await start();
    await publish();
    const a = await player('ana@example.com');
    const b = await player('bowen@example.com');
    await stand(a, 500, 470);
    a.act(eventEntity(a, ASKER));
    await ticksUntil(
      ts,
      () => (reach.events.runs(a.characterId)[0]?.promptUntil ?? 0) > 0,
      'asking',
    );
    const run = reach.events.runs(a.characterId)[0]!;
    // Nobody else answers for her.
    b.answer(run.id, 3);
    await settle(ts, 4);
    expect(reach.answers).toEqual([]);
    a.answer(run.id, 7);
    await ticksUntil(ts, () => reach.answers.length === 1, 'heard');
    expect(reach.answers).toEqual([7]);
    // The next command, a kernel command marked for scripts, ran as her run's caller.
    await ticksUntil(ts, () => reach.notes.length === 1, 'noted');
    expect(reach.notes[0]).toMatchObject({
      runId: String(run.id),
      source: `event ${ASKER} page 1`,
      characterId: a.characterId,
      entity: a.entity,
      spaceId: space(),
    });
    // Unanswered: it ends when the time runs out.
    await pause(300);
    clock.freeze();
    a.act(eventEntity(a, ASKER));
    await ticksUntil(
      ts,
      () => (reach.events.runs(a.characterId)[0]?.promptUntil ?? 0) > 0,
      'asking again',
    );
    const asked = reach.events.runs(a.characterId)[0]!;
    clock.now += 120_001;
    await ticksUntil(ts, () => reach.events.runs(a.characterId).length === 0, 'timed out');
    expect(asked.ended).toBe('timeout');
    expect(reach.answers).toEqual([7]);
  });

  it('keeps runs and values across a hot reload', async () => {
    ts = await start();
    await publish();
    const a = await player('ana@example.com');
    await stand(a, 130, 200);
    a.act(eventEntity(a, SLOW));
    await ticksUntil(
      ts,
      () => (reach.events.runs(a.characterId)[0]?.waitUntil ?? 0) > 0,
      'waiting',
    );
    await ts.server.reloadModule('events', events);
    await ticksUntil(ts, () => carried(a.characterId, GEM) === 1, 'the gem after the reload');
    expect(reach.events.selfSwitchOn(SLOW, 'A', a.characterId)).toBe(true);
    // The door still blocks her (the blocker came back).
    await stand(a, 340, 200);
    reach.movement.tryMove(a.entity, 120, 0);
    expect(reach.world.position(a.entity)!.x).toBeLessThan(DOOR_AT.x - 16);
  });
});

describe('scopes (B6.8)', () => {
  it('an event whose self switches are everyone’s opens for all when one player opens it', async () => {
    ts = await start();
    await publish();
    const a = await player('ana@example.com');
    const b = await player('bowen@example.com');
    const gate = eventEntity(a, GATE);
    await stand(a, 600, 260);
    a.act(gate);
    await ticksUntil(ts, () => pageOf(a, GATE) === 2 && pageOf(b, GATE) === 2, 'open for both');
    await ticksUntil(ts, () => b.seen(GATE)?.page === 2, 'Bo told');
    const rows = await ts.server.db.query(
      'SELECT character_id FROM events_state_self WHERE event_id = $1',
      [GATE],
    );
    expect(rows.map((r) => Number(r.character_id))).toEqual([0]);
  });
});

describe('publish checks (B6.8)', () => {
  it('names missing maps, events, switches, sets and objects, bad looks, pages twice and unknown commands', async () => {
    const rows = content();
    rows.push(
      [mapEvents, { id: 50, map: 77 }],
      [mapEvents, { id: 51, map: 1, x: 5000 }],
      [mapEvents, { id: 52, map: 1 }],
      [eventPages, { id: 500, event: 99 }],
      [eventPages, { id: 501, event: CHEST, page: 1 }],
      [eventPages, { id: 502, event: 51, look: 'object:nope/chest' }],
      [eventPages, { id: 503, event: 51, page: 2, look: 'object:props/nope' }],
      [eventPages, { id: 504, event: 51, page: 3, look: 'body=' }],
      [eventPages, { id: 505, event: 51, page: 4, conditions: { switch: 77, variable: 78 } }],
      [eventPages, { id: 506, event: 51, page: 5, commands: [{ command: 'nobody.does' }] }],
      [
        eventPages,
        { id: 507, event: 51, page: 6, commands: [{ command: 'events.wait', params: {} }] },
      ],
      [
        eventPages,
        {
          id: 508,
          event: 51,
          page: 7,
          commands: [{ command: 'events.transfer', params: { map: 77, x: 1, y: 1 } }],
        },
      ],
      [eventPages, { id: 509, event: 51, page: 8, commands: [{ command: 'inventory.give' }] }],
      [eventPages, { id: 510, event: 51, page: 9, conditions: { when: { condition: 'no.such' } } }],
      // NPC placements that name what events cannot run.
      [placements, { id: 10, npc: 1, map: 1, event: 99 }],
      [placements, { id: 11, npc: 1, map: 1, event: WELCOME }],
      [placements, { id: 12, npc: 1, map: 1, event: TALKER, common_event: 1 }],
      [placements, { id: 13, npc: 1, map: 1, common_event: 99 }],
    );
    ts = await start(rows);
    const result = await ts.server.content.publish({ author: 'test' });
    const said = result.issues.map((i) => `${i.severity} ${i.key}: ${i.message}`);
    expect(said).toEqual(
      expect.arrayContaining([
        'error 50: map 77 does not exist',
        'error 51: the event stands outside its map',
        'warning 52: the event has no pages: it is never seen',
        'error 500: event 99 does not exist',
        'error 501: event 1 has two pages numbered 1',
        'error 502: look: object set nope does not exist',
        'error 503: look: props has no object nope',
        expect.stringMatching(/^error 504: look: /),
        'error 505: conditions: switch 77 does not exist',
        'error 505: conditions: variable 78 does not exist',
        'error 506: command 1 (nobody.does): no module that is on offers this command',
        expect.stringMatching(/^error 507: command 1 \(events.wait\): ms: /),
        expect.stringMatching(/^error 508: .*events.transfer: map 77 does not exist/),
        expect.stringMatching(/^error 509: command 1 \(inventory.give\): item: /),
        expect.stringMatching(/^error 510: conditions: unknown condition 'no.such'/),
        'error 10: event 99 does not exist',
        `error 11: event ${WELCOME} is on another map`,
        'error 12: name an event or a common event, not both',
        'error 13: common event 99 does not exist',
      ]),
    );
    expect(result.ok).toBe(false);
  });
});
