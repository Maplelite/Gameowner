import type { ConditionRegistry, EffectRegistry, ValidationContext } from '@mmorpg/sdk';
import { maps } from '@mmorpg/module-core-world';
import { itemDefs } from '@mmorpg/module-items';
import { mobDefs } from '@mmorpg/module-mobs';
import { npcDefs } from '@mmorpg/module-npcs';
import { questDefs } from './content.js';

/** Which of the modules quests reads for its checks are on. */
export interface Present {
  items: boolean;
  mobs: boolean;
  npcs: boolean;
  events: boolean;
}

/**
 * Publish checks (design 2.12.7): every item, monster, NPC and earlier quest a quest names
 * exists, each objective has what its kind needs, conditions and reward effects are known,
 * an NPC that gives or takes a quest offers the `quests` role (or an event starts it), and
 * the chain of earlier quests has no loop. A module that is off is not asked: what names it
 * is pointed out as a warning.
 */
export function checkQuests(
  v: ValidationContext,
  conditions: ConditionRegistry,
  effects: EffectRegistry,
  present: Present,
): void {
  const quests = new Map(v.rows(questDefs).map((q) => [q.id, q]));
  const items = new Set(present.items ? v.rows(itemDefs).map((i) => i.id) : []);
  const mobs = new Set(present.mobs ? v.rows(mobDefs).map((m) => m.id) : []);
  const mapIds = new Set(v.rows(maps).map((m) => m.id));
  const npcs = new Map(present.npcs ? v.rows(npcDefs).map((n) => [n.id, n]) : []);

  for (const q of quests.values()) {
    const key = String(q.id);
    const bad = (m: string) => v.error(m, key, questDefs.id);
    const warn = (m: string) => v.warning(m, key, questDefs.id);
    const item = (id: number, where: string) => {
      if (present.items && !items.has(id)) bad(`${where}: item ${id} does not exist`);
    };
    const npc = (id: number, where: string) => {
      if (present.npcs && !npcs.has(id)) bad(`${where}: NPC ${id} does not exist`);
      // An NPC with `talk: false` (an animal) refuses every talk: nothing can be given or taken.
      else if (npcs.get(id)?.talk === false) {
        bad(`${where}: NPC ${id} does not talk (talk is off), so it cannot be spoken to`);
      }
    };

    if (!q.name) warn('it has no name');
    if (q.giver !== null) {
      npc(q.giver, 'giver');
      if (npcs.get(q.giver) && !npcs.get(q.giver)!.roles.some((r) => r.role === 'quests')) {
        warn(`giver: NPC ${q.giver} has no quests role; an event must start the quest`);
      }
    }
    if (q.turn_in !== null) {
      npc(q.turn_in, 'turn_in');
      if (npcs.get(q.turn_in) && !npcs.get(q.turn_in)!.roles.some((r) => r.role === 'quests')) {
        warn(`turn_in: NPC ${q.turn_in} has no quests role; an event must complete the quest`);
      }
    }
    if (q.giver === null && q.steps.length === 0 && q.turn_in === null) {
      warn('nothing starts it and it has no steps');
    }

    const p = q.prerequisites;
    if (p.max_level > 0 && p.max_level < p.min_level)
      bad('prerequisites: the levels are backwards');
    for (const id of p.quests) {
      if (id === q.id) bad('prerequisites: a quest cannot need itself');
      else if (!quests.has(id)) bad(`prerequisites: quest ${id} does not exist`);
    }
    if (p.item) item(p.item.item, 'prerequisites');
    if (p.when !== null) {
      for (const issue of conditions.validate(p.when)) bad(`prerequisites: ${issue.message}`);
    }
    if (p.jobs.length > 0 && !conditions.has('classes.job')) {
      warn('prerequisites: classes is off, so the job check never passes');
    }
    if (p.switch !== null && !present.events) {
      warn('prerequisites: events is off, so the switch check never passes');
    }

    for (const s of q.start_items) item(s.item, 'start_items');
    for (const i of q.quest_items) item(i, 'quest_items');
    for (const s of [...q.rewards.items, ...q.rewards.choices]) item(s.item, 'rewards');
    if (q.rewards.choices.length === 1) warn('rewards: a choice of one is no choice');
    for (const issue of effects.validateEffects(q.rewards.effects)) {
      bad(`rewards: ${issue.message}`);
    }

    q.steps.forEach((step, i) => {
      step.objectives.forEach((o, j) => {
        const where = `step ${i + 1}, objective ${j + 1}`;
        switch (o.kind) {
          case 'talk':
            if (o.npc === null) bad(`${where}: a talk objective needs an npc`);
            else npc(o.npc, where);
            break;
          case 'kill':
            if (o.mob === null) bad(`${where}: a kill objective needs a mob`);
            else if (present.mobs && !mobs.has(o.mob)) bad(`${where}: mob ${o.mob} does not exist`);
            break;
          case 'collect':
          case 'use':
            if (o.item === null) bad(`${where}: a ${o.kind} objective needs an item`);
            else item(o.item, where);
            break;
          case 'buy':
          case 'sell':
            // No item: anything bought or sold counts.
            if (o.item !== null) item(o.item, where);
            break;
          case 'region':
            if (!o.region) bad(`${where}: a region objective needs a region id`);
            break;
          case 'escort':
            if (o.npc === null) bad(`${where}: an escort objective needs an npc`);
            else {
              npc(o.npc, where);
              const def = npcs.get(o.npc);
              if (def && !def.escort) {
                bad(`${where}: NPC ${o.npc} has no Escort section, so a player cannot escort it`);
              }
            }
            if (o.point === null) bad(`${where}: an escort objective needs a goal point`);
            else if (!mapIds.has(o.point.map)) {
              bad(`${where}: goal map ${o.point.map} does not exist`);
            }
            if (!present.npcs) warn(`${where}: npcs is off, so the escort never starts`);
            break;
          case 'event':
            if (!o.key) warn(`${where}: an event objective has no key; any quests.advance counts`);
            break;
        }
      });
    });
    if (q.party_share && !q.steps.some((s) => s.objectives.some((o) => o.kind === 'kill'))) {
      warn('party_share only matters for kill objectives');
    }
  }

  // A chain of "earlier quests" must lead somewhere: no quest waits on itself, however far.
  const visiting = new Set<number>();
  const clear = new Set<number>();
  const walk = (id: number, path: number[]): number[] | undefined => {
    if (clear.has(id)) return undefined;
    if (visiting.has(id)) return [...path, id];
    visiting.add(id);
    for (const next of quests.get(id)?.prerequisites.quests ?? []) {
      if (!quests.has(next) || next === id) continue;
      const loop = walk(next, [...path, id]);
      if (loop) return loop;
    }
    visiting.delete(id);
    clear.add(id);
    return undefined;
  };
  for (const id of quests.keys()) {
    const loop = walk(id, []);
    if (loop) {
      v.error(`prerequisites loop: ${loop.join(' -> ')}`, String(id), questDefs.id);
      break;
    }
  }
}
