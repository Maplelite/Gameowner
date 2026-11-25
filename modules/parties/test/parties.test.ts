import { afterEach, describe, expect, it, vi } from 'vitest';
import { standardEvents } from '@mmorpg/sdk';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { withClient } from '../../../tests/support/db.js';
import {
  clock,
  expOf,
  goldOf,
  kill,
  MODULES,
  player,
  probe,
  refusal,
  rows,
  start,
  type Reach,
} from './support.js';

let ts: TestServer;
let r: Reach;

afterEach(async () => {
  vi.restoreAllMocks();
  await ts.server.stop();
});

const boot = async () => {
  ts = await start([...MODULES, probe((x) => (r = x))]);
};

/** Stops the server and starts another on the same database (a restart). */
const restart = async () => {
  await ts.server.stop();
  ts = testServer([...MODULES, probe((x) => (r = x))]);
  await ts.server.start();
};

type P = Awaited<ReturnType<typeof player>>;

/** Everyone standing on map 1, in a row. */
const people = async <N extends string[]>(...names: N): Promise<{ [K in keyof N]: P }> => {
  const out: P[] = [];
  for (const [i, name] of names.entries()) {
    out.push(await player(ts, r, `${name}@example.com`, { x: 200 + i * 10, y: 200 }));
  }
  return out as { [K in keyof N]: P };
};

/** `from` invites `to` and `to` accepts the newest invite. */
const team = async (from: P, to: P) => {
  await r.parties.invite(from.id, nameOf(to));
  await r.parties.accept(to.id, r.parties.latestInvite(to.id)!);
};

const names = new Map<number, string>();
const nameOf = (p: P): string => names.get(p.id) ?? `${p.id}`;

/** Makes a party of the people given, the first leading. */
const form = async (...all: P[]) => {
  for (const p of all) {
    names.set(p.id, (await r.chars.service.get(p.id))!.name);
  }
  for (const p of all.slice(1)) await team(all[0]!, p);
};

/** The character leaves the world (a closed window), or comes back to its map. */
const away = (p: P) =>
  r.ctx.events.emit(standardEvents.characterLeftWorld, { characterId: p.id, reason: 'test' });
const back = (p: P, map = 1) =>
  r.ctx.events.emit(standardEvents.mapChanged, {
    characterId: p.id,
    entity: p.entity,
    fromSpaceId: null,
    toSpaceId: r.world.field(map).id,
    mapId: map,
  });

const tick = () => {
  ts.server.runTick();
};

const partyRows = (id: number) =>
  rows(
    r,
    'SELECT character_id, role FROM parties_members WHERE party_id = $1 ORDER BY character_id',
    [id],
  );

