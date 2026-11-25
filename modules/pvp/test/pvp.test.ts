import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { standardEvents, type EntityId } from '@mmorpg/sdk';
import type { AttackSpec } from '@mmorpg/module-combat';
import { pvpZones } from '../src/index.js';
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
 * PvP zones with real combat (B8.2): each map's rule decides who may attack whom, through the
 * characters relations registry that every attack asks. Asserted on an attack's `hits` (a
 * target that may not be attacked is never in them; one that may is, hit or missed).
 */

let ts: TestServer;
let r: Reach;
/** Side 1, side 2, side 1 again, and no side. */
let A: Player;
let B: Player;
let C: Player;
let N: Player;
/** Who struck whom by a hit or a miss: `source>target`. */
const struck: string[] = [];

beforeAll(async () => {
  ts = await start([...MODULES, probe((x) => (r = x))]);
  A = await player(ts, r, 'anya@example.com', {
    map: MAP.safe,
    at: { x: 200, y: 200 },
    side: SIDE_1,
  });
  B = await player(ts, r, 'bram@example.com', {
    map: MAP.safe,
    at: { x: 240, y: 200 },
    side: SIDE_2,
  });
  C = await player(ts, r, 'cleo@example.com', {
    map: MAP.safe,
    at: { x: 200, y: 240 },
    side: SIDE_1,
  });
  N = await player(ts, r, 'nell@example.com', { map: MAP.safe, at: { x: 160, y: 200 } });
  r.ctx.events.on(standardEvents.entityDamaged, (e) => {
    if (e.source !== null) struck.push(`${e.source}>${e.target}`);
  });
  r.ctx.events.on(standardEvents.entityEvaded, (e) => {
    struck.push(`${e.source}>${e.target}`);
  });
}, 120_000);

afterAll(async () => {
  await ts?.server.stop();
});

/** Everyone on a map's field: B 40 px right of A, C 40 px below, N 40 px left. */
async function place(map: number, space = r.world.field(map).id) {
  r.world.moveTo(A.entity, space, { x: 200, y: 200 });
  r.world.moveTo(B.entity, space, { x: 240, y: 200 });
  r.world.moveTo(C.entity, space, { x: 200, y: 240 });
  r.world.moveTo(N.entity, space, { x: 160, y: 200 });
  await settle(ts);
}

/** The entities an attack reached. */
function hitsOf(result: ReturnType<Reach['combat']['attack']>): EntityId[] {
  if (!result.ok) throw new Error(`the attack was refused: ${result.reason}`);
  return result.hits.map((h) => h.target);
}
/** A basic attack facing `facing` radians (0: right, toward B from A). */
const basic = async (p: Player, facing: number) => {
  await settle(ts, 1);
  return hitsOf(r.combat.basicAttack(p.entity, { facing }));
};
/** An instant circle of 70 px round the attacker, as area skills make. */
const circle = (p: Player, more: Partial<AttackSpec> = {}) =>
  hitsOf(
    r.combat.attack(p.entity, {
      source: 'test',
      shape: { kind: 'circle', radius: 70 },
      maxTargets: 10,
      ...more,
    }),
  );

/** Publishes a change to the open map's rule. */
async function openMapRule(rule: 'normal' | 'safe') {
  await ts.server.content.saveDraft(pvpZones, pvpZones.schema.parse({ map: MAP.open, rule }), {
    author: 'test',
  });
  const result = await ts.server.content.publish({ author: 'test' });
  expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
}

