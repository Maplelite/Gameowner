import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type EntityId } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { ClassesApi } from '@mmorpg/module-classes';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { DungeonsApi } from '@mmorpg/module-dungeons';
import type { EventsApi } from '@mmorpg/module-events';
import type { MobsApi } from '@mmorpg/module-mobs';
import type { QuestsApi } from '@mmorpg/module-quests';
import type { SkillsApi } from '@mmorpg/module-skills';
import { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import {
  BASE_JOBS,
  BASE_SKILLS,
  CL,
  CRATES,
  HOLLOWBOUGH_HP,
  MAPS,
  MOBS,
  heartLinks,
  PICKS,
  trialDoors,
  TRIAL_KITS,
} from '@mmorpg/module-opening';
import { signUp } from '../support/accounts.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';

/** Aurenhold's trial doors by trial map (the class halls in Candlemere). */
const TRIAL_DOORS = Object.fromEntries(
  trialDoors()
    .filter((d) => d.side === 'a')
    .map((d) => [d.trial, d]),
);

/**
 * The Orchard Heart and the level-10 trials, played by bots on a real server with the opening
 * seeded (G6): each bot is level 10, takes the class-pick quest, goes through the teacher's
 * door, plays its trial with the lent kit and leaves as its base job with the job's skills.
 * Also the refusals (level, stats, no quest, a second pick), a lost trial and a free retry,
 * the lamps, the bell, the gulls, and Hollowbough's three phases with the green ending.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
const clients: GameClient[] = [];
let api: {
  chars: CharactersApi;
  world: WorldApi;
  combat: CombatApi;
  skills: SkillsApi;
  quests: QuestsApi;
  dungeons: DungeonsApi;
  events: EventsApi;
  mobs: MobsApi;
  classes: ClassesApi;
};

const probe = defineModule({
  manifest: {
    id: 'trials-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      characters: '^0.1.0',
      'core-world': '^0.1.0',
      combat: '^0.1.0',
      skills: '^0.1.0',
      quests: '^0.1.0',
      dungeons: '^0.1.0',
      events: '^0.1.0',
      mobs: '^0.1.0',
      classes: '^0.1.0',
    },
  },
  start(c) {
    api = {
      chars: c.modules.api<CharactersApi>('characters')!,
      world: c.modules.api<WorldApi>('core-world')!,
      combat: c.modules.api<CombatApi>('combat')!,
      skills: c.modules.api<SkillsApi>('skills')!,
      quests: c.modules.api<QuestsApi>('quests')!,
      dungeons: c.modules.api<DungeonsApi>('dungeons')!,
      events: c.modules.api<EventsApi>('events')!,
      mobs: c.modules.api<MobsApi>('mobs')!,
      classes: c.modules.api<ClassesApi>('classes')!,
    };
  },
});

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
}, 180_000);

afterAll(async () => {
  for (const c of clients) c.close();
  await ts?.server.stop();
});

interface Bot {
  id: number;
  entity: EntityId;
}

let names = 0;

/** Polls until the check holds (it may be async); fails with what was waited for. */
async function until(
  check: () => boolean | Promise<boolean>,
  timeoutMs: number,
  what: string,
  stepMs = 25,
): Promise<void> {
  const start = performance.now();
  while (!(await check())) {
    if (performance.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, stepMs));
  }
}

/** A character in the world through a real client, at level 10 with the stats of its pick. */
async function newBot(
  opts: { level?: number; stats?: Record<string, number>; side?: 1 | 2 } = {},
): Promise<Bot> {
  const n = ++names;
  const cookie = await signUp(ts, `trial${n}@example.com`);
  const made = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      name: `Trial${n}`,
      appearance: {
        body: 'male',
        head: 'human',
        skin: 'skin-light',
        hair: 'hair-plain',
        hair_colour: 'hair-chestnut',
        shirt: 'shirt-blue',
        legs: 'pants',
        feet: 'shoes',
      },
    }),
  });
  const { character } = (await made.json()) as { character: { id: number } };
  const ticket = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: '{}',
  });
  const { ticket: token } = (await ticket.json()) as { ticket: string };
  const client = new GameClient();
  clients.push(client);
  let entity: EntityId | undefined;
  client.on(enteredWorld, (m: { entity: EntityId }) => (entity = m.entity));
  client.register(enterWorld);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  client.send(enterWorld, { characterId: character.id });
  client.flush();
  await until(() => entity !== undefined, 20_000, 'the bot entered the world');
  await api.chars.progress.setLevel(character.id, opts.level ?? 10);
  // The trials are in the capitals now: the bot has chosen Aurenhold, whose halls hold them.
  await ts.server.executeCommand('faction.choose', {
    faction: opts.side ?? 1,
    character: character.id,
  });
  const state = await api.chars.stats.state(character.id);
  for (const [stat, value] of Object.entries(opts.stats ?? {})) state.block.setBase(stat, value);
  return { id: character.id, entity: entity! };
}