describe('forming a party', () => {
  it('makes a party when the invite is accepted, with the inviter leading, and tells chat through the group', async () => {
    await boot();
    const [ana, bo] = await people('ana', 'boris');
    names.set(bo.id, 'boris');
    const events: string[] = [];
    r.ctx.events.on(standardEvents.partyJoined, (e) => void events.push(`joined ${e.characterId}`));
    // Nothing exists until the invite is accepted.
    await r.parties.invite(ana.id, 'Boris');
    expect(r.parties.all()).toEqual([]);
    expect(r.chars.groups.of(ana.id, 'party')).toBeUndefined();
    await r.parties.accept(bo.id, r.parties.latestInvite(bo.id)!);
    const [party] = r.parties.all();
    expect(party).toMatchObject({ leader: ana.id, members: [ana.id, bo.id], lootRule: 'shared' });
    // The group provider (Review D4): chat's party channel reads this and nothing else.
    expect(r.chars.groups.of(bo.id, 'party')).toEqual({
      id: String(party!.id),
      members: [ana.id, bo.id],
    });
    expect(r.chars.groups.same(ana.id, bo.id, 'party')).toBe(true);
    expect(events).toEqual([`joined ${ana.id}`, `joined ${bo.id}`]);
    // Saved at once: the leader and the roster are in the tables.
    expect(await partyRows(party!.id)).toEqual([
      { character_id: ana.id, role: 'leader' },
      { character_id: bo.id, role: 'member' },
    ]);
    // A third joins through the leader's invite.
    const [, , cy] = await people('xavi', 'xena', 'cyril');
    await r.parties.invite(ana.id, 'cyril');
    await r.parties.accept(cy.id, r.parties.latestInvite(cy.id)!);
    expect(r.parties.partyOf(cy.id)!.members).toEqual([ana.id, bo.id, cy.id]);
  });

  it('refuses invites that cannot work, each with its own reason', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    const away1 = await player(ts, r, 'dora@example.com', { x: 200, y: 200 }, 1, false);
    expect(await refusal(r.parties.invite(ana.id, 'nobody'))).toBe('not_found');
    expect(await refusal(r.parties.invite(ana.id, 'ana'))).toBe('self');
    // Dora has a character but is not in the world.
    expect(away1.id).toBeGreaterThan(0);
    expect(await refusal(r.parties.invite(ana.id, 'dora'))).toBe('offline');
    // A block (friends' guard).
    r.blocked.add(`${ana.id}>${bo.id}`);
    expect(await refusal(r.parties.invite(ana.id, 'boris'))).toBe('blocked');
    r.blocked.clear();
    await r.parties.invite(ana.id, 'boris');
    expect(await refusal(r.parties.invite(ana.id, 'boris'))).toBe('already_invited');
    await r.parties.accept(bo.id, r.parties.latestInvite(bo.id)!);
    // Boris is in a party now; Cyril cannot invite from outside it into the leader's, and
    // a member who is not the leader cannot invite.
    expect(await refusal(r.parties.invite(cy.id, 'boris'))).toBe('in_party');
    expect(await refusal(r.parties.invite(bo.id, 'cyril'))).toBe('not_leader');
    // Wrong invite ids, and somebody else's invite.
    expect(await refusal(r.parties.accept(cy.id, 999))).toBe('invite_gone');
    await r.parties.invite(ana.id, 'cyril');
    const id = r.parties.latestInvite(cy.id)!;
    expect(await refusal(r.parties.accept(bo.id, id))).toBe('invite_gone');
    expect(await refusal(r.parties.decline(bo.id, id))).toBe('invite_gone');
    // Neither ended it: it is still Cyril's to accept.
    expect(r.parties.latestInvite(cy.id)).toBe(id);
    await r.parties.accept(cy.id, id);
    expect(r.parties.partyOf(cy.id)!.members).toEqual([ana.id, bo.id, cy.id]);
  });

  it('a test play’s character finds nobody to invite, so no party crosses into the live world', async () => {
    await boot();
    const [ana, bo] = await people('ana', 'boris');
    // Ana plays a test (B4.8b): live players are not in her world, nor she in theirs.
    await ts.server.db.query('UPDATE characters SET test_play = true WHERE id = $1', [ana.id]);
    expect(await refusal(r.parties.invite(ana.id, 'boris'))).toBe('not_found');
    expect(r.parties.latestInvite(bo.id)).toBeUndefined();
    expect(await refusal(r.parties.invite(bo.id, 'ana'))).toBe('not_found');
    expect(r.parties.all()).toEqual([]);
  });

  it('counts a member who leaves the world while its join is being written as away', async () => {
    await boot();
    const [ana, bo] = await people('ana', 'boris');
    await r.parties.invite(ana.id, 'boris');
    await withClient(async (db) => {
      // Hold the party tables, so the accept waits in its transaction.
      await db.query('BEGIN');
      await db.query('LOCK TABLE parties_defs IN ACCESS EXCLUSIVE MODE');
      const accepting = r.parties.accept(bo.id, r.parties.latestInvite(bo.id)!);
      await vi.waitFor(
        async () => {
          const { rows: waiting } = await db.query<{ n: number }>(
            "SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted AND relation = 'parties_defs'::regclass",
          );
          expect(waiting[0]!.n).toBeGreaterThan(0);
        },
        { timeout: 5000, interval: 10 },
      );
      // Boris closes his window while his join is on its way.
      away(bo);
      await db.query('COMMIT');
      await accepting;
    });
    expect(r.parties.partyOf(bo.id)!.members).toEqual([ana.id, bo.id]);
    expect(r.parties.isOnline(bo.id)).toBe(false);
    await vi.waitFor(async () => {
      const [row] = await rows(
        r,
        'SELECT offline_since FROM parties_members WHERE character_id = $1',
        [bo.id],
      );
      expect(row!.offline_since).not.toBeNull();
    });
    // So the offline rules count for him: 14 days on he is gone, and the party with him.
    await r.parties.sweep(Date.now() + 15 * 24 * 3600_000);
    expect(r.parties.all()).toEqual([]);
  });

  it('lets members invite when the setting allows it', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    await form(ana, bo);
    await ts.server.settings.set('parties', { membersCanInvite: true });
    await vi.waitFor(async () => {
      await r.parties.invite(bo.id, 'cyril');
    });
    await r.parties.accept(cy.id, r.parties.latestInvite(cy.id)!);
    expect(r.parties.partyOf(cy.id)!.leader).toBe(ana.id);
  });

  it('holds the size cap, even when two accept at the same moment', async () => {
    await boot();
    await ts.server.settings.set('parties', { maxMembers: 3 });
    const [ana, bo, cy, dee, eli] = await people('ana', 'boris', 'cyril', 'dee', 'eli');
    await form(ana, bo);
    await r.parties.invite(ana.id, 'cyril');
    await r.parties.invite(ana.id, 'dee');
    // Both invites went out while there was room for one more.
    const results = await Promise.allSettled([
      r.parties.accept(cy.id, r.parties.latestInvite(cy.id)!),
      r.parties.accept(dee.id, r.parties.latestInvite(dee.id)!),
    ]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(r.parties.partyOf(ana.id)!.members).toHaveLength(3);
    expect(await refusal(r.parties.invite(ana.id, 'eli'))).toBe('full');
    expect(eli.id).toBeGreaterThan(0);
  });

  it('lets an invite end by declining or by time', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    await r.parties.invite(ana.id, 'boris');
    const declined = r.parties.latestInvite(bo.id)!;
    await r.parties.decline(bo.id, declined);
    expect(await refusal(r.parties.accept(bo.id, declined))).toBe('invite_gone');
    expect(r.parties.all()).toEqual([]);
    // 30 seconds by default; the sweep drops it and accept finds it gone.
    await r.parties.invite(ana.id, 'cyril');
    const id = r.parties.latestInvite(cy.id)!;
    await r.parties.sweep(Date.now() + 31_000);
    expect(r.parties.latestInvite(cy.id)).toBeUndefined();
    expect(await refusal(r.parties.accept(cy.id, id))).toBe('invite_gone');
    // An invite that is late is gone even before the sweep ran.
    await r.parties.invite(ana.id, 'cyril');
    const late = r.parties.latestInvite(cy.id)!;
    clock.freeze();
    clock.pass(31_000);
    expect(await refusal(r.parties.accept(cy.id, late))).toBe('invite_gone');
  });

  it('refuses an accept when the inviter went away, or the other modules say no', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    await r.parties.invite(ana.id, 'boris');
    away(ana);
    expect(await refusal(r.parties.accept(bo.id, r.parties.latestInvite(bo.id)!))).toBe(
      'inviter_away',
    );
    back(ana);
    // A hook for factions (owner, faction-separation): a check refuses an invite across sides.
    const stop = r.parties.addInviteCheck('test.faction', (_from, to) =>
      to === cy.id ? 'wrong_faction' : undefined,
    );
    expect(await refusal(r.parties.invite(ana.id, 'cyril'))).toBe('wrong_faction');
    expect(() => r.parties.addInviteCheck('test.faction', () => undefined)).toThrow();
    stop();
    await r.parties.invite(ana.id, 'cyril');
    expect(r.parties.latestInvite(cy.id)).toBeDefined();
  });

  it('tells the players module who is in a party, and who is not (the player menu, B7.6b)', async () => {
    await boot();
    const [ana, ben, cy] = await people('ana', 'ben', 'cyril');
    const party = (p: P) => r.players.factsOf(p.id).find((f) => f.key === 'party')?.value;
    expect(party(ana)).toBeUndefined();
    await form(ana, ben);
    expect(party(ana)).toBeDefined();
    expect(party(ben)).toBe(party(ana));
    expect(party(cy)).toBeUndefined();
    await r.parties.leave(ben.id);
    expect(party(ben)).toBeUndefined();
  });
});

