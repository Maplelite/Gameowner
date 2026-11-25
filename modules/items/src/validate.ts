import type { ConditionNode, ModuleContext, ValidationContext } from '@mmorpg/sdk';
import { startingKits, statDefs } from '@mmorpg/module-characters';
import { jobs as jobDefs } from '@mmorpg/module-classes';
import { BARE_HANDS, weaponTypes } from '@mmorpg/module-combat';
import { ammoTypes, collections, grades, itemDefs, itemSets, useDefs } from './content.js';

/** Every named condition in a tree, with its parameters. */
function leaves(node: ConditionNode): { condition: string; params?: unknown }[] {
  if ('all' in node) return node.all.flatMap(leaves);
  if ('any' in node) return node.any.flatMap(leaves);
  if ('not' in node) return leaves(node.not);
  return [node];
}

/**
 * Publish checks across items' content and the content it names (design 12, 2.16, 2.19,
 * 2.20.4): stats, grades, uses, weapon types (when combat is on, Review D29), ammo types and
 * what supplies them, jobs (when classes is on), conditions, effects, set pieces and
 * collection items. A field naming another module's rows is a warning when that module is
 * off: the game still runs without it (design 2.9.5). A condition with no handler fails, as
 * the registry says; an effect with no handler is a warning, since using the item then
 * keeps it and tells the player (2.20.4).
 */