const space = (b: Bot) => api.world.spaceOf(b.entity)!.id;
const mapOf = (b: Bot) => api.world.instance(space(b))!.mapId;
const job = async (b: Bot) => (await api.chars.stats.state(b.id)).jobId;
const goldOf = (b: Bot) => api.chars.gold.balance(b.id);

/** Stands the bot at a portal and uses it; answers the result. */
async function useDoor(b: Bot, map: number, portal: number, at: { x: number; y: number }) {
  api.world.moveTo(b.entity, api.world.field(map).id, at);
  return api.world.usePortalRouted(b.entity, portal);
}

/** The bot's stats for a pick: each minimum met. */
const stats = (key: keyof typeof BASE_JOBS) => {
  const p = PICKS.find((x) => x.key === key)!;
  const j = api.classes.service.job(p.job)!;
  return j.stat_minimums;
};

/** Takes the class-pick quest and goes through the teacher's door. */
async function enter(b: Bot, key: keyof typeof BASE_JOBS) {
  const p = PICKS.find((x) => x.key === key)!;
  const door = TRIAL_DOORS[p.map]!;
  await api.quests.start(b.id, p.quest);
  const at = { x: door.at[0] * 32, y: door.at[1] * 32 };
  const result = await useDoor(b, door.map, door.portal, at);
  expect(result).toMatchObject({ ok: true, mapId: p.map });
  return { p, door, run: api.dungeons.runOf(space(b))! };
}

/** The living foes of the bot's copy. */
const foes = (b: Bot) => api.mobs.mobsIn(space(b));
const killAll = (b: Bot) => {
  for (const f of foes(b)) api.combat.damage(f, 1_000_000, { source: b.entity });
};

/** Waits for the next wave, kills it, until the job is set. */
async function playWaves(b: Bot, to: number) {
  await until(
    async () => {
      killAll(b);
      return (await job(b)) === to;
    },
    40_000,
    'the trial was won',
    50,
  );
}

/** Reads every message box the bot's events are waiting on. */
const readAll = (b: Bot) => {
  for (const r of api.events.runs(b.id)) api.events.answer(b.id, r.id, 0);
};

const counter = (b: Bot, key: string) => api.dungeons.counter(api.dungeons.runOf(space(b))!, key);

/** After a win: the job, the quest, the reward, the kit gone and the job's skills open. */
async function afterWin(b: Bot, key: keyof typeof BASE_JOBS, door: (typeof TRIAL_DOORS)[number]) {
  const p = PICKS.find((x) => x.key === key)!;
  expect(await job(b)).toBe(p.job);
  await until(() => api.quests.state(b.id, p.quest)?.status === 'complete', 10_000, 'quest done');
  expect(await goldOf(b)).toBeGreaterThanOrEqual(1000);
  // The way out: the kit is taken back, and the job's own skills are there to learn.
  expect(api.skills.lentTo(b.id)).toHaveLength(2);
  const out = heartLinks().find((l) => l.id === door.portal + 10)!;
  api.world.moveTo(b.entity, space(b), { x: out.x, y: out.y });
  await api.world.usePortalRouted(b.entity, door.portal + 10);
  await until(() => api.skills.lentTo(b.id).length === 0, 10_000, 'the kit went back');
  expect(mapOf(b)).toBe(door.map);
  const window = await api.skills.window(b.id);
  // The new job has its tab; its skills are not learned yet, and the window hides those by
  // default (B5.4e, owner: "Skills not learned yet are hidden by default").
  expect(window.tabs.some((t) => t.job === p.job)).toBe(true);
  expect((await api.skills.points(b.id))[1] ?? 0).toBeGreaterThanOrEqual(3);
  const main = {
    whetborn: BASE_SKILLS.whetstroke,
    tollbearer: BASE_SKILLS.heftstrike,
    longhand: BASE_SKILLS.tip_strike,
    tracer: BASE_SKILLS.quick_loose,
    sparkbound: BASE_SKILLS.mote,
  }[key];
  await api.skills.learn(b.id, main);
  expect(api.skills.knownLevels(b.id)?.get(main)).toBe(1);
}

