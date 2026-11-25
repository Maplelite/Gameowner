import { defineContentType, ref, textKey, z } from '@mmorpg/sdk';

const KEY = /^[a-z][a-z0-9_.-]*$/;
const key = z.string().regex(KEY, 'lowercase letters, digits, _, . and -, starting with a letter');
const percent = z.number().min(0).max(100);
const level = z.number().int().nonnegative();

/**
 * One line of a drop table: the chance in percent (the server and personal drop rates
 * multiply it, up to 100), how many drop (from `min` to `max`, evenly), and a grade that
 * every one gets (empty: items rolls one by drop weight, owner gear-random-stats). A unique
 * item (stack size 1) drops one per piece, each rolled on its own. `min_level` and
 * `max_level` limit the line to monsters of those levels (0: no limit), so a shared table
 * can hold lines for several bands.
 */
const entry = z.object({
  item: ref('items.item', z.number().int().positive()),
  chance: percent,
  min: z.number().int().positive().default(1),
  max: z.number().int().positive().default(1),
  grade: ref('items.grade', z.string()).default(''),
  min_level: level.default(0),
  max_level: level.default(0),
});

export type LootEntry = z.output<typeof entry>;

/**
 * A drop table (design 10.5, `loot_tables`). A monster names one (mobs' `loot_table`); its
 * `includes` are rolled with it. A `shared` table is rolled for every kill that fits it as
 * well: of a monster whose family (mobs' `pack`) is one of `families` (none listed: any)
 * and whose level is from `min_level` to `max_level` (0: no limit). So one table serves a
 * whole family or level band (B5.7b). Each table also drops gold: `gold_chance` percent of
 * the time, from `gold_min` to `gold_max` (the gold rates multiply it).
 */
export const lootTables = defineContentType({
  id: 'loot.table',
  table: 'loot_tables',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key,
    name: textKey().default(''),
    shared: z.boolean().default(false),
    families: z.array(z.string().min(1)).default([]),
    min_level: level.default(0),
    max_level: level.default(0),
    includes: z.array(ref('loot.table', z.string().min(1))).default([]),
    gold_chance: percent.default(0),
    gold_min: z.number().int().nonnegative().default(0),
    gold_max: z.number().int().nonnegative().default(0),
    entries: z.array(entry).default([]),
  }),
  validate(rows, ctx) {
    const byKey = new Map(rows.map((r) => [r.key, r]));
    for (const r of rows) {
      if (r.max_level > 0 && r.min_level > r.max_level) {
        ctx.error('min_level is above max_level', r.key);
      }
      if (r.gold_min > r.gold_max) ctx.error('gold_min is above gold_max', r.key);
      if (r.gold_chance > 0 && r.gold_max === 0) {
        ctx.warning('gold_chance is set but gold_max is 0: no gold drops', r.key);
      }
      if (!r.shared && (r.families.length > 0 || r.min_level > 0 || r.max_level > 0)) {
        ctx.warning('families and levels only count for a shared table', r.key);
      }
      r.entries.forEach((e, i) => {
        if (e.min > e.max) ctx.error(`entries ${i + 1}: min is above max`, r.key);
        if (e.max_level > 0 && e.min_level > e.max_level) {
          ctx.error(`entries ${i + 1}: min_level is above max_level`, r.key);
        }
      });
      for (const inc of r.includes) {
        if (!byKey.has(inc)) ctx.error(`includes: ${inc} is not a loot table`, r.key);
      }
      // A table that includes itself, however far round, would roll for ever.
      if (includesItself(r.key, byKey)) ctx.error('includes itself (a loop)', r.key);
    }
  },
});

export type LootTable = z.output<typeof lootTables.schema>;

function includesItself(start: string, byKey: ReadonlyMap<string, LootTable>): boolean {
  const seen = new Set<string>();
  const queue = [...(byKey.get(start)?.includes ?? [])];
  while (queue.length > 0) {
    const k = queue.shift()!;
    if (k === start) return true;
    if (seen.has(k)) continue;
    seen.add(k);
    queue.push(...(byKey.get(k)?.includes ?? []));
  }
  return false;
}
