import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineModule, MapGrid, standardEvents } from '@mmorpg/sdk';
import { chunkRows, mapChunks, regions } from '@mmorpg/module-core-world';
import statusEffects, { statusDefs, type StatusEffectsApi } from '@mmorpg/module-status-effects';
import { honorRanks } from '../src/index.js';
import type { TestServer } from '../../../tests/support/server.js';
import {
  content,
  MAP,
  MODULES,
  player,
  probe,
  settle,
  SIDE_1,
  SIDE_2,
  start,
  type Player,
  type Reach,
} from './support.js';

/**
 * PvP deaths, the kill log, honor and its ranks, a region's own rule, the warning on entering
 * PvP land and damage over time across a portal (b82c to b82g, B8.2b, B8.1b), with real combat.
 */

let ts: TestServer;
let r: Reach;
let statuses: StatusEffectsApi;
/** Side 1, side 2, side 1 again. */
let A: Player;
let B: Player;
let C: Player;
const notices: string[] = [];
/** Damage that reached B from A. */
const toB: number[] = [];

/** The open2 map's top-left 5 by 5 tiles (0 to 160 px) are a safe region. */
const SAFE_REGION = 9;

beforeAll(async () => {
  const grid = new MapGrid({ width: 30, height: 30, tileSize: 32 });
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) grid.setRegion(x, y, SAFE_REGION);
  const rows = content();
  rows.push(
    ...chunkRows(MAP.open2, grid).map((row) => [mapChunks, row] as (typeof rows)[number]),
    [regions, { id: SAFE_REGION, map: MAP.open2, kind: 'pvp', data: { rule: 'safe' } }],
    [honorRanks, { id: 1, faction: SIDE_1, name: 'Sentinel', honor: 10 }],
    [honorRanks, { id: 2, faction: null, name: 'Veteran', honor: 1000 }],
    [
      statusDefs,
      {
        key: 'poison',
        category: 'damage_over_time',
        duration_ms: 60_000,
        tick_ms: 1000,
        tick_damage: 7,
        dispel: 'poison',
      },
    ],
  );
  const statusProbe = defineModule({
    manifest: {
      id: 'probe2',
      version: '1.0.0',
      layer: 'social',
      requires: { 'status-effects': '^0.1.0' },
    },
    start(c) {
      statuses = c.modules.api<StatusEffectsApi>('status-effects')!;
    },
  });
  ts = await start([...MODULES, statusEffects, probe((x) => (r = x)), statusProbe], rows);
  // The usual death costs 10% of the level's EXP.
  await ts.server.settings.set('characters', { expFormula: '1000', deathExpLossPercent: 10 });
  A = await player(ts, r, 'aldo@example.com', {
    map: MAP.safe,
    at: { x: 200, y: 200 },
    side: SIDE_1,
  });
  B = await player(ts, r, 'brin@example.com', {
    map: MAP.safe,
    at: { x: 240, y: 200 },
    side: SIDE_2,
  });
  C = await player(ts, r, 'cyra@example.com', {
    map: MAP.safe,
    at: { x: 200, y: 240 },
    side: SIDE_1,
  });
  r.pvp.onNotice((id, key, params) => notices.push(`${id}:${key}:${JSON.stringify(params)}`));
  r.ctx.events.on(standardEvents.entityDamaged, (e) => {
    if (e.source === A.entity && e.target === B.entity) toB.push(e.amount);
  });
}, 120_000);

afterAll(async () => {
  await ts?.server.stop();
});

async function place(map: number, at = { x: 200, y: 200 }) {
  const space = r.world.field(map).id;
  r.world.moveTo(A.entity, space, at);
  r.world.moveTo(B.entity, space, { x: at.x + 40, y: at.y });
  r.world.moveTo(C.entity, space, { x: at.x, y: at.y + 40 });
  await settle(ts);
}

/** Kills `victim` with one blow from `killer`, then brings it back where it fell. */
async function kill(killer: Player, victim: Player) {
  r.combat.damage(victim.entity, 1e9, { source: killer.entity, kind: 'true' });
  await expect.poll(() => r.chars.deaths.isDead(victim.id)).toBe(true);
  await new Promise((res) => setTimeout(res, 50));
  r.chars.deaths.revive(victim.id, 100, 'here');
  await settle(ts);
}

const expOf = async (p: Player) => (await r.chars.progress.progress(p.id)).exp;

describe('a PvP death (b82c)', () => {
  it('to a player on a normal map costs no EXP; a red name pays the usual loss', async () => {
    await place(MAP.open);
    await r.chars.progress.give(B.id, 500);
    await r.chars.progress.give(C.id, 500);
    const before = await expOf(B);
    await kill(A, B);
    await expect.poll(() => expOf(B)).toBe(before);
    // B kills C (white, not fighting): B turns red.
    await kill(B, C);
    expect(r.pvp.colourOf(B.id)).toBe('red');
    await kill(A, B);
    await expect.poll(() => expOf(B)).toBeLessThan(before);
  });
});

