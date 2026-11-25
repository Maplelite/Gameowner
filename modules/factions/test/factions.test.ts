import { afterEach, describe, expect, it } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import { standardEvents, type Caller } from '@mmorpg/sdk';
import { MailFailure } from '@mmorpg/module-mail';
import { PartyFailure } from '@mmorpg/module-parties';
import { portalRefused, usePortal } from '@mmorpg/module-core-world/client';
import { lineMessage, sayMessage } from '@mmorpg/module-chat/client';
import { questDefs } from '@mmorpg/module-quests';
import { ShopFailure } from '@mmorpg/module-shops';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import {
  AURENHOLD,
  join,
  MAP,
  mapOf,
  MODULES,
  player,
  PORTAL,
  probe,
  SOLMARA,
  start,
  stored,
  settle,
  ticksUntil,
  type Joined,
  type Player,
  type Reach,
} from './support.js';

let ts: TestServer;
let r: Reach;
let clients: GameClient[] = [];

afterEach(async () => {
  for (const c of clients) c.close();
  clients = [];
  await ts.server.stop();
});

const boot = async () => {
  ts = await start([...MODULES, probe((x) => (r = x))]);
};

/** An event command's caller: the player's own character. */
const scriptOf = (p: Player): Caller => ({
  kind: 'script',
  roles: [],
  script: {
    runId: 'run',
    source: 'test',
    characterId: p.id,
    entity: p.entity,
    spaceId: null,
  },
});

/** Runs `faction.choose` as an event would. */
const choose = (p: Player, faction: number) =>
  ts.server.commands.execute('faction.choose', { faction }, scriptOf(p));

/** Puts a body on a map (a map change, as a portal makes). */
const goTo = (p: Player, map: number) =>
  r.world.moveTo(p.entity, r.world.field(map).id, { x: 200, y: 200 });

const portalResult = (p: Player, portal: number) => r.world.usePortal(p.entity, portal);