describe('leaving, kicking and the lead', () => {
  it('lets a member leave, and a leader who leaves pass the lead to the longest member', async () => {
    await boot();
    const [ana, bo, cy, dee] = await people('ana', 'boris', 'cyril', 'dee');
    await form(ana, bo, cy, dee);
    const id = r.parties.partyOf(ana.id)!.id;
    const left: string[] = [];
    const led: number[] = [];
    r.ctx.events.on(
      standardEvents.partyLeft,
      (e) => void left.push(`${e.characterId} ${e.reason}`),
    );
    r.ctx.events.on(standardEvents.partyLeaderChanged, (e) => void led.push(e.leaderCharacterId));
    await r.parties.leave(cy.id);
    expect(r.parties.partyOf(cy.id)).toBeUndefined();
    expect(r.chars.groups.of(cy.id, 'party')).toBeUndefined();
    expect(left).toEqual([`${cy.id} left`]);
    expect(await refusal(r.parties.leave(cy.id))).toBe('no_party');
    // The leader leaves: Boris joined first, so he leads.
    await r.parties.leave(ana.id);
    expect(r.parties.partyOf(bo.id)).toMatchObject({ leader: bo.id, members: [bo.id, dee.id] });
    expect(led).toEqual([bo.id]);
    expect(await partyRows(id)).toEqual([
      { character_id: bo.id, role: 'leader' },
      { character_id: dee.id, role: 'member' },
    ]);
  });

  it('a leader who leaves passes the lead to a member in the world before one who is away', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    await form(ana, bo, cy);
    // Boris joined first, but he is away; Cyril is in the world.
    away(bo);
    await r.parties.leave(ana.id);
    expect(r.parties.partyOf(cy.id)).toMatchObject({ leader: cy.id, members: [bo.id, cy.id] });
  });

  it('ends the party when only one would be left, for everyone, in one step', async () => {
    await boot();
    const [ana, bo] = await people('ana', 'boris');
    await form(ana, bo);
    const id = r.parties.partyOf(ana.id)!.id;
    const left: string[] = [];
    let ended = 0;
    r.ctx.events.on(
      standardEvents.partyLeft,
      (e) => void left.push(`${e.characterId} ${e.reason}`),
    );
    r.ctx.events.on(standardEvents.partyDisbanded, () => void ended++);
    await r.parties.leave(bo.id);
    expect(r.parties.all()).toEqual([]);
    expect(left).toEqual([`${bo.id} left`, `${ana.id} disbanded`]);
    expect(ended).toBe(1);
    expect(await rows(r, 'SELECT 1 FROM parties_defs WHERE id = $1', [id])).toEqual([]);
    expect(await rows(r, 'SELECT 1 FROM parties_members WHERE party_id = $1', [id])).toEqual([]);
    // Both may form new parties again.
    await form(bo, ana);
    expect(r.parties.partyOf(bo.id)!.leader).toBe(bo.id);
  });

  it('lets only the leader kick, and not itself or a stranger', async () => {
    await boot();
    const [ana, bo, cy, dee] = await people('ana', 'boris', 'cyril', 'dee');
    await form(ana, bo, cy);
    const left: string[] = [];
    r.ctx.events.on(
      standardEvents.partyLeft,
      (e) => void left.push(`${e.characterId} ${e.reason}`),
    );
    expect(await refusal(r.parties.kick(bo.id, cy.id))).toBe('not_leader');
    expect(await refusal(r.parties.kick(ana.id, ana.id))).toBe('self');
    expect(await refusal(r.parties.kick(ana.id, dee.id))).toBe('not_member');
    expect(await refusal(r.parties.kick(dee.id, ana.id))).toBe('no_party');
    await r.parties.kick(ana.id, cy.id);
    expect(left).toEqual([`${cy.id} kicked`]);
    expect(r.parties.partyOf(ana.id)!.members).toEqual([ana.id, bo.id]);
    expect(r.chars.groups.of(cy.id, 'party')).toBeUndefined();
    // The kicked one may be invited again.
    await r.parties.invite(ana.id, 'cyril');
    // A kick that leaves one member ends the party.
    await r.parties.kick(ana.id, bo.id);
    expect(r.parties.all()).toEqual([]);
    expect(left).toContain(`${bo.id} kicked`);
    expect(left).toContain(`${ana.id} disbanded`);
  });

  it('passes the lead only from the leader, to an online member', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    await form(ana, bo, cy);
    const led: number[] = [];
    r.ctx.events.on(standardEvents.partyLeaderChanged, (e) => void led.push(e.leaderCharacterId));
    expect(await refusal(r.parties.passLead(bo.id, cy.id))).toBe('not_leader');
    expect(await refusal(r.parties.passLead(ana.id, ana.id))).toBe('self');
    away(cy);
    expect(await refusal(r.parties.passLead(ana.id, cy.id))).toBe('not_online');
    await r.parties.passLead(ana.id, bo.id);
    expect(r.parties.partyOf(ana.id)!.leader).toBe(bo.id);
    expect(led).toEqual([bo.id]);
    const id = r.parties.partyOf(ana.id)!.id;
    expect(await partyRows(id)).toEqual([
      { character_id: ana.id, role: 'member' },
      { character_id: bo.id, role: 'leader' },
      { character_id: cy.id, role: 'member' },
    ]);
    // The old leader cannot kick any more; the new one can.
    expect(await refusal(r.parties.kick(ana.id, cy.id))).toBe('not_leader');
    await r.parties.kick(bo.id, cy.id);
  });

  it('lets the leader disband, and set the loot rule, nobody else', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    await form(ana, bo, cy);
    expect(await refusal(r.parties.setLootRule(bo.id, 'free'))).toBe('not_leader');
    expect(await refusal(r.parties.setLootRule(ana.id, 'nonsense'))).toBe('bad_rule');
    await r.parties.setLootRule(ana.id, 'round-robin');
    const id = r.parties.partyOf(ana.id)!.id;
    expect((await rows(r, 'SELECT loot_rule FROM parties_defs WHERE id = $1', [id]))[0]).toEqual({
      loot_rule: 'round-robin',
    });
    expect(await refusal(r.parties.disband(bo.id))).toBe('not_leader');
    const ended: number[][] = [];
    r.ctx.events.on(standardEvents.partyDisbanded, (e) => void ended.push(e.members));
    await r.parties.disband(ana.id);
    expect(r.parties.all()).toEqual([]);
    expect(ended).toEqual([[ana.id, bo.id, cy.id]]);
    // One transaction took everyone: no rows are left.
    expect(await rows(r, 'SELECT 1 FROM parties_members')).toEqual([]);
  });

  it('keeps a character in one party, as the database says too', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    await form(ana, bo);
    const other = (
      await rows(r, 'INSERT INTO parties_defs (leader_character_id) VALUES ($1) RETURNING id', [
        cy.id,
      ])
    )[0]!.id;
    await expect(
      rows(r, 'INSERT INTO parties_members (party_id, character_id) VALUES ($1, $2)', [
        other,
        bo.id,
      ]),
    ).rejects.toThrow(/duplicate key/);
  });

  it('logs creation, joins and leaves', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    await form(ana, bo, cy);
    await r.parties.kick(ana.id, cy.id);
    const log = await rows(r, 'SELECT kind, character_id FROM parties_log ORDER BY id');
    expect(log.map((l) => l.kind)).toEqual(['created', 'joined', 'joined', 'kicked']);
  });
});