describe('the rules in play', () => {
  it('a safe map: no player hits another, with a swing or an area attack; a monster is hit', async () => {
    await place(MAP.safe);
    // Beyond B (x 240) but in reach: the swing passes B on its way, so it would strike B too
    // if B could be attacked.
    const dummy = r.world.spawn(r.world.field(MAP.safe).id, { x: 255, y: 200 });
    r.combat.add(dummy, { kind: 'monster', maxHp: 100000, radius: 12, stats: {}, mobId: 7 });
    await settle(ts);
    const swing = await basic(A, 0);
    expect(swing).not.toContain(B.entity);
    expect(swing).toContain(dummy);
    const area = circle(A);
    expect(area).not.toContain(B.entity);
    expect(area).toContain(dummy);
    r.world.remove(dummy);
  });

  for (const map of [MAP.open, MAP.guarded]) {
    it(`map ${map} (${map === MAP.open ? 'normal' : 'contested'}): different sides fight, the same side and no side do not`, async () => {
      await place(map);
      expect(await basic(A, 0)).toContain(B.entity);
      expect(await basic(B, Math.PI)).toContain(A.entity);
      const fromA = circle(A);
      expect(fromA).toContain(B.entity);
      expect(fromA).not.toContain(C.entity);
      expect(fromA).not.toContain(N.entity);
      const fromB = circle(B);
      expect(fromB).toContain(A.entity);
      expect(fromB).not.toContain(N.entity);
      expect(circle(N)).toEqual([]);
    });
  }

  it('a ground zone strikes an enemy on the open map, and nobody on the safe map', async () => {
    const zone = async (map: number) => {
      await place(map);
      struck.length = 0;
      hitsOf(
        r.combat.attack(A.entity, {
          source: 'zone',
          shape: { kind: 'circle', radius: 20 },
          origin: { x: 240, y: 200 },
          spawn: 'zone',
          zone: { delayMs: 0, durationMs: 300, tickMs: 100 },
        }),
      );
      await settle(ts, 12);
      return struck.filter((s) => s === `${A.entity}>${B.entity}`).length;
    };
    expect(await zone(MAP.open)).toBeGreaterThan(0);
    expect(await zone(MAP.safe)).toBe(0);
  });

  it('a player with no side heals neither side on the open map, and neither side heals them', async () => {
    await place(MAP.open);
    const heal = (p: Player) =>
      circle(p, {
        targets: 'friendly',
        damagePercent: 0,
        effects: [{ type: 'combat.heal', params: { amount: 1 } }],
      });
    const fromN = heal(N);
    expect(fromN).not.toContain(A.entity);
    expect(fromN).not.toContain(B.entity);
    expect(heal(A)).not.toContain(N.entity);
    // Same side still heals: C stands with A.
    expect(heal(A)).toContain(C.entity);
  });

  it('the home of side 1: side 1 hits side 2, who cannot hit back or heal it', async () => {
    await place(MAP.home);
    expect(await basic(A, 0)).toContain(B.entity);
    expect(await basic(B, Math.PI)).not.toContain(A.entity);
    expect(circle(B)).not.toContain(A.entity);
    const heal = circle(B, {
      targets: 'friendly',
      damagePercent: 0,
      effects: [{ type: 'combat.heal', params: { amount: 1 } }],
    });
    expect(heal).not.toContain(A.entity);
  });

  it('turned off, the open map lets nobody hit a player; on again, it does', async () => {
    await place(MAP.open);
    await ts.server.settings.set('pvp', { enabled: false });
    expect(circle(A)).not.toContain(B.entity);
    await ts.server.settings.set('pvp', { enabled: true });
    expect(circle(A)).toContain(B.entity);
  });

  it('a test play of drafts uses the draft rule, while the live field keeps the published one', async () => {
    await ts.server.content.saveDraft(
      pvpZones,
      pvpZones.schema.parse({ map: MAP.open, rule: 'safe' }),
      { author: 'test' },
    );
    const { snapshot } = await ts.server.content.draftSnapshot();
    const copy = r.world.openCopy(snapshot);
    await place(MAP.open, r.world.copyField(copy.id, MAP.open).id);
    expect(circle(A)).not.toContain(B.entity);
    await place(MAP.open);
    expect(circle(A)).toContain(B.entity);
    r.world.closeCopy(copy.id);
    await ts.server.content.saveDraft(
      pvpZones,
      pvpZones.schema.parse({ map: MAP.open, rule: 'normal' }),
      { author: 'test' },
    );
  });

  it('a hot reload keeps the answer for two players already on the open map', async () => {
    await place(MAP.open);
    expect(circle(A)).toContain(B.entity);
    const { default: pvp } = await import('../src/index.js');
    await ts.server.reloadModule('pvp', pvp);
    expect(circle(A)).toContain(B.entity);
  });

  it('a hot reload follows players who change map while it runs', async () => {
    await place(MAP.open);
    expect(circle(A)).toContain(B.entity);
    const { default: pvp } = await import('../src/index.js');
    // Both go to the safe map between the old module's last word and the new one's start.
    const reloading = ts.server.reloadModule('pvp', pvp);
    const safe = r.world.field(MAP.safe).id;
    r.world.moveTo(A.entity, safe, { x: 200, y: 200 });
    r.world.moveTo(B.entity, safe, { x: 240, y: 200 });
    await reloading;
    await settle(ts);
    expect(circle(A)).not.toContain(B.entity);
  });

  it('a publish that makes the open map safe stops the hits once its field is on the new version', async () => {
    await place(MAP.open);
    expect(circle(A)).toContain(B.entity);
    await openMapRule('safe');
    // Until its field moves to the new version, the players there keep the old rule.
    await settle(ts);
    expect(circle(A)).toContain(B.entity);
    // A field with players switches when it empties: refresh moves them to the new version.
    r.world.refresh(MAP.open);
    await settle(ts);
    expect(circle(A)).not.toContain(B.entity);
    await openMapRule('normal');
    r.world.refresh(MAP.open);
    await settle(ts);
    expect(circle(A)).toContain(B.entity);
  });

  it('lawless: only the other side, as everywhere (owner, 16 November: your own side is safe)', async () => {
    await place(MAP.free);
    const hits = circle(A);
    expect(hits).toContain(B.entity);
    expect(hits).not.toContain(C.entity);
    expect(hits).not.toContain(N.entity);
  });
});