describe('choosing a side', () => {
  it('is set once by the event command, saved, and told as an event', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com');
    const events: unknown[] = [];
    r.ctx.events.on(standardEvents.factionChanged, (e) => void events.push(e));
    expect(r.factions.sideOf(ana.id)).toBeNull();
    const done = await choose(ana, AURENHOLD);
    expect(done).toMatchObject({ ok: true });
    expect(r.factions.sideOf(ana.id)).toBe(AURENHOLD);
    expect(await stored(r, ana.id)).toBe(AURENHOLD);
    expect(events).toEqual([
      { characterId: ana.id, factionId: AURENHOLD, previousFactionId: null },
    ]);
    // Set once: the same side again, or the other side, is refused and nothing changes.
    for (const side of [AURENHOLD, SOLMARA]) {
      const again = await choose(ana, side);
      expect(again).toMatchObject({
        ok: false,
        error: expect.stringContaining('belong to a side'),
      });
    }
    expect(r.factions.sideOf(ana.id)).toBe(AURENHOLD);
    expect(await stored(r, ana.id)).toBe(AURENHOLD);
    expect(events).toHaveLength(1);
  });

  it('refuses an unknown side, a character below the level, and a console call with no character', async () => {
    await boot();
    const low = await player(ts, r, 'low@example.com', { level: 9 });
    expect(await choose(low, AURENHOLD)).toMatchObject({
      ok: false,
      error: expect.stringContaining('level 10'),
    });
    expect(await choose(low, 99)).toMatchObject({ ok: false });
    expect(r.factions.sideOf(low.id)).toBeNull();
    expect(await stored(r, low.id)).toBeUndefined();
    // The level is a setting.
    await ts.server.settings.set('factions', { minLevel: 5 });
    await settle(ts, 2);
    expect(await choose(low, AURENHOLD)).toMatchObject({ ok: true });
    // A console call names the character; with none it is refused.
    const bo = await player(ts, r, 'bob@example.com');
    const console_: Caller = { kind: 'console', roles: [] };
    expect(
      await ts.server.commands.execute('faction.choose', { faction: SOLMARA }, console_),
    ).toMatchObject({
      ok: false,
    });
    expect(
      await ts.server.commands.execute(
        'faction.choose',
        { faction: SOLMARA, character: bo.id },
        console_,
      ),
    ).toMatchObject({ ok: true });
    expect(r.factions.sideOf(bo.id)).toBe(SOLMARA);
  });

  it('gives one side when two choices race', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com');
    const results = await Promise.all([choose(ana, AURENHOLD), choose(ana, SOLMARA)]);
    expect(results.filter((x) => x.ok)).toHaveLength(1);
    const side = r.factions.sideOf(ana.id)!;
    expect([AURENHOLD, SOLMARA]).toContain(side);
    expect(await stored(r, ana.id)).toBe(side);
  });

  it('survives a restart, and a purged character loses its side', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com');
    await choose(ana, SOLMARA);
    await ts.server.stop();
    ts = testServer([...MODULES, probe((x) => (r = x))]);
    await ts.server.start();
    expect(r.factions.sideOf(ana.id)).toBe(SOLMARA);
    // The characters module waits for every purge (emitAndWait) before the character's row goes,
    // and keeps it for the next try when one fails: the side's row must be gone when the wait
    // ends. Its row is held locked here, so a purge that does not wait for its delete ends first.
    const purge = await ts.server.db.transaction(async (tx) => {
      await tx.query('SELECT 1 FROM factions_members WHERE character_id = $1 FOR UPDATE', [ana.id]);
      const done = r.ctx.events.emitAndWait(standardEvents.characterPurged, {
        characterId: ana.id,
        accountId: 1,
      });
      const first = await Promise.race([
        done.then(() => 'ended'),
        new Promise((resolve) => setTimeout(() => resolve('waiting'), 300)),
      ]);
      return { done, first };
    });
    expect(purge.first).toBe('waiting');
    await purge.done;
    expect(r.factions.sideOf(ana.id)).toBeNull();
    expect(await stored(r, ana.id)).toBeUndefined();
  });

  it('is the faction group: those of the side who are in the world', async () => {
    await boot();
    const [a, b, c] = [
      await player(ts, r, 'ann@example.com'),
      await player(ts, r, 'ben@example.com'),
      await player(ts, r, 'cat@example.com'),
    ] as const;
    expect(r.chars.groups.of(a.id, 'faction')).toBeUndefined();
    await choose(a, AURENHOLD);
    await choose(b, AURENHOLD);
    await choose(c, SOLMARA);
    const group = r.chars.groups.of(a.id, 'faction')!;
    expect(group.id).toBe(String(AURENHOLD));
    expect([...group.members].sort()).toEqual([a.id, b.id].sort());
    expect(r.chars.groups.same(a.id, b.id, 'faction')).toBe(true);
    expect(r.chars.groups.same(a.id, c.id, 'faction')).toBe(false);
    r.ctx.events.emit(standardEvents.characterLeftWorld, { characterId: b.id, reason: 'test' });
    expect(r.chars.groups.of(a.id, 'faction')!.members).toEqual([a.id]);
  });
});

describe('a hot reload', () => {
  it('keeps who is in the world and where, and the rules still hold', async () => {
    await boot();
    const auren = await player(ts, r, 'auren@example.com');
    const sol = await player(ts, r, 'sol@example.com');
    await choose(auren, AURENHOLD);
    await choose(sol, SOLMARA);
    goTo(auren, MAP.ashfen);
    goTo(sol, MAP.ashfen);
    const { default: factions } = await import('../src/index.js');
    await ts.server.reloadModule('factions', factions);
    // The new service knows both are in the world, on shared land, in their groups.
    expect(r.factions.sideOf(auren.id)).toBe(AURENHOLD);
    expect(r.chars.groups.of(auren.id, 'faction')!.members).toEqual([auren.id]);
    expect(r.chars.guards.check(auren.id, sol.id, 'chat')).toBe(true);
    expect(r.chars.guards.check(auren.id, sol.id, 'mail')).toBe(false);
    // The rules were put back by the new one (not left twice, not left out).
    goTo(auren, MAP.island);
    expect(portalResult(auren, PORTAL.islandToDungeonSolmara)).toEqual({
      ok: false,
      reason: 'factions.side_barred',
    });
  });
});