describe('the kill log and honor (b82d, b82e, B8.1b)', () => {
  it('logs who defeated whom, tells both, and moves honor; a red victim loses double', async () => {
    const log = await r.pvp.killLog(B.id);
    // Newest first: A killed red B, B killed C, A killed B.
    expect(log.map((k) => [k.killerId, k.victimId, k.mapId, k.rule])).toEqual([
      [A.id, B.id, MAP.open, 'normal'],
      [B.id, C.id, MAP.open, 'normal'],
      [A.id, B.id, MAP.open, 'normal'],
    ]);
    expect(log[0]!.victimColour).toBe('red');
    expect(log[1]!.victimColour).toBe('white');
    // A: 10 + 10. B: 0 (nothing to lose), +10 from C, then -min(10, 20).
    expect(await r.pvp.honorOf(A.id)).toBe(20);
    expect(await r.pvp.honorOf(B.id)).toBe(0);
    expect(log[0]!.honorLost).toBe(10);
    expect(await r.pvp.recentKillers(B.id)).toEqual([A.id]);
    expect(await r.pvp.recentKillers(C.id)).toEqual([B.id]);
    expect(notices).toContain(`${A.id}:pvp.kill.defeated:{"name":"Brin"}`);
    expect(notices).toContain(`${B.id}:pvp.kill.defeated_by:{"name":"Aldo"}`);
    expect(notices).toContain(`${A.id}:pvp.honor.gained:{"honor":10}`);
  });

  it('gives the rank badge of the side; none below the first rank', async () => {
    expect(r.pvp.badgeOf(A.id)).toBe('honor.1');
    expect(r.pvp.badgeOf(B.id)).toBeUndefined();
  });

  it('gives nothing for a victim 16 levels lower, and logs nothing on a safe map', async () => {
    await r.chars.progress.setLevel(A.id, 30);
    await kill(A, B);
    expect((await r.pvp.killLog(A.id, 1))[0]!.honorGained).toBe(0);
    expect(await r.pvp.honorOf(A.id)).toBe(20);
    await place(MAP.safe);
    const count = (await r.pvp.killLog(A.id)).length;
    await kill(A, B);
    expect((await r.pvp.killLog(A.id)).length).toBe(count);
  });
});

describe('a region with its own rule (b82f), and the warning on entering PvP land', () => {
  it('nobody hits into or out of a safe region of a normal map', async () => {
    notices.length = 0;
    await place(MAP.open2);
    const rel = () =>
      r.chars.relations.get({ kind: 'player', id: A.id }, { kind: 'player', id: B.id });
    expect(rel()).toBe('enemy');
    expect(notices).toContain(`${A.id}:pvp.warning.enter:{}`);
    // A steps into the safe corner, B stays outside.
    r.world.moveTo(A.entity, r.world.field(MAP.open2).id, { x: 60, y: 60 });
    await settle(ts);
    expect(r.pvp.zoneOf(A.id)?.rule).toBe('safe');
    expect(rel()).toBe('friendly');
    expect(notices).toContain(`${A.id}:pvp.warning.leave:{}`);
  });
});

describe('damage over time across a portal (b82g)', () => {
  it('stops hurting once the target is on a safe map, and keeps hurting on PvP land', async () => {
    await place(MAP.open);
    const t0 = Date.now() + 1_000_000;
    statuses.step(t0);
    expect(statuses.apply(B.entity, 'poison', { source: A.entity })).toBe('applied');
    toB.length = 0;
    statuses.step(t0 + 1000);
    expect(toB).toEqual([7]);
    r.world.moveTo(B.entity, r.world.field(MAP.safe).id, { x: 200, y: 200 });
    await settle(ts, 1);
    statuses.step(t0 + 3000);
    expect(toB).toEqual([7]);
  });
});

describe('a contested map (the owner’s rules of 16 November)', () => {
  it('the side that earned the most EXP takes control; its names never change colour there', async () => {
    await place(MAP.guarded);
    expect(r.pvp.controllerOf(MAP.guarded)).toBeNull();
    await r.chars.progress.give(B.id, 300);
    await r.chars.progress.give(A.id, 100);
    await r.chars.progress.give(C.id, 100);
    notices.length = 0;
    await r.pvp.decideContests();
    expect(r.pvp.controllerOf(MAP.guarded)).toBe(SIDE_2);
    expect(notices.some((n) => n.startsWith(`${A.id}:pvp.contest.taken:`))).toBe(true);
    // Both sides earn there; the controlling side earns 10% more (owner, 18 November).
    expect(r.pvp.expBonus(B.id)).toBeCloseTo(1.1);
    expect(r.pvp.expBonus(A.id)).toBe(1);
    // No EXP since: the controller keeps it.
    await r.pvp.decideContests();
    expect(r.pvp.controllerOf(MAP.guarded)).toBe(SIDE_2);
    // D, a fresh side 2 player, hits C there: the controlling side stays white; C hitting back
    // turns pink.
    const D = await player(ts, r, 'dara@example.com', {
      map: MAP.guarded,
      at: { x: 200, y: 280 },
      side: SIDE_2,
    });
    await settle(ts);
    expect(r.pvp.colourOf(C.id)).toBe('white');
    r.combat.damage(C.entity, 1, { source: D.entity });
    r.combat.damage(D.entity, 1, { source: C.entity });
    expect(r.pvp.colourOf(D.id)).toBe('white');
    expect(r.pvp.colourOf(C.id)).toBe('pink');
  });
});

describe('honor from bosses (owner, 18 November)', () => {
  it('gives every player with a share the boss’s honor, or the setting’s for its kind', async () => {
    const before = await r.pvp.honorOf(A.id);
    await r.pvp.bossKilled({ boss: true, miniBoss: false, honor: null, characters: [A.id, B.id] });
    expect((await r.pvp.honorOf(A.id)) - before).toBe(50);
    await r.pvp.bossKilled({ boss: false, miniBoss: true, honor: null, characters: [A.id] });
    expect((await r.pvp.honorOf(A.id)) - before).toBe(60);
    await r.pvp.bossKilled({ boss: true, miniBoss: false, honor: 7, characters: [A.id] });
    expect((await r.pvp.honorOf(A.id)) - before).toBe(67);
    await r.pvp.bossKilled({ boss: false, miniBoss: false, honor: null, characters: [A.id] });
    expect((await r.pvp.honorOf(A.id)) - before).toBe(67);
  });
});
