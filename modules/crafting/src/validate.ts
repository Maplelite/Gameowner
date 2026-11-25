import type { ValidationContext, ConditionRegistry } from '@mmorpg/sdk';
import { maps } from '@mmorpg/module-core-world';
import { grades, itemDefs } from '@mmorpg/module-items';
import type { ContentRow } from '@mmorpg/sdk';
import { npcDefs } from '@mmorpg/module-npcs';
import { lootTables } from '@mmorpg/module-loot';
import { disassembly, nodes, placements, professions, recipes } from './content.js';

type ItemRow = ContentRow<typeof itemDefs>;

/**
 * Publish checks (design 2.14): every recipe, node and table names things that exist; a
 * recipe belongs to a crafting profession and a node to a gathering one; the level asked
 * can be reached; conditions are known; a placement stands on its map; and a recipe's
 * ingredient has some way in (it is a node's item, another recipe's product, a disassembly
 * result, an item a drop table gives (monsters drop materials: the crafting design of 19
 * November), or any item that is not a material, which monsters and shops can give).
 */
export function checkReferences(
  v: ValidationContext,
  conditions: ConditionRegistry,
  npcsOn: boolean,
  lootOn = false,
): void {
  const profs = new Map(v.rows(professions).map((p) => [p.id, p]));
  const items = new Map(v.rows(itemDefs).map((i) => [i.id, i]));
  const gradeKeys = new Set(v.rows(grades).map((g) => g.key));
  const nodeRows = new Map(v.rows(nodes).map((n) => [n.id, n]));
  const made = new Set<number>();
  for (const n of nodeRows.values()) made.add(n.item);
  for (const r of v.rows(recipes)) made.add(r.product);
  for (const t of v.rows(disassembly)) for (const g of t.results) made.add(g.item);
  if (lootOn) for (const t of v.rows(lootTables)) for (const e of t.entries) made.add(e.item);

  for (const r of v.rows(recipes)) {
    const key = String(r.id);
    const p = profs.get(r.profession);
    if (!p) v.error(`profession ${r.profession} does not exist`, key, recipes.id);
    else {
      if (p.kind !== 'crafting')
        v.error(`profession ${p.id} is not a crafting one`, key, recipes.id);
      if (r.level > p.max_level) {
        v.error(
          `level ${r.level} is above the profession's top level ${p.max_level}`,
          key,
          recipes.id,
        );
      }
    }
    if (!items.has(r.product)) v.error(`product ${r.product} does not exist`, key, recipes.id);
    if (r.grade && !gradeKeys.has(r.grade)) {
      v.error(`grade ${r.grade} does not exist`, key, recipes.id);
    }
    for (const i of r.ingredients) {
      const item = items.get(i.item);
      if (!item) v.error(`ingredient ${i.item} does not exist`, key, recipes.id);
      else if (item.kind === 'material' && !made.has(i.item)) {
        v.warning(
          `ingredient ${i.item} is a material no node, recipe, disassembly or drop table gives: only shops can`,
          key,
          recipes.id,
        );
      }
    }
    if (r.conditions) {
      for (const issue of conditions.validate(r.conditions)) {
        v.error(`conditions: ${issue.message}`, key, recipes.id);
      }
    }
  }
  checkLoops(v, items);
  for (const n of nodeRows.values()) {
    const key = String(n.id);
    const p = profs.get(n.profession);
    if (!p) v.error(`profession ${n.profession} does not exist`, key, nodes.id);
    else {
      if (p.kind !== 'gathering')
        v.error(`profession ${p.id} is not a gathering one`, key, nodes.id);
      if (n.level > p.max_level) {
        v.error(
          `level ${n.level} is above the profession's top level ${p.max_level}`,
          key,
          nodes.id,
        );
      }
    }
    if (!items.has(n.item)) v.error(`item ${n.item} does not exist`, key, nodes.id);
    if (n.conditions) {
      for (const issue of conditions.validate(n.conditions)) {
        v.error(`conditions: ${issue.message}`, key, nodes.id);
      }
    }
  }
  const placed = new Set<number>();
  const mapRows = new Map(v.rows(maps).map((m) => [m.id, m]));
  for (const pl of v.rows(placements)) {
    const key = String(pl.id);
    placed.add(pl.node);
    if (!nodeRows.has(pl.node)) v.error(`node ${pl.node} does not exist`, key, placements.id);
    const map = mapRows.get(pl.map);
    if (!map) v.error(`map ${pl.map} does not exist`, key, placements.id);
    else if (pl.x >= map.width * map.tile_size || pl.y >= map.height * map.tile_size) {
      v.error('the spot is outside the map', key, placements.id);
    }
  }
  for (const n of nodeRows.values()) {
    if (!placed.has(n.id)) v.warning('it stands on no map', String(n.id), nodes.id);
  }
  for (const t of v.rows(disassembly)) {
    const key = String(t.id);
    if (t.item !== 0) {
      const item = items.get(t.item);
      if (!item) v.error(`item ${t.item} does not exist`, key, disassembly.id);
      else if (item.kind !== 'equipment') {
        v.warning(
          'its item is not gear, which is all that can be taken apart',
          key,
          disassembly.id,
        );
      }
    }
    if (t.grade && !gradeKeys.has(t.grade))
      v.error(`grade ${t.grade} does not exist`, key, disassembly.id);
    for (const g of t.results) {
      if (!items.has(g.item)) v.error(`result ${g.item} does not exist`, key, disassembly.id);
    }
  }
  if (!npcsOn) return;
  for (const n of v.rows(npcDefs)) {
    for (const r of n.roles) {
      if (r.role !== 'crafting') continue;
      const id = Number(r.params.profession ?? '');
      if (r.params.profession && !profs.has(id)) {
        v.error(
          `roles: profession ${r.params.profession} does not exist`,
          String(n.id),
          npcDefs.id,
        );
      } else if (r.params.profession && profs.get(id)?.kind !== 'crafting') {
        v.error(`roles: profession ${id} is not a crafting one`, String(n.id), npcDefs.id);
      }
    }
  }
}