describe('the smaller side’s gift', () => {
  /** Fake characters of a side with the days since they played. */
  const crowd = async (faction: number, count: number, daysAgo = 0, from = 9000) => {
    for (let i = 0; i < count; i++) {
      await r.ctx.db.query(
        `INSERT INTO factions_members (character_id, faction_id, last_seen)
         VALUES ($1, $2, now() - make_interval(days => $3))`,
        [from + faction * 1000 + i, faction, daysAgo],
      );
    }
  };
  const gold = (p: Player) => r.chars.gold.balance(p.id);

  it('gives gold to a character who joins a side at least 10 percent smaller, counting only those who played lately', async () => {
    await boot();
    // Aurenhold has 10 who played lately; Solmara 9 (exactly 10 percent less) and 30 stale.
    await crowd(AURENHOLD, 10);
    await crowd(SOLMARA, 9);
    await crowd(SOLMARA, 30, 40, 20000);
    const smaller = await player(ts, r, 'small@example.com');
    const before = await gold(smaller);
    expect(await choose(smaller, SOLMARA)).toMatchObject({
      ok: true,
      output: expect.stringContaining('2000 gold'),
    });
    expect((await gold(smaller)) - before).toBe(2000);
    // The bigger side gets nothing.
    const bigger = await player(ts, r, 'big@example.com');
    const was = await gold(bigger);
    expect(await choose(bigger, AURENHOLD)).toMatchObject({ ok: true });
    expect((await gold(bigger)) - was).toBe(0);
  });

  it('gives nothing when the sides are close, or both are empty', async () => {
    await boot();
    const first = await player(ts, r, 'first@example.com');
    const was = await gold(first);
    await choose(first, SOLMARA);
    expect((await gold(first)) - was).toBe(0);
    // 10 and 10 (and the first one's row): within 10 percent.
    await crowd(AURENHOLD, 11);
    await crowd(SOLMARA, 10);
    const near = await player(ts, r, 'near@example.com');
    const before = await gold(near);
    await choose(near, SOLMARA);
    expect((await gold(near)) - before).toBe(0);
  });

  it('follows the settings: the gap, and the gold', async () => {
    await boot();
    await crowd(AURENHOLD, 10);
    await crowd(SOLMARA, 8);
    await ts.server.settings.set('factions', {
      smallerSide: { gapPercent: 30, gold: 500, playedDays: 14, effects: [] },
    });
    await settle(ts, 2);
    const p = await player(ts, r, 'pat@example.com');
    const before = await gold(p);
    await choose(p, SOLMARA); // 8 is only 20 percent under 10: no gift at a 30 percent gap
    expect((await gold(p)) - before).toBe(0);
    await ts.server.settings.set('factions', {
      smallerSide: { gapPercent: 10, gold: 500, playedDays: 14, effects: [] },
    });
    await settle(ts, 2);
    const q = await player(ts, r, 'quin@example.com');
    const was = await gold(q);
    await choose(q, SOLMARA);
    expect((await gold(q)) - was).toBe(500);
  });
});

