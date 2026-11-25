import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import { standardEvents } from '@mmorpg/sdk';
import { maps, portals } from '@mmorpg/module-core-world';
import { stateOf } from '../src/client.js';
import { QUEST_ARROW_SHAPE_NAMES } from '@mmorpg/shared';
import { questDefs } from '../src/content.js';
import { settingsSchema } from '../src/settings.js';
import type { TestServer } from '../../../tests/support/server.js';
import {
  COMMON_START_LEVER,
  ELDER,
  FAR,
  GATEKEEPER,
  HUNTER,
  join,
  KNIGHT,
  LETTER,
  NOVICE,
  PELT,
  POTION,
  Q_BAGS,
  Q_CHORES,
  Q_CHOICE,
  Q_ELSEWHERE,
  Q_FAR,
  Q_GATED,
  Q_HERE,
  Q_KNIGHT,
  Q_LETTER,
  Q_COLLECT_OWN,
  Q_LEVER,
  Q_OFFER,
  Q_PARTY,
  Q_PELTS,
  Q_SLIMES,
  Q_STUCK,
  Q_TWO,
  reach,
  refusal,
  SIGN,
  SECRET,
  SLIME,
  start,
  SWITCH_OPEN,
  SWORD,
  ticksUntil,
  VETERAN,
  VAR_FAME,
  type Player,
} from './support.js';

let ts: TestServer;
const clients: GameClient[] = [];
let counter = 0;

beforeAll(async () => {
  ts = await start();
}, 120_000);

