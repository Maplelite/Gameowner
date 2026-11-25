import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { actMessage, answerMessage, dialogMessage, type EventDialog } from '@mmorpg/module-events';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type EntityId } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { DungeonsApi } from '@mmorpg/module-dungeons';
import type { EventsApi } from '@mmorpg/module-events';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { LootApi } from '@mmorpg/module-loot';
import type { MobsApi } from '@mmorpg/module-mobs';
import { placements, type NpcsApi } from '@mmorpg/module-npcs';
import type { QuestsApi } from '@mmorpg/module-quests';
import { shopEntries, type ShopsApi } from '@mmorpg/module-shops';
import { itemDefs } from '@mmorpg/module-items';
import { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import {
  BASE_MINIMUMS,
  CAPITAL_NPC_BASE,
  FACTIONS,
  MAPS,
  SOLMARA_TRIAL,
  OPENING_STRINGS,
  PICKS,
  trialDoors,
  heartLinks,
} from '@mmorpg/module-opening';
import { MOB_SPECS, type MobSpec } from '../../modules/opening/src/fields/monsters.js';
import { LINE, FQ } from '../../modules/opening/src/line/ids.js';
import { MS } from '../../modules/opening/src/story/ids.js';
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
 * The island played from level 1 to 10 by a bot at an EXP rate of 1 (G20): the wake-up, the
 * fourteen island quests with their talks, kills, drops, a purchase and a used item, the
 * fields by level, the Orchard Heart, a level-10 trial and the job change. The bot goes
 * through the server's own calls (talk, portals, damage, loot, shops, the quest turn-in) as a
 * player's client would, and fails with where it was when it cannot go on. At the end it
 * checks the pace against opening.md C11 (about 210 kills for levels 1 to 10).
 */

/** The two mail calls the bot uses (the mail module is not a root dependency). */
interface MailApi {
  unread(characterId: number): Promise<number>;
  claimAll(characterId: number, request: string): Promise<unknown>;
}

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let client: GameClient | undefined;
let api: {
  chars: CharactersApi;
  world: WorldApi;
  combat: CombatApi;
  quests: QuestsApi;
  dungeons: DungeonsApi;
  events: EventsApi;
  mobs: MobsApi;
  npcs: NpcsApi;
  loot: LootApi;
  inventory: InventoryApi;
  shops: ShopsApi;
  mail: MailApi;
  factions: { sideOf(characterId: number): number | null };
};

const probe = defineModule({
  manifest: {
    id: 'run-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      characters: '^0.1.0',
      'core-world': '^0.1.0',
      combat: '^0.1.0',
      quests: '^0.1.0',
      dungeons: '^0.1.0',
      events: '^0.1.0',
      mobs: '^0.1.0',
      npcs: '^0.1.0',
      loot: '^0.1.0',
      inventory: '^0.1.0',
      shops: '^0.1.0',
      mail: '^0.1.0',
      factions: '^0.1.0',
    },
  },
  start(c) {
    api = {
      chars: c.modules.api<CharactersApi>('characters')!,
      world: c.modules.api<WorldApi>('core-world')!,
      combat: c.modules.api<CombatApi>('combat')!,
      quests: c.modules.api<QuestsApi>('quests')!,
      dungeons: c.modules.api<DungeonsApi>('dungeons')!,
      events: c.modules.api<EventsApi>('events')!,
      mobs: c.modules.api<MobsApi>('mobs')!,
      npcs: c.modules.api<NpcsApi>('npcs')!,
      loot: c.modules.api<LootApi>('loot')!,
      inventory: c.modules.api<InventoryApi>('inventory')!,
      shops: c.modules.api<ShopsApi>('shops')!,
      mail: c.modules.api<MailApi>('mail')!,
      factions: c.modules.api<{ sideOf(characterId: number): number | null }>('factions')!,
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
  // The balance is measured without hot time's boosts (owner, 18 November: four a day).
  await ts.server.settings.set('hot-time', { enabled: false });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
}, 180_000);

afterAll(async () => {
  client?.close();
  await ts?.server.stop();
});

async function until(
  check: () => boolean | Promise<boolean>,
  timeoutMs: number,
  what: string,
  stepMs = 20,
): Promise<void> {
  const start = performance.now();
  while (!(await check())) {
    if (performance.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, stepMs));
  }
}

const LOOK = {
  body: 'male',
  head: 'human',
  skin: 'skin-light',
  hair: 'hair-plain',
  hair_colour: 'hair-chestnut',
  shirt: 'shirt-blue',
  legs: 'pants',
  feet: 'shoes',
};

/** Where each NPC stands, from the published placements. */
function homes(): Map<number, number> {
  const out = new Map<number, number>();
  // An NPC placed on the island and elsewhere too (the envoys also stand on their ferries) is
  // found on the island, where the story meets them.
  for (const p of ts.server.content.snapshot().all(placements).values())
    if (!out.has(p.npc) || p.map === MAPS.tidewick) out.set(p.npc, p.map);
  return out;
}

class Bot {
  entity: EntityId = -1;
  kills = 0;
  gold = 0;
  where = 'the start';
  private constructor(readonly id: number) {}

  /** A new character enters the world through a client, at Tidewick's spawn. */
  static async make(): Promise<Bot> {
    const cookie = await signUp(ts, 'runner@example.com');
    const made = await fetch(ts.server.url('/api/characters'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'Runner', appearance: LOOK }),
    });
    const { character } = (await made.json()) as { character: { id: number } };
    const ticket = await fetch(ts.server.url('/api/accounts/ticket'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: '{}',
    });
    const { ticket: token } = (await ticket.json()) as { ticket: string };
    client = new GameClient();
    let entity: EntityId | undefined;
    client.on(enteredWorld, (m: { entity: EntityId }) => (entity = m.entity));
    client.register(enterWorld);
    await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
    client.send(enterWorld, { characterId: character.id });
    client.flush();
    await until(() => entity !== undefined, 20_000, 'the bot to enter the world');
    const bot = new Bot(character.id);
    bot.entity = entity!;
    return bot;
  }

  get space(): string {
    return api.world.spaceOf(this.entity)!.id;
  }
  get map(): number {
    return api.world.instance(this.space)!.mapId;
  }
  at() {
    return api.world.position(this.entity)!;
  }
  progress() {
    return api.chars.progress.progress(this.id);
  }
  async level(): Promise<number> {
    return (await this.progress()).level;
  }
  stuck(what: string): never {
    throw new Error(`the bot is stuck: ${what} (${this.where}, map ${this.map})`);
  }

  /** The portals to take from here to a map, found in the published portals. */
  route(to: number): number[] {
    const via = new Map<number, { portal: number; from: number }>();
    const seen = new Set<number>([this.map]);
    for (const queue = [this.map]; queue.length;) {
      const here = queue.shift()!;
      for (const p of api.world.portalsIn(api.world.field(here).id)) {
        if (seen.has(p.target_map)) continue;
        seen.add(p.target_map);
        via.set(p.target_map, { portal: p.id, from: here });
        queue.push(p.target_map);
      }
    }
    const path: number[] = [];
    for (let at = to; at !== this.map;) {
      const step = via.get(at);
      if (!step) this.stuck(`no way to map ${to}`);
      path.unshift(step.portal);
      at = step.from;
    }
    return path;
  }

  /** Goes to a map: stands at each portal and uses it. */
  async goTo(to: number): Promise<void> {
    for (const id of this.route(to)) {
      const portal = api.world.portalsIn(this.space).find((p) => p.id === id)!;
      api.world.moveTo(this.entity, this.space, { x: portal.x, y: portal.y });
      const result = await api.world.usePortalRouted(this.entity, id);
      if (!result.ok) this.stuck(`portal ${id} refused: ${JSON.stringify(result)}`);
      await until(() => this.map === portal.target_map, 8000, `map ${portal.target_map}`);
    }
  }

  /** Walks up to an NPC (going to its map first) and speaks to it. */
  async talk(npc: number, at?: number, placement?: number): Promise<void> {
    this.where = `talking to npc ${npc}`;
    const map = at ?? homes().get(npc);
    if (map === undefined) this.stuck(`npc ${npc} stands nowhere`);
    if (this.map !== map) await this.goTo(map);
    const here = (e: EntityId) => {
      const ref = api.npcs.npcOf(e);
      return (
        ref?.def.id === npc && (placement === undefined || Number(ref.placement.id) === placement)
      );
    };
    await until(
      () => api.npcs.npcsIn(this.space).some(here),
      8000,
      `npc ${npc} to stand on its map`,
    );
    const entity = api.npcs.npcsIn(this.space).find(here)!;
    const to = api.world.position(entity)!;
    // In front of the NPC; on a pier or by a wall, the first open side.
    let result = { ok: false } as ReturnType<typeof api.npcs.talk>;
    for (const [dx, dy] of [
      [0, 40],
      [0, -40],
      [40, 0],
      [-40, 0],
    ]) {
      api.world.moveTo(this.entity, this.space, { x: to.x + dx!, y: to.y + dy! });
      result = api.npcs.talk(this.id, entity);
      if (result.ok) break;
    }
    if (!result.ok) this.stuck(`npc ${npc} would not talk: ${JSON.stringify(result)}`);
    // A script that waits for a message box is read to its end.
    for (let i = 0; i < 40 && api.events.runs(this.id).length > 0; i++) {
      for (const r of api.events.runs(this.id)) {
        if (process.env.DBG_RUN && npc > 300)
          console.log('RUN', npc, JSON.stringify(r).slice(0, 300));
        api.events.answer(this.id, r.id, 0);
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    await api.quests.idle(this.id);
  }

  /** Living monsters of a kind on the bot's map, nearest first. */
  monsters(spec: MobSpec): EntityId[] {
    const me = this.at();
    const d = (e: EntityId) =>
      Math.hypot(me.x - api.world.position(e)!.x, me.y - api.world.position(e)!.y);
    return api.mobs
      .mobsIn(this.space)
      .filter((e) => api.mobs.mobOf(e)?.mob === spec.id)
      .filter((e) => api.combat.health(e) && !api.combat.health(e)!.dead && api.world.position(e))
      .sort((a, b) => d(a) - d(b));
  }

  /** Kills one monster of a kind and picks up what it dropped. */
  async kill(spec: MobSpec): Promise<void> {
    this.where = `hunting ${spec.name}`;
    if (this.map !== spec.map) await this.goTo(spec.map);
    await until(() => this.monsters(spec).length > 0, 15_000, `a ${spec.name} to appear`);
    const mob = this.monsters(spec)[0]!;
    const at = api.world.position(mob)!;
    api.world.moveTo(this.entity, this.space, { x: at.x - 20, y: at.y });
    const before = await this.progress();
    api.combat.damage(mob, 1_000_000, { source: this.entity });
    await until(
      async () => {
        const now = await this.progress();
        return now.exp > before.exp || now.level > before.level;
      },
      8000,
      `EXP for a ${spec.name}`,
    );
    this.kills++;
    await api.loot.idle();
    for (const g of api.loot.groundIn(this.space)) {
      if (!g.owners.includes(this.id)) continue;
      api.world.moveTo(this.entity, this.space, { x: g.x, y: g.y });
      try {
        await api.loot.pickup(this.id, g.id);
        if (!g.stack) this.gold += g.gold;
      } catch {
        /* someone else's or gone */
      }
    }
  }

  /** The monster a character of this level hunts: the strongest that is not above it. */
  target(level: number): MobSpec {
    // Not the orchard (the story's own), nor a secret map: no road leads into those.
    const off = new Set<number>([MAPS.orchard, MAPS.cove, MAPS.grotto, MAPS.hollow]);
    return MOB_SPECS.filter((m) => !m.mini && m.level <= level && !off.has(m.map)).sort(
      (a, b) => b.level - a.level,
    )[0]!;
  }

  /** Hunts the field for the bot's level until it has reached a level. */
  async grindTo(level: number): Promise<void> {
    for (let guard = 0; guard < 600; guard++) {
      const now = await this.level();
      if (now >= level) return;
      await this.kill(this.target(now));
    }
    this.stuck(`level ${level} was not reached`);
  }

  count(item: number) {
    return api.inventory.count(this.id, item);
  }
}

/** The kill and collect progress of the quest's current step is read from the quest state. */
const questState = (bot: Bot, n: number) => api.quests.state(bot.id, MS(n));

async function turnIn(bot: Bot, quest: number, npc: number): Promise<void> {
  await bot.talk(npc);
  await api.quests.complete(bot.id, quest, { npcDef: npc }).catch((err: unknown) => {
    const st = JSON.stringify(api.quests.state(bot.id, quest));
    bot.stuck(`quest ${quest} cannot be handed in (${String(err)}): ${st}`);
  });
  await api.quests.idle(bot.id);
  if (api.quests.state(bot.id, quest)?.status !== 'complete')
    bot.stuck(`quest ${quest} did not complete`);
}

/** Starts a quest the way a player does: speaks to the giver and takes it. */
async function take(bot: Bot, n: number, giver: number): Promise<void> {
  const q = api.quests.quest(MS(n))!;
  if (q.prerequisites.min_level) await bot.grindTo(q.prerequisites.min_level);
  await bot.talk(giver);
  if (!questState(bot, n)) await api.quests.start(bot.id, MS(n));
  await api.quests.idle(bot.id);
  if (questState(bot, n)?.status !== 'active') bot.stuck(`MS-${n} did not start`);
}

const spec = (mob: number) => MOB_SPECS.find((m) => m.id === mob)!;

/** Kills a kind until the quest's step counts it. */
async function killFor(bot: Bot, n: number, mob: number, count: number): Promise<void> {
  const target = spec(mob);
  for (
    let i = 0;
    i < count * 3 && api.quests.viewState(bot.id, api.quests.quest(MS(n))!) === 'active';
    i++
  ) {
    await bot.kill(target);
    if ((await killsLeft(bot, n, mob)) <= 0) return;
  }
}

async function killsLeft(bot: Bot, n: number, mob: number): Promise<number> {
  const q = api.quests.quest(MS(n))!;
  const st = questState(bot, n)!;
  const step = q.steps[st.step]!;
  if (!step) return 0;
  const j = step.objectives.findIndex((x) => x.kind === 'kill' && x.mob === mob);
  if (j < 0) return 0;
  const o = step.objectives[j]!;
  return o.count - api.quests.current(bot.id, o, st.progress[st.step]?.[j]);
}

describe('the island, level 1 to 10, at an EXP rate of 1', () => {
  it(
    'is played by a bot through Block 0, the ferry at level 7, the class pick in Candlemere and Kichi there',
    { timeout: 900_000 },
    async () => {
      expect(ts.logs.filter((l) => l.msg === 'the seeded content has warnings')).toEqual([]);
      // The EXP rate is the default, 1: nothing is set for the run.
      const bot = await Bot.make();
      // New characters wake on the shore beside Tidewick (owner, 20 November).
      expect(bot.map).toBe(MAPS.shore);
      expect(await bot.level()).toBe(1);
      // Spend the AP by itself: the heavy base's two stats, three to one.
      const mins = Object.keys(BASE_MINIMUMS.heavy);
      await api.chars.stats.setAutoAssign(bot.id, { [mins[0]!]: 3, [mins[1]!]: 1 }, 5);

      // Block 0, "Second Chance": the waking scene starts the first quest; then each quest is
      // taken from its giver, its objectives done as its row says, and handed in.
      await until(
        () => {
          for (const r of api.events.runs(bot.id)) api.events.answer(bot.id, r.id, 0);
          return questState(bot, 1)?.status === 'active';
        },
        15_000,
        'the wake-up to start Washed Ashore',
      );
      for (let d = 1; d <= 15; d++) {
        const id = d <= 13 ? MS(d) : MS(d + 1);
        const n = id - MS(0);
        const q = api.quests.quest(id)!;
        if (d > 1) await take(bot, n, q.giver!);
        for (const o of q.steps[0]!.objectives) {
          if (o.kind === 'talk') await bot.talk(o.npc!);
          if (o.kind === 'kill') await killFor(bot, n, o.mob!, o.count);
          if (o.kind === 'use') await api.inventory.use(bot.id, { item: o.item! });
          if (o.kind === 'sell' || o.kind === 'buy') await trade(bot, o.kind, o.count);
          await api.quests.idle(bot.id);
        }
        await turnIn(bot, id, q.turn_in!);
      }
      expect(await bot.level()).toBeGreaterThanOrEqual(7);

      // Level 10 on the island's fields before sailing: the trials want it.
      await bot.grindTo(10);

      // G7: the faction choice at the gangway, then the ferry to Candlemere.
      await bot.goTo(MAPS.tidewick);
      const shown: EventDialog[] = [];
      client!.on(dialogMessage, (m) => void shown.push(m));
      client!.register(answerMessage, actMessage);
      const gangway = api.events.entityOf(bot.space, LINE.events.gangway);
      if (gangway === undefined) bot.stuck('the gangway is missing');
      // On the pier, a step short of the gangway, wherever the town puts it.
      const plank = api.world.position(gangway!)!;
      api.world.moveTo(bot.entity, bot.space, { x: plank.x, y: plank.y - 0.9 * 32 });
      client!.send(actMessage, { entity: gangway });
      client!.flush();
      const picks = ['Aurenhold', 'Sail for Aurenhold', 'Keep watching'];
      let read = 0;
      let lastAct = Date.now();
      await until(
        () => {
          if (
            api.events.runs(bot.id).length === 0 &&
            Date.now() - lastAct > 1500 &&
            read >= shown.length &&
            api.factions.sideOf(bot.id) === null
          ) {
            lastAct = Date.now();
            client!.send(actMessage, { entity: gangway });
            client!.flush();
          }
          if (read < shown.length) {
            const d = shown[read++]!;
            for (const l of ts.logs
              .filter((x) => /event|command|faction|script/i.test(JSON.stringify(x)))
              .slice(-4))
              console.log('LOG', JSON.stringify(l).slice(0, 400));
            let answer = 0;
            if (d.kind === 1) {
              const texts = d.choices.map((c) => OPENING_STRINGS[c] ?? c);
              const at = texts.findIndex((t) => picks.some((p) => t.includes(p)));
              answer = at >= 0 ? at : texts.length - 1;
            }
            client!.send(answerMessage, { run: d.run, answer });
            client!.flush();
          }
          return bot.map === MAPS.candlemere;
        },
        40_000,
        'the ferry to reach Candlemere',
        200,
      );
      expect(api.factions.sideOf(bot.id)).toBe(FACTIONS.aurenhold);
      expect(api.quests.state(bot.id, FQ(7))?.status).toBe('complete');

      // Then the class pick in Candlemere: the Shield Master in the Shield Hall offers the
      // Tollbearer's trial, and its door is beside him (owner, 19 November).
      const pick = PICKS.find((p) => p.key === 'tollbearer')!;
      const door = TRIAL_DOORS[pick.map]!;
      await bot.talk(
        CAPITAL_NPC_BASE.aurenhold + SOLMARA_TRIAL.trainer + PICKS.indexOf(pick),
        door.map,
      );
      await until(
        () => {
          for (const r of api.events.runs(bot.id)) api.events.answer(bot.id, r.id, 0);
          return api.quests.state(bot.id, pick.quest)?.status === 'active';
        },
        10_000,
        'the trainer to offer the class pick',
      );
      api.world.moveTo(bot.entity, bot.space, { x: door.at[0] * 32, y: door.at[1] * 32 });
      const trial = await api.world.usePortalRouted(bot.entity, door.portal);
      if (!trial.ok) bot.stuck(`the trial door refused: ${JSON.stringify(trial)}`);
      await until(
        async () => {
          for (const f of api.mobs.mobsIn(bot.space))
            api.combat.damage(f, 1e6, { source: bot.entity });
          for (const r of api.events.runs(bot.id)) api.events.answer(bot.id, r.id, 0);
          return (await api.chars.stats.state(bot.id)).jobId === pick.job;
        },
        60_000,
        'the trial to be won',
        50,
      );
      await until(
        () => api.quests.state(bot.id, pick.quest)?.status === 'complete',
        10_000,
        'the pick quest',
      );
      const out = heartLinks().find((l) => l.id === door.portal + 10)!;
      api.world.moveTo(bot.entity, bot.space, { x: out.x, y: out.y });
      await api.world.usePortalRouted(bot.entity, door.portal + 10);
      await until(() => bot.map === door.map, 8000, 'out of the trial');

      // Kichi's Bell: Kichi speaks in Candlemere now that the job is picked.
      await bot.talk(CAPITAL_NPC_BASE.aurenhold + 51);
      await until(
        () => {
          for (const r of api.events.runs(bot.id)) api.events.answer(bot.id, r.id, 0);
          return api.quests.state(bot.id, MS(14))?.status === 'complete';
        },
        10_000,
        'Kichi to speak',
      );

      // The pace: Block 0's quests and the pick pay gold, drops add to it, and the kills are a
      // few hundred at most (Classic's EXP table, EXP rate 1).
      const gold = await api.chars.gold.balance(bot.id);
      expect(gold).toBeGreaterThan(1500);
      expect(bot.kills).toBeGreaterThan(30);
      expect(bot.kills).toBeLessThan(600);
    },
  );
});

/** Sells loot at Tidewick's General Store (Marta's shop, 1), or buys its cheapest thing. */
async function trade(bot: Bot, kind: 'sell' | 'buy', count: number): Promise<void> {
  const shop = 1;
  const marta = 102;
  await bot.talk(marta);
  const entity = api.npcs.npcsIn(bot.space).find((e) => api.npcs.npcOf(e)?.def.id === marta)!;
  await api.shops.open(bot.id, shop, entity);
  if (kind === 'sell') {
    // Kill for loot until there are enough things to sell, then sell them one at a time.
    for (let sold = 0, guard = 0; sold < count && guard < 200; guard++) {
      const loot = (await api.inventory.contents(bot.id)).find(
        (i) =>
          i.place === 'bag' &&
          ['misc', 'material'].includes(
            ts.server.content.snapshot().get(itemDefs, i.itemId)?.kind ?? '',
          ),
      );
      if (!loot) {
        api.shops.close(bot.id);
        await bot.kill(bot.target(await bot.level()));
        await bot.talk(marta);
        await api.shops.open(bot.id, shop, entity);
        continue;
      }
      const n = Math.min(loot.quantity, count - sold);
      await api.shops.sell(bot.id, `sell-${guard}`, loot.tab, loot.slot, n);
      sold += n;
    }
  } else {
    const cheapest = [...ts.server.content.snapshot().all(shopEntries).values()]
      .filter((e) => e.shop === shop && e.currency === 'gold')
      .sort((a, b) => a.price - b.price)[0]!;
    await api.shops.buy(bot.id, 'buy-one', cheapest.id, 1);
  }
  api.shops.close(bot.id);
  await api.quests.idle(bot.id);
}