describe('sharing EXP (owner, party-sharing)', () => {
  it('shares a kill’s EXP among members on the map, with a bonus per member', async () => {
    await boot();
    const [ana, bo, cy, loner] = await people('ana', 'boris', 'cyril', 'loner');
    // Alone: the whole 100.
    await r.loot.killed(kill(r, [{ entity: loner.entity, damage: 10 }]));
    expect(await expOf(r, loner.id)).toBe(100);
    await form(ana, bo, cy);
    // Ana kills alone for 100 EXP. Three share: 100 + 20 percent bonus = 120, 40 each.
    await r.loot.killed(kill(r, [{ entity: ana.entity, damage: 10 }]));
    expect([await expOf(r, ana.id), await expOf(r, bo.id), await expOf(r, cy.id)]).toEqual([
      40, 40, 40,
    ]);
    // Someone outside the party is not touched.
    expect(await expOf(r, loner.id)).toBe(100);
  });

  it('shares each member’s part of a shared kill, so a stronger friend carries a weaker one', async () => {
    await boot();
    const [ana, bo] = await people('ana', 'boris');
    await form(ana, bo);
    await r.chars.progress.setLevel(ana.id, 20);
    // Boris at level 1 is 19 levels away: out of the 15 level range.
    await r.loot.killed(kill(r, [{ entity: ana.entity, damage: 10 }], { level: 20 }));
    expect([await expOf(r, ana.id), await expOf(r, bo.id)]).toEqual([100, 0]);
    // At level 10 he is inside the range and shares in what Ana earns (100 + 10 = 110: 55 each).
    await r.chars.progress.setLevel(bo.id, 10);
    await r.loot.killed(kill(r, [{ entity: ana.entity, damage: 10 }], { level: 20 }));
    expect([await expOf(r, ana.id), await expOf(r, bo.id)]).toEqual([155, 55]);
  });

  it('adds up damage shares: a 60/40 kill gives each of two members 55', async () => {
    await boot();
    const [ana, bo] = await people('ana', 'boris');
    await form(ana, bo);
    await r.loot.killed(
      kill(r, [
        { entity: ana.entity, damage: 60 },
        { entity: bo.entity, damage: 40 },
      ]),
    );
    // Ana's 60: 66 shared, 33 each. Bo's 40: 44 shared, 22 each.
    expect([await expOf(r, ana.id), await expOf(r, bo.id)]).toEqual([55, 55]);
  });

  it('skips members on another map, members away, other sources, and a lone member', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    await form(ana, bo, cy);
    // Cyril walks to map 2, Boris closes his window.
    r.world.moveTo(cy.entity, r.world.field(2).id, { x: 100, y: 100 });
    away(bo);
    tick();
    // Ana is alone on her map now: she keeps all 100.
    await r.loot.killed(kill(r, [{ entity: ana.entity, damage: 10 }]));
    expect([await expOf(r, ana.id), await expOf(r, bo.id), await expOf(r, cy.id)]).toEqual([
      100, 0, 0,
    ]);
    // A quest's EXP is the character's own, even with company.
    back(bo);
    await r.chars.progress.award({ characterId: ana.id, amount: 100, source: 'quest:3' });
    expect([await expOf(r, ana.id), await expOf(r, bo.id)]).toEqual([200, 0]);
    // A kill source is shared.
    await r.chars.progress.award({ characterId: ana.id, amount: 100, source: 'mob:3' });
    expect([await expOf(r, ana.id), await expOf(r, bo.id)]).toEqual([255, 55]);
  });

  it('a member’s EXP coupon doubles what that member receives, and nobody else’s (B5.7b)', async () => {
    await boot();
    const [ana, bo] = await people('ana', 'boris');
    await form(ana, bo);
    await r.loot.rates.set(ana.id, 'exp', 2, 3_600_000);
    // Ana kills alone: 100 + 10 = 110 shared, 55 each, and her coupon doubles her 55.
    await r.loot.killed(kill(r, [{ entity: ana.entity, damage: 10 }]));
    expect([await expOf(r, ana.id), await expOf(r, bo.id)]).toEqual([110, 55]);
    // Boris kills: his 110 is shared the same way, and Ana's coupon doubles her part of it.
    await r.loot.killed(kill(r, [{ entity: bo.entity, damage: 10 }]));
    expect([await expOf(r, ana.id), await expOf(r, bo.id)]).toEqual([220, 110]);
  });

  it('follows the settings: off, a narrower range, another bonus', async () => {
    await boot();
    const [ana, bo] = await people('ana', 'boris');
    await form(ana, bo);
    await ts.server.settings.set('parties', { exp: { enabled: false } });
    await vi.waitFor(async () => {
      await r.loot.killed(kill(r, [{ entity: ana.entity, damage: 10 }]));
      expect(await expOf(r, bo.id)).toBe(0);
    });
    const was = await expOf(r, ana.id);
    await ts.server.settings.set('parties', { exp: { enabled: true, bonusPercentPerMember: 0 } });
    await vi.waitFor(async () => {
      const before = await expOf(r, bo.id);
      await r.loot.killed(kill(r, [{ entity: ana.entity, damage: 10 }]));
      expect((await expOf(r, bo.id)) - before).toBe(50);
    });
    expect(await expOf(r, ana.id)).toBeGreaterThan(was);
  });
});

