import type { ContentTypeDef, ModuleContext, StoredAsset } from '@mmorpg/sdk';
import type { OpeningSettings } from './settings.js';

/** A content row a part writes: its type and its fields (the schema fills the rest). */
export type Row = readonly [ContentTypeDef, Record<string, unknown>];

export const rows = (def: ContentTypeDef, list: Record<string, unknown>[]): Row[] =>
  list.map((r) => [def, r] as const);

/**
 * What a part writes through. Content types belong to modules that may be off (all but
 * core-world and characters are optional dependencies): a row of a type whose module is
 * not loaded is left out and counted, so the seed never breaks on a missing module.
 */
/**
 * The author of the seed's additions to a row it does not own outright (a blank filled, a
 * mistake corrected): the content audit then still names the row's last real author.
 */
export const ADDITION = 'seed-addition';

export class Writer {
  /** Rows written, and rows left out because their module is off. */
  written = 0;
  skipped = 0;
  /** Rows left alone because the database has them already (an editor may have changed them). */
  kept = 0;
  /** The rows this writer wrote, so a failed publish can take them back. */
  readonly created: { def: ContentTypeDef; key: string | number }[] = [];
  /**
   * Rows that were there and got what an update added to them (blank fields filled, new
   * roles), with the row as it was, so a failed publish can put it back.
   */
  readonly filled: {
    def: ContentTypeDef;
    before: Record<string, unknown>;
    /**
     * What an update publishes of the row: the addition put on the row as players have it,
     * never the owner's unpublished edits. Missing when there is nothing to publish (the
     * row was never published, or the addition changes nothing live).
     */
    published?: Record<string, unknown>;
  }[] = [];
  private readonly current = new Map<string, Map<string, Record<string, unknown>>>();
  /** With `dry`, nothing is written: the rows a part would write are listed here. */
  readonly planned: { def: ContentTypeDef; key: string }[] = [];
  private readonly known = new Map<string, Set<string>>();
  private readonly live = new Map<string, ReadonlyMap<string, Record<string, unknown>>>();
  /** Per type, the keys whose last save was the seed's: nobody has edited them since. */
  private readonly seedOwned = new Map<string, Set<string>>();
  /** Per type, every key this run wrote or would write, kept or not. */
  readonly wrote = new Map<string, Set<string>>();
  /** Seed rows taken out because the seed no longer has them (an update's leftovers). */
  readonly removed: { def: ContentTypeDef; key: string; before?: Record<string, unknown> }[] = [];

  constructor(
    readonly ctx: ModuleContext,
    readonly dry = false,
    /**
     * A new game's first seed replaces the starter rows other modules wrote (nothing is
     * edited yet). Every later write leaves rows that are there alone.
     */
    readonly overwrite = false,
  ) {}

  /**
   * The keys of a type's rows that are in the database now (loaded once): the drafts and the
   * published rows. A published row whose draft the owner deleted counts as there, so the
   * seed never brings it back over the owner's edit or their pending deletion.
   */
  async keys(def: ContentTypeDef): Promise<Set<string>> {
    let set = this.known.get(def.id);
    if (!set) {
      const rows = (await this.ctx.content.drafts(def)) as { row: Record<string, unknown> }[];
      const live = this.ctx.content.snapshot().all(def) as ReadonlyMap<
        string,
        Record<string, unknown>
      >;
      this.live.set(def.id, live);
      this.known.set(
        def.id,
        (set = new Set([...rows.map((r) => String(r.row[def.key])), ...live.keys()])),
      );
      this.current.set(def.id, new Map(rows.map((r) => [String(r.row[def.key]), r.row])));
    }
    return set;
  }

  /**
   * The keys of a type whose last save in the content audit was the seed's (loaded once): rows
   * nobody has changed since the seed wrote them, which an update may replace or take out.
   */
  async ownedBySeed(def: ContentTypeDef): Promise<Set<string>> {
    let set = this.seedOwned.get(def.id);
    if (set) return set;
    set = new Set<string>();
    const seen = new Set<string>();
    let beforeId: number | undefined;
    for (;;) {
      const page = await this.ctx.content.audit({
        contentType: def.id,
        limit: 1000,
        ...(beforeId === undefined ? {} : { beforeId }),
      });
      for (const e of page) {
        // Newest first: the first entry of a key is its last change.
        if (seen.has(e.key)) continue;
        seen.add(e.key);
        if (e.author === 'seed' && e.action === 'save') set.add(e.key);
      }
      if (page.length < 1000) break;
      beforeId = page[page.length - 1]!.id;
    }
    this.seedOwned.set(def.id, set);
    return set;
  }