describe('maps and portals marked by side', () => {
  it('lets the players of a side into its kingdom and refuses the other side and the undecided', async () => {
    await boot();
    const none = await player(ts, r, 'none@example.com');
    const auren = await player(ts, r, 'auren@example.com');
    const sol = await player(ts, r, 'sol@example.com');
    await choose(auren, AURENHOLD);
    await choose(sol, SOLMARA);
    const go = PORTAL.islandToAurenField;
    expect(portalResult(none, go)).toEqual({ ok: false, reason: 'factions.side_needed' });
    expect(portalResult(sol, go)).toEqual({ ok: false, reason: 'factions.side_barred' });
    // A refusal moves no one.
    expect(mapOf(r, none.entity)).toBe(MAP.island);
    expect(mapOf(r, sol.entity)).toBe(MAP.island);
    expect(portalResult(auren, go)).toMatchObject({ ok: true, mapId: MAP.aurenField });
    expect(mapOf(r, auren.entity)).toBe(MAP.aurenField);
  });

  it('takes both sides in shared land and still refuses the undecided', async () => {
    await boot();
    const none = await player(ts, r, 'none@example.com');
    const auren = await player(ts, r, 'auren@example.com');
    const sol = await player(ts, r, 'sol@example.com');
    await choose(auren, AURENHOLD);
    await choose(sol, SOLMARA);
    expect(portalResult(none, PORTAL.islandToAshfen)).toEqual({
      ok: false,
      reason: 'factions.side_needed',
    });
    expect(portalResult(auren, PORTAL.islandToAshfen)).toMatchObject({
      ok: true,
      mapId: MAP.ashfen,
    });
    expect(portalResult(sol, PORTAL.islandToAshfen)).toMatchObject({ ok: true, mapId: MAP.ashfen });
    expect(mapOf(r, auren.entity)).toBe(MAP.ashfen);
    expect(mapOf(r, sol.entity)).toBe(MAP.ashfen);
    // From the shared land each goes only into its own kingdom.
    goTo(auren, MAP.ashfen);
    goTo(sol, MAP.ashfen);
    expect(portalResult(auren, PORTAL.ashfenToSolField)).toEqual({
      ok: false,
      reason: 'factions.side_barred',
    });
    expect(portalResult(sol, PORTAL.ashfenToAurenField)).toEqual({
      ok: false,
      reason: 'factions.side_barred',
    });
    expect(portalResult(auren, PORTAL.ashfenToAurenField)).toMatchObject({ ok: true });
    expect(portalResult(sol, PORTAL.ashfenToSolField)).toMatchObject({ ok: true });
  });

  it('marks a portal by side even when the map it leads to is open', async () => {
    await boot();
    const auren = await player(ts, r, 'auren@example.com');
    const sol = await player(ts, r, 'sol@example.com');
    await choose(auren, AURENHOLD);
    await choose(sol, SOLMARA);
    expect(portalResult(auren, PORTAL.islandToDungeonSolmara)).toEqual({
      ok: false,
      reason: 'factions.side_barred',
    });
    expect(portalResult(sol, PORTAL.islandToDungeonSolmara)).toMatchObject({
      ok: true,
      mapId: MAP.dungeon,
    });
  });

  it('does not stop a body that is no player, and the refusal reaches the client with its text', async () => {
    await boot();
    const monster = r.world.spawn(r.world.field(MAP.island).id, { x: 200, y: 200 });
    expect(portalResult({ entity: monster } as Player, PORTAL.islandToAurenField)).toMatchObject({
      ok: true,
    });
    const sol = await player(ts, r, 'sol@example.com', { spawn: false });
    await choose(sol, SOLMARA);
    const j = await join(ts, sol, clients);
    const refused: { reason: string; messageKey: string }[] = [];
    j.client.on(portalRefused, (m) => void refused.push(m));
    j.client.register(usePortal);
    r.world.moveTo(j.entity, r.world.field(MAP.island).id, { x: 200, y: 200 });
    j.client.send(usePortal, { portal: PORTAL.islandToAurenField });
    j.client.flush();
    await ticksUntil(ts, () => refused.length === 1, 'refused');
    expect(refused[0]).toEqual({
      reason: 'factions.side_barred',
      messageKey: 'factions.side_barred',
    });
    expect(ts.server.strings.t('factions.side_barred')).toBe('That land belongs to another side.');
  });

  it('publishes only marks that name real sides, maps, portals and places once', async () => {
    await boot();
    const { factionMarks } = await import('../src/index.js');
    const save = (row: Record<string, unknown>) =>
      ts.server.content.saveDraft(factionMarks, factionMarks.schema.parse(row), { author: 'test' });
    await save({ id: 20, kind: 'map', target: 99, side: AURENHOLD });
    await save({ id: 21, kind: 'portal', target: 99, side: 0 });
    await save({ id: 22, kind: 'map', target: MAP.island, side: 7 });
    await save({ id: 23, kind: 'map', target: MAP.aurenField, side: SOLMARA });
    const result = await ts.server.content.publish({ author: 'test' });
    const errors = result.issues.filter((i) => i.severity === 'error').map((i) => i.message);
    expect(errors).toEqual(
      expect.arrayContaining([
        'unknown map 99',
        'unknown portal 99',
        'unknown side 7',
        expect.stringContaining('is marked in mark'),
      ]),
    );
  });
});

