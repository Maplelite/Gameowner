import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import type { ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import { itemDefs } from '@mmorpg/module-items';
import { npcDefs, placements } from '@mmorpg/module-npcs';
import { mapObjects, maps } from '@mmorpg/module-core-world';
import { MAPS } from '../src/ids.js';
import { QUEST_NPCS } from '../src/story/npcs.js';
import {
  PARTS,
  type Writer,
  addMissingParts,
  openingSettingsSchema,
  updateOpening,
  type Part,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

/**
 * The seed by part: a second run adds nothing, a part added by a later update is written
 * into an existing world and published without touching what is there, and a world made
 * before the record existed counts the parts it has as done.
 */

const root = resolve(import.meta.dirname, '../../..');
let ts: TestServer | undefined;

afterEach(async () => {
  await ts?.server.stop();
  ts = undefined;
});

/** The opening's own context: its settings are the record. */
const openingCtx = (t: TestServer): ModuleContext =>
  (t.server as unknown as { loaded: Map<string, { ctx: ModuleContext }> }).loaded.get('opening')!
    .ctx;

/** A started game with the opening seeded and published, as the first start leaves it. */
async function seeded(): Promise<{ t: TestServer; ctx: ModuleContext }> {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  return { t: ts, ctx: openingCtx(ts) };
}

/** What the opening stores, with the seed switch on (as GAME_WORLD=opening has it). */
async function stored(ctx: ModuleContext) {
  const { seed: _seed, ...rest } = await ctx.settings.get(openingSettingsSchema);
  return rest;
}
const switchOn = async (t: TestServer, ctx: ModuleContext, values: Record<string, unknown> = {}) =>
  t.server.settings.set('opening', { ...(await stored(ctx)), ...values, seed: true });

/** How many rows every content type has as drafts. */
async function counts(t: TestServer): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const type of t.server.content.listTypes()) {
    out[type.id] = (await t.server.content.draftRows(type.id)).length;
  }
  return out;
}

