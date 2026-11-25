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
  start,
  type Player,
  type Reach,
} from './support.js';

/**
 * PvP deaths, the kill log, honor and its ranks, a region's own rule, the warning on entering
 * PvP land, red names as outlaws and damage over time across a portal (b82c to b82g, B8.2b,
 * B8.1b), with real combat.
 */

let ts: TestServer;
let r: Reach;
let statuses: StatusEffectsApi;
let A: Player;
let B: Player;
let C: Player;
const notices: string[] = [];
/** Damage that reached B from A. */
const toB: number[] = [];

/** The pvp2 map's top-left 5 by 5 tiles (0 to 160 px) are a safe region. */
const SAFE_REGION = 9;

beforeAll(async () => {
  const grid = new MapGrid({ width: 30, height: 30, tileSize: 32 });
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) grid.setRegion(x, y, SAFE_REGION);
  const rows = content();
  rows.push(
    ...chunkRows(MAP.pvp2, grid).map((row) => [mapChunks, row] as (typeof rows)[number]),
    [regions, { id: SAFE_REGION, map: MAP.pvp2, kind: 'pvp', data: { rule: 'safe' } }],
    [honorRanks, { id: 1, name: 'Sentinel', honor: 10 }],
    [honorRanks, { id: 2, name: 'Veteran', honor: 1000 }],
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
  A = await player(ts, r, 'aldo@example.com', { map: MAP.safe, at: { x: 200, y: 200 } });
  B = await player(ts, r, 'brin@example.com', { map: MAP.safe, at: { x: 240, y: 200 } });
  C = await player(ts, r, 'cyra@example.com', { map: MAP.safe, at: { x: 200, y: 240 } });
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
  it('to a player on a PvP map costs no EXP; a red name pays the usual loss', async () => {
    await place(MAP.pvp);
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

describe('red names are outlaws (B8.2b)', () => {
  it('a killer registers with the guards’ outlaw registry; a pink attacker does not', async () => {
    // B killed C above, so B is red. D only attacks a white player, which turns D pink, never red.
    await place(MAP.pvp);
    const D = await player(ts, r, 'dora@example.com', { map: MAP.pvp, at: { x: 200, y: 280 } });
    await settle(ts);
    r.combat.damage(C.entity, 1, { source: D.entity });
    await settle(ts);
    expect(r.pvp.colourOf(B.id)).toBe('red');
    expect(r.npcs.fighting.outlaws.is(B.id)).toBe(true);
    expect(r.pvp.colourOf(D.id)).toBe('pink');
    expect(r.npcs.fighting.outlaws.is(D.id)).toBe(false);
  });
});

describe('a party or a guild sticks together, red name or not (owner, 25 November)', () => {
  it('a red name is no enemy of its party or guild, and cannot attack them', async () => {
    // B is red from the kills above. Being an outlaw opens it to guards and to strangers, not
    // to its own party or guild: the group check comes before any name colour is read.
    await place(MAP.pvp);
    expect(r.pvp.colourOf(B.id)).toBe('red');
    const undoParty = r.chars.groups.register('party', {
      of: (id) => (id === A.id || id === B.id ? { id: 'p1', members: [A.id, B.id] } : undefined),
    });
    const undoGuild = r.chars.groups.register('guild', {
      of: (id) => (id === B.id || id === C.id ? { id: 'g1', members: [B.id, C.id] } : undefined),
    });
    try {
      const rel = (x: Player, y: Player) =>
        r.chars.relations.get({ kind: 'player', id: x.id }, { kind: 'player', id: y.id });
      expect(rel(A, B)).toBe('friendly');
      expect(rel(B, A)).toBe('friendly');
      expect(rel(B, C)).toBe('friendly');
      expect(rel(A, C)).toBe('enemy');
    } finally {
      undoParty();
      undoGuild();
    }
  });
});

describe('the kill log and honor (b82d, b82e, B8.1b)', () => {
  it('logs who defeated whom, tells both, and moves honor; a red victim loses double', async () => {
    const log = await r.pvp.killLog(B.id);
    // Newest first: A killed red B, B killed C, A killed B.
    expect(log.map((k) => [k.killerId, k.victimId, k.mapId, k.rule])).toEqual([
      [A.id, B.id, MAP.pvp, 'pvp'],
      [B.id, C.id, MAP.pvp, 'pvp'],
      [A.id, B.id, MAP.pvp, 'pvp'],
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

  it('gives the rank badge its honor reaches; none below the first rank', async () => {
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
  it('nobody hits into or out of a safe region of a PvP map', async () => {
    notices.length = 0;
    await place(MAP.pvp2);
    const rel = () =>
      r.chars.relations.get({ kind: 'player', id: A.id }, { kind: 'player', id: B.id });
    expect(rel()).toBe('enemy');
    expect(notices).toContain(`${A.id}:pvp.warning.enter:{}`);
    // A steps into the safe corner, B stays outside.
    r.world.moveTo(A.entity, r.world.field(MAP.pvp2).id, { x: 60, y: 60 });
    await settle(ts);
    expect(r.pvp.zoneOf(A.id)?.rule).toBe('safe');
    expect(rel()).toBe('friendly');
    expect(notices).toContain(`${A.id}:pvp.warning.leave:{}`);
  });
});

describe('damage over time across a portal (b82g)', () => {
  it('stops hurting once the target is on a safe map, and keeps hurting on PvP land', async () => {
    await place(MAP.pvp);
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