describe('the capital', () => {
  it('sends a return scroll to the side’s capital from its fields and from shared land, not to the map’s return map', async () => {
    await boot();
    const auren = await player(ts, r, 'auren@example.com');
    const sol = await player(ts, r, 'sol@example.com');
    await choose(auren, AURENHOLD);
    await choose(sol, SOLMARA);
    goTo(auren, MAP.aurenField);
    const movement = r.movement;
    expect(movement.returnToTown(auren.entity)).toBe(true);
    expect(mapOf(r, auren.entity)).toBe(MAP.aurenCapital);
    expect(r.world.position(auren.entity)).toMatchObject({ x: 300, y: 300 });
    // From the Ashfen each side goes to its own capital.
    goTo(auren, MAP.ashfen);
    goTo(sol, MAP.ashfen);
    movement.returnToTown(auren.entity);
    movement.returnToTown(sol.entity);
    expect(mapOf(r, auren.entity)).toBe(MAP.aurenCapital);
    expect(mapOf(r, sol.entity)).toBe(MAP.solCapital);
    // In the capital itself the scroll warps to its spawn point.
    r.world.moveTo(sol.entity, r.world.field(MAP.solCapital).id, { x: 50, y: 50 });
    movement.returnToTown(sol.entity);
    expect(mapOf(r, sol.entity)).toBe(MAP.solCapital);
    expect(r.world.position(sol.entity)).toMatchObject({ x: 310, y: 310 });
  });

  it('leaves the undecided and unmarked maps to the map’s own return map', async () => {
    await boot();
    const none = await player(ts, r, 'none@example.com', { map: MAP.dungeon });
    const sol = await player(ts, r, 'sol@example.com');
    await choose(sol, SOLMARA);
    const movement = r.movement;
    // No side: the return map (the island), though a dungeon.
    movement.returnToTown(none.entity);
    expect(mapOf(r, none.entity)).toBe(MAP.island);
    // A side's player in an unmarked dungeon: also the map's own return map.
    goTo(sol, MAP.dungeon);
    movement.returnToTown(sol.entity);
    expect(mapOf(r, sol.entity)).toBe(MAP.island);
  });

  it('wakes a dead player in the capital', async () => {
    await boot();
    const auren = await player(ts, r, 'auren@example.com');
    const none = await player(ts, r, 'none@example.com', { map: MAP.ashfen });
    await choose(auren, AURENHOLD);
    goTo(auren, MAP.ashfen);
    await settle(ts, 2);
    r.combat.damage(auren.entity, 99999, { source: null });
    await ticksUntil(ts, () => r.chars.deaths.isDead(auren.id), 'dead');
    expect(await r.chars.deaths.respawn(auren.id)).toBe(true);
    expect(mapOf(r, auren.entity)).toBe(MAP.aurenCapital);
    expect(r.combat.health(auren.entity)?.dead).toBe(false);
    // Someone with no side wakes by the map’s own return map.
    r.combat.damage(none.entity, 99999, { source: null });
    await ticksUntil(ts, () => r.chars.deaths.isDead(none.id), 'dead');
    expect(await r.chars.deaths.respawn(none.id)).toBe(true);
    expect(mapOf(r, none.entity)).toBe(MAP.island);
  });
});