describe('the seed by part', () => {
  it(
    'adds nothing the second time, adds a new part on the next start and keeps editor changes',
    { timeout: 180_000 },
    async () => {
      const { t, ctx } = await seeded();
      expect((await stored(ctx)).seededParts).toEqual(PARTS.map((p) => p.id));
      const before = await counts(t);
      const versions = (await t.server.content.versions()).length;

      // A second seed, and a start: nothing is written, nothing is published.
      await t.server.seed();
      await switchOn(t, ctx);
      const again = await addMissingParts(ctx);
      expect({ parts: again.parts, rows: again.rows }).toEqual({ parts: [], rows: 0 });
      await updateOpening(ctx);
      expect(await counts(t)).toEqual(before);
      expect((await t.server.content.versions()).length).toBe(versions);

      // The owner's changes: a stat on an item in the editor, and the dice total.
      const items = await t.server.content.drafts(itemDefs);
      const gear = items.find((d) => d.row.stats.length > 0)!.row;
      const edited = { ...gear, stats: gear.stats.map((s) => ({ ...s, base: s.base + 1 })) };
      await t.server.content.saveDraft(itemDefs, edited, { author: 'editor' });
      await ctx.modules.api<CharactersApi>('characters')!.seedSettings({ rollTotal: 31 });

      // An update brings a part: one new item, the row above again, and a setting.
      const fresh = { ...gear, id: 9_990_001 };
      const later: Part = {
        id: 'later',
        async write(w: Writer) {
          await w.save(itemDefs, fresh);
          await w.save(itemDefs, gear);
        },
        async settings(_c, own) {
          await own({ starterSkills: [] });
        },
      };
      await switchOn(t, ctx);
      await updateOpening(ctx, [...PARTS, later]);

      const snap = ctx.content.snapshot();
      expect(snap.get(itemDefs, 9_990_001)).toBeDefined();
      // The owner's edit is a draft: the update does not publish it (E12), and keeps it.
      expect(snap.get(itemDefs, gear.id)!.stats).toEqual(gear.stats);
      const kept = (await t.server.content.drafts(itemDefs)).find((d) => d.row.id === gear.id)!;
      expect(kept.row.stats).toEqual(edited.stats);
      expect((await t.server.content.versions()).length).toBe(versions + 1);
      expect((await counts(t))[itemDefs.id]).toBe(before[itemDefs.id]! + 1);
      expect((await stored(ctx)).seededParts).toEqual([...PARTS.map((p) => p.id), 'later']);
      // The part's setting is written; the owner's other settings stay.
      expect((await stored(ctx)).starterSkills).toEqual([]);
      expect(
        (await ctx.modules.api<CharactersApi>('characters')!.service.settings()).rollTotal,
      ).toBe(31);

      // The next start adds nothing again.
      const rowsNow = await counts(t);
      await switchOn(t, ctx);
      await updateOpening(ctx, [...PARTS, later]);
      expect(await counts(t)).toEqual(rowsNow);
      expect((await t.server.content.versions()).length).toBe(versions + 1);
    },
  );

  it(
    "publishes only the update's rows while the owner has a broken draft and an unfinished one open",
    { timeout: 180_000 },
    async () => {
      const { t, ctx } = await seeded();
      const versions = (await t.server.content.versions()).length;
      const gear = (await t.server.content.drafts(itemDefs)).find(
        (d) => d.row.stats.length > 0,
      )!.row;
      // The owner's work in progress: a valid draft they have not published, and one that
      // would fail the publish check (a stat listed twice).
      const unfinished = { ...gear, id: 9_990_010, name: 'Unfinished sword' };
      const broken = { ...gear, id: 9_990_011, stats: [gear.stats[0]!, gear.stats[0]!] };
      await t.server.content.saveDraft(itemDefs, unfinished, { author: 'editor' });
      await t.server.content.saveDraft(itemDefs, broken, { author: 'editor' });
      const owners = (await t.server.content.drafts(itemDefs)).filter((d) =>
        [9_990_010, 9_990_011].includes(d.row.id),
      );
      expect((await ctx.content.validate()).some((i) => i.severity === 'error')).toBe(true);

      const later: Part = {
        id: 'later',
        async write(w: Writer) {
          await w.save(itemDefs, { ...gear, id: 9_990_001 });
          await w.save(itemDefs, { ...gear, id: 9_990_002 });
        },
      };
      await switchOn(t, ctx);
      await updateOpening(ctx, [...PARTS, later]);

      const snap = ctx.content.snapshot();
      expect(snap.get(itemDefs, 9_990_001)).toBeDefined();
      expect(snap.get(itemDefs, 9_990_002)).toBeDefined();
      expect(snap.get(itemDefs, 9_990_010)).toBeUndefined();
      expect(snap.get(itemDefs, 9_990_011)).toBeUndefined();
      // The owner's two drafts are still drafts, untouched.
      const now = (await t.server.content.drafts(itemDefs)).filter((d) =>
        [9_990_010, 9_990_011].includes(d.row.id),
      );
      expect(now).toEqual(owners);
      const all = await t.server.content.versions();
      expect(all.length).toBe(versions + 1);
      expect(all[0]).toMatchObject({
        author: 'seed',
        note: 'Update: published 2 rows of the opening (new parts: later)',
      });

      // A second start publishes nothing new.
      await switchOn(t, ctx);
      await updateOpening(ctx, [...PARTS, later]);
      expect((await t.server.content.versions()).length).toBe(versions + 1);
    },
  );

  it(
    "takes the rows back and publishes nothing when the update's own rows fail a check",
    { timeout: 180_000 },
    async () => {
      const { t, ctx } = await seeded();
      const versions = (await t.server.content.versions()).length;
      const gear = (await t.server.content.drafts(itemDefs)).find(
        (d) => d.row.stats.length > 0,
      )!.row;
      const bad: Part = {
        id: 'bad',
        async write(w: Writer) {
          await w.save(itemDefs, { ...gear, id: 9_990_003 });
          await w.save(itemDefs, {
            ...gear,
            id: 9_990_004,
            stats: [gear.stats[0]!, gear.stats[0]!],
          });
        },
      };
      await switchOn(t, ctx);
      await updateOpening(ctx, [...PARTS, bad]);
      expect(ctx.content.snapshot().get(itemDefs, 9_990_003)).toBeUndefined();
      expect(await t.server.content.draftRows(itemDefs.id)).not.toContainEqual(
        expect.objectContaining({ row: expect.objectContaining({ id: 9_990_003 }) }),
      );
      expect((await t.server.content.versions()).length).toBe(versions);
      expect((await stored(ctx)).seededParts).not.toContain('bad');
    },
  );

  it(
    'adds the rows an update put into a part that is already written, and publishes them',
    { timeout: 180_000 },
    async () => {
      const { t, ctx } = await seeded();
      const versions = (await t.server.content.versions()).length;
      const parts = (await stored(ctx)).seededParts;
      const items = await t.server.content.drafts(itemDefs);
      const gear = items.find((d) => d.row.stats.length > 0)!.row;
      // A later block adds a row to a part the world already has (as G5 added an NPC to
      // Tidewick's part for its quests).
      const grown = PARTS.map((p, i) =>
        i === 0
          ? {
              ...p,
              async write(w: Writer) {
                await p.write(w);
                await w.save(itemDefs, { ...gear, id: 9_990_002 });
              },
            }
          : p,
      );
      await switchOn(t, ctx);
      await updateOpening(ctx, grown);
      expect(ctx.content.snapshot().get(itemDefs, 9_990_002)).toBeDefined();
      expect((await t.server.content.versions()).length).toBe(versions + 1);
      expect((await stored(ctx)).seededParts).toEqual(parts);
      // The next start finds nothing new.
      await switchOn(t, ctx);
      await updateOpening(ctx, grown);
      expect((await t.server.content.versions()).length).toBe(versions + 1);
    },
  );

  it(
    "gives a row the world has what an update added to it, on the published row and not the owner's unpublished edits",
    { timeout: 180_000 },
    async () => {
      const { t, ctx } = await seeded();
      const id = QUEST_NPCS[0]!;
      const nell = (await t.server.content.drafts(npcDefs)).find(
        (d) => (d.row as { id: number }).id === id,
      )!.row as Record<string, unknown> & { name: string; roles: { role: string }[] };
      // The world as an older build left it, published: no quests role.
      const old = { ...nell, roles: nell.roles.filter((r) => r.role !== 'quests') };
      await t.server.content.saveDraft(npcDefs, old as never, { author: 'editor' });
      expect((await t.server.content.publish({ author: 'editor' })).ok).toBe(true);
      // The owner renamed her in the studio and has not published.
      await t.server.content.saveDraft(npcDefs, { ...old, name: 'Nelly the Net-mender' } as never, {
        author: 'editor',
      });
      await switchOn(t, ctx);
      await updateOpening(ctx);
      const now = ctx.content.snapshot().get(npcDefs, id) as unknown as typeof nell;
      expect(now.roles.map((r) => r.role)).toContain('quests');
      // The rename is still only a draft; the draft has the role too.
      expect(now.name).toBe(nell.name);
      const draft = (await t.server.content.drafts(npcDefs)).find(
        (d) => (d.row as { id: number }).id === id,
      )!.row as unknown as typeof nell;
      expect(draft.name).toBe('Nelly the Net-mender');
      expect(draft.roles.map((r) => r.role)).toContain('quests');
    },
  );

  it(
    "publishes an addition to a published row although the owner's draft of it is broken",
    { timeout: 180_000 },
    async () => {
      const { t, ctx } = await seeded();
      const id = QUEST_NPCS[0]!;
      const nell = (await t.server.content.drafts(npcDefs)).find(
        (d) => (d.row as { id: number }).id === id,
      )!.row as Record<string, unknown> & { roles: { role: string }[] };
      const old = { ...nell, roles: nell.roles.filter((r) => r.role !== 'quests') };
      await t.server.content.saveDraft(npcDefs, old as never, { author: 'editor' });
      expect((await t.server.content.publish({ author: 'editor' })).ok).toBe(true);
      // A draft that fails its check: a role listed twice.
      const twice = { role: 'storage', params: {} };
      const broken = { ...old, roles: [...old.roles, twice, twice] };
      await t.server.content.saveDraft(npcDefs, broken as never, { author: 'editor' });
      expect((await ctx.content.validate()).some((i) => i.severity === 'error')).toBe(true);
      await switchOn(t, ctx);
      await updateOpening(ctx);
      const now = ctx.content.snapshot().get(npcDefs, id) as unknown as typeof nell;
      expect(now.roles.map((r) => r.role)).toContain('quests');
      expect(now.roles.map((r) => r.role)).not.toContain('storage');
      // The broken draft is still there, still broken.
      const draft = (await t.server.content.drafts(npcDefs)).find(
        (d) => (d.row as { id: number }).id === id,
      )!.row as unknown as typeof nell;
      expect(draft.roles.filter((r) => r.role === 'storage')).toHaveLength(2);
    },
  );

  it(
    'does not bring back a published row whose draft the owner deleted, nor replace their published edit',
    { timeout: 180_000 },
    async () => {
      const { t, ctx } = await seeded();
      const versions = (await t.server.content.versions()).length;
      const id = QUEST_NPCS[0]!;
      const nell = (await t.server.content.drafts(npcDefs)).find(
        (d) => (d.row as { id: number }).id === id,
      )!.row;
      // The owner published an edit of her, then deleted her draft to drop her at the next
      // publish.
      await t.server.content.saveDraft(npcDefs, { ...nell, name: 'Owner Nelly' } as never, {
        author: 'editor',
      });
      expect((await t.server.content.publish({ author: 'editor' })).ok).toBe(true);
      await t.server.content.deleteDraft(npcDefs, id, 'editor');
      const after = (await t.server.content.versions()).length;
      await switchOn(t, ctx);
      await updateOpening(ctx);
      expect((ctx.content.snapshot().get(npcDefs, id) as { name: string }).name).toBe(
        'Owner Nelly',
      );
      expect(await t.server.content.drafts(npcDefs)).not.toContainEqual(
        expect.objectContaining({ row: expect.objectContaining({ id }) }),
      );
      expect((await t.server.content.versions()).length).toBe(after);
      expect(after).toBe(versions + 1);
    },
  );

  it(
    'makes no version when a new part wrote nothing, and records it',
    { timeout: 180_000 },
    async () => {
      const { t, ctx } = await seeded();
      const versions = (await t.server.content.versions()).length;
      const gear = (await t.server.content.drafts(itemDefs)).find(
        (d) => d.row.stats.length > 0,
      )!.row;
      const same: Part = {
        id: 'same',
        async write(w: Writer) {
          await w.save(itemDefs, gear);
        },
      };
      await switchOn(t, ctx);
      await updateOpening(ctx, [...PARTS, same]);
      expect((await t.server.content.versions()).length).toBe(versions);
      expect((await stored(ctx)).seededParts).toContain('same');
    },
  );

  it(
    'refuses an update row that refers to a row only the owner has as a draft, and changes nothing',
    { timeout: 180_000 },
    async () => {
      const { t, ctx } = await seeded();
      const versions = (await t.server.content.versions()).length;
      const id = QUEST_NPCS[0]!;
      const nell = (await t.server.content.drafts(npcDefs)).find(
        (d) => (d.row as { id: number }).id === id,
      )!.row;
      const place = (await t.server.content.drafts(placements))[0]!.row;
      // An NPC that exists only as the owner's draft, and a part whose placement uses it.
      await t.server.content.saveDraft(npcDefs, { ...nell, id: 9_990_020 } as never, {
        author: 'editor',
      });
      const drafts = await t.server.content.draftRows(npcDefs.id);
      const refers: Part = {
        id: 'refers',
        async write(w: Writer) {
          await w.save(placements, { ...place, id: 9_990_021, npc: 9_990_020 });
        },
      };
      await switchOn(t, ctx);
      await updateOpening(ctx, [...PARTS, refers]);
      expect(ctx.content.snapshot().get(placements, 9_990_021)).toBeUndefined();
      expect(await t.server.content.draftRows(npcDefs.id)).toEqual(drafts);
      expect(await t.server.content.draftRows(placements.id)).not.toContainEqual(
        expect.objectContaining({ row: expect.objectContaining({ id: 9_990_021 }) }),
      );
      expect((await t.server.content.versions()).length).toBe(versions);
      expect((await stored(ctx)).seededParts).not.toContain('refers');
    },
  );

  it(
    'counts the parts of an old world, with Tidewick and no record, as done by their content',
    { timeout: 180_000 },
    async () => {
      const { t, ctx } = await seeded();
      const before = await counts(t);
      const versions = (await t.server.content.versions()).length;

      // The world as an earlier build left it: no record.
      await t.server.settings.set('opening', {
        ...(await stored(ctx)),
        seededParts: [],
        seed: true,
      });
      const old = await addMissingParts(ctx);
      expect({ parts: old.parts, rows: old.rows }).toEqual({ parts: [], rows: 0 });
      expect((await stored(ctx)).seededParts).toEqual(PARTS.map((p) => p.id));
      expect(await counts(t)).toEqual(before);

      // A part that is not in the world yet, with no record: it is written and published.
      const later: Part = {
        id: 'later',
        async write(w: Writer) {
          const gear = (await t.server.content.drafts(itemDefs)).find(
            (d) => d.row.stats.length > 0,
          )!.row;
          await w.save(itemDefs, { ...gear, id: 9_990_030 });
        },
      };
      await t.server.settings.set('opening', {
        ...(await stored(ctx)),
        seededParts: [],
        seed: true,
      });
      await updateOpening(ctx, [...PARTS, later]);
      expect((await stored(ctx)).seededParts).toEqual([...PARTS.map((p) => p.id), 'later']);
      expect(ctx.content.snapshot().get(itemDefs, 9_990_030)).toBeDefined();
      expect((await t.server.content.versions()).length).toBe(versions + 1);
    },
  );

  it(
    'an update brings the new version of the seed rows nobody edited, takes out its leftovers and keeps the owner changes (owner, 15 November)',
    { timeout: 180_000 },
    async () => {
      const { t, ctx } = await seeded();
      const c = t.server.content;
      // The world as an older version left it: the beach a different size and a tree the new
      // version no longer has, both written by the seed and published.
      const beach = (await c.draft(maps, MAPS.beach))!.row as Record<string, unknown>;
      await c.saveDraft(maps, { ...beach, name: 'opening.map.old_beach' } as never, {
        author: 'seed',
      });
      const old = {
        id: MAPS.beach * 1000 + 999,
        map: MAPS.beach,
        set: 'isle-objects',
        object: 'oak-gone',
        x: 64,
        y: 64,
      };
      await c.saveDraft(mapObjects, { ...old, object: 'shell' } as never, { author: 'seed' });
      // The owner's own object on the beach, placed in the editor.
      const mine = {
        id: MAPS.beach * 1000 + 998,
        map: MAPS.beach,
        set: 'isle-objects',
        object: 'shell',
        x: 96,
        y: 96,
      };
      await c.saveDraft(mapObjects, mine as never, { author: 'owner@example.com' });
      expect((await c.publish({ author: 'seed', note: 'an older version' })).ok).toBe(true);

      await switchOn(t, ctx);
      await updateOpening(ctx);

      const live = c.snapshot();
      expect(live.get(maps, MAPS.beach)?.name).toBe(beach.name);
      expect(live.get(mapObjects, old.id)).toBeUndefined();
      expect(await c.draft(mapObjects, old.id)).toBeUndefined();
      expect(live.get(mapObjects, mine.id)).toBeDefined();
      // A second start changes nothing more.
      const versions = (await c.versions()).length;
      await updateOpening(ctx);
      expect((await c.versions()).length).toBe(versions);
    },
  );
});
