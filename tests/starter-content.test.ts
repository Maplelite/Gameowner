import { describe, expect, it } from 'vitest';
import { STARTER_MAP } from '../packages/shared/src/map/starter-level.js';
import { SAMPLE_ITEMS } from '../modules/items/src/sample.js';
import { SAMPLE_TABLES } from '../modules/loot/src/sample.js';
import { SAMPLE_MOBS, SAMPLE_SPAWNERS } from '../modules/mobs/src/sample.js';
import {
  SAMPLE_NPCS,
  SAMPLE_PLACEMENTS,
  SAMPLE_STRINGS as NPC_TEXT,
} from '../modules/npcs/src/sample.js';
import { SAMPLE_QUEST_STRINGS, SAMPLE_QUESTS } from '../modules/quests/src/sample.js';
import { SAMPLE_ENTRIES, SAMPLE_SHOPS } from '../modules/shops/src/sample.js';

/**
 * The starter content a new game is seeded with (pnpm db:seed): the rows each sample file
 * holds, checked against each other as the publish checks would check them, so a seeded game
 * has a shop that sells real items, monsters that drop real items and a quest that can be
 * taken and handed in. The rows themselves are saved and published by the modules' seeds;
 * this catches the wiring between them before a game is made.
 */

const itemIds = new Set<number>(SAMPLE_ITEMS.map((i) => i.id));
const tables = new Set<string>(SAMPLE_TABLES.map((t) => t.key));
const mobIds = new Set<number>(SAMPLE_MOBS.map((m) => m.id));
const npcIds = new Set<number>(SAMPLE_NPCS.map((n) => n.id));
const shopIds = new Set<number>(SAMPLE_SHOPS.map((s) => s.id));
const mapWidth = STARTER_MAP.width * STARTER_MAP.tileSize;

type Role = { role: string; params: Record<string, string> };

/** The roles of a sample NPC, which the sample rows write as plain objects. */
function rolesOf(id: number): Role[] {
  const npc = SAMPLE_NPCS.find((n) => n.id === id) as { roles?: Role[] } | undefined;
  return npc?.roles ?? [];
}

describe('starter content on the sample map', () => {
  it('gives every monster a drop table of items the game has, and gold', () => {
    for (const table of SAMPLE_TABLES) {
      expect(table.gold_max, table.key).toBeGreaterThan(0);
      for (const entry of table.entries) {
        expect(itemIds.has(entry.item), `${table.key}: item ${entry.item}`).toBe(true);
      }
      for (const key of table.includes) {
        expect(tables.has(key), `${table.key} includes ${key}`).toBe(true);
      }
    }
    for (const mob of SAMPLE_MOBS) {
      expect(tables.has(mob.loot_table), `mob ${mob.id}: ${mob.loot_table}`).toBe(true);
    }
  });

  it('spreads the monsters along the whole field, not only the spawn corner', () => {
    for (const spawner of SAMPLE_SPAWNERS) {
      expect(spawner.map).toBe(STARTER_MAP.id);
      expect(mobIds.has(spawner.mob), `spawner ${spawner.id}: mob ${spawner.mob}`).toBe(true);
      expect(spawner.x + spawner.width).toBeLessThanOrEqual(mapWidth);
    }
    const east = Math.max(...SAMPLE_SPAWNERS.map((s) => s.x + s.width / 2));
    expect(east).toBeGreaterThan(mapWidth / 2);
    // Every monster the player can meet on the way has a spawner.
    expect(new Set(SAMPLE_SPAWNERS.map((s) => s.mob))).toEqual(new Set(mobIds));
  });

  it('gives a trader a stocked shop, and a warden the first quest', () => {
    // Every entry names a shop and an item that exist.
    for (const entry of SAMPLE_ENTRIES) {
      expect(shopIds.has(entry.shop), `entry ${entry.id}: shop ${entry.shop}`).toBe(true);
      expect(itemIds.has(entry.item), `entry ${entry.id}: item ${entry.item}`).toBe(true);
    }
    const trader = SAMPLE_NPCS.find((n) => rolesOf(n.id).some((r) => r.role === 'shop'))!;
    const shopId = Number(rolesOf(trader.id).find((r) => r.role === 'shop')!.params.shop);
    expect(shopIds.has(shopId)).toBe(true);
    expect(SAMPLE_ENTRIES.some((e) => e.shop === shopId)).toBe(true);

    const quest = SAMPLE_QUESTS[0]!;
    for (const npc of [quest.giver, quest.turn_in]) {
      expect(npcIds.has(npc)).toBe(true);
      expect(rolesOf(npc).map((r) => r.role)).toContain('quests');
    }
    for (const step of quest.steps) {
      for (const objective of step.objectives) {
        expect(objective.kind).toBe('kill');
        expect(mobIds.has(objective.mob), `quest ${quest.id}: mob ${objective.mob}`).toBe(true);
        expect(objective.point.map).toBe(STARTER_MAP.id);
      }
    }
    for (const stack of quest.rewards.items) {
      expect(itemIds.has(stack.item), `quest reward ${stack.item}`).toBe(true);
    }
  });

  it('names every new thing and stands it on the sample map', () => {
    for (const npc of SAMPLE_NPCS) {
      expect(NPC_TEXT[npc.name], npc.name).toBeTruthy();
      expect(NPC_TEXT[npc.greeting], npc.greeting).toBeTruthy();
      for (const line of npc.say) expect(NPC_TEXT[line], line).toBeTruthy();
    }
    for (const quest of SAMPLE_QUESTS) {
      expect(SAMPLE_QUEST_STRINGS[quest.name], quest.name).toBeTruthy();
      expect(SAMPLE_QUEST_STRINGS[quest.summary], quest.summary).toBeTruthy();
    }
    for (const placement of SAMPLE_PLACEMENTS) {
      expect(placement.map).toBe(STARTER_MAP.id);
      expect(npcIds.has(placement.npc), `placement ${placement.id}: npc ${placement.npc}`).toBe(
        true,
      );
      expect(placement.x).toBeGreaterThanOrEqual(0);
      expect(placement.x).toBeLessThan(mapWidth);
    }
    // Every NPC that talks stands somewhere.
    expect(new Set(SAMPLE_PLACEMENTS.map((p) => p.npc))).toEqual(npcIds);
  });
});