describe('talking, teaming and mailing within a side', () => {
  it('answers the guards: the same side and the undecided pass, other sides do not, whispers always do', async () => {
    await boot();
    const [a1, a2, s1, n1, n2] = await Promise.all(
      ['aur1', 'aur2', 'sol1', 'non1', 'non2'].map((n) => player(ts, r, `${n}@example.com`)),
    );
    await choose(a1!, AURENHOLD);
    await choose(a2!, AURENHOLD);
    await choose(s1!, SOLMARA);
    const g = r.chars.guards;
    for (const kind of ['chat', 'party.invite', 'mail', 'trade', 'guild.invite']) {
      expect(g.check(a1!.id, a2!.id, kind)).toBe(true);
      expect(g.check(n1!.id, n2!.id, kind)).toBe(true);
      expect(g.check(a1!.id, s1!.id, kind)).toBe(false);
      expect(g.check(s1!.id, a1!.id, kind)).toBe(false);
      // The undecided are not on any side.
      expect(g.check(a1!.id, n1!.id, kind)).toBe(false);
    }
    // Whispers (and any kind not listed) cross sides: friends can still talk.
    expect(g.check(a1!.id, s1!.id, 'whisper')).toBe(true);
  });

  it('lets chat and party invites cross in shared land, but not mail or trade, and not from one side of the border', async () => {
    await boot();
    const a = await player(ts, r, 'ann@example.com');
    const s = await player(ts, r, 'sam@example.com');
    await choose(a, AURENHOLD);
    await choose(s, SOLMARA);
    goTo(a, MAP.ashfen);
    expect(r.chars.guards.check(a.id, s.id, 'chat')).toBe(false); // s is on the island
    goTo(s, MAP.ashfen);
    expect(r.chars.guards.check(a.id, s.id, 'chat')).toBe(true);
    expect(r.chars.guards.check(a.id, s.id, 'party.invite')).toBe(true);
    expect(r.chars.guards.check(a.id, s.id, 'mail')).toBe(false);
    expect(r.chars.guards.check(a.id, s.id, 'trade')).toBe(false);
    // One steps out into a kingdom field: it is over.
    goTo(a, MAP.aurenField);
    expect(r.chars.guards.check(a.id, s.id, 'chat')).toBe(false);
  });

  it('keeps chat lines within a side except in shared land', async () => {
    await boot();
    const a1 = await player(ts, r, 'aur1@example.com', { spawn: false });
    const a2 = await player(ts, r, 'aur2@example.com', { spawn: false });
    const s1 = await player(ts, r, 'sol1@example.com', { spawn: false });
    for (const [p, side] of [
      [a1, AURENHOLD],
      [a2, AURENHOLD],
      [s1, SOLMARA],
    ] as const) {
      await choose({ ...p, entity: -1 }, side);
    }
    const heard = new Map<string, string[]>();
    const joined: Joined[] = [];
    for (const p of [a1, a2, s1]) {
      const j = await join(ts, p, clients);
      heard.set(p.name, []);
      j.client.on(lineMessage, (m) => {
        if (m.channel === 'world' && m.from !== 0) heard.get(p.name)!.push(m.text);
      });
      j.client.register(sayMessage);
      joined.push(j);
    }
    const say = async (who: number, text: string) => {
      joined[who]!.client.send(sayMessage, { channel: 'world', to: '', text });
      joined[who]!.client.flush();
      await settle(ts, 6);
    };
    await say(0, 'hello kingdom');
    expect(heard.get('Aur1')).toEqual(['hello kingdom']);
    expect(heard.get('Aur2')).toEqual(['hello kingdom']);
    expect(heard.get('Sol1')).toEqual([]);
    // Both in shared land: the line crosses.
    r.world.moveTo(joined[0]!.entity, r.world.field(MAP.ashfen).id, { x: 200, y: 200 });
    r.world.moveTo(joined[2]!.entity, r.world.field(MAP.ashfen).id, { x: 220, y: 200 });
    await say(0, 'hello ashfen');
    expect(heard.get('Sol1')).toEqual(['hello ashfen']);
    expect(heard.get('Aur2')).toEqual(['hello kingdom', 'hello ashfen']);
  });

  it('refuses a party invite across sides, with its reason, except in shared land', async () => {
    await boot();
    const a = await player(ts, r, 'ann@example.com');
    const a2 = await player(ts, r, 'aur2@example.com');
    const s = await player(ts, r, 'sam@example.com');
    await choose(a, AURENHOLD);
    await choose(a2, AURENHOLD);
    await choose(s, SOLMARA);
    const code = async (p: Promise<unknown>) => {
      try {
        await p;
      } catch (err) {
        if (err instanceof PartyFailure) return err.code;
        throw err;
      }
      return 'ok';
    };
    expect(await code(r.parties.invite(a.id, s.name))).toBe('wrong_faction');
    expect(await code(r.parties.invite(a.id, a2.name))).toBe('ok');
    goTo(a, MAP.ashfen);
    goTo(s, MAP.ashfen);
    expect(await code(r.parties.invite(a.id, s.name))).toBe('ok');
    expect(ts.server.strings.t('parties.error.wrong_faction')).toBe(
      'You can only party with your own side.',
    );
  });

  it('refuses mail across sides, in shared land too', async () => {
    await boot();
    const a = await player(ts, r, 'ann@example.com');
    const a2 = await player(ts, r, 'aur2@example.com');
    const s = await player(ts, r, 'sam@example.com');
    await choose(a, AURENHOLD);
    await choose(a2, AURENHOLD);
    await choose(s, SOLMARA);
    const send = (from: Player, to: Player, id: string) =>
      r.mail.sendPlayer(from.id, id, {
        to: to.name,
        subject: 'Hello',
        body: 'Hi.',
        gold: 0,
        attachments: [],
      });
    await r.chars.gold.change(a.id, 1000, 'test');
    await expect(send(a, a2, 'r1')).resolves.toBeTruthy();
    const refusal = await send(a, s, 'r2').catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(MailFailure);
    expect((refusal as MailFailure).key).toBe('factions.error.other_side');
    goTo(a, MAP.ashfen);
    goTo(s, MAP.ashfen);
    expect(await send(a, s, 'r3').catch((e: unknown) => e)).toBeInstanceOf(MailFailure);
  });
});