describe('loot for the party (owner, loot-ownership-pickup)', () => {
  const slime = (p: P) => kill(r, [{ entity: p.entity, damage: 10 }], { table: 'slime' });

  it('gives the drops to the top damage dealer’s party for a few seconds, then to anyone', async () => {
    await boot();
    const [ana, bo, stranger] = await people('ana', 'boris', 'stranger');
    await form(ana, bo);
    clock.freeze();
    const { drops } = await r.loot.killed(slime(ana));
    for (const id of drops) expect(r.loot.item(id)!.owners).toEqual([ana.id, bo.id]);
    // The stranger waits; Boris takes what Ana's damage won.
    expect(await refusal(r.loot.pickup(stranger.id, drops[0]!))).toBe('not_yours');
    await r.loot.pickup(bo.id, drops[0]!);
    clock.pass(6000);
    await r.loot.pickup(stranger.id, drops[1]!);
  });

  it('follows the leader’s loot rule: free for all, the leader first, round robin', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    await form(ana, bo, cy);
    clock.freeze();
    const owners = async () => {
      const { drops } = await r.loot.killed(slime(bo));
      return drops.map((id) => r.loot.item(id)!.owners);
    };
    await r.parties.setLootRule(ana.id, 'free');
    for (const o of await owners()) expect(o).toEqual([]);
    await r.parties.setLootRule(ana.id, 'leader');
    for (const o of await owners()) expect(o).toEqual([ana.id]);
    // Round robin: each drop goes to the next member in turn, in id order.
    await r.parties.setLootRule(ana.id, 'round-robin');
    const turns = (await owners()).flat();
    expect(turns).toHaveLength(3);
    expect(turns).toEqual([ana.id, bo.id, cy.id]);
    // The next kill carries on from there.
    expect((await owners()).flat()[0]).toBe(ana.id);
  });

  it('leaves the leader’s share to everyone when the leader is on another map', async () => {
    await boot();
    const [ana, bo] = await people('ana', 'boris');
    await form(ana, bo);
    await r.parties.setLootRule(ana.id, 'leader');
    r.world.moveTo(ana.entity, r.world.field(2).id, { x: 100, y: 100 });
    tick();
    clock.freeze();
    const { drops } = await r.loot.killed(slime(bo));
    expect(r.loot.item(drops[0]!)!.owners).toEqual([bo.id]);
  });

  it('passes to the top damage rule when the dealer has no party', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    await form(ana, bo);
    clock.freeze();
    const { drops } = await r.loot.killed(slime(cy));
    expect(r.loot.item(drops[0]!)!.owners).toEqual([cy.id]);
  });

  it('splits picked up gold: the picker a little more, the rest evenly, whole gold', async () => {
    await boot();
    const [ana, bo, cy, loner] = await people('ana', 'boris', 'cyril', 'loner');
    await form(ana, bo, cy);
    r.loot.rollWith(() => 0.5);
    clock.freeze();
    const pile = async (who: P) => {
      const { drops } = await r.loot.killed(slime(who));
      return drops.find((id) => r.loot.item(id)!.gold > 0)!;
    };
    const one = await pile(ana);
    const gold = r.loot.item(one)!.gold;
    expect(gold).toBe(15);
    await r.loot.pickup(cy.id, one);
    // 15 / (2 + 1.25) = 4.6: the others get 4, the picker gets the rest.
    const got = [await goldOf(r, ana.id), await goldOf(r, bo.id), await goldOf(r, cy.id)];
    expect(got).toEqual([4, 4, 7]);
    expect(got.reduce((a, b) => a + b)).toBe(gold);
    // A player with no party keeps all of it.
    const mine = await pile(loner);
    await r.loot.pickup(loner.id, mine);
    expect(await goldOf(r, loner.id)).toBe(15);
    // Members on another map get no share.
    r.world.moveTo(bo.entity, r.world.field(2).id, { x: 100, y: 100 });
    tick();
    const next = await pile(ana);
    const before = await goldOf(r, bo.id);
    await r.loot.pickup(ana.id, next);
    expect(await goldOf(r, bo.id)).toBe(before);
    // 15 / (1 + 1.25) = 6.67: Cyril 6, Ana the rest.
    expect(await goldOf(r, cy.id)).toBe(7 + 6);
    expect(await goldOf(r, ana.id)).toBe(4 + 9);
  });

  it('shares gold whole when two members pick two piles at once', async () => {
    await boot();
    const [ana, bo] = await people('ana', 'boris');
    await form(ana, bo);
    await r.parties.setLootRule(ana.id, 'free');
    r.loot.rollWith(() => 0.5);
    clock.freeze();
    const piles = async () => {
      const { drops } = await r.loot.killed(slime(ana));
      return drops.find((id) => r.loot.item(id)!.gold > 0)!;
    };
    const a = await piles();
    const b = await piles();
    await Promise.all([r.loot.pickup(ana.id, a), r.loot.pickup(bo.id, b)]);
    expect((await goldOf(r, ana.id)) + (await goldOf(r, bo.id))).toBe(30);
  });

  it('turns the gold split off with the setting', async () => {
    await boot();
    const [ana, bo] = await people('ana', 'boris');
    await form(ana, bo);
    await ts.server.settings.set('parties', { gold: { enabled: false } });
    r.loot.rollWith(() => 0.5);
    clock.freeze();
    await vi.waitFor(async () => {
      const { drops } = await r.loot.killed(slime(ana));
      const id = drops.find((d) => r.loot.item(d)!.gold > 0)!;
      await r.loot.pickup(ana.id, id);
      expect(await goldOf(r, bo.id)).toBe(0);
    });
  });
});