describe('the class pick', () => {
  it('is refused below level 10, with short stats, with no quest, and for a second pick', async () => {
    const low = await newBot({ level: 9, stats: stats('tollbearer') });
    await expect(api.quests.start(low.id, CL.tollbearer)).rejects.toMatchObject({ code: 'locked' });
    // Level 10 but short on Might: locked as well, and the door refuses with no quest.
    const weak = await newBot({ stats: { might: 5, vigor: 5 } });
    await expect(api.quests.start(weak.id, CL.tollbearer)).rejects.toMatchObject({
      code: 'locked',
    });
    const door = TRIAL_DOORS[MAPS.trialTollbearer]!;
    const refused = await useDoor(weak, door.map, door.portal, {
      x: door.at[0] * 32,
      y: door.at[1] * 32,
    });
    expect(refused).toMatchObject({ ok: false });
    expect(mapOf(weak)).toBe(door.map);
    expect(api.skills.lentTo(weak.id)).toEqual([]);
  });
});

describe('the Pier Gate (Tollbearer)', () => {
  it(
    'is played through three waves with the lent kit and ends with the job set',
    { timeout: 120_000 },
    async () => {
      const bot = await newBot({ stats: stats('tollbearer') });
      const { door } = await enter(bot, 'tollbearer');
      // The kit: two skills, lent at once, never stored, castable.
      const kit = TRIAL_KITS.find((k) => k.key === 'tollbearer')!.skills.map(
        (s) => s.row.id as number,
      );
      await until(() => api.skills.lentTo(bot.id).length === 2, 10_000, 'the kit was lent');
      expect(api.skills.lentTo(bot.id)).toEqual(kit);
      for (const id of kit) expect((await api.skills.learned(bot.id)).has(id)).toBe(false);
      const cast = api.skills.casting.castFor(
        bot.id,
        kit[0]!,
        api.skills.knownLevels(bot.id)!.get(kit[0]!) ?? 0,
        {},
      );
      expect(cast.ok ? 'cast' : cast.reason).not.toBe('not_learned');
      // Wave 1 is six slimes; the next wave comes only when they are gone.
      await until(() => foes(bot).length === 6, 15_000, 'wave one');
      expect(foes(bot).map((f) => api.mobs.mobOf(f)?.mob)).toEqual(Array(6).fill(MOBS.trialSlime));
      expect(await job(bot)).toBe(0);
      killAll(bot);
      await until(() => foes(bot).length === 4, 15_000, 'wave two (caplings)');
      expect(foes(bot).every((f) => api.mobs.mobOf(f)?.mob === MOBS.trialCapling)).toBe(true);
      killAll(bot);
      await until(() => foes(bot).length === 5, 15_000, 'wave three (the brute and four slimes)');
      expect(foes(bot).some((f) => api.mobs.mobOf(f)?.mob === MOBS.pierBrute)).toBe(true);
      await playWaves(bot, BASE_JOBS.tollbearer);
      await until(() => api.dungeons.runOf(space(bot))!.state === 'cleared', 10_000, 'the clear');
      await afterWin(bot, 'tollbearer', door);
      // The pick is for good: no second pick, and the teacher's offer is closed.
      await expect(api.quests.start(bot.id, CL.whetborn)).rejects.toMatchObject({ code: 'locked' });
      expect(await job(bot)).toBe(BASE_JOBS.tollbearer);
    },
  );
});

describe('the Shrine Yard (Longhand)', () => {
  it(
    'is lost when five marks of the flame are gone, costs nothing to retry, and is won the second time',
    { timeout: 120_000 },
    async () => {
      const bot = await newBot({ stats: stats('longhand') });
      const { p, door } = await enter(bot, 'longhand');
      await until(() => foes(bot).length === 5, 15_000, 'the first wave');
      // Slimes that stand in the flame's ring wear it down: five marks and the run fails.
      const crowd = () => {
        for (const f of foes(bot)) api.world.moveTo(f, space(bot), { x: 14.5 * 32, y: 17.5 * 32 });
      };
      await until(() => (crowd(), counter(bot, 'marks') >= 1), 10_000, 'a mark was lost', 100);
      await until(() => mapOf(bot) === door.map, 30_000, 'sent out');
      expect(await job(bot)).toBe(0);
      expect(api.quests.state(bot.id, p.quest)?.status).toBe('active');
      expect(api.skills.lentTo(bot.id)).toEqual([]);
      // Retry: a free second try in a fresh copy, and a win.
      const again = await useDoor(bot, door.map, door.portal, {
        x: door.at[0] * 32,
        y: door.at[1] * 32,
      });
      expect(again).toMatchObject({ ok: true });
      await playWaves(bot, BASE_JOBS.longhand);
      await afterWin(bot, 'longhand', door);
    },
  );
});