describe('name colours in play (the owner’s rules of 16 November)', () => {
  it('a hit on a normal map turns the attacker pink, kept in the database; a lawless map changes nothing', async () => {
    // C has hit nobody yet in this file.
    await place(MAP.free);
    expect(circle(C)).toContain(B.entity);
    expect(r.pvp.colourOf(C.id)).toBe('white');
    await place(MAP.open);
    expect(circle(C)).toContain(B.entity);
    expect(r.pvp.colourOf(C.id)).toBe('pink');
    // The name tag hears it: the players module carries the colour as the fact pk.
    expect(r.players.factsOf(C.id)).toContainEqual({ key: 'pk', value: 'pink' });
    expect(r.players.factsOf(N.id).some((f) => f.key === 'pk')).toBe(false);
    await expect
      .poll(async () => {
        const [row] = await ts.server.db.query<{ pink_until: Date | null }>(
          'SELECT pink_until FROM pvp_marks WHERE character_id = $1',
          [C.id],
        );
        return row?.pink_until ? new Date(row.pink_until).getTime() > Date.now() : false;
      })
      .toBe(true);
  });
});

describe('only between two players', () => {
  it('leaves a player and a monster, and two monsters, to the Characters defaults on the open map', async () => {
    await place(MAP.open);
    const rel = r.chars.relations;
    // C is on A's side: as players they are friendly here, but a monster is no side's player.
    expect(rel.get({ kind: 'player', id: A.id }, { kind: 'player', id: C.id })).toBe('friendly');
    expect(rel.get({ kind: 'player', id: A.id }, { kind: 'monster', id: C.id })).toBe('enemy');
    // A and B are of two sides: as players they fight here, as monsters they do not.
    expect(rel.get({ kind: 'player', id: A.id }, { kind: 'player', id: B.id })).toBe('enemy');
    expect(rel.get({ kind: 'monster', id: A.id }, { kind: 'monster', id: B.id })).toBe('friendly');
  });
});

describe('the publish checks', () => {
  it('refuse a rule for a missing map, a home with no side and a home with an unknown side', async () => {
    const check = async (row: Record<string, unknown>, says: string) => {
      const parsed = pvpZones.schema.parse(row);
      await ts.server.content.saveDraft(pvpZones, parsed, { author: 'test' });
      const issues = (await ts.server.content.validate()).filter((i) => i.severity === 'error');
      expect(issues.map((i) => i.message).join('\n')).toContain(says);
      await ts.server.content.deleteDraft(pvpZones, parsed.map, 'test');
    };
    await check({ map: 99, rule: 'normal' }, 'PvP rule for map 99: there is no such map');
    await check(
      { map: MAP.safe, rule: 'home' },
      `PvP rule for map ${MAP.safe}: a home needs the side whose home it is`,
    );
    await check(
      { map: MAP.safe, rule: 'home', side: 9 },
      `PvP rule for map ${MAP.safe}: there is no side 9`,
    );
  });
});

describe('a player who leaves the world', () => {
  it('is no longer answered for: the Characters default decides until they enter again', async () => {
    // A player of its own, so the others keep their state: leaving drops a character's state in
    // every module; only the module's own record of where each player stands decides here.
    const D = await player(ts, r, 'dale@example.com', {
      map: MAP.free,
      at: { x: 240, y: 200 },
      side: SIDE_2,
    });
    await place(MAP.free);
    r.world.moveTo(D.entity, r.world.field(MAP.free).id, { x: 240, y: 240 });
    await settle(ts);
    const rel = () =>
      r.chars.relations.get({ kind: 'player', id: A.id }, { kind: 'player', id: D.id });
    expect(rel()).toBe('enemy');
    r.ctx.events.emit(standardEvents.characterLeftWorld, { characterId: D.id, reason: 'test' });
    expect(rel()).toBe('friendly');
    r.world.moveTo(D.entity, r.world.field(MAP.safe).id, { x: 240, y: 200 });
    r.world.moveTo(D.entity, r.world.field(MAP.free).id, { x: 240, y: 240 });
    expect(rel()).toBe('enemy');
    r.world.remove(D.entity);
  });
});

describe('without the factions module', () => {
  it('an open map publishes with a warning that nobody has a side', async () => {
    await ts.server.stop();
    const modules = MODULES.filter((m) => m.manifest.id !== 'factions');
    const rows = content([[pvpZones, { map: MAP.open, rule: 'normal' }]]).filter(
      ([def]) => def.id !== 'factions.faction',
    );
    ts = await start([...modules, probe((x) => (r = x))], rows);
    const warnings = (await ts.server.content.validate()).filter((i) => i.severity === 'warning');
    expect(warnings.map((i) => i.message)).toContain(
      `PvP rule for map ${MAP.open}: without the factions module no player has a side, so nobody fights here`,
    );
  }, 120_000);
});