describe('offline rules', () => {
  it('keeps an away member on the roster, and removes it after the set time, with a note for its return', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    await form(ana, bo, cy);
    const now = Date.now();
    away(cy);
    // Away but still a member, shown as away, and skipped by EXP sharing.
    expect(r.parties.partyOf(cy.id)!.members).toContain(cy.id);
    expect(r.parties.isOnline(cy.id)).toBe(false);
    await r.loot.killed(kill(r, [{ entity: ana.entity, damage: 10 }]));
    expect(await expOf(r, cy.id)).toBe(0);
    expect(await expOf(r, bo.id)).toBe(55 + 0);
    // 14 days by default.
    await r.parties.sweep(now + 13 * 24 * 3600_000);
    expect(r.parties.partyOf(cy.id)).toBeDefined();
    await r.parties.sweep(now + 14 * 24 * 3600_000 + 1000);
    expect(r.parties.partyOf(cy.id)).toBeUndefined();
    expect(r.parties.partyOf(ana.id)!.members).toEqual([ana.id, bo.id]);
    expect(await rows(r, 'SELECT 1 FROM parties_members WHERE character_id = $1', [cy.id])).toEqual(
      [],
    );
    // Cyril hears so on his next login (client.test.ts sees it said).
    expect(
      await rows(r, 'SELECT message_key FROM parties_notes WHERE character_id = $1', [cy.id]),
    ).toEqual([{ message_key: 'parties.notice.removed_away' }]);
  });

  it('forgets the time when the member comes back, and never removes when set to 0', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    await form(ana, bo, cy);
    const now = Date.now();
    away(cy);
    back(cy);
    await r.parties.sweep(now + 30 * 24 * 3600_000);
    expect(r.parties.partyOf(cy.id)).toBeDefined();
    expect(
      (
        await rows(r, 'SELECT offline_since FROM parties_members WHERE character_id = $1', [cy.id])
      )[0]!.offline_since,
    ).toBeNull();
    await ts.server.settings.set('parties', { offline: { memberMinutes: 0, leaderMinutes: 0 } });
    away(cy);
    away(ana);
    await vi.waitFor(async () => {
      await r.parties.sweep(now + 400 * 24 * 3600_000);
      expect(r.parties.partyOf(cy.id)).toBeDefined();
      expect(r.parties.partyOf(ana.id)!.leader).toBe(ana.id);
    });
  });

  it('passes the lead on when the leader is away past the set time, to the most recently active member in the world', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    await form(ana, bo, cy);
    clock.freeze();
    const now = Date.now();
    const led: number[] = [];
    r.ctx.events.on(standardEvents.partyLeaderChanged, (e) => void led.push(e.leaderCharacterId));
    away(ana);
    // Cyril joined last, but Boris changed maps after that (design 2.14.4: most recently active).
    clock.pass(1000);
    back(bo);
    // Under a day: the leader keeps it.
    await r.parties.sweep(now + 23 * 3600_000);
    expect(r.parties.partyOf(bo.id)!.leader).toBe(ana.id);
    await r.parties.sweep(now + 25 * 3600_000);
    expect(r.parties.partyOf(bo.id)!.leader).toBe(bo.id);
    expect(led).toEqual([bo.id]);
    // Ana is still a member, no longer the leader, and the table says so.
    expect(
      (await rows(r, 'SELECT role FROM parties_members WHERE character_id = $1', [ana.id]))[0],
    ).toEqual({ role: 'member' });
  });

  it('hands the lead to a member in the world, though an away one joined first, and counts EXP as being active', async () => {
    await boot();
    const [ana, bo, cy, dee, eli] = await people('ana', 'boris', 'cyril', 'dee', 'eli');
    await form(ana, bo, cy, dee, eli);
    clock.freeze();
    const now = Date.now();
    // Ana leads and Boris joined first: both away. Of the others in the world Cyril joined
    // first and Eli last, but Dee earned EXP since: Dee was the last to play.
    away(ana);
    away(bo);
    clock.pass(1000);
    await r.chars.progress.award({ characterId: dee.id, amount: 1, source: 'quest:1' });
    await r.parties.sweep(now + 25 * 3600_000);
    expect(r.parties.partyOf(eli.id)!.leader).toBe(dee.id);
  });

  it('keeps an away leader when nobody else is in the world', async () => {
    await boot();
    const [ana, bo] = await people('ana', 'boris');
    await form(ana, bo);
    const now = Date.now();
    away(ana);
    away(bo);
    await r.parties.sweep(now + 3 * 24 * 3600_000);
    expect(r.parties.partyOf(ana.id)!.leader).toBe(ana.id);
    // Boris returns: the next sweep hands over.
    back(bo);
    await r.parties.sweep(now + 3 * 24 * 3600_000 + 60_000);
    expect(r.parties.partyOf(ana.id)!.leader).toBe(bo.id);
  });

  it('ends the party when a purge leaves one member', async () => {
    await boot();
    const [ana, bo] = await people('ana', 'boris');
    await form(ana, bo);
    const now = Date.now();
    away(bo);
    await r.parties.sweep(now + 15 * 24 * 3600_000);
    expect(r.parties.all()).toEqual([]);
  });
});