afterAll(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

/** A new player in the world. */
const player = () => join(ts, `qp${++counter}@example.com`, clients);

const gold = (p: Player) => reach.chars.gold.balance(p.id);
const have = (p: Player, item: number) => reach.inv.count(p.id, item);
const state = (p: Player, quest: number) => reach.quests.state(p.id, quest);
const row = <T>(sql: string, params: unknown[] = []) =>
  ts.server.db.query<T & Record<string, unknown>>(sql, params);
const spaceOf = (p: Player) => reach.world.spaceOf(p.entity)!.id;
const npcEntity = (p: Player, def: number) =>
  reach.npcs.npcsIn(spaceOf(p)).find((e) => reach.npcs.npcOf(e)?.def.id === def)!;

/** Lets everything queued for the player finish, then a tick for what it sent. */
async function settle(p: Player) {
  await reach.quests.idle(p.id);
  ts.server.runTick();
  await reach.quests.idle(p.id);
}

/** Speaks to an NPC and presses its Quests button; waits for the offer window. */
async function open(p: Player, def: number) {
  const entity = npcEntity(p, def);
  p.quests.closeOffer();
  // Talks are rate limited (4 a second): ask again until the NPC answers.
  for (let tries = 0; p.npcs.talking !== entity; tries++) {
    if (tries > 40) throw new Error('the NPC never answered');
    p.npcs.talk(entity);
    for (let i = 0; i < 20 && p.npcs.talking !== entity; i++) {
      ts.server.runTick();
      await new Promise((r) => setTimeout(r, 10));
    }
  }
  p.npcs.chooseRole(entity, 'quests');
  await ticksUntil(ts, () => p.quests.current.offer?.entity === entity, 'the offer came');
  return p.quests.current.offer!;
}

/** Takes an offered quest from its giver, through the window. */
async function take(p: Player, def: number, quest: number) {
  await open(p, def);
  p.quests.accept(quest);
  await ticksUntil(ts, () => state(p, quest)?.status === 'active', `quest ${quest} taken`);
  await settle(p);
}

/** Hands a quest in to an NPC, through the window. */
async function handIn(p: Player, def: number, quest: number, choice = 0) {
  await open(p, def);
  p.quests.turnIn(quest, choice);
  await ticksUntil(ts, () => state(p, quest)?.status !== 'active', `quest ${quest} handed in`);
  await settle(p);
}

/** A slime beside the player, killed by it. */
async function killSlime(p: Player) {
  const at = reach.world.position(p.entity)!;
  const slime = reach.mobs.spawn(spaceOf(p), SLIME, { x: at.x, y: at.y + 12 })!;
  ts.server.runTick();
  reach.combat.damage(slime, 1000, { source: p.entity });
  await settle(p);
}

const give = (p: Player, item: number, quantity = 1) =>
  reach.inv.add(p.id, [{ item, quantity }], { reason: 'test' });

/** A quest the way the log shows it. */
const logged = (p: Player, quest: number) =>
  p.quests.current.log.quests.find((q) => q.id === quest);
const marker = (p: Player, def: number) => p.npcs.get(npcEntity(p, def))?.marker;

describe('taking a quest from an NPC, killing for it and turning it in (B7.1 done-when)', () => {
  it('goes from the offer to the rewards, and cannot be done again', async () => {
    const p = await player();
    // The elder offers new quests, with a mark over its head.
    await ticksUntil(ts, () => marker(p, ELDER) === 'available', 'the available marker');
    const offer = await open(p, ELDER);
    const offered = offer.quests.map((q) => q.id).sort((a, b) => a - b);
    expect(offered).toContain(Q_SLIMES);
    // Not the gated one, nor the hunter's.
    expect(offered).not.toContain(Q_GATED);
    expect(offered).not.toContain(Q_PELTS);
    expect(offer.quests.find((q) => q.id === Q_SLIMES)).toMatchObject({
      state: 0,
      steps: [{ objectives: [{ kind: 1, target: SLIME, count: 3, current: 0 }] }],
      rewards: { exp: 100, gold: 50, items: [{ item: POTION, quantity: 2 }] },
    });

    p.quests.accept(Q_SLIMES);
    await ticksUntil(ts, () => logged(p, Q_SLIMES) !== undefined, 'the log shows it');
    expect(stateOf(logged(p, Q_SLIMES)!)).toBe('active');
    // The elder has more to offer, so the new-quest mark stays over it.
    expect(marker(p, ELDER)).toBe('available');

    // Handing in early is refused, and nothing is given.
    p.quests.turnIn(Q_SLIMES);
    await ticksUntil(ts, () => p.quests.current.refused !== null, 'refused');
    expect(p.quests.current.refused?.messageKey).toBe('quests.error.not_ready');
    expect(await gold(p)).toBe(0);
    // With nothing else to offer, a quest going shows as in progress.
    expect(reach.quests.markerFor(p.id, FAR)).toBe('available');
    await reach.quests.start(p.id, Q_FAR);
    expect(reach.quests.markerFor(p.id, FAR)).toBe('in_progress');
    await reach.quests.advance(p.id, Q_FAR, 'x');
    expect(reach.quests.markerFor(p.id, FAR)).toBe('ready');

    for (let i = 1; i <= 3; i++) {
      await killSlime(p);
      expect(state(p, Q_SLIMES)!.progress[0]![0]).toBe(i);
    }
    // A fourth kill counts for nothing more.
    await killSlime(p);
    expect(state(p, Q_SLIMES)!.progress[0]![0]).toBe(3);
    await ticksUntil(ts, () => marker(p, ELDER) === 'ready', 'the ready marker');
    expect(stateOf(logged(p, Q_SLIMES)!)).toBe('ready');

    const before = await reach.chars.progress.progress(p.id);
    p.quests.turnIn(Q_SLIMES);
    await ticksUntil(ts, () => state(p, Q_SLIMES)?.status === 'complete', 'handed in');
    await settle(p);
    expect(await gold(p)).toBe(50);
    expect(await have(p, POTION)).toBe(2);
    const after = await reach.chars.progress.progress(p.id);
    expect(after.level > before.level || after.exp > before.exp).toBe(true);
    expect(stateOf(logged(p, Q_SLIMES)!)).toBe('complete');
    expect(p.quests.current.notice).toMatchObject({ kind: 'completed', quest: Q_SLIMES });

    // Once done, a second hand-in and a new start are refused; nothing is given twice.
    expect(await refusal(reach.quests.complete(p.id, Q_SLIMES))).toBe('already_done');
    expect(await refusal(reach.quests.start(p.id, Q_SLIMES))).toBe('already_done');
    expect(await gold(p)).toBe(50);
    expect(await have(p, POTION)).toBe(2);
    const [saved] = await row<{ status: string; completions: number }>(
      'SELECT status, completions FROM character_quests WHERE character_id = $1 AND quest_id = $2',
      [p.id, Q_SLIMES],
    );
    expect(saved).toMatchObject({ status: 'complete', completions: 1 });
  });

  it('gives the rewards once when eight hand-ins race, from clients and from code', async () => {
    const p = await player();
    await take(p, ELDER, Q_SLIMES);
    for (let i = 0; i < 3; i++) await killSlime(p);
    await open(p, ELDER);
    // Four clients' messages and four calls in the same moment.
    for (let i = 0; i < 4; i++) p.quests.turnIn(Q_SLIMES);
    const calls = Array.from({ length: 4 }, () =>
      reach.quests.complete(p.id, Q_SLIMES, { npcDef: ELDER }),
    );
    const results = await Promise.allSettled(calls);
    await settle(p);
    expect(results.filter((r) => r.status === 'fulfilled').length).toBeLessThanOrEqual(1);
    expect(await gold(p)).toBe(50);
    expect(await have(p, POTION)).toBe(2);
    const [saved] = await row<{ completions: number }>(
      'SELECT completions FROM character_quests WHERE character_id = $1 AND quest_id = $2',
      [p.id, Q_SLIMES],
    );
    expect(saved!.completions).toBe(1);
    const [log] = await row<{ n: string }>(
      'SELECT count(*) AS n FROM character_gold_log WHERE character_id = $1 AND reason = $2',
      [p.id, `quest:${Q_SLIMES}`],
    );
    expect(Number(log!.n)).toBe(1);
  });

  it('only a character that hurt the monster gets the kill, and only while the quest is going', async () => {
    const a = await player();
    const b = await player();
    // Kills before the quest was taken count for nothing.
    await killSlime(a);
    await take(a, ELDER, Q_SLIMES);
    expect(state(a, Q_SLIMES)!.progress[0]![0]).toBe(0);
    await take(b, ELDER, Q_SLIMES);
    // A kills one; B stood by and did no damage.
    await killSlime(a);
    expect(state(a, Q_SLIMES)!.progress[0]![0]).toBe(1);
    expect(state(b, Q_SLIMES)!.progress[0]![0]).toBe(0);
    // Both hurt the next one: both count it.
    const at = reach.world.position(a.entity)!;
    const slime = reach.mobs.spawn(spaceOf(a), SLIME, { x: at.x, y: at.y + 12 })!;
    ts.server.runTick();
    reach.combat.damage(slime, 3, { source: a.entity });
    reach.combat.damage(slime, 1000, { source: b.entity });
    await settle(a);
    await settle(b);
    expect(state(a, Q_SLIMES)!.progress[0]![0]).toBe(2);
    expect(state(b, Q_SLIMES)!.progress[0]![0]).toBe(1);
  });
});

describe('steps and objectives', () => {
  it('counts the bag for a collect step, takes the items at the hand-in, and refuses without them', async () => {
    const p = await player();
    // Locked until the slime quest is done.
    expect(await refusal(reach.quests.start(p.id, Q_PELTS))).toBe('locked');
    await reach.quests.complete(p.id, Q_SLIMES, { force: true }).catch(() => undefined);
    await reach.quests.start(p.id, Q_SLIMES, { force: true });
    await reach.quests.complete(p.id, Q_SLIMES, { force: true });
    // Pelts held before the quest count at once.
    await give(p, PELT, 2);
    await take(p, HUNTER, Q_PELTS);
    expect(state(p, Q_PELTS)!.step).toBe(0);
    expect((await waitLog(p, Q_PELTS)).steps[0]!.objectives[0]).toMatchObject({
      current: 2,
      count: 3,
    });
    await give(p, PELT, 1);
    await ticksUntil(ts, () => stateOf(logged(p, Q_PELTS)!) === 'ready', 'ready');
    // The player drops one (sells it): the hand-in notices.
    await reach.inv.remove(p.id, PELT, 1, { reason: 'test' });
    expect(await refusal(reach.quests.complete(p.id, Q_PELTS))).toBe('missing_items');
    expect(await have(p, SWORD)).toBe(0);
    await give(p, PELT, 1);
    await handIn(p, HUNTER, Q_PELTS);
    expect(state(p, Q_PELTS)!.status).toBe('complete');
    expect(await have(p, PELT)).toBe(0);
    expect(await have(p, SWORD)).toBe(1);
  });

  it('runs steps in order: a later step counts nothing until its turn, and two objectives are done together', async () => {
    const p = await player();
    await reach.quests.start(p.id, Q_TWO);
    // Step two (talk to the hunter) is hidden in the log, and a talk now counts for nothing.
    expect((await waitLog(p, Q_TWO)).steps).toHaveLength(1);
    p.npcs.talk(npcEntity(p, HUNTER));
    await ticksUntil(ts, () => p.npcs.talking !== 0, 'spoke');
    await settle(p);
    expect(state(p, Q_TWO)!.step).toBe(0);
    await killSlime(p);
    // One of two objectives: the step is not done.
    expect(state(p, Q_TWO)!.step).toBe(0);
    await give(p, PELT);
    await settle(p);
    expect(state(p, Q_TWO)!.step).toBe(1);
    await ticksUntil(ts, () => logged(p, Q_TWO)!.steps.length === 2, 'step two shown');
    expect(logged(p, Q_TWO)!.steps[0]!.done).toBe(true);
    p.npcs.close(npcEntity(p, HUNTER));
    p.npcs.talk(npcEntity(p, HUNTER));
    await settle(p);
    await ticksUntil(ts, () => stateOf(logged(p, Q_TWO)!) === 'ready', 'ready');
    await handIn(p, ELDER, Q_TWO);
    expect(state(p, Q_TWO)!.status).toBe('complete');
    expect(await gold(p)).toBe(3);
    expect(await have(p, PELT)).toBe(0);
  });

  it('completes by itself when there is no one to hand in to, and a daily quest returns at the reset', async () => {
    const p = await player();
    await take(p, HUNTER, Q_CHORES);
    // A region entered before the talk counts for nothing.
    reach.ctx.events.emit(standardEvents.regionEntered, {
      characterId: p.id,
      spaceId: spaceOf(p),
      regionId: 'meadow',
    });
    await settle(p);
    expect(state(p, Q_CHORES)!.step).toBe(0);
    await open(p, ELDER);
    await settle(p);
    expect(state(p, Q_CHORES)!.step).toBe(1);
    reach.ctx.events.emit(standardEvents.regionEntered, {
      characterId: p.id,
      spaceId: spaceOf(p),
      regionId: 'meadow',
    });
    await settle(p);
    expect(state(p, Q_CHORES)).toMatchObject({ status: 'complete', completions: 1 });
    expect(await gold(p)).toBe(10);
    // Today it is done; after the reset it is offered again, and is done once more.
    expect(await refusal(reach.quests.start(p.id, Q_CHORES))).toBe('already_done');
    const done = state(p, Q_CHORES)!;
    done.completedAt = Date.now() - 3 * 86_400_000;
    await open(p, HUNTER);
    expect(p.quests.current.offer!.quests.map((q) => q.id)).toContain(Q_CHORES);
    await reach.quests.start(p.id, Q_CHORES);
    expect(state(p, Q_CHORES)).toMatchObject({ status: 'active', completions: 1 });
  });

  it('counts a region only on the map the objective names', async () => {
    const p = await player();
    await reach.quests.start(p.id, Q_HERE);
    await reach.quests.start(p.id, Q_ELSEWHERE);
    reach.ctx.events.emit(standardEvents.regionEntered, {
      characterId: p.id,
      spaceId: spaceOf(p),
      regionId: 'gate',
    });
    await settle(p);
    // The player stands on map 1: the quest for map 1 counts it, the one for map 2 does not.
    expect(state(p, Q_HERE)!.step).toBe(1);
    expect(state(p, Q_ELSEWHERE)!.step).toBe(0);
  });

  it('counts items used and an event key, and ignores the wrong key', async () => {
    const p = await player();
    await reach.quests.start(p.id, Q_LEVER);
    expect(await refusal(reach.quests.advance(p.id, Q_LEVER, 'other'))).toBe('not_event_step');
    expect(state(p, Q_LEVER)!.step).toBe(0);
    await reach.quests.advance(p.id, Q_LEVER, 'lever');
    await ticksUntil(
      ts,
      () => logged(p, Q_LEVER) !== undefined && stateOf(logged(p, Q_LEVER)!) === 'ready',
      'ready',
    );
    // A quest that is not going cannot be advanced.
    expect(await refusal(reach.quests.advance(p.id, Q_SLIMES))).toBe('not_active');
  });
});

/** Waits for a quest to show in the log. */
async function waitLog(p: Player, quest: number) {
  await ticksUntil(ts, () => logged(p, quest) !== undefined, `quest ${quest} in the log`);
  return logged(p, quest)!;
}

describe('rewards', () => {
  it('changes a character’s job (the quest changes the class)', async () => {
    const p = await player();
    expect(reach.chars.stats.ifLoaded(p.id)!.jobId).toBe(NOVICE);
    const advanced: number[] = [];
    reach.ctx.events.on(standardEvents.classAdvanced, (e) => {
      if (e.characterId === p.id) advanced.push(e.jobId);
    });
    await take(p, ELDER, Q_KNIGHT);
    await open(p, HUNTER);
    await settle(p);
    expect(stateOf(await waitLog(p, Q_KNIGHT))).toBe('ready');
    await handIn(p, ELDER, Q_KNIGHT);
    expect(reach.chars.stats.ifLoaded(p.id)!.jobId).toBe(KNIGHT);
    expect(advanced).toEqual([KNIGHT]);
    const [saved] = await row<{ job_id: number }>('SELECT job_id FROM characters WHERE id = $1', [
      p.id,
    ]);
    expect(saved!.job_id).toBe(KNIGHT);
  });

  it('asks for a choice, and gives only the chosen one', async () => {
    const p = await player();
    await take(p, ELDER, Q_CHOICE);
    expect(stateOf(await waitLog(p, Q_CHOICE))).toBe('ready');
    expect(await refusal(reach.quests.complete(p.id, Q_CHOICE))).toBe('choose');
    expect(await refusal(reach.quests.complete(p.id, Q_CHOICE, { choice: 3 }))).toBe('choose');
    await handIn(p, ELDER, Q_CHOICE, 2);
    expect(await have(p, SWORD)).toBe(1);
    expect(await have(p, POTION)).toBe(0);
  });

  it('mails what does not fit in the bag, with the gold and the quest done once', async () => {
    const p = await player();
    await take(p, ELDER, Q_BAGS);
    await handIn(p, ELDER, Q_BAGS);
    expect(state(p, Q_BAGS)!.status).toBe('complete');
    expect(await gold(p)).toBe(1);
    // The bag holds the equipment tab's four slots at most; the rest is in the mailbox.
    expect(await have(p, SWORD)).toBe(0);
    const mail = await row<{ id: number; kind: string; source: string }>(
      'SELECT id, kind, source FROM mail_messages WHERE character_id = $1',
      [p.id],
    );
    expect(mail).toHaveLength(1);
    expect(mail[0]).toMatchObject({ kind: 'system', source: 'quest' });
    const [stacks] = await row<{ n: string }>(
      'SELECT count(*) AS n FROM mail_attachments WHERE message_id = $1',
      [mail[0]!.id],
    );
    expect(Number(stacks!.n)).toBeGreaterThan(0);
    // A second hand-in changes nothing.
    expect(await refusal(reach.quests.complete(p.id, Q_BAGS))).toBe('already_done');
    expect(await row('SELECT id FROM mail_messages WHERE character_id = $1', [p.id])).toHaveLength(
      1,
    );
  });

  it('keeps and takes quest items, and a repeatable quest can be done again', async () => {
    const p = await player();
    await take(p, ELDER, Q_LETTER);
    expect(await have(p, LETTER)).toBe(1);
    // Giving up takes the letter away; the quest can be taken again.
    p.quests.abandon(Q_LETTER);
    await ticksUntil(ts, () => state(p, Q_LETTER) === undefined, 'given up');
    await settle(p);
    expect(await have(p, LETTER)).toBe(0);
    await take(p, ELDER, Q_LETTER);
    await open(p, HUNTER);
    await settle(p);
    await handIn(p, ELDER, Q_LETTER);
    expect(await have(p, LETTER)).toBe(0);
    expect(await gold(p)).toBe(7);
    // Again, and again: completions add up.
    await take(p, ELDER, Q_LETTER);
    await open(p, HUNTER);
    await settle(p);
    await handIn(p, ELDER, Q_LETTER);
    expect(state(p, Q_LETTER)).toMatchObject({ status: 'complete', completions: 2 });
    expect(await gold(p)).toBe(14);
    // Given up after being done once, it goes back to done, not to nothing.
    await reach.quests.start(p.id, Q_LETTER);
    await reach.quests.abandon(p.id, Q_LETTER);
    expect(state(p, Q_LETTER)).toMatchObject({ status: 'complete', completions: 2 });
  });

  it('hands in a quest that collects its own quest item (owner, 16 November: it said the items were missing)', async () => {
    // Candles for the Lighthouse: the step collects the star chart, which is also a quest item
    // removed at the end. The hand-in took it twice and was refused.
    const p = await player();
    await take(p, ELDER, Q_COLLECT_OWN);
    expect(await have(p, LETTER)).toBe(1);
    await reach.quests.complete(p.id, Q_COLLECT_OWN);
    expect(state(p, Q_COLLECT_OWN)).toMatchObject({ status: 'complete' });
    await settle(p);
    expect(await have(p, LETTER)).toBe(0);
    expect(await gold(p)).toBe(3);
  });
});

describe('prerequisites', () => {
  it('needs the level, the job, the item, the switch and the earlier quest, each', async () => {
    const p = await player();
    const startable = () => reach.quests.startable(p.id, reach.quests.quest(Q_GATED)!);
    expect(startable()).toBe(false);
    expect(await refusal(reach.quests.start(p.id, Q_GATED))).toBe('locked');
    // Everything but a way to be a knight except the knight quest itself.
    await reach.quests.start(p.id, Q_KNIGHT, { force: true });
    await reach.quests.complete(p.id, Q_KNIGHT, { force: true });
    await give(p, POTION);
    await reach.events.setSwitch(SWITCH_OPEN, true, p.id);
    // The knight quest made her a knight: back to a novice, the job check fails.
    await ts.server.executeCommand('classes.set-job', { job: NOVICE, character: p.id });
    expect(startable()).toBe(false);
    await ts.server.executeCommand('classes.set-job', { job: KNIGHT, character: p.id });
    expect(startable()).toBe(true);
    // Each missing piece shuts it again.
    await reach.inv.remove(p.id, POTION, 1, { reason: 'test' });
    expect(startable()).toBe(false);
    await give(p, POTION);
    expect(startable()).toBe(true);
    await reach.events.setSwitch(SWITCH_OPEN, false, p.id);
    expect(startable()).toBe(false);
    await reach.events.setSwitch(SWITCH_OPEN, true, p.id);
    await reach.quests.reset(p.id, Q_KNIGHT);
    expect(startable()).toBe(false);
    await reach.quests.start(p.id, Q_KNIGHT, { force: true });
    await reach.quests.complete(p.id, Q_KNIGHT, { force: true });
    expect(startable()).toBe(true);
    await reach.quests.start(p.id, Q_GATED);
    expect(state(p, Q_GATED)!.status).toBe('active');
  });

  it('checks the level range', async () => {
    const p = await player();
    const q = {
      ...reach.quests.quest(Q_OFFER)!,
      prerequisites: {
        ...reach.quests.quest(Q_OFFER)!.prerequisites,
        min_level: 5,
      },
    };
    expect(reach.quests.meets(p.id, q)).toBe(false);
    expect(
      reach.quests.meets(p.id, { ...q, prerequisites: { ...q.prerequisites, min_level: 1 } }),
    ).toBe(true);
    expect(
      reach.quests.meets(p.id, {
        ...q,
        prerequisites: { ...q.prerequisites, min_level: 0, max_level: 1 },
      }),
    ).toBe(true);
    await reach.chars.progress.give(p.id, 1_000_000);
    expect(
      reach.quests.meets(p.id, {
        ...q,
        prerequisites: { ...q.prerequisites, min_level: 0, max_level: 1 },
      }),
    ).toBe(false);
  });
});

describe('quest state in event pages and NPC conditions (B7.1b)', () => {
  it('shows an NPC after a quest step, for that player only', async () => {
    const a = await player();
    const b = await player();
    await ticksUntil(ts, () => a.npcs.get(npcEntity(a, SECRET)) !== undefined, 'info arrived');
    expect(a.npcs.get(npcEntity(a, SECRET))!.shown).toBe(false);
    await take(a, ELDER, Q_KNIGHT);
    expect(a.npcs.get(npcEntity(a, SECRET))!.shown).toBe(false);
    await open(a, HUNTER);
    await handIn(a, ELDER, Q_KNIGHT);
    await ticksUntil(ts, () => a.npcs.get(npcEntity(a, SECRET))!.shown, 'the NPC appeared');
    await settle(b);
    expect(b.npcs.get(npcEntity(b, SECRET))!.shown).toBe(false);
    // A hidden NPC cannot be spoken to.
    b.npcs.talk(npcEntity(b, SECRET));
    await settle(b);
    expect(b.npcs.talking).toBe(0);
  });

  it('shows an NPC at a switch and at a level', async () => {
    const p = await player();
    const gate = () => p.npcs.get(npcEntity(p, GATEKEEPER))?.shown;
    const vet = () => p.npcs.get(npcEntity(p, VETERAN))?.shown;
    await ticksUntil(ts, () => gate() !== undefined && vet() !== undefined, 'info arrived');
    expect(gate()).toBe(false);
    expect(vet()).toBe(false);
    await reach.events.setSwitch(SWITCH_OPEN, true, p.id);
    await ticksUntil(ts, () => gate() === true, 'the gatekeeper appeared');
    expect(vet()).toBe(false);
    await reach.chars.progress.give(p.id, 1_000_000);
    await ticksUntil(ts, () => vet() === true, 'the veteran appeared');
    await reach.events.setSwitch(SWITCH_OPEN, false, p.id);
    await ticksUntil(ts, () => gate() === false, 'the gatekeeper left');
  });

  it('answers the events.switch and events.variable conditions for the player', async () => {
    const p = await player();
    const other = await player();
    const is = (who: Player, condition: string, params: Record<string, unknown>) =>
      reach.ctx.conditions.evaluate({ condition, params }, null, { data: { characterId: who.id } });
    expect(is(p, 'events.switch', { id: SWITCH_OPEN })).toBe(false);
    expect(is(p, 'events.switch', { id: SWITCH_OPEN, on: false })).toBe(true);
    await reach.events.setSwitch(SWITCH_OPEN, true, p.id);
    expect(is(p, 'events.switch', { id: SWITCH_OPEN })).toBe(true);
    expect(is(other, 'events.switch', { id: SWITCH_OPEN })).toBe(false);
    // A variable starts at its initial value, 5.
    expect(is(p, 'events.variable', { id: VAR_FAME, min: 5, max: 5 })).toBe(true);
    await reach.events.setVariable(VAR_FAME, 2, p.id);
    expect(is(p, 'events.variable', { id: VAR_FAME, min: 5 })).toBe(false);
    expect(is(p, 'events.variable', { id: VAR_FAME, max: 3 })).toBe(true);
    expect(is(other, 'events.variable', { id: VAR_FAME, min: 5 })).toBe(true);
  });

  it('answers the quests.state condition at each state and step', async () => {
    const p = await player();
    const is = (quest: number, st: string, extra: Record<string, unknown> = {}) =>
      reach.ctx.conditions.evaluate(
        { condition: 'quests.state', params: { quest, state: st, ...extra } },
        null,
        { data: { characterId: p.id } },
      );
    expect(is(Q_TWO, 'available')).toBe(true);
    expect(is(Q_TWO, 'not_started')).toBe(true);
    expect(is(Q_TWO, 'going')).toBe(false);
    expect(is(Q_GATED, 'locked')).toBe(true);
    await reach.quests.start(p.id, Q_TWO);
    expect(is(Q_TWO, 'going')).toBe(true);
    expect(is(Q_TWO, 'active', { step: 1 })).toBe(true);
    expect(is(Q_TWO, 'active', { step: 2 })).toBe(false);
    expect(is(Q_TWO, 'active', { from_step: 2 })).toBe(false);
    expect(is(Q_TWO, 'available')).toBe(false);
    await reach.quests.complete(p.id, Q_TWO, { force: true });
    expect(is(Q_TWO, 'complete')).toBe(true);
    expect(is(Q_TWO, 'going')).toBe(false);
    await reach.quests.start(p.id, Q_LEVER);
    await reach.quests.fail(p.id, Q_LEVER);
    expect(is(Q_LEVER, 'failed')).toBe(true);
    // No character: false, not a crash.
    expect(
      reach.ctx.conditions.evaluate(
        { condition: 'quests.state', params: { quest: Q_TWO, state: 'complete' } },
        null,
        {},
      ),
    ).toBe(false);
  });
});

describe('event commands', () => {
  it('starts a quest from an event, advances it and completes it from commands', async () => {
    const p = await player();
    const run = reach.events.runCommon(p.id, COMMON_START_LEVER)!;
    expect(run).toBeDefined();
    await ticksUntil(ts, () => run.ended !== null, 'the event ended');
    expect(state(p, Q_LEVER)?.status).toBe('active');
    // From a command, as a GM or an event's `quests.advance` would.
    await ts.server.executeCommand('quests.advance', {
      quest: Q_LEVER,
      character: p.id,
      key: 'lever',
    });
    expect(reach.quests.ready(reach.quests.quest(Q_LEVER)!, state(p, Q_LEVER))).toBe(true);
    await ts.server.executeCommand('quests.complete', { quest: Q_LEVER, character: p.id });
    expect(state(p, Q_LEVER)!.status).toBe('complete');
    expect(await gold(p)).toBe(5);
    expect(
      await ts.server.executeCommand('quests.complete', { quest: Q_LEVER, character: p.id }),
    ).toMatchObject({ ok: false });
    expect(await gold(p)).toBe(5);
  });

  it('switches an event page on the quest state, for that player only', async () => {
    const a = await player();
    const b = await player();
    const sign = reach.events.entityOf(spaceOf(a), SIGN)!;
    const page = (p: Player) => reach.events.pageOf(p.id, sign)?.page;
    expect(page(a)).toBe(1);
    await ts.server.executeCommand('quests.start', { quest: Q_LEVER, character: a.id });
    expect(page(a)).toBe(2);
    expect(page(b)).toBe(1);
    await ts.server.executeCommand('quests.fail', { quest: Q_LEVER, character: a.id });
    expect(page(a)).toBe(1);
  });

  it('fails a quest, takes its items, and lets it be taken again', async () => {
    const p = await player();
    await reach.quests.start(p.id, Q_LETTER);
    expect(await have(p, LETTER)).toBe(1);
    await ts.server.executeCommand('quests.fail', { quest: Q_LETTER, character: p.id });
    expect(state(p, Q_LETTER)!.status).toBe('failed');
    expect(await have(p, LETTER)).toBe(0);
    expect(await refusal(reach.quests.complete(p.id, Q_LETTER))).toBe('not_active');
    await ticksUntil(ts, () => p.quests.current.log.quests.length > 0, 'the log came');
    await ticksUntil(ts, () => stateOf(logged(p, Q_LETTER)!) === 'failed', 'shown as failed');
    await reach.quests.start(p.id, Q_LETTER);
    expect(state(p, Q_LETTER)!.status).toBe('active');
    // Failing a quest that is not going is refused.
    expect(await refusal(reach.quests.fail(p.id, Q_PARTY))).toBe('not_active');
  });

  it('a GM forgets a quest, and the set-job command refuses an unknown job', async () => {
    const p = await player();
    await reach.quests.start(p.id, Q_OFFER);
    await ts.server.executeCommand('quests.reset', { quest: Q_OFFER, character: p.id });
    expect(state(p, Q_OFFER)).toBeUndefined();
    expect(
      await ts.server.executeCommand('classes.set-job', { job: 99, character: p.id }),
    ).toMatchObject({ ok: false });
    expect(reach.chars.stats.ifLoaded(p.id)!.jobId).toBe(NOVICE);
  });
});

describe('rules', () => {
  it('a party quest counts for the members near the killer, and only for party quests', async () => {
    const a = await player();
    const b = await player();
    const c = await player();
    reach.party.set(a.id, [a.id, b.id]);
    reach.party.set(b.id, [a.id, b.id]);
    await take(a, ELDER, Q_PARTY);
    await take(b, ELDER, Q_PARTY);
    await take(c, ELDER, Q_PARTY);
    await take(b, ELDER, Q_SLIMES);
    await killSlime(a);
    await settle(b);
    expect(state(a, Q_PARTY)!.progress[0]![0]).toBe(1);
    expect(state(b, Q_PARTY)!.progress[0]![0]).toBe(1);
    expect(state(c, Q_PARTY)!.progress[0]![0]).toBe(0);
    // B's own quest is not a party quest: A's kill is not B's.
    expect(state(b, Q_SLIMES)!.progress[0]![0]).toBe(0);
    // Out of range, a member gets nothing.
    reach.movement.teleport(b.entity, 900, 600);
    await killSlime(a);
    await settle(b);
    expect(state(a, Q_PARTY)!.progress[0]![0]).toBe(2);
    expect(state(b, Q_PARTY)!.progress[0]![0]).toBe(1);
    reach.party.clear();
  });

  it('refuses taking a quest from the wrong NPC, without an open window, or too many at once', async () => {
    const p = await player();
    // No window open at all.
    p.quests.accept(Q_SLIMES);
    await settle(p);
    expect(state(p, Q_SLIMES)).toBeUndefined();
    // The hunter's window does not offer the elder's quest.
    await open(p, HUNTER);
    p.quests.accept(Q_SLIMES);
    await ticksUntil(
      ts,
      () => p.quests.current.refused?.messageKey === 'quests.error.not_here',
      'refused',
    );
    expect(state(p, Q_SLIMES)).toBeUndefined();
    // A quest that is not offered to this player (locked) cannot be forced through a window.
    await open(p, ELDER);
    p.quests.accept(Q_GATED);
    await ticksUntil(
      ts,
      () => p.quests.current.refused?.messageKey === 'quests.error.locked',
      'locked',
    );
    expect(state(p, Q_GATED)).toBeUndefined();
    // The limit.
    await ts.server.settings.set('quests', { maxActive: 2 });
    await ticksUntil(ts, () => reach.quests['settings']().maxActive === 2, 'setting reached');
    await reach.quests.start(p.id, Q_OFFER);
    await reach.quests.start(p.id, Q_LEVER);
    expect(await refusal(reach.quests.start(p.id, Q_TWO))).toBe('too_many');
    await ts.server.settings.set('quests', { maxActive: 30 });
  });

  it('refuses a hand-in to an NPC that does not take the quest back', async () => {
    const p = await player();
    await reach.quests.start(p.id, Q_CHOICE);
    expect(
      await refusal(reach.quests.complete(p.id, Q_CHOICE, { npcDef: HUNTER, choice: 1 })),
    ).toBe('not_here');
    expect(state(p, Q_CHOICE)!.status).toBe('active');
  });

  it('a quest that cannot be given up stays, unless an event takes it away', async () => {
    const p = await player();
    await reach.quests.start(p.id, Q_STUCK);
    expect(await refusal(reach.quests.abandon(p.id, Q_STUCK))).toBe('cannot_abandon');
    expect(state(p, Q_STUCK)!.status).toBe('active');
    await ts.server.executeCommand('quests.abandon', { quest: Q_STUCK, character: p.id });
    expect(state(p, Q_STUCK)).toBeUndefined();
  });

  it('finishes a hand-in even when the player leaves in the same moment, and the same job twice is one change', async () => {
    const p = await player();
    await reach.quests.start(p.id, Q_CHOICE);
    const done = reach.quests.complete(p.id, Q_CHOICE, { choice: 1 });
    reach.quests.left(p.id);
    await done;
    await reach.quests.idle(p.id);
    expect(reach.quests.isLoaded(p.id)).toBe(false);
    const [saved] = await row<{ status: string; completions: number }>(
      'SELECT status, completions FROM character_quests WHERE character_id = $1 AND quest_id = $2',
      [p.id, Q_CHOICE],
    );
    expect(saved).toMatchObject({ status: 'complete', completions: 1 });
    expect(await have(p, POTION)).toBe(5);
    // A kill for a character that is gone changes nothing and does not crash.
    await killSlime(p);
    // Back in the world, it is read again.
    await reach.quests.entered(p.id);
    expect(state(p, Q_CHOICE)).toMatchObject({ status: 'complete', completions: 1 });
    // The job by decree: the same job twice says nothing the second time.
    const advanced: number[] = [];
    reach.ctx.events.on(standardEvents.classAdvanced, (e) => {
      if (e.characterId === p.id) advanced.push(e.jobId);
    });
    await ts.server.executeCommand('classes.set-job', { job: KNIGHT, character: p.id });
    await ts.server.executeCommand('classes.set-job', { job: KNIGHT, character: p.id });
    expect(advanced).toEqual([KNIGHT]);
  });

  it('keeps progress across a visit: it is read back from the database', async () => {
    const p = await player();
    await take(p, ELDER, Q_SLIMES);
    await killSlime(p);
    await killSlime(p);
    await take(p, ELDER, Q_KNIGHT);
    await reach.quests.track(p.id, Q_KNIGHT, false);
    const before = JSON.stringify([
      ...(
        reach.quests as never as { loaded: Map<number, { quests: Map<number, unknown> }> }
      ).loaded.get(p.id)!.quests,
    ]);
    await reach.quests.entered(p.id);
    const after = JSON.stringify([
      ...(
        reach.quests as never as { loaded: Map<number, { quests: Map<number, unknown> }> }
      ).loaded.get(p.id)!.quests,
    ]);
    expect(after).toBe(before);
    expect(state(p, Q_SLIMES)!.progress[0]![0]).toBe(2);
    expect(state(p, Q_KNIGHT)!.tracked).toBe(false);
  });
});

describe('the quest log and the pointer (B8.19)', () => {
  it('points a new character at the first quest giver, then at each next target', async () => {
    const p = await player();
    // No quest going and a low level: the arrow points at the giver of the first quest
    // (the lowest level, then the lowest number: the hunter's chores).
    await ticksUntil(ts, () => p.quests.current.pointer !== null, 'the arrow came');
    expect(p.quests.current.pointer).toMatchObject({ quest: Q_CHORES, map: 1, x: 240, y: 160 });
    // A talk step points at the NPC to talk to.
    await reach.quests.start(p.id, Q_KNIGHT);
    await ticksUntil(ts, () => p.quests.current.pointer?.quest === Q_KNIGHT, 'the arrow moved');
    expect(p.quests.current.pointer).toMatchObject({ x: 240, y: 160 });
    // Talked: ready, so the arrow points back at the one who takes it.
    await open(p, HUNTER);
    await ticksUntil(ts, () => p.quests.current.pointer?.x === 200, 'the arrow turned back');
    // An objective with a spot of its own points there; a tracked quest wins.
    await reach.quests.start(p.id, Q_FAR, { force: true });
    await reach.quests.track(p.id, Q_KNIGHT, false);
    await ticksUntil(ts, () => p.quests.current.pointer?.quest === Q_FAR, 'the arrow went far');
    expect(p.quests.current.pointer).toMatchObject({ map: 1, x: 500, y: 300 });
    // Not tracked any more: the other quest is next.
    await reach.quests.track(p.id, Q_FAR, false);
    await reach.quests.track(p.id, Q_KNIGHT, true);
    await ticksUntil(ts, () => p.quests.current.pointer?.quest === Q_KNIGHT, 'back to the first');
    // Nothing going and a high level: no arrow.
    await reach.quests.abandon(p.id, Q_KNIGHT);
    await reach.quests.abandon(p.id, Q_FAR);
    await reach.chars.progress.give(p.id, 100_000_000);
    await ticksUntil(ts, () => p.quests.current.pointer === null, 'the arrow went');
  });

  it('tracks up to the limit and sends the log with names', async () => {
    const p = await player();
    await ts.server.settings.set('quests', { maxTracked: 2 });
    await ticksUntil(ts, () => reach.quests['settings']().maxTracked === 2, 'setting reached');
    await reach.quests.start(p.id, Q_OFFER);
    await reach.quests.start(p.id, Q_KNIGHT);
    await reach.quests.start(p.id, Q_LEVER);
    // The first two were pinned as they started; the third is not.
    await ticksUntil(ts, () => p.quests.current.log.quests.length === 3, 'the log came');
    expect([...p.quests.current.log.tracked].sort()).toEqual([Q_KNIGHT, Q_OFFER].sort());
    await reach.quests.track(p.id, Q_LEVER, true);
    await ticksUntil(ts, () => p.quests.current.log.tracked.includes(Q_LEVER), 'pinned');
    expect([...p.quests.current.log.tracked].sort()).toEqual([Q_KNIGHT, Q_LEVER].sort());
    expect(p.quests.current.log.npcNames.some((n) => n.id === HUNTER)).toBe(true);
    await ts.server.settings.set('quests', { maxTracked: 5 });
  });
});

describe('the pointer across maps (owner, 7 November)', () => {
  it('points at the portal that starts the way to a target on another map', async () => {
    // Map 1 leads to map 3, and map 3 to map 2; nothing leads back. A quest's spot is on map 2.
    const save = async (def: typeof maps | typeof portals | typeof questDefs, row: object) =>
      ts.server.content.saveDraft(def, def.schema.parse(row) as never, { author: 'test' });
    await save(maps, { id: 3, width: 20, height: 20 });
    await save(portals, {
      id: 11,
      map: 1,
      x: 100,
      y: 100,
      target_map: 3,
      target_x: 50,
      target_y: 50,
    });
    await save(portals, {
      id: 12,
      map: 3,
      x: 300,
      y: 300,
      target_map: 2,
      target_x: 60,
      target_y: 60,
    });
    await save(questDefs, {
      id: 40,
      name: 'quests.test.q40',
      summary: 'quests.test.q40.summary',
      turn_in: ELDER,
      steps: [{ objectives: [{ kind: 'event', key: 'away', point: { map: 2, x: 70, y: 80 } }] }],
    });
    const published = await ts.server.content.publish({ author: 'test' });
    expect(published.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(reach.quests.portalToward(1, 2)?.id).toBe(11);
    expect(reach.quests.portalToward(3, 2)?.id).toBe(12);
    expect(reach.quests.portalToward(2, 1)).toBeUndefined();

    // On map 1, the arrow points at the portal to map 3 rather than vanishing.
    const p = await player();
    await reach.quests.start(p.id, 40, { force: true });
    await reach.quests.track(p.id, 40, true);
    await ticksUntil(ts, () => p.quests.current.pointer?.quest === 40, 'the arrow came');
    expect(p.quests.current.pointer).toMatchObject({ map: 1, x: 100, y: 100 });

    // Its look is the quest settings', sent again when they change.
    expect(p.quests.current.pointer).toMatchObject({ color: '#ffd84a', shape: 'arrow', size: 28 });
    await ts.server.settings.set('quests', {
      pointerColor: '#3fa7ff',
      pointerShape: 'chevron',
      pointerSize: 40,
      pointerOpacity: 0.6,
      pointerPulse: true,
    });
    await ticksUntil(ts, () => p.quests.current.pointer?.shape === 'chevron', 'the new look came');
    expect(p.quests.current.pointer).toMatchObject({
      color: '#3fa7ff',
      size: 40,
      pulse: true,
      outline: true,
    });
    expect(p.quests.current.pointer!.opacity).toBeCloseTo(0.6, 5);
    await ts.server.settings.set('quests', {});
  });

  it('offers the shapes the game and the editor draw', () => {
    expect(settingsSchema.shape.pointerShape.removeDefault().options).toEqual(
      QUEST_ARROW_SHAPE_NAMES,
    );
  });
});