describe('quests, shops and NPCs that need a side', () => {
  it('opens a shop for its side only', async () => {
    await boot();
    // The shop window needs the player’s connection.
    const made = await Promise.all(
      ['ann', 'sam', 'nat'].map((n) => player(ts, r, `${n}@example.com`, { spawn: false })),
    );
    const [a, s, n] = made as [Player, Player, Player];
    await choose({ ...a, entity: -1 }, AURENHOLD);
    await choose({ ...s, entity: -1 }, SOLMARA);
    for (const p of made) await join(ts, p, clients);
    await r.shops.open(a.id, 1);
    for (const p of [s, n]) {
      const refusal = await r.shops.open(p.id, 1).catch((e: unknown) => e);
      expect(refusal).toBeInstanceOf(ShopFailure);
      expect((refusal as ShopFailure).code).toBe('shop_locked');
    }
    // A shop with no condition is open to everyone.
    await r.shops.open(n.id, 2);
  });

  it('offers a quest to its side only', async () => {
    await boot();
    const a = await player(ts, r, 'ann@example.com');
    const s = await player(ts, r, 'sam@example.com');
    const n = await player(ts, r, 'nat@example.com');
    await choose(a, AURENHOLD);
    await choose(s, SOLMARA);
    const quest = questDefs.schema.parse({
      id: 1,
      prerequisites: { when: { condition: 'factions.side', params: { faction: SOLMARA } } },
      steps: [{ objectives: [{ kind: 'event', key: 'x' }] }],
    });
    expect(r.quests.meets(s.id, quest)).toBe(true);
    expect(r.quests.meets(a.id, quest)).toBe(false);
    expect(r.quests.meets(n.id, quest)).toBe(false);
  });

  it('answers the conditions an NPC, a portal or an event uses, by character or by body', async () => {
    await boot();
    const a = await player(ts, r, 'ann@example.com');
    const n = await player(ts, r, 'nat@example.com');
    await choose(a, AURENHOLD);
    const c = ts.server.conditions;
    const side = { condition: 'factions.side', params: { faction: AURENHOLD } };
    const chosen = { condition: 'factions.chosen', params: {} };
    expect(c.evaluate(side, a.entity, { data: { characterId: a.id } })).toBe(true);
    expect(c.evaluate(side, a.entity, {})).toBe(true); // by the body alone
    expect(c.evaluate(side, n.entity, {})).toBe(false);
    expect(c.evaluate(chosen, null, { data: { characterId: a.id } })).toBe(true);
    expect(c.evaluate(chosen, null, { data: { characterId: n.id } })).toBe(false);
    expect(c.evaluate({ not: chosen }, null, { data: { characterId: n.id } })).toBe(true);
    expect(c.evaluate(side, null, {})).toBe(false);
    expect(c.validate({ condition: 'factions.side', params: { faction: 0 } })).not.toEqual([]);
  });
});