describe('a purged character', () => {
  it('leaves its party and takes its log lines, ending a party that would have one left', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    await form(ana, bo, cy);
    await r.ctx.events.emitAndWait(standardEvents.characterPurged, {
      characterId: cy.id,
      accountId: 0,
    });
    expect(r.parties.partyOf(cy.id)).toBeUndefined();
    expect(r.parties.partyOf(ana.id)!.members).toEqual([ana.id, bo.id]);
    expect(await rows(r, 'SELECT 1 FROM parties_log WHERE character_id = $1', [cy.id])).toEqual([]);
    // The party of two ends when one of them goes.
    await r.ctx.events.emitAndWait(standardEvents.characterPurged, {
      characterId: bo.id,
      accountId: 0,
    });
    expect(r.parties.all()).toEqual([]);
    expect(await rows(r, 'SELECT 1 FROM parties_members')).toEqual([]);
  });
});

describe('a purged character in a party memory does not hold', () => {
  it('is taken out of the tables: the lead passes to the longest member, and a party of one ends', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    // A party written behind the running service (as another server would): Ana leads.
    const [party] = await ts.server.db.query<{ id: number }>(
      'INSERT INTO parties_defs (leader_character_id) VALUES ($1) RETURNING id',
      [ana.id],
    );
    const id = Number(party!.id);
    await ts.server.db.query(
      `INSERT INTO parties_members (party_id, character_id, role, joined_at) VALUES
         ($1, $2, 'leader', now() - interval '3 minutes'),
         ($1, $3, 'member', now() - interval '2 minutes'),
         ($1, $4, 'member', now() - interval '1 minute')`,
      [id, ana.id, bo.id, cy.id],
    );
    await ts.server.db.query(
      `INSERT INTO parties_log (party_id, kind, character_id, other_id) VALUES ($1, 'joined', $2, $3)`,
      [id, bo.id, ana.id],
    );
    expect(r.parties.partyOf(ana.id)).toBeUndefined();
    const purge = (characterId: number) =>
      r.ctx.events.emitAndWait(standardEvents.characterPurged, { characterId, accountId: 0 });
    await purge(ana.id);
    expect(
      await rows(r, 'SELECT leader_character_id FROM parties_defs WHERE id = $1', [id]),
    ).toEqual([{ leader_character_id: bo.id }]);
    expect(await partyRows(id)).toEqual([
      { character_id: bo.id, role: 'leader' },
      { character_id: cy.id, role: 'member' },
    ]);
    expect(await rows(r, 'SELECT other_id FROM parties_log WHERE party_id = $1', [id])).toEqual([
      { other_id: null },
    ]);
    // Boris goes too: Cyril alone is no party.
    await purge(bo.id);
    expect(await rows(r, 'SELECT 1 FROM parties_defs WHERE id = $1', [id])).toEqual([]);
    expect(await rows(r, 'SELECT 1 FROM parties_members')).toEqual([]);
  });
});

