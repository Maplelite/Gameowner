import { firstPublishNote, updateNote, type ContentTypeDef, type ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import { mapChunks, mapObjects, maps, portals, type WorldApi } from '@mmorpg/module-core-world';
import { eventPages, mapEvents } from '@mmorpg/module-events';
import { spawners } from '@mmorpg/module-mobs';
import { placements } from '@mmorpg/module-npcs';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { EXP_FORMULA } from './exp.js';
import { MAPS } from './ids.js';
import { PARTS } from './parts/index.js';
import { ROLL_TOTAL } from './parts/foundations.js';
import { DEATH_CHARMS, LEVEL_GIFTS } from './parts/island-items.js';
import { OPENING_STARTER_ITEMS, OPENING_STARTER_SKILLS, settingsSchema } from './settings.js';
import { Writer, type Part } from './write.js';

/**
 * The settings of the parts that existed before parts could bring their own. They are
 * written the first time the part is added, never again, so the owner's changes (the EXP
 * rate, the gifts) stay through updates. A new part puts a `settings` hook on itself
 * instead of an entry here.
 */
const BASE_SETTINGS: Record<string, Part['settings']> = {
  foundations: async (ctx, own) => {
    await ctx.modules.api<CharactersApi>('characters')!.seedSettings({
      rollTotal: ROLL_TOTAL,
      expFormula: EXP_FORMULA,
    });
    await own({ starterSkills: [...OPENING_STARTER_SKILLS] });
  },
  'island-items': async (ctx, own) => {
    await ctx.modules.api<InventoryApi>('inventory')?.seedSettings({
      levelGifts: LEVEL_GIFTS.map((g) => ({
        level: g.level,
        items: g.items.map((i) => ({ ...i })),
      })),
      deathCharms: [...DEATH_CHARMS],
    });
    await own({ starterItems: OPENING_STARTER_ITEMS.map((s) => ({ ...s })) });
  },
  // Tidewick is the map behind the login screen.
  tidewick: async (ctx) => {
    await ctx.modules.api<WorldApi>('core-world')!.seedSettings({ titleMap: MAPS.tidewick });
  },
};

/** Changes only the given keys of the opening's own stored settings. */
async function own(ctx: ModuleContext, values: Record<string, unknown>): Promise<void> {
  // `seed` follows the environment and is not stored.
  const { seed: _seed, ...stored } = await ctx.settings.get(settingsSchema);
  await ctx.settings.set({ ...stored, ...values });
}

/** Whether the part's content is in the database already (judged by its rows). */
async function present(ctx: ModuleContext, part: Part): Promise<boolean> {
  const dry = new Writer(ctx, true);
  await part.write(dry);
  for (const { def, key } of dry.planned) if ((await dry.keys(def)).has(key)) return true;
  return false;
}

/** The game was made by an earlier start: Tidewick is there. */
const hasTidewick = async (ctx: ModuleContext): Promise<boolean> =>
  (await ctx.content.drafts(maps)).some((d) => d.row.id === MAPS.tidewick);

/**
 * Whether an opening world is in this database: parts are recorded, or Tidewick is there.
 */
export async function hasOpening(ctx: ModuleContext): Promise<boolean> {
  return (
    (await ctx.settings.get(settingsSchema)).seededParts.length > 0 || (await hasTidewick(ctx))
  );
}

export interface Added {
  /** The parts written now. */
  parts: string[];
  /** Rows written now, and rows left alone because they were there. */
  rows: number;
  /**
   * What an update publishes, by type and key: the rows created now, and the rows filled or
   * amended with the addition put on the published row (`row`), never on the owner's
   * unpublished draft of it. A filled row that is not published stays a draft.
   */
  touched: {
    def: ContentTypeDef;
    key: string | number;
    row?: Record<string, unknown>;
    remove?: boolean;
  }[];
  /** Takes the written rows back (a publish that failed). */
  undo(): Promise<void>;
  /** Records the parts as written. */
  record(): Promise<void>;
}

/**
 * Writes every part that is not recorded as written, and the rows an update added to parts
 * that are (owner, 7 November: the island story's quests needed an NPC added to Tidewick's
 * part, and without it nothing published), as drafts, and answers what it did.
 * Rows that are in the database already are never overwritten. A part's settings are
 * written with the part, the first time only. A database made before the record existed
 * (Tidewick there, nothing recorded) counts the parts whose content is there as done.
 * Nothing is published here, and nothing is recorded until `record()`.
 */
export async function addMissingParts(
  ctx: ModuleContext,
  parts: readonly Part[] = PARTS,
): Promise<Added> {
  let done = new Set((await ctx.settings.get(settingsSchema)).seededParts);
  // A game that is still being seeded has published nothing: a record from a start that
  // failed cannot be trusted, and the rows already written are kept by the writer.
  const first = (await ctx.content.versions()).length === 0;
  if (first) done = new Set();
  else if (done.size === 0 && (await hasTidewick(ctx))) {
    for (const part of parts) if (await present(ctx, part)) done.add(part.id);
    await own(ctx, { seededParts: [...done] });
  }
  const writer = new Writer(ctx, false, first);
  const added: string[] = [];
  for (const part of parts) {
    // A part written before still gets the rows a later update added to it (a later block
    // may add an NPC to Tidewick's part that its quests need); rows that are there are
    // never overwritten. Only a new part brings its settings.
    const began = Date.now();
    await part.write(writer);
    await writer.flush();
    // One line a part: a first start writes the whole world for a minute or more, and this
    // shows it is working (the app's start watch waits while the log moves).
    ctx.log.info('opening part written', { part: part.id, ms: Date.now() - began });
    if (done.has(part.id)) continue;
    await (part.settings ?? BASE_SETTINGS[part.id])?.(ctx, (values) => own(ctx, values));
    added.push(part.id);
  }
  // An update tidies the maps it wrote again: the old version's objects, tiles, portals,
  // monsters, events and people the seed placed there and no longer has (owner, 15 November).
  if (!first) {
    const redrawn = writer.wrote.get(maps.id) ?? new Set<string>();
    const onMap = (row: Record<string, unknown>) => redrawn.has(String(row.map));
    for (const def of [mapObjects, mapChunks, portals, spawners, placements, mapEvents]) {
      await writer.sweep(def, onMap);
    }
    const gone = new Set(writer.removed.filter((r) => r.def === mapEvents).map((r) => r.key));
    await writer.sweep(eventPages, (row) => gone.has(String(row.event)));
  }
  if (added.length > 0 || writer.written > 0 || writer.removed.length > 0) {
    ctx.log.info('parts of the opening were written', {
      parts: added,
      rows: writer.written,
      kept: writer.kept,
      left: writer.skipped,
      removed: writer.removed.length,
    });
  }
  return {
    parts: added,
    rows: writer.written + writer.removed.length,
    touched: [
      ...writer.removed.map(({ def, key }) => ({ def, key, remove: true })),
      ...writer.created,
      ...writer.filled.flatMap(({ def, before, published }) =>
        published ? [{ def, key: before[def.key] as string | number, row: published }] : [],
      ),
    ],
    undo: async () => {
      for (const { def, before } of writer.removed)
        if (before) await ctx.content.saveDraft(def, before as never, { author: 'seed' });
      for (const { def, key } of writer.created) await ctx.content.deleteDraft(def, key);
      for (const { def, before } of writer.filled)
        await ctx.content.saveDraft(def, before as never, { author: 'seed' });
    },
    record: async () => {
      const now = (await ctx.settings.get(settingsSchema)).seededParts;
      await own(ctx, { seededParts: [...new Set([...now, ...done, ...added])] });
    },
  };
}

/**
 * Each start: adds the parts an update brought to a game that has the opening, and
 * publishes just the rows it wrote, so players see them and the owner's other drafts stay
 * drafts (E12). The version's note says how many rows (the editor shows it). A publish that
 * fails because the new rows themselves fail a check takes them back, says which rows, and
 * tries again at the next start. A game that has published nothing yet gets the full publish.
 */
export async function updateOpening(
  ctx: ModuleContext,
  parts: readonly Part[] = PARTS,
): Promise<void> {
  if (!(await ctx.settings.get(settingsSchema)).seed || !(await hasOpening(ctx))) return;
  const first = (await ctx.content.versions()).length === 0;
  const added = await addMissingParts(ctx, parts);
  if (added.parts.length === 0 && added.rows === 0) return;
  // Nothing to put live (rows kept or left out, or additions to drafts that are not
  // published): the parts are recorded and no version is made.
  if (!first && added.touched.length === 0) {
    await added.record();
    return;
  }
  const result = first
    ? await ctx.content.publish({ author: 'seed', note: firstPublishNote(added.parts) })
    : await ctx.content.publishRows({
        author: 'seed',
        note: updateNote(added.touched.length, added.parts),
        rows: added.touched,
      });
  if (!result.ok) {
    await added.undo();
    ctx.log.warn('new parts of the opening did not publish and will be tried at the next start', {
      issues: result.issues
        .filter((i) => i.severity === 'error')
        .map((i) => `${i.contentType ?? ''} ${i.key ?? ''} ${i.message}`.trim()),
    });
    return;
  }
  await added.record();
  ctx.log.info('new parts of the opening are published', {
    parts: added.parts,
    rows: added.touched.length,
    contentVersion: result.versionId,
  });
}