  private noteWrote(def: ContentTypeDef, key: string | number): void {
    let set = this.wrote.get(def.id);
    if (!set) this.wrote.set(def.id, (set = new Set()));
    set.add(String(key));
  }

  /**
   * Takes out the seed's own rows of a type that this run did not write and that `belongs`
   * says are its to tidy (the objects, tiles and portals of a map it wrote again): an old
   * version's trees on a redrawn map. A row anyone has changed since the seed wrote it stays.
   */
  async sweep(
    def: ContentTypeDef,
    belongs: (row: Record<string, unknown>) => boolean,
  ): Promise<void> {
    if (this.dry || this.overwrite || !this.has(def)) return;
    const keys = await this.keys(def);
    const owned = await this.ownedBySeed(def);
    const wrote = this.wrote.get(def.id) ?? new Set<string>();
    for (const key of [...keys]) {
      if (wrote.has(key) || !owned.has(key)) continue;
      const row = this.current.get(def.id)?.get(key) ?? this.live.get(def.id)?.get(key);
      if (!row || !belongs(row)) continue;
      const draft = this.current.get(def.id)?.get(key);
      if (draft) await this.ctx.content.deleteDraft(def, key, { author: 'seed' });
      this.current.get(def.id)?.delete(key);
      keys.delete(key);
      this.removed.push({ def, key, ...(draft && { before: draft }) });
    }
  }

  /**
   * Puts a PNG in the asset store and lists it in the editor's asset library under `name`
   * and `tags` (E15), so the owner finds it in Assets, the Object creator and the icon
   * picker. Credit the art in the part's own folder, as for any art.
   */
  async putImage(data: Uint8Array, name: string, tags: string[] = []): Promise<StoredAsset> {
    return this.ctx.assets.put(data, 'image/png', { name, tags: ['seed', ...tags] });
  }

  /** The module that owns a content type: the part of its id before the dot. */
  private static owner(def: ContentTypeDef): string {
    return def.id.slice(0, def.id.indexOf('.'));
  }

  /** Whether the module that owns the type is loaded. */
  has(def: ContentTypeDef): boolean {
    const owner = Writer.owner(def);
    return owner === this.ctx.id || this.ctx.modules.has(owner);
  }

  async save(def: ContentTypeDef, row: Record<string, unknown>): Promise<void> {
    if (!this.has(def)) {
      this.skipped++;
      return;
    }
    const parsed = def.schema.parse(row) as Record<string, unknown>;
    const key = parsed[def.key] as string | number;
    this.noteWrote(def, key);
    if (this.dry) {
      this.planned.push({ def, key: String(key) });
      return;
    }
    // Content that is there is never overwritten: the editor may have changed it.
    const keys = await this.keys(def);
    const there = keys.has(String(key));
    if (there && !this.overwrite && (await this.ownedBySeed(def)).has(String(key))) {
      // The seed's own row, unchanged by anyone since: an update brings the new version of it
      // (owner, 15 November: the old maps stayed after an update).
      const before = this.current.get(def.id)?.get(String(key));
      const live = this.live.get(def.id)?.get(String(key));
      // A field this version leaves blank keeps what is there: another part fills it in (a
      // faction's capital comes with the capitals).
      const base = before ?? live;
      const next = base
        ? (def.schema.parse(fillBlanks(parsed, base)) as Record<string, unknown>)
        : parsed;
      // Compared as the schema reads them, keys in order: a row read back from the database
      // is the same row with its fields in another order.
      const want = canonical(next);
      const same = (a?: Record<string, unknown>) => {
        if (!a) return false;
        const read = def.schema.safeParse(a);
        return read.success && canonical(read.data as Record<string, unknown>) === want;
      };
      if (same(before) && (!live || same(live))) {
        this.kept++;
        return;
      }
      if (!same(before)) {
        await this.queue(def, next);
        this.current.get(def.id)?.set(String(key), next);
      }
      if (before) this.filled.push({ def, before, published: next });
      else this.created.push({ def, key });
      this.written++;
      return;
    }
    if (there && !this.overwrite) {
      // An update may add to a row a world already has (owner, 7 November: the island story
      // gave Nelly her quests role): blank fields take the seed's value and new roles are
      // added; every field that has a value, so every editor change, stays.
      const before = this.current.get(def.id)?.get(String(key));
      const merged = before ? fillBlanks(before, parsed) : undefined;
      if (before && merged && JSON.stringify(merged) !== JSON.stringify(before)) {
        // Saved under its own name: an addition to a row someone else has does not make it the
        // seed's to replace later.
        await this.ctx.content.saveDraft(def, merged as never, { author: ADDITION });
        this.current.get(def.id)!.set(String(key), merged);
        this.filled.push({
          def,
          before,
          published: this.onLive(def, key, (live) => fillBlanks(live, parsed)),
        });
        this.written++;
        return;
      }
      this.kept++;
      return;
    }
    await this.queue(def, parsed);
    keys.add(String(key));
    this.current.get(def.id)?.set(String(key), parsed);
    if (!there) this.created.push({ def, key });
    this.written++;
  }