export function checkReferences(ctx: ModuleContext, v: ValidationContext): void {
  const ITEM = itemDefs.id;
  const stats = new Map(v.rows(statDefs).map((s) => [s.key, s]));
  const items = new Map(v.rows(itemDefs).map((i) => [i.id, i]));
  const gradeKeys = new Set(v.rows(grades).map((g) => g.key));
  const ammo = new Map(v.rows(ammoTypes).map((a) => [a.key, a]));
  const uses = new Set(v.rows(useDefs).map((u) => u.key));
  const weapons = ctx.modules.has('combat')
    ? new Map(v.rows(weaponTypes).map((w) => [w.key, w]))
    : undefined;
  const jobs = ctx.modules.has('classes') ? new Set(v.rows(jobDefs).map((j) => j.id)) : undefined;
  const supplied = new Set(
    [...items.values()].filter((i) => i.kind === 'ammo').map((i) => i.ammo_type),
  );

  const stat = (key: string, where: string, row: string, type: string) => {
    const def = stats.get(key);
    if (!def) v.error(`${where}: ${key} is not a stat`, row, type);
    return def;
  };
  // Every node is checked, so one unknown name hides no other problem in the tree.
  const conditions = (node: ConditionNode, where: string, row: string, type: string) => {
    for (const issue of ctx.conditions.validate(node)) {
      v.error(`${where}: ${issue.message}`, row, type);
    }
    for (const leaf of leaves(node)) {
      const key = (leaf.params as { stat?: unknown } | undefined)?.stat;
      if (leaf.condition === 'items.stat' && typeof key === 'string') stat(key, where, row, type);
    }
  };

  for (const r of items.values()) {
    const key = String(r.id);
    for (const s of r.stats) {
      const def = stat(s.stat, 'stats', key, ITEM);
      if (
        def?.value_type === 'integer' &&
        !(Number.isInteger(s.base) && Number.isInteger(s.variance))
      ) {
        v.error(`stats: ${s.stat} is a whole number, so its base and variance are too`, key, ITEM);
      }
    }
    for (const s of r.stat_minimums) stat(s.stat, 'stat_minimums', key, ITEM);
    if (r.grade && !gradeKeys.has(r.grade)) v.error(`grade ${r.grade} is not a grade`, key, ITEM);
    if (r.use && !uses.has(r.use)) v.error(`use ${r.use} is not a use definition`, key, ITEM);
    if (r.kind === 'consumable' && !r.use)
      v.warning('a consumable with no use does nothing', key, ITEM);
    if (r.jobs.length > 0) {
      if (!jobs) {
        v.warning('classes is not enabled: no one meets the job requirement', key, ITEM);
      } else {
        for (const j of r.jobs) if (!jobs.has(j)) v.error(`jobs: ${j} is not a job`, key, ITEM);
      }
    }
    if (r.requirement) conditions(r.requirement, 'requirement', key, ITEM);

    // Weapons name a combat weapon type (Review D29); with combat off nothing is checked.
    if (r.weapon_type && weapons) {
      if (r.weapon_type === BARE_HANDS) {
        v.error(`${BARE_HANDS} is the weapon type of having nothing equipped`, key, ITEM);
      } else if (!weapons.has(r.weapon_type)) {
        v.error(`weapon_type ${r.weapon_type} is not a weapon type`, key, ITEM);
      }
    }
    // Ammo (design 2.16): known types; a weapon's ammo should come from some ammo item.
    if (r.ammo_type && !ammo.has(r.ammo_type)) {
      v.error(`ammo_type ${r.ammo_type} is not an ammo type`, key, ITEM);
    } else if (r.kind === 'ammo' && ammo.get(r.ammo_type)?.enabled === false) {
      v.warning(`ammo type ${r.ammo_type} is off: no weapon spends this ammo`, key, ITEM);
    }
    if (r.weapon_type) {
      // combat spends the weapon type's ammo (design 2.16: each weapon names its ammo type).
      const used = weapons?.get(r.weapon_type)?.ammo ?? '';
      if (used && ammo.get(used)?.enabled && !supplied.has(used)) {
        v.warning(`the weapon uses ${used}, but no ammo item supplies it`, key, ITEM);
      }
    }
  }
  // combat's weapon types name their ammo by key; a game with no ammo types needs none.
  if (weapons && ammo.size > 0) {
    for (const w of weapons.values()) {
      if (w.ammo && !ammo.has(w.ammo)) {
        v.warning(`ammo ${w.ammo} is not an ammo type (items)`, w.key, weaponTypes.id);
      }
    }
  }

  // Uses (design 2.20.4): a missing handler keeps the item and tells the player, so it is a
  // warning; bad parameters for a handler that exists stop the publish.
  for (const u of v.rows(useDefs)) {
    for (const [i, e] of u.effects.entries()) {
      if (!ctx.effects.hasEffect(e.type)) {
        v.warning(
          `effect ${i + 1} '${e.type}' has no handler (is its module enabled?): the item is kept and the player told`,
          u.key,
          useDefs.id,
        );
        continue;
      }
      for (const issue of ctx.effects.validateEffects([e])) {
        v.error(`effect ${i + 1}: ${issue.message}`, u.key, useDefs.id);
      }
    }
    if (u.conditions) conditions(u.conditions, 'conditions', u.key, useDefs.id);
  }

  // Sets: pieces are equipment, each in one set; bonuses name stats.
  const setsOf = new Map<number, string[]>();
  for (const s of v.rows(itemSets)) {
    for (const p of new Set(s.pieces)) setsOf.set(p, [...(setsOf.get(p) ?? []), s.key]);
  }
  for (const s of v.rows(itemSets)) {
    for (const p of new Set(s.pieces)) {
      const item = items.get(p);
      if (!item) v.error(`pieces: ${p} is not an item`, s.key, itemSets.id);
      else if (item.kind !== 'equipment')
        v.error(`pieces: ${p} is not equipment`, s.key, itemSets.id);
      const others = setsOf.get(p)!.filter((k) => k !== s.key);
      if (others.length > 0) {
        v.error(`pieces: ${p} is in set ${others.join(', ')} too`, s.key, itemSets.id);
      }
    }
    for (const b of s.bonuses) {
      for (const m of b.modifiers) stat(m.stat, `the ${b.pieces}-piece bonus`, s.key, itemSets.id);
    }
  }

  // Collection categories: items that exist; quest items go when their quest ends.
  for (const c of v.rows(collections)) {
    for (const i of c.items) {
      const item = items.get(i);
      if (!item) v.error(`items: ${i} is not an item`, c.key, collections.id);
      else if (item.kind === 'quest') {
        v.warning(
          `items: ${i} is a quest item, taken away when its quest ends`,
          c.key,
          collections.id,
        );
      }
    }
    for (const m of c.bonuses) stat(m.stat, 'bonuses', c.key, collections.id);
  }

  // Starting kits name items by id (inventory grants them, B6.2).
  for (const k of v.rows(startingKits)) {
    for (const e of k.items) {
      if (!items.has(Number(e.item))) {
        v.warning(`items: ${e.item} is not an item id`, k.key, startingKits.id);
      }
    }
  }
}