describe('the name tag', () => {
  it('sends the sides on entering and the side of every body in view, changing with the choice', async () => {
    await boot();
    const a = await player(ts, r, 'ann@example.com', { spawn: false });
    const s = await player(ts, r, 'sam@example.com', { spawn: false });
    await choose({ ...a, entity: -1 }, AURENHOLD);
    const ja = await join(ts, a, clients);
    const js = await join(ts, s, clients);
    await settle(ts, 4);
    expect(ja.heard.sides.at(-1)).toEqual([
      { id: AURENHOLD, name: 'test.aurenhold', color: '#2fa39a', emblem: '' },
      { id: SOLMARA, name: 'test.solmara', color: '#e0aa2e', emblem: '' },
    ]);
    // The side-less body gets no tag. Each sees the Aurenhold body’s tag; the owner also its own.
    expect(js.heard.tags).toContainEqual({ entity: ja.entity, faction: AURENHOLD });
    expect(ja.heard.tags).toContainEqual({ entity: ja.entity, faction: AURENHOLD });
    expect(js.heard.tags.some((t) => t.entity === js.entity)).toBe(false);
    // The second one chooses while in the world: both are told within a tick or two.
    await choose({ ...s, entity: js.entity }, SOLMARA);
    await settle(ts, 4);
    expect(ja.heard.tags).toContainEqual({ entity: js.entity, faction: SOLMARA });
    expect(js.heard.tags).toContainEqual({ entity: js.entity, faction: SOLMARA });
    // It is sent once, not every tick.
    const count = ja.heard.tags.filter((t) => t.entity === js.entity).length;
    await settle(ts, 6);
    expect(ja.heard.tags.filter((t) => t.entity === js.entity)).toHaveLength(count);
  });

  it('takes a tag back when the body leaves view', async () => {
    await boot();
    const a = await player(ts, r, 'ann@example.com', { spawn: false });
    const s = await player(ts, r, 'sam@example.com', { spawn: false });
    await choose({ ...a, entity: -1 }, AURENHOLD);
    const ja = await join(ts, a, clients);
    const js = await join(ts, s, clients);
    await settle(ts, 4);
    expect(js.heard.tags).toContainEqual({ entity: ja.entity, faction: AURENHOLD });
    // Aurenhold walks away into its own field: the other client is told the body is gone.
    r.world.moveTo(ja.entity, r.world.field(MAP.aurenField).id, { x: 200, y: 200 });
    await settle(ts, 6);
    expect(js.heard.tags.at(-1)).toEqual({ entity: ja.entity, faction: 0 });
  });
});
