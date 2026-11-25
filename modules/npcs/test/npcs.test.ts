import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import { MARKERS, npcDefs, placements } from '../src/index.js';
import { talkMessage } from '../src/client.js';
import type { TestServer } from '../../../tests/support/server.js';
import {
  clock,
  content,
  join,
  KEEPER,
  KEEPER_SPOT,
  reach,
  SECRET,
  settle,
  start,
  ticksUntil,
  WANDER_RADIUS,
  WANDER_SPOT,
  WANDERER,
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

/** The live NPC entity of an `npcs.npc` id on a map. */
function npcEntity(npc: number, map = 1): number {
  const found = reach.npcs.npcsIn(space(map)).find((e) => reach.npcs.npcOf(e)?.def.id === npc);
  if (found === undefined) throw new Error(`npc ${npc} is not on map ${map}`);
  return found;
}

const at = (entity: number) => {
  const p = reach.world.position(entity)!;
  return { x: p.x, y: p.y };
};
const facing = (entity: number) => reach.movement.mover(entity)!.facing;

/** A player in the world on map 1 with the three NPCs there and told to its client. */
async function playerWithNpcs(email = 'ana@example.com'): Promise<Player> {
  const p = await join(ts, email, clients);
  await ticksUntil(ts, () => reach.npcs.npcsIn(space()).length === 3, 'the NPCs');
  await ticksUntil(ts, () => p.heard.info.length >= 3, 'the NPC infos');
  return p;
}

describe('NPCs on their map (B6.6)', () => {
  it('stand at their spot facing their way once a player is there, and nowhere nobody is', async () => {
    ts = await start();
    await publish();
    // Nobody on map 1 yet: opening it puts no NPC there.
    const before = space();
    await settle(ts, 6);
    expect(reach.npcs.npcsIn(before)).toEqual([]);
    const p = await playerWithNpcs();
    const keeper = npcEntity(KEEPER);
    expect(at(keeper)).toEqual(KEEPER_SPOT);
    expect(facing(keeper)).toBe(1); // left
    expect(at(npcEntity(WANDERER))).toEqual(WANDER_SPOT);
    // Map 2 has a keeper placed, but nobody is there: no NPC, no work.
    expect(reach.npcs.npcsIn(space(2))).toEqual([]);
    // What the client was told: the keeper's name, look, range and its speech marker.
    const info = p.heard.info.find((i) => i.entity === keeper)!;
    expect(info).toMatchObject({
      npc: KEEPER,
      name: 'npcs.name.keeper',
      shown: true,
      range: 96,
      marker: MARKERS.indexOf('talk'),
    });
    expect(info.look).toContain('body=lpc.male.body');
    // Never a combatant: nothing can attack it (guards that fight are B7.1b).
    expect(reach.combat.health(keeper)).toBeUndefined();
    // The guard tag is a role other modules can find NPCs by.
    expect(reach.npcs.withRole(space(), 'guard')).toEqual([keeper]);
    expect(reach.npcs.npcsOnMap(2).map((d) => d.id)).toEqual([KEEPER]);
  });

  it('wander inside their area, and one with no area stands still', async () => {
    ts = await start();
    await publish();
    clock.freeze();
    await playerWithNpcs();
    const wanderer = npcEntity(WANDERER);
    const keeper = npcEntity(KEEPER);
    const seen = new Set<string>();
    let farthest = 0;
    for (let i = 0; i < 600; i++) {
      clock.now += 50;
      ts.server.runTick();
      const p = at(wanderer);
      seen.add(`${Math.round(p.x)},${Math.round(p.y)}`);
      farthest = Math.max(farthest, Math.hypot(p.x - WANDER_SPOT.x, p.y - WANDER_SPOT.y));
      expect(at(keeper)).toEqual(KEEPER_SPOT);
    }
    // Thirty seconds: it walked to several places, never out of its area.
    expect(seen.size).toBeGreaterThan(10);
    expect(farthest).toBeGreaterThan(8);
    expect(farthest).toBeLessThanOrEqual(WANDER_RADIUS + 0.5);
  });
});

describe('talking to an NPC (B6.6)', () => {
  it('answers with the greeting and the buttons of roles that are on, turns to the player and emits npc.interacted', async () => {
    ts = await start();
    await publish();
    const p = await playerWithNpcs();
    const keeper = npcEntity(KEEPER);
    p.talk(keeper);
    await ticksUntil(ts, () => p.heard.dialogues.length === 1, 'the dialogue');
    expect(p.heard.dialogues[0]).toEqual({
      entity: keeper,
      npc: KEEPER,
      name: 'npcs.name.keeper',
      look: expect.stringContaining('body=') as string,
      text: 'npcs.greeting.keeper',
      // The guard is a tag with no button; no module here offers storage: skipped.
      buttons: [{ role: 'bank', label: 'probe.role.bank' }],
    });
    // The player stands right of it: it turns right.
    expect(facing(keeper)).toBe(3);
    expect(reach.interacted).toEqual([
      {
        characterId: p.characterId,
        entity: p.entity,
        spaceId: space(),
        npcId: KEEPER,
        placementId: '1',
        roles: ['bank', 'guard'],
        params: {},
      },
    ]);
    expect(reach.npcs.talkingTo(p.characterId)?.entity).toBe(keeper);
  });

  it('stops a wandering NPC while it is spoken to, and lets it walk on after', async () => {
    ts = await start();
    await publish();
    clock.freeze();
    const p = await playerWithNpcs();
    const wanderer = npcEntity(WANDERER);
    // Wait until it walks, then stand the player beside it and speak.
    let from = at(wanderer);
    await ticksUntil(
      ts,
      () => {
        const now = at(wanderer);
        const moved = now.x !== from.x || now.y !== from.y;
        from = now;
        return moved;
      },
      'a walk',
    );
    const here = at(wanderer);
    reach.movement.teleport(p.entity, here.x, here.y + 40);
    await settle(ts, 2);
    p.talk(wanderer);
    await ticksUntil(ts, () => p.heard.dialogues.length === 1, 'the dialogue');
    expect(facing(wanderer)).toBe(2); // down, to the player
    const held = at(wanderer);
    for (let i = 0; i < 200; i++) {
      clock.now += 50;
      ts.server.runTick();
    }
    expect(at(wanderer)).toEqual(held);
    // The player closes the box: it keeps facing them a moment, then walks again.
    p.close(wanderer);
    await ticksUntil(ts, () => reach.npcs.talkingTo(p.characterId) === undefined, 'closed');
    await ticksUntil(
      ts,
      () => {
        const now = at(wanderer);
        return now.x !== held.x || now.y !== held.y;
      },
      'walking again',
    );
  });

  it('refuses a talk from too far, to what is no NPC or on another map, to a hidden NPC, and from the dead', async () => {
    ts = await start();
    await publish();
    const p = await playerWithNpcs();
    const keeper = npcEntity(KEEPER);
    const secret = npcEntity(SECRET);
    const refusals = async (n: number) =>
      ticksUntil(ts, () => p.heard.refused.length === n, `refusal ${n}`);
    // Too far: 97 pixels with a talk range of 96.
    reach.movement.teleport(p.entity, KEEPER_SPOT.x + 97, KEEPER_SPOT.y);
    await settle(ts, 2);
    p.talk(keeper);
    await refusals(1);
    expect(p.heard.refused[0]).toEqual({ entity: keeper, messageKey: 'npcs.error.too_far' });
    // The player's own entity is no NPC.
    p.talk(p.entity);
    await refusals(2);
    expect(p.heard.refused[1]!.messageKey).toBe('npcs.error.not_here');
    // The hidden NPC: told to the client as not shown, and refused as if not there.
    expect(p.heard.info.find((i) => i.entity === secret)).toMatchObject({ shown: false });
    reach.movement.teleport(p.entity, 200, 240);
    await settle(ts, 2);
    p.talk(secret);
    await refusals(3);
    expect(p.heard.refused[2]!.messageKey).toBe('npcs.error.not_here');
    // It shows once its condition holds and npcs is told to look again.
    reach.knows.add(p.characterId);
    reach.npcs.refresh(p.characterId);
    await ticksUntil(
      ts,
      () => p.heard.info.some((i) => i.entity === secret && i.shown),
      'the secret NPC shown',
    );
    p.talk(secret);
    await ticksUntil(ts, () => p.heard.dialogues.length === 1, 'the secret dialogue');
    // A keeper on map 2 is not on the player's map. (Talks are 4 a second: wait for room.)
    await pause(1000);
    const p2 = await join(ts, 'boris@example.com', clients);
    reach.world.moveTo(p2.entity, space(2), { x: 100, y: 120 });
    await ticksUntil(ts, () => reach.npcs.npcsIn(space(2)).length === 1, 'map 2 keeper');
    p.talk(npcEntity(KEEPER, 2));
    await refusals(4);
    expect(p.heard.refused[3]!.messageKey).toBe('npcs.error.not_here');
    // The dead cannot talk.
    await pause(300);
    reach.movement.teleport(p.entity, KEEPER_SPOT.x + 30, KEEPER_SPOT.y);
    reach.combat.damage(p.entity, 10_000);
    await settle(ts, 2);
    p.talk(keeper);
    await refusals(5);
    expect(p.heard.refused[4]!.messageKey).toBe('npcs.error.dead');
    // Only the secret NPC's talk went out as npc.interacted.
    expect(reach.interacted.map((e) => e.npcId)).toEqual([SECRET]);
  });

  it('has animals that do not talk: told to the client, no warning, and a talk to one is refused (E15)', async () => {
    const rows = content();
    rows.push(
      [npcDefs, { id: 4, name: 'npcs.name.goat', sprite: 'sheet:slime', talk: false }],
      [placements, { id: 30, npc: 4, map: 1, x: 260, y: 200 }],
    );
    ts = await start(rows);
    const result = await publish();
    // A talking NPC with nothing to say is warned about; the goat is not.
    expect(result.issues.filter((i) => i.key === '4')).toEqual([]);
    const p = await join(ts, 'ana@example.com', clients);
    await ticksUntil(ts, () => reach.npcs.npcsIn(space()).length === 4, 'the NPCs');
    await ticksUntil(ts, () => p.heard.info.length >= 4, 'the NPC infos');
    const goat = npcEntity(4);
    expect(p.heard.info.find((i) => i.entity === goat)).toMatchObject({ talk: false });
    expect(p.heard.info.find((i) => i.entity === npcEntity(KEEPER))).toMatchObject({ talk: true });
    p.talk(goat);
    await ticksUntil(ts, () => p.heard.refused.length === 1, 'the refusal');
    expect(p.heard.refused[0]).toEqual({ entity: goat, messageKey: 'npcs.error.silent' });
    expect(p.heard.dialogues).toEqual([]);
    expect(reach.interacted).toEqual([]);
    expect(reach.npcs.talkingTo(p.characterId)).toBeFalsy();
  });

  it('drops talks past the rate limit', async () => {
    ts = await start();
    await publish();
    const p = await playerWithNpcs();
    const keeper = npcEntity(KEEPER);
    for (let i = 0; i < 6; i++) p.client.send(talkMessage, { entity: keeper });
    p.client.flush();
    await settle(ts, 10);
    // Four a second, a burst of four: two of the six were dropped.
    expect(p.heard.dialogues).toHaveLength(4);
  });
});

describe('role buttons (Review D7)', () => {
  it('a chosen role emits npc.interacted with its parameters and ends the talk', async () => {
    ts = await start();
    await publish();
    const p = await playerWithNpcs();
    const keeper = npcEntity(KEEPER);
    p.talk(keeper);
    await ticksUntil(ts, () => p.heard.dialogues.length === 1, 'the dialogue');
    p.role(keeper, 'bank');
    await ticksUntil(ts, () => reach.interacted.length === 2, 'the role');
    expect(reach.interacted[1]).toEqual({
      characterId: p.characterId,
      entity: p.entity,
      spaceId: space(),
      npcId: KEEPER,
      placementId: '1',
      roles: ['bank'],
      role: 'bank',
      params: { vault: 'gold' },
    });
    expect(reach.npcs.talkingTo(p.characterId)).toBeUndefined();
  });

  it('a chosen role’s window lasts while the player stays near, and closes when they walk away or change maps', async () => {
    ts = await start();
    await publish();
    const p = await playerWithNpcs();
    const keeper = npcEntity(KEEPER);
    const choose = async (n: number) => {
      p.talk(keeper);
      await ticksUntil(ts, () => p.heard.dialogues.length === n, `dialogue ${n}`);
      p.role(keeper, 'bank');
      await ticksUntil(ts, () => reach.interacted.length === 2 * n, `role ${n}`);
    };
    await choose(1);
    expect(reach.npcs.windowOf(p.characterId)).toEqual({ npc: keeper, role: 'bank' });
    // Near the keeper it stays open.
    await settle(ts, 12);
    expect(reach.closedWindows).toEqual([]);
    // Past the talk range and its slack (96 + 64): the bank's module is told to close it.
    reach.movement.teleport(p.entity, KEEPER_SPOT.x + 200, KEEPER_SPOT.y);
    await ticksUntil(ts, () => reach.closedWindows.length === 1, 'closed by distance');
    expect(reach.closedWindows).toEqual([p.characterId]);
    expect(reach.npcs.windowOf(p.characterId)).toBeUndefined();
    // Back by the keeper (talks are 4 a second), open it again, then change maps.
    reach.movement.teleport(p.entity, KEEPER_SPOT.x + 30, KEEPER_SPOT.y);
    await settle(ts, 2);
    await pause(300);
    await choose(2);
    reach.world.moveTo(p.entity, space(2), { x: 100, y: 130 });
    await ticksUntil(ts, () => reach.closedWindows.length === 2, 'closed by the map change');
    expect(reach.npcs.windowOf(p.characterId)).toBeUndefined();
  });

  it('refuses a role without a talk, one it does not offer, a tag, and from out of range', async () => {
    ts = await start();
    await publish();
    const p = await playerWithNpcs();
    const keeper = npcEntity(KEEPER);
    const refused = (n: number) => ticksUntil(ts, () => p.heard.refused.length === n, `${n}`);
    p.role(keeper, 'bank');
    await refused(1);
    expect(p.heard.refused[0]!.messageKey).toBe('npcs.error.not_talking');
    // Each refusal after a talk ends it, as the client's box closed when the button was
    // chosen: the NPC walks on, and the player speaks to it again.
    const talkAgain = async (n: number) => {
      p.talk(keeper);
      await ticksUntil(ts, () => p.heard.dialogues.length === n, `dialogue ${n}`);
      expect(reach.npcs.talkingTo(p.characterId)?.entity).toBe(keeper);
    };
    const ended = async (n: number) => {
      await ticksUntil(ts, () => p.heard.closed.length === n, `closed ${n}`);
      expect(reach.npcs.talkingTo(p.characterId)).toBeUndefined();
    };
    // Storage: listed, but no module here offers it.
    await talkAgain(1);
    p.role(keeper, 'storage');
    await refused(2);
    await ended(1);
    // The guard: a tag, no button.
    await talkAgain(2);
    p.role(keeper, 'guard');
    await refused(3);
    await ended(2);
    expect(p.heard.refused.slice(1).map((r) => r.messageKey)).toEqual([
      'npcs.error.no_role',
      'npcs.error.no_role',
    ]);
    // Past the talk range but within its slack: the talk lasts, the role is refused.
    await talkAgain(3);
    reach.movement.teleport(p.entity, KEEPER_SPOT.x + 120, KEEPER_SPOT.y);
    await settle(ts, 6);
    expect(reach.npcs.talkingTo(p.characterId)?.entity).toBe(keeper);
    p.role(keeper, 'bank');
    await refused(4);
    expect(p.heard.refused[3]!.messageKey).toBe('npcs.error.too_far');
    await ended(3);
    expect(p.heard.closed).toEqual([keeper, keeper, keeper]);
    expect(reach.interacted.filter((e) => e.role !== undefined)).toEqual([]);
  });

  it('a role whose module is off is skipped, and shows once a module registers it', async () => {
    ts = await start();
    await publish();
    const p = await playerWithNpcs();
    const keeper = npcEntity(KEEPER);
    // The keeper lists `post`, which no module offers yet.
    p.talk(keeper);
    await ticksUntil(ts, () => p.heard.dialogues.length === 1, 'the dialogue');
    expect(p.heard.dialogues[0]!.buttons.map((b) => b.role)).toEqual(['bank']);
    // A module that offers it starts: its button shows, in the NPC's order.
    const stop = reach.npcs.roles.register({ role: 'post', module: 'post', label: 'post.role' });
    p.talk(keeper);
    await ticksUntil(ts, () => p.heard.dialogues.length === 2, 'the dialogue again');
    expect(p.heard.dialogues[1]!.buttons.map((b) => b.role)).toEqual(['bank', 'post']);
    // It stops: skipped again, and choosing it is refused.
    stop();
    p.talk(keeper);
    await ticksUntil(ts, () => p.heard.dialogues.length === 3, 'the third dialogue');
    expect(p.heard.dialogues[2]!.buttons.map((b) => b.role)).toEqual(['bank']);
    p.role(keeper, 'post');
    await ticksUntil(ts, () => p.heard.refused.length === 1, 'refused');
    expect(p.heard.refused[0]!.messageKey).toBe('npcs.error.no_role');
  });
});

describe('conversations end (B6.6)', () => {
  it('when the player walks away, changes maps or dies, or the NPC goes', async () => {
    ts = await start();
    await publish();
    const p = await playerWithNpcs();
    const keeper = npcEntity(KEEPER);
    p.talk(keeper);
    await ticksUntil(ts, () => p.heard.dialogues.length === 1, 'the dialogue');
    // Walked off past the range and its slack (96 + 64).
    reach.movement.teleport(p.entity, KEEPER_SPOT.x + 200, KEEPER_SPOT.y);
    await ticksUntil(ts, () => p.heard.closed.length === 1, 'closed by distance');
    expect(p.heard.closed).toEqual([keeper]);
    expect(reach.npcs.talkingTo(p.characterId)).toBeUndefined();
    // A map change.
    reach.movement.teleport(p.entity, KEEPER_SPOT.x + 30, KEEPER_SPOT.y);
    await settle(ts, 2);
    p.talk(keeper);
    await ticksUntil(ts, () => p.heard.dialogues.length === 2, 'the second dialogue');
    reach.world.moveTo(p.entity, space(2), { x: 100, y: 130 });
    await ticksUntil(ts, () => p.heard.closed.length === 2, 'closed by the map change');
    // The NPC goes (a map refresh takes the old space's NPCs along; a despawn ends it).
    const keeper2 = await (async () => {
      await ticksUntil(ts, () => reach.npcs.npcsIn(space(2)).length === 1, 'map 2 keeper');
      return npcEntity(KEEPER, 2);
    })();
    p.talk(keeper2);
    await ticksUntil(ts, () => p.heard.dialogues.length === 3, 'the third dialogue');
    reach.npcs.despawn(keeper2);
    await ticksUntil(ts, () => p.heard.closed.length === 3, 'closed by the despawn');
    expect(p.heard.closed[2]).toBe(keeper2);
    // The player dies while talking.
    const keeper3 = await (async () => {
      await ticksUntil(ts, () => reach.npcs.npcsIn(space(2)).length === 1, 'map 2 keeper again');
      return npcEntity(KEEPER, 2);
    })();
    await new Promise((r) => setTimeout(r, 1000));
    p.talk(keeper3);
    await ticksUntil(ts, () => p.heard.dialogues.length === 4, 'the fourth dialogue');
    reach.combat.damage(p.entity, 10_000);
    await ticksUntil(ts, () => p.heard.closed.length === 4, 'closed by death');
    expect(reach.npcs.talkingTo(p.characterId)).toBeUndefined();
  });

  it('when the connection drops, though a character that just fought stays in the world', async () => {
    ts = await start();
    await publish();
    const p = await playerWithNpcs();
    const keeper = npcEntity(KEEPER);
    p.talk(keeper);
    await ticksUntil(ts, () => p.heard.dialogues.length === 1, 'the dialogue');
    // A hit: after a drop, sessions keeps the character in the world (combatLogoutSeconds).
    reach.combat.damage(p.entity, 5);
    p.client.close();
    await ticksUntil(ts, () => reach.npcs.talkingTo(p.characterId) === undefined, 'talk ended');
    expect(reach.world.position(p.entity)).toBeDefined();
  });
});

describe('markers over the head (B6.6)', () => {
  it('show the NPC’s own marker, a provider’s for one player only, and change when told', async () => {
    ts = await start();
    await publish();
    const ana = await playerWithNpcs('ana@example.com');
    const boris = await playerWithNpcs('boris@example.com');
    const keeper = npcEntity(KEEPER);
    const wanderer = npcEntity(WANDERER);
    const markerOf = (p: Player, entity: number) =>
      MARKERS[p.heard.info.filter((i) => i.entity === entity).at(-1)!.marker];
    expect(markerOf(ana, keeper)).toBe('talk');
    expect(markerOf(ana, wanderer)).toBe('none');
    // A quest ready to hand in for Ana (as quests will say, B7.1): over the speech marker.
    reach.markers.set(ana.characterId, 'ready');
    reach.npcs.markers.changed(ana.characterId);
    await ticksUntil(ts, () => markerOf(ana, keeper) === 'ready', 'Ana’s marker');
    expect(markerOf(ana, wanderer)).toBe('ready');
    await settle(ts, 3);
    expect(markerOf(boris, keeper)).toBe('talk');
    // Back to nothing from the provider: the NPC's own marker again.
    reach.markers.delete(ana.characterId);
    reach.npcs.markers.changed();
    await ticksUntil(ts, () => markerOf(ana, keeper) === 'talk', 'Ana’s marker back');
    expect(markerOf(ana, wanderer)).toBe('none');
  });
});

describe('content versions (Review D18)', () => {
  it('a stale map with nobody on it loses its NPCs, so it switches to the new version', async () => {
    ts = await start();
    await publish();
    const p = await playerWithNpcs();
    const old = space();
    // A new version moves the keeper; the player is still on the old map.
    await ts.server.content.saveDraft(
      placements,
      placements.schema.parse({ id: 1, npc: KEEPER, map: 1, x: 300, y: 300 }),
      { author: 'test' },
    );
    await publish();
    await settle(ts, 4);
    expect(space()).toBe(old);
    expect(at(npcEntity(KEEPER))).toEqual(KEEPER_SPOT);
    // The player leaves for map 2: map 1 empties, its NPCs go and the field retires.
    reach.world.moveTo(p.entity, space(2), { x: 100, y: 130 });
    await ticksUntil(ts, () => reach.world.instance(old) === undefined, 'the old field retired');
    // Back on map 1: the new version's keeper stands at its new spot.
    reach.world.moveTo(p.entity, space(), { x: 260, y: 300 });
    await ticksUntil(ts, () => reach.npcs.npcsIn(space()).length === 3, 'the new NPCs');
    expect(at(npcEntity(KEEPER))).toEqual({ x: 300, y: 300 });
  });
});

describe('publish checks (design 2.12.7)', () => {
  it('names a missing NPC or map, a spot off the map, a bad look, roles, conditions and an NPC with nothing to say', async () => {
    const rows = content();
    rows.push(
      [
        npcDefs,
        {
          id: 9,
          sprite: 'body=',
          roles: [{ role: 'bank', params: {} }, { role: 'bank' }, { role: 'shop' }],
        },
      ],
      [npcDefs, { id: 10 }],
      [npcDefs, { id: 11, talk: false, greeting: 'npc.x.greeting' }],
      [npcDefs, { id: 12, talk: false }],
      [placements, { id: 20, npc: 99, map: 1 }],
      [placements, { id: 21, npc: KEEPER, map: 77 }],
      [placements, { id: 22, npc: KEEPER, map: 2, x: 640, y: 10 }],
      [placements, { id: 23, npc: KEEPER, map: 1, show_if: { condition: 'nobody.knows' } }],
    );
    ts = await start(rows);
    const result = await ts.server.content.publish({ author: 'test' });
    const said = result.issues.map((i) => `${i.severity} ${i.key}: ${i.message}`);
    expect(said).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^error 9: sprite: /),
        'error 9: roles: bank is listed twice',
        'warning 10: it has no greeting and no roles: speaking to it shows an empty box',
        expect.stringMatching(/^warning 11: it does not talk \(talk is off\)/),
        expect.stringMatching(/^error 9: roles: bank: vault: /),
        'warning 9: roles: no module that is on offers shop; it is skipped',
        'error 20: npc 99 does not exist',
        'error 21: map 77 does not exist',
        'error 22: the spot is outside the map',
        expect.stringMatching(/^error 23: show_if: unknown condition 'nobody.knows'/),
      ]),
    );
    expect(result.ok).toBe(false);
  });
});