describe('a restart', () => {
  it('keeps the party, its leader and its loot rule, with members away until they return', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    await form(ana, bo, cy);
    await r.parties.passLead(ana.id, cy.id);
    await r.parties.setLootRule(cy.id, 'leader');
    const id = r.parties.partyOf(ana.id)!.id;
    await restart();
    expect(r.parties.all()).toEqual([
      { id, leader: cy.id, lootRule: 'leader', members: [ana.id, bo.id, cy.id] },
    ]);
    expect(r.chars.groups.of(bo.id, 'party')!.members).toEqual([ana.id, bo.id, cy.id]);
    // Nobody is in the world after a restart.
    for (const p of [ana, bo, cy]) expect(r.parties.isOnline(p.id)).toBe(false);
    // They come back as members, and sharing works at once.
    const bodies: number[] = [];
    for (const [i, p] of [ana, bo, cy].entries()) {
      await r.chars.stats.load(p.id);
      bodies.push(r.world.spawn(r.world.field(1).id, { x: 200 + i * 10, y: 200 }, p.id));
      expect(r.parties.isOnline(p.id)).toBe(true);
    }
    expect(r.parties.partyOf(ana.id)!.leader).toBe(cy.id);
    await r.loot.killed(kill(r, [{ entity: bodies[0]!, damage: 10 }]));
    expect([await expOf(r, ana.id), await expOf(r, bo.id), await expOf(r, cy.id)]).toEqual([
      40, 40, 40,
    ]);
  });

  it('runs the offline clocks from the restart for members that were in the world', async () => {
    await boot();
    const [ana, bo] = await people('ana', 'boris');
    await form(ana, bo);
    await restart();
    const rowsNow = await rows(r, 'SELECT offline_since FROM parties_members');
    expect(rowsNow.every((x) => x.offline_since !== null)).toBe(true);
    // Away since the restart, so 14 days later they go.
    await r.parties.sweep(Date.now() + 15 * 24 * 3600_000);
    expect(r.parties.all()).toEqual([]);
  });
});

describe('what other modules read', () => {
  it('gives the bodies of the members on a map, and those within a range', async () => {
    await boot();
    const [ana, bo, cy] = await people('ana', 'boris', 'cyril');
    await form(ana, bo, cy);
    r.world.moveTo(cy.entity, r.world.field(2).id, { x: 100, y: 100 });
    tick();
    expect(r.parties.members(ana.entity).sort()).toEqual([ana.entity, bo.entity].sort());
    expect(r.parties.inRange(ana.entity, 5)).toEqual([ana.entity]);
    expect(r.parties.inRange(ana.entity, 50).sort()).toEqual([ana.entity, bo.entity].sort());
    // Not in a party: only itself.
    const [, , , dee] = await people('xavi', 'xena', 'xeno', 'dee');
    expect(r.parties.members(dee.entity)).toEqual([dee.entity]);
  });
});

describe('the settings screen', () => {
  it('says refreshMs waits for a restart, since its job’s interval is read at start', async () => {
    await boot();
    expect((await ts.server.configAdmin.group('parties'))!.restart).toEqual(['refreshMs']);
  });
});