/**
 * Warns about a craft-and-break-down loop: a recipe whose gear product a disassembly table
 * breaks into at least what the recipe took (the same items back, or as much value with the
 * fee and the recipe's gold counted), so crafting then taking apart makes items from nothing.
 */
function checkLoops(v: ValidationContext, items: Map<number, ItemRow>): void {
  const tables = v.rows(disassembly);
  for (const r of v.rows(recipes)) {
    const product = items.get(r.product);
    if (!product || product.kind !== 'equipment' || r.ingredients.length === 0) continue;
    const own = tables.filter((t) => t.item === r.product);
    const covering = own.length
      ? own
      : tables.filter(
          (t) =>
            t.item === 0 &&
            product.level >= t.min_level &&
            product.level <= t.max_level &&
            (t.grade === '' || r.grade === '' || t.grade === r.grade),
        );
    for (const t of covering) {
      const back = new Map<number, number>();
      let backValue = 0;
      for (const g of t.results) {
        const expected = (g.chance / 100) * ((g.min + g.max) / 2);
        back.set(g.item, (back.get(g.item) ?? 0) + expected);
        backValue += expected * (items.get(g.item)?.value ?? 0);
      }
      const spent = r.ingredients.reduce(
        (n, i) => n + i.quantity * (items.get(i.item)?.value ?? 0),
        0,
      );
      const sameItems = r.ingredients.every((i) => (back.get(i.item) ?? 0) >= i.quantity);
      const byValue = spent > 0 && backValue - t.gold >= spent + r.gold;
      if (sameItems || byValue) {
        v.warning(
          `crafting it and then taking it apart (table ${t.id}) gives back ${
            sameItems ? 'every ingredient' : 'more value than it cost'
          }: items from nothing`,
          String(r.id),
          recipes.id,
        );
        break;
      }
    }
  }
}