describe('the chat balloon over an NPC (owner, reference MapleStory v83)', () => {
  /** The test game with the keeper saying two lines, a short interval and a short balloon. */
  function withLines(): ReturnType<typeof content> {
    const rows = content();
    const keeper = rows.find(([def, row]) => def === npcDefs && row.id === KEEPER)!;
    Object.assign(keeper[1], {
      say: ['npcs.say.one', 'npcs.say.two'],
      say_every_ms: 1000,
      say_ms: 1200,
    });
    return rows;
  }

  it('says its lines in turn over its head, to the players who see it', async () => {
    ts = await start(withLines());
    await publish();
    clock.freeze();
    const player = await playerWithNpcs();
    const keeper = npcEntity(KEEPER);
    // Its first line comes at its own moment within the interval, then the next one after it.
    await ticksUntil(ts, () => player.heard.says.length >= 1, 'its first line');
    expect(player.heard.says[0]).toMatchObject({ entity: keeper, text: 'npcs.say.one', ms: 1200 });
    await ticksUntil(ts, () => player.heard.says.length >= 2, 'its second line');
    expect(player.heard.says[1]).toMatchObject({ entity: keeper, text: 'npcs.say.two' });
    // Only the NPC with lines says anything: the others stay quiet, and it goes round again.
    await ticksUntil(ts, () => player.heard.says.length >= 5, 'its lines round again');
    expect(player.heard.says.every((s) => s.entity === keeper)).toBe(true);
    expect(new Set(player.heard.says.map((s) => s.text))).toEqual(
      new Set(['npcs.say.one', 'npcs.say.two']),
    );
  });

  it('says nothing on a map nobody is on, and nothing for an NPC with no lines', async () => {
    ts = await start(withLines());
    await publish();
    clock.freeze();
    // No player yet: no tick of the map, no lines, and the map holds no NPC at all.
    for (let i = 0; i < 200; i++) {
      clock.now += 50;
      ts.server.runTick();
    }
    expect(reach.npcs.said).toEqual([]);
    // A player arrives: the keeper speaks, the wanderer (no lines) never does.
    const player = await playerWithNpcs();
    const keeper = npcEntity(KEEPER);
    const wanderer = npcEntity(WANDERER);
    await ticksUntil(ts, () => player.heard.says.length >= 3, 'the keeper lines');
    expect(player.heard.says.some((s) => s.entity === keeper)).toBe(true);
    expect(player.heard.says.some((s) => s.entity === wanderer)).toBe(false);
  });
});