describe('the Star Lamp Loft (Sparkbound)', () => {
  it(
    'puts a lamp out when a bat comes near, relights it only with no bat near, and wins with all five lit',
    { timeout: 120_000 },
    async () => {
      const bot = await newBot({ stats: stats('sparkbound') });
      const { door } = await enter(bot, 'sparkbound');
      await until(() => foes(bot).length === 4, 15_000, 'the bats');
      const loftSpace = space(bot);
      expect(counter(bot, 'lamp1')).toBe(1);
      // A bat at lamp 1 snuffs it; the action key does nothing while the bat is near.
      const bat = foes(bot)[0]!;
      await until(
        () => {
          api.world.moveTo(bat, loftSpace, { x: 4 * 32, y: 5 * 32 });
          return counter(bot, 'lamp1') === 0;
        },
        10_000,
        'lamp one went out',
        100,
      );
      const lamp = api.events.entityOf(loftSpace, 7312)!;
      api.world.moveTo(bot.entity, loftSpace, { x: 4 * 32, y: 7 * 32 });
      await until(() => api.events.act(bot.id, lamp).ok, 10_000, 'the action on the lamp');
      await new Promise((r) => setTimeout(r, 500));
      expect(counter(bot, 'lamp1')).toBe(0);
      // With the bat gone, the lamp lights.
      api.combat.damage(bat, 1_000_000, { source: bot.entity });
      await until(
        () => {
          api.events.act(bot.id, lamp);
          return counter(bot, 'lamp1') === 1;
        },
        10_000,
        'lamp one was lit again',
        200,
      );
      await playWaves(bot, BASE_JOBS.sparkbound);
      await afterWin(bot, 'sparkbound', door);
    },
  );
});

describe('the Rat Cellar (Whetborn)', () => {
  it(
    'hides the bell in one crate; the hatch lets you out only with it',
    { timeout: 120_000 },
    async () => {
      const bot = await newBot({ stats: stats('whetborn') });
      const { door } = await enter(bot, 'whetborn');
      await until(() => counter(bot, 'bell') >= 1, 15_000, 'the bell was hidden');
      const cellar = space(bot);
      expect(foes(bot)).toHaveLength(9);
      const bell = counter(bot, 'bell');
      expect(bell).toBeLessThanOrEqual(6);
      // The hatch refuses without the bell.
      const hatch = api.events.entityOf(cellar, 7303)!;
      api.world.moveTo(bot.entity, cellar, { x: 14.5 * 32, y: 19.2 * 32 });
      api.events.act(bot.id, hatch);
      await new Promise((r) => setTimeout(r, 800));
      expect(await job(bot)).toBe(0);
      // A wrong crate has only dust; the right one has the bell.
      const wrong = bell === 1 ? 2 : 1;
      const crate = (n: number) => {
        const [x, y] = CRATES[n - 1]!;
        api.world.moveTo(bot.entity, cellar, { x: x * 32, y: (y + 1.6) * 32 });
        return api.events.entityOf(cellar, 7303 + n)!;
      };
      // The hatch's word waits for an answer; the bot reads it.
      readAll(bot);
      await until(
        () => {
          readAll(bot);
          api.events.act(bot.id, crate(wrong));
          return counter(bot, `crate${wrong}`) === 1;
        },
        10_000,
        'the wrong crate was opened',
        300,
      );
      expect(counter(bot, 'has_bell')).toBe(0);
      await until(
        () => {
          readAll(bot);
          api.events.act(bot.id, crate(bell));
          return counter(bot, 'has_bell') === 1;
        },
        10_000,
        'the bell was found',
        300,
      );
      // Back at the hatch: stepping onto it with the bell is the win.
      killAll(bot);
      let step = 0;
      await until(
        async () => {
          readAll(bot);
          const x = ++step % 2 === 0 ? 14.5 : 9;
          api.world.moveTo(bot.entity, cellar, { x: x * 32, y: 19.2 * 32 });
          return (await job(bot)) === BASE_JOBS.whetborn;
        },
        15_000,
        'the hatch won the trial',
        150,
      );
      await afterWin(bot, 'whetborn', door);
    },
  );
});

