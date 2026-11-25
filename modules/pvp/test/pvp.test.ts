import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { standardEvents, type EntityId } from '@mmorpg/sdk';
import type { AttackSpec } from '@mmorpg/module-combat';
import { pvpZones } from '../src/index.js';
import type { TestServer } from '../../../tests/support/server.js';
import { MAP, MODULES, player, probe, settle, start, type Player, type Reach } from './support.js';

/**
 * PvP maps and real combat (B8.2; owner, 24 November): a map is a PvP map or it is not, decided
 * through the characters relations registry that every attack asks. Asserted on an attack's
 * `hits` (a target that may not be attacked is never in them; one that may is, hit or missed).
 */

let ts: TestServer;
let r: Reach;
let A: Player;
let B: Player;
let C: Player;
/** Who struck whom by a hit or a miss: `source>target`. */
const struck: string[] = [];

beforeAll(async () => {
  ts = await start([...MODULES, probe((x) => (r = x))]);
  A = await player(ts, r, 'anya@example.com', { map: MAP.safe, at: { x: 200, y: 200 } });
  B = await player(ts, r, 'bram@example.com', { map: MAP.safe, at: { x: 240, y: 200 } });
  C = await player(ts, r, 'cleo@example.com', { map: MAP.safe, at: { x: 200, y: 240 } });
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

/** Everyone on a map's field: B 40 px right of A, C 40 px below. */
async function place(map: number, space = r.world.field(map).id) {
  r.world.moveTo(A.entity, space, { x: 200, y: 200 });
  r.world.moveTo(B.entity, space, { x: 240, y: 200 });
  r.world.moveTo(C.entity, space, { x: 200, y: 240 });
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

/** Publishes a change to the PvP map's rule. */
async function pvpMapRule(rule: 'pvp' | 'safe') {
  await ts.server.content.saveDraft(pvpZones, pvpZones.schema.parse({ map: MAP.pvp, rule }), {
    author: 'test',
  });
  const result = await ts.server.content.publish({ author: 'test' });
  expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
}

describe('the map flag in play', () => {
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

  it('a PvP map: any other player is a target, with a swing or an area attack', async () => {
    await place(MAP.pvp);
    expect(await basic(A, 0)).toContain(B.entity);
    expect(await basic(B, Math.PI)).toContain(A.entity);
    const fromA = circle(A);
    expect(fromA).toContain(B.entity);
    expect(fromA).toContain(C.entity);
    const fromB = circle(B);
    expect(fromB).toContain(A.entity);
    expect(fromB).toContain(C.entity);
  });

  it('a ground zone strikes another player on a PvP map, and nobody on a safe map', async () => {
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
    expect(await zone(MAP.pvp)).toBeGreaterThan(0);
    expect(await zone(MAP.safe)).toBe(0);
  });

  it('a friendly heal reaches others on a safe map, and only the caster on a PvP map', async () => {
    const heal = (p: Player) =>
      circle(p, {
        targets: 'friendly',
        damagePercent: 0,
        effects: [{ type: 'combat.heal', params: { amount: 1 } }],
      });
    await place(MAP.safe);
    expect(heal(A)).toContain(B.entity);
    await place(MAP.pvp);
    expect(heal(A)).not.toContain(B.entity);
  });

  it('turned off, the PvP map lets nobody hit a player; on again, it does', async () => {
    await place(MAP.pvp);
    await ts.server.settings.set('pvp', { enabled: false });
    expect(circle(A)).not.toContain(B.entity);
    await ts.server.settings.set('pvp', { enabled: true });
    expect(circle(A)).toContain(B.entity);
  });

  it('a test play of drafts uses the draft rule, while the live field keeps the published one', async () => {
    await ts.server.content.saveDraft(
      pvpZones,
      pvpZones.schema.parse({ map: MAP.pvp, rule: 'safe' }),
      { author: 'test' },
    );
    const { snapshot } = await ts.server.content.draftSnapshot();
    const copy = r.world.openCopy(snapshot);
    await place(MAP.pvp, r.world.copyField(copy.id, MAP.pvp).id);
    expect(circle(A)).not.toContain(B.entity);
    await place(MAP.pvp);
    expect(circle(A)).toContain(B.entity);
    r.world.closeCopy(copy.id);
    await ts.server.content.saveDraft(
      pvpZones,
      pvpZones.schema.parse({ map: MAP.pvp, rule: 'pvp' }),
      { author: 'test' },
    );
  });

  it('a hot reload keeps the answer for two players already on the PvP map', async () => {
    await place(MAP.pvp);
    expect(circle(A)).toContain(B.entity);
    const { default: pvp } = await import('../src/index.js');
    await ts.server.reloadModule('pvp', pvp);
    expect(circle(A)).toContain(B.entity);
  });

  it('a hot reload follows players who change map while it runs', async () => {
    await place(MAP.pvp);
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

  it('a publish that makes the PvP map safe stops the hits once its field is on the new version', async () => {
    await place(MAP.pvp);
    expect(circle(A)).toContain(B.entity);
    await pvpMapRule('safe');
    // Until its field moves to the new version, the players there keep the old rule.
    await settle(ts);
    expect(circle(A)).toContain(B.entity);
    // A field with players switches when it empties: refresh moves them to the new version.
    r.world.refresh(MAP.pvp);
    await settle(ts);
    expect(circle(A)).not.toContain(B.entity);
    await pvpMapRule('pvp');
    r.world.refresh(MAP.pvp);
    await settle(ts);
    expect(circle(A)).toContain(B.entity);
  });
});

describe('name colours in play (the owner’s rules of 16 November)', () => {
  it('a hit on a PvP map turns the attacker pink, kept in the database; a safe map changes nothing', async () => {
    // C has hit nobody yet in this file.
    await place(MAP.safe);
    expect(circle(C)).not.toContain(B.entity);
    expect(r.pvp.colourOf(C.id)).toBe('white');
    await place(MAP.pvp);
    expect(circle(C)).toContain(B.entity);
    expect(r.pvp.colourOf(C.id)).toBe('pink');
    // The name tag hears it: the players module carries the colour as the fact pk.
    expect(r.players.factsOf(C.id)).toContainEqual({ key: 'pk', value: 'pink' });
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

describe('a party or a guild sticks together (owner, 25 November)', () => {
  it('its members cannot hit each other on a PvP map; everyone else is still an enemy', async () => {
    // The registries parties and guilds fill in a real game; stubbed here so the test needs no
    // social module.
    const undoParty = r.chars.groups.register('party', {
      of: (id) => (id === A.id || id === B.id ? { id: 'p1', members: [A.id, B.id] } : undefined),
    });
    const undoGuild = r.chars.groups.register('guild', {
      of: (id) => (id === B.id || id === C.id ? { id: 'g1', members: [B.id, C.id] } : undefined),
    });
    try {
      await place(MAP.pvp);
      // A and B share a party, B and C share a guild; A and C share nothing.
      expect(circle(A)).toContain(C.entity);
      expect(circle(A)).not.toContain(B.entity);
      expect(circle(B)).toEqual([]);
      const rel = (x: Player, y: Player) =>
        r.chars.relations.get({ kind: 'player', id: x.id }, { kind: 'player', id: y.id });
      expect(rel(A, B)).toBe('friendly');
      expect(rel(B, C)).toBe('friendly');
      expect(rel(A, C)).toBe('enemy');
    } finally {
      undoParty();
      undoGuild();
    }
  });
});

describe('only between two players', () => {
  it('leaves a player and a monster, and two monsters, to the Characters defaults on a PvP map', async () => {
    await place(MAP.pvp);
    const rel = r.chars.relations;
    expect(rel.get({ kind: 'player', id: A.id }, { kind: 'player', id: C.id })).toBe('enemy');
    expect(rel.get({ kind: 'player', id: A.id }, { kind: 'monster', id: C.id })).toBe('enemy');
    expect(rel.get({ kind: 'monster', id: A.id }, { kind: 'monster', id: B.id })).toBe('friendly');
  });
});

describe('the publish checks', () => {
  it('refuse a rule for a missing map', async () => {
    const parsed = pvpZones.schema.parse({ map: 99, rule: 'pvp' });
    await ts.server.content.saveDraft(pvpZones, parsed, { author: 'test' });
    const issues = (await ts.server.content.validate()).filter((i) => i.severity === 'error');
    expect(issues.map((i) => i.message).join('\n')).toContain(
      'PvP rule for map 99: there is no such map',
    );
    await ts.server.content.deleteDraft(pvpZones, parsed.map, 'test');
  });
});

describe('a player who leaves the world', () => {
  it('is no longer answered for: the Characters default decides until they enter again', async () => {
    // A player of its own, so the others keep their state: leaving drops a character's state in
    // every module; only the module's own record of where each player stands decides here.
    const D = await player(ts, r, 'dale@example.com', { map: MAP.pvp2, at: { x: 240, y: 200 } });
    await place(MAP.pvp2);
    r.world.moveTo(D.entity, r.world.field(MAP.pvp2).id, { x: 240, y: 240 });
    await settle(ts);
    const rel = () =>
      r.chars.relations.get({ kind: 'player', id: A.id }, { kind: 'player', id: D.id });
    expect(rel()).toBe('enemy');
    r.ctx.events.emit(standardEvents.characterLeftWorld, { characterId: D.id, reason: 'test' });
    expect(rel()).toBe('friendly');
    r.world.moveTo(D.entity, r.world.field(MAP.safe).id, { x: 240, y: 200 });
    r.world.moveTo(D.entity, r.world.field(MAP.pvp2).id, { x: 240, y: 240 });
    expect(rel()).toBe('enemy');
    r.world.remove(D.entity);
  });
});