  /**
   * The same addition on the row as players have it, when that is a change and fits the
   * schema; undefined when the row is not published or nothing would change there.
   */
  private onLive(
    def: ContentTypeDef,
    key: string | number,
    make: (live: Record<string, unknown>) => Record<string, unknown> | undefined,
  ): Record<string, unknown> | undefined {
    const live = this.live.get(def.id)?.get(String(key));
    if (!live) return undefined;
    const next = make(live);
    if (!next || JSON.stringify(next) === JSON.stringify(live)) return undefined;
    const parsed = def.schema.safeParse(next);
    return parsed.success ? (parsed.data as Record<string, unknown>) : undefined;
  }

  /**
   * Corrects a row the world has already, for a mistake of an earlier seed (the bow's arrows
   * needed level 10). `change` gets a copy of the row as the world has it and gives the
   * corrected row, or nothing when there is nothing to correct; it must change a field only
   * while it still holds the value the old seed wrote, so an editor change stays. A row that
   * is not there yet is left to `save`. Safe to run at every start.
   */
  async amend(
    def: ContentTypeDef,
    key: string | number,
    change: (row: Record<string, unknown>) => Record<string, unknown> | undefined,
  ): Promise<void> {
    if (this.dry || !this.has(def)) return;
    await this.keys(def);
    const before = this.current.get(def.id)?.get(String(key));
    if (!before) return;
    const next = change(structuredClone(before));
    if (!next || JSON.stringify(next) === JSON.stringify(before)) return;
    const parsed = def.schema.parse(next) as Record<string, unknown>;
    await this.ctx.content.saveDraft(def, parsed as never, { author: ADDITION });
    this.current.get(def.id)!.set(String(key), parsed);
    this.filled.push({
      def,
      before,
      published: this.onLive(def, key, (live) => change(structuredClone(live))),
    });
    this.written++;
  }

  /** The seed's own rows waiting to be written, many to a statement (`flush`). */
  private pending: { def: ContentTypeDef; row: Record<string, unknown> }[] = [];

  private async queue(def: ContentTypeDef, row: Record<string, unknown>): Promise<void> {
    this.pending.push({ def, row });
    if (this.pending.length >= 2000) await this.flush();
  }

  /** Writes the queued rows. The seed calls it after each part, before anything reads them. */
  async flush(): Promise<void> {
    if (this.pending.length === 0) return;
    const rows = this.pending;
    this.pending = [];
    await this.ctx.content.writeDrafts(rows, { author: 'seed' });
  }

  async saveAll(list: readonly Row[]): Promise<void> {
    for (const [def, row] of list) await this.save(def, row);
  }
}

/**
 * One part of the game: a block's content. Parts never touch another part's rows. The seed
 * adds each part once and records its `id`, so keep an id the same for good.
 */
export interface Part {
  /** A short name, the file's. */
  readonly id: string;
  write(w: Writer): Promise<void>;
  /**
   * Settings this part needs, written only the first time the part is added. Give other
   * modules' settings through their `seedSettings` and the opening's own through `own`;
   * both change only the keys given.
   */
  settings?(
    ctx: ModuleContext,
    own: (values: Partial<OpeningSettings>) => Promise<void>,
  ): Promise<void>;
}

const blank = (v: unknown): boolean =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

/**
 * A row as the world has it, with what the seed's version adds: fields that are blank take
 * the seed's value, and a `roles` list gains the roles it lacks. Fields with a value stay.
 */
export function fillBlanks(
  current: Record<string, unknown>,
  seed: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...current };
  for (const [k, v] of Object.entries(seed)) {
    const cur = current[k];
    if (blank(cur) && !blank(v)) out[k] = v;
    else if (k === 'roles' && Array.isArray(cur) && Array.isArray(v)) {
      const has = new Set(cur.map((r) => (r as { role?: string }).role));
      const extra = v.filter((r) => !has.has((r as { role?: string }).role));
      if (extra.length > 0) out[k] = [...cur, ...extra];
    }
  }
  return out;
}

/** A row as text with its keys in order at every depth, for comparing two copies of it. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => {
    // Bytes (a map chunk's tiles) as numbers, whether read back as a Buffer or written as bytes.
    if (ArrayBuffer.isView(v)) return Array.from(v as Uint8Array);
    const o = v as { type?: unknown; data?: unknown } | null;
    if (o && o.type === 'Buffer' && Array.isArray(o.data)) return o.data;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  });
}