describe('the Fish Rack Dunes (Tracer)', () => {
  it(
    'spoils a rack on the third landing and is won with the gulls gone and racks fresh',
    { timeout: 120_000 },
    async () => {
      const bot = await newBot({ stats: stats('tracer') });
      const { door } = await enter(bot, 'tracer');
      await until(() => foes(bot).length === 5, 15_000, 'the first gulls');
      const dunes = space(bot);
      const gull = foes(bot)[0]!;
      api.world.moveTo(gull, dunes, { x: 5 * 32, y: 6 * 32 });
      await until(
        () => {
          api.world.moveTo(gull, dunes, { x: 5 * 32, y: 6 * 32 });
          return counter(bot, 'land1') >= 3;
        },
        15_000,
        'three landings',
        100,
      );
      expect(counter(bot, 'spoiled')).toBe(1);
      api.combat.damage(gull, 1_000_000, { source: bot.entity });
      await playWaves(bot, BASE_JOBS.tracer);
      expect(counter(bot, 'spoiled')).toBeLessThan(3);
      await afterWin(bot, 'tracer', door);
    },
  );
});

describe('the Orchard Heart', () => {
  it(
    'is Hollowbough in three phases, then the green ending and the chest',
    { timeout: 120_000 },
    async () => {
      const bot = await newBot({ level: 10 });
      const hollow = api.world.field(MAPS.orchard).id;
      api.world.moveTo(bot.entity, hollow, { x: 74.5 * 32, y: 15 * 32 });
      const result = await api.world.usePortalRouted(bot.entity, 2100);
      expect(result).toMatchObject({ ok: true, mapId: MAPS.orchardHeart });
      const heart = space(bot);
      const run = api.dungeons.runOf(heart)!;
      await until(
        () => foes(bot).some((f) => api.mobs.mobOf(f)?.mob === MOBS.hollowbough),
        15_000,
        'Hollowbough stands in the clearing',
      );
      const boss = foes(bot).find((f) => api.mobs.mobOf(f)?.mob === MOBS.hollowbough)!;
      expect(api.combat.health(boss)!.max).toBe(HOLLOWBOUGH_HP);
      const slimes = () =>
        foes(bot).filter((f) => api.mobs.mobOf(f)?.mob === MOBS.trialAshSlime).length;
      const hp = (percent: number) => Math.round((HOLLOWBOUGH_HP * percent) / 100);
      // Phase 2 at 60 percent: four ash slimes; four more at 40.
      expect(slimes()).toBe(0);
      api.combat.damage(boss, api.combat.health(boss)!.hp - hp(55), { source: bot.entity });
      await until(() => slimes() === 4, 10_000, 'four ash slimes');
      api.combat.damage(boss, api.combat.health(boss)!.hp - hp(35), { source: bot.entity });
      await until(() => slimes() === 8, 10_000, 'four more');
      // Phase 3 at 25 percent: withered.
      api.combat.damage(boss, api.combat.health(boss)!.hp - hp(20), { source: bot.entity });
      await until(
        () => api.dungeons.counter(run, 'seen') === 1,
        10_000,
        'the ending waits for his fall',
      );
      expect(api.dungeons.counter(run, 'ended')).toBe(0);
      const before = await goldOf(bot);
      api.combat.damage(boss, 1_000_000, { source: bot.entity });
      await until(() => run.state === 'cleared', 10_000, 'the clear');
      await until(() => api.dungeons.counter(run, 'ended') === 1, 15_000, 'the green ending');
      expect(run.fog?.color).toBe('#dff2d8');
      expect(await goldOf(bot)).toBeGreaterThanOrEqual(before + 200);
    },
  );
});

describe("Solmara's trials", () => {
  it(
    'opens its own copy of the trial from its door in Port Saffron, with the kit lent',
    { timeout: 120_000 },
    async () => {
      const b = await newBot({ stats: stats('tollbearer'), side: 2 });
      const door = trialDoors().find(
        (d) => d.side === 's' && d.trial === MAPS.trialTollbearer + 50,
      )!;
      await api.quests.start(b.id, CL.tollbearer);
      const result = await useDoor(b, door.map, door.portal, {
        x: door.at[0] * 32,
        y: door.at[1] * 32,
      });
      expect(result).toMatchObject({ ok: true, mapId: door.trial });
      expect(api.dungeons.runOf(space(b))).toBeDefined();
      await until(() => api.skills.lentTo(b.id).length === 2, 10_000, 'the kit was lent');
    },
  );
});
