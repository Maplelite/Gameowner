import type { ModuleContext, Queryable } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import { collections, itemDefs, type CollectionDef } from './content.js';
import { ItemFailure } from './errors.js';
import { collectionMessage, wardrobeMessage } from './messages.js';
import type { ItemSettings } from './settings.js';

/** The modifier source of a completed category's bonuses. */
export const collectionSource = (key: string) => `collection:${key}`;

/** One category of the collection list as a player sees it. */
export interface CategoryProgress {
  key: string;
  items: number[];
  complete: boolean;
}

type Lists = Map<string, Set<number>>;

/** Whose list a character's hand-ins go on. */
interface Owner {
  table: 'items_collected' | 'items_account_collected';
  column: 'character_id' | 'account_id';
  id: number;
}

/**
 * The collection list and the shared wardrobe (design 12, 5.2.5; owner,
 * collection-uses-items). A hand-in records an item in a category; inventory uses the item
 * up in the same transaction (B6.2). A completed category's bonuses go on as stat
 * modifiers. The list is the character's, or the account's when `collectionScope` says so.
 * Costumes handed in go to the account's wardrobe, where each of its characters can wear
 * them as looks.
 */
export class Collection {
  /** Per character whose stats are loaded: category to the items handed in. */
  private readonly lists = new Map<number, Lists>();
  /** Per character: the categories whose bonuses are on it, as the modifiers they added. */
  private readonly applied = new Map<number, Map<string, string>>();
  /** Per character: the wardrobe costumes it wears, once read. */
  private readonly worn = new Map<number, number[]>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => ItemSettings,
    private readonly refreshLook: (characterId: number) => void,
  ) {}

  private characters(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  private async accountOf(characterId: number): Promise<number> {
    const chars = this.characters();
    return (
      chars.stats.ifLoaded(characterId)?.accountId ?? (await chars.service.accountOf(characterId))
    );
  }

  private async owner(characterId: number): Promise<Owner> {
    if (this.settings().collectionScope === 'account') {
      return {
        table: 'items_account_collected',
        column: 'account_id',
        id: await this.accountOf(characterId),
      };
    }
    return { table: 'items_collected', column: 'character_id', id: characterId };
  }

  private async read(characterId: number, q: Queryable = this.ctx.db): Promise<Lists> {
    const o = await this.owner(characterId);
    const rows = await q.query<{ category: string; item_id: number }>(
      `SELECT category, item_id FROM ${o.table} WHERE ${o.column} = $1`,
      [o.id],
    );
    const lists: Lists = new Map();
    for (const r of rows) {
      let got = lists.get(r.category);
      if (!got) lists.set(r.category, (got = new Set()));
      got.add(r.item_id);
    }
    return lists;
  }

  /** The categories of the active content version, in their order. */
  private categories(): CollectionDef[] {
    return [...this.ctx.content.snapshot().all(collections).values()].sort(
      (a, b) => a.sort_order - b.sort_order || a.key.localeCompare(b.key),
    );
  }

  /** Whether a character's stats are loaded: only then is anything kept for it here. */
  private loaded(characterId: number): boolean {
    return this.characters().stats.ifLoaded(characterId) !== undefined;
  }

  /** A character's stats loaded: its list is read once and completed bonuses go on. */
  async load(characterId: number): Promise<void> {
    const lists = await this.read(characterId);
    // It left the world while the list was read: nothing is kept, as forget() ran.
    if (!this.loaded(characterId)) return;
    this.lists.set(characterId, lists);
    this.apply(characterId, true);
  }

  /**
   * After the caller's transaction commits (`collect` or `addToWardrobe` with `tx`): every
   * loaded character on the same list reads it again, bonuses follow, and their clients get
   * the list and the wardrobe. A transaction that rolled back needs nothing: memory and
   * clients do not change until this.
   */
  async reload(characterId: number): Promise<void> {
    const sharing = await this.sharing(characterId, await this.owner(characterId));
    for (const id of new Set([characterId, ...sharing])) {
      if (this.lists.has(id)) await this.load(id);
      this.send(id, true);
    }
  }

  /** Every loaded character's list again, sent to its client (the scope setting changed). */
  async reloadAll(): Promise<void> {
    const ids = [...this.lists.keys()];
    await Promise.all(ids.map((id) => this.load(id)));
    for (const id of ids) this.send(id, false);
  }

  /** Bonuses again for every loaded character (a new content version). */
  reapply(): void {
    for (const id of this.lists.keys()) this.apply(id, true);
  }

  /**
   * Puts each completed category's bonuses on (source `collection:<key>`) and takes off
   * those of categories no longer complete; `again` puts every one on afresh.
   */
  private apply(characterId: number, again = false): void {
    const stats = this.characters().stats;
    const lists = this.lists.get(characterId);
    if (!lists || !stats.ifLoaded(characterId)) return;
    const before = this.applied.get(characterId) ?? new Map<string, string>();
    const now = new Map<string, string>();
    for (const c of this.categories()) {
      if (c.bonuses.length === 0 || !complete(c, lists.get(c.key))) continue;
      const shown = JSON.stringify(c.bonuses);
      now.set(c.key, shown);
      if (!again && before.get(c.key) === shown) continue;
      const source = collectionSource(c.key);
      stats.removeBySource(characterId, source);
      for (const m of c.bonuses) stats.addModifier(characterId, { source, ...m });
    }
    for (const key of before.keys()) {
      if (!now.has(key)) stats.removeBySource(characterId, collectionSource(key));
    }
    this.applied.set(characterId, now);
  }

  /** Whether a loaded character has completed a category (the `items.collected` condition). */
  completed(characterId: number, category: string): boolean {
    const def = this.ctx.content.snapshot().get(collections, category);
    return def !== undefined && complete(def, this.lists.get(characterId)?.get(category));
  }

  /** Every category with what the character (or its account) handed in so far. */
  async progress(characterId: number): Promise<CategoryProgress[]> {
    const lists = this.lists.get(characterId) ?? (await this.read(characterId));
    return this.categories().map((c) => {
      const got = lists.get(c.key);
      return {
        key: c.key,
        items: c.items.filter((i) => got?.has(i)),
        complete: complete(c, got),
      };
    });
  }

  /**
   * Records an item handed in to a category. inventory removes the item (it is used up)
   * in the same transaction `tx`, so a refusal here, thrown before anything is written,
   * keeps it: an unknown category, an item the category does not list, or one already
   * handed in. A costume goes to the account's wardrobe too. With `tx`, only the database
   * changes: the caller calls `reload` after the commit, so bonuses and clients never show
   * a hand-in that rolled back. Without it, they follow at once.
   */
  async collect(
    characterId: number,
    category: string,
    itemId: number,
    options: { tx?: Queryable } = {},
  ): Promise<{ completed: boolean }> {
    const snapshot = this.ctx.content.snapshot();
    const def = snapshot.get(collections, category);
    if (!def) throw new ItemFailure('unknown_category', { category });
    if (!def.items.includes(itemId)) {
      throw new ItemFailure('not_in_category', { category, item: itemId });
    }
    const q = options.tx ?? this.ctx.db;
    const o = await this.owner(characterId);
    const added = await q.query(
      `INSERT INTO ${o.table} (${o.column}, category, item_id) VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING RETURNING item_id`,
      [o.id, category, itemId],
    );
    if (added.length === 0) throw new ItemFailure('already_collected', { category, item: itemId });
    const costume = snapshot.get(itemDefs, itemId)?.kind === 'costume';
    if (costume) {
      await q.query(
        'INSERT INTO items_wardrobe (account_id, item_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [await this.accountOf(characterId), itemId],
      );
    }
    if (options.tx) {
      // The caller's transaction can still roll back: memory and clients wait for `reload`.
      return { completed: complete(def, (await this.read(characterId, q)).get(category)) };
    }
    // Every loaded character on the same list sees it at once.
    for (const id of await this.sharing(characterId, o)) {
      const lists = this.lists.get(id);
      if (!lists) continue;
      let got = lists.get(category);
      if (!got) lists.set(category, (got = new Set()));
      got.add(itemId);
      this.apply(id);
      this.send(id, costume);
    }
    const got =
      this.lists.get(characterId)?.get(category) ?? (await this.read(characterId)).get(category);
    return { completed: complete(def, got) };
  }

  /** The loaded characters whose list is this owner's. */
  private async sharing(characterId: number, o: Owner): Promise<number[]> {
    if (o.column === 'character_id') return this.lists.has(characterId) ? [characterId] : [];
    const stats = this.characters().stats;
    return [...this.lists.keys()].filter((id) => stats.ifLoaded(id)?.accountId === o.id);
  }

  // ---------------------------------------------------------------- the shared wardrobe

  /** The account's wardrobe and the costumes from it this character wears. */
  async wardrobe(characterId: number): Promise<{ owned: number[]; worn: number[] }> {
    const rows = await this.ctx.db.query<{ item_id: number }>(
      'SELECT item_id FROM items_wardrobe WHERE account_id = $1 ORDER BY item_id',
      [await this.accountOf(characterId)],
    );
    return { owned: rows.map((r) => r.item_id), worn: await this.wornCostumes(characterId) };
  }

  /**
   * Puts a costume in the account's wardrobe without a category (a costume handed in on
   * its own); inventory uses the item up in the same transaction. Refuses what is not a
   * costume and a costume already there, before writing. With `tx`, the client hears of
   * it at `reload`, after the commit.
   */
  async addToWardrobe(
    characterId: number,
    itemId: number,
    options: { tx?: Queryable } = {},
  ): Promise<void> {
    if (this.ctx.content.snapshot().get(itemDefs, itemId)?.kind !== 'costume') {
      throw new ItemFailure('not_costume', { item: itemId });
    }
    const added = await (options.tx ?? this.ctx.db).query(
      `INSERT INTO items_wardrobe (account_id, item_id) VALUES ($1, $2)
       ON CONFLICT DO NOTHING RETURNING item_id`,
      [await this.accountOf(characterId), itemId],
    );
    if (added.length === 0) throw new ItemFailure('already_owned', { item: itemId });
    if (!options.tx) this.send(characterId, true);
  }

  /** The wardrobe costumes a character wears (kept in memory while its stats are loaded). */
  async wornCostumes(characterId: number): Promise<number[]> {
    let worn = this.worn.get(characterId);
    if (!worn) {
      const rows = await this.ctx.db.query<{ item_id: number }>(
        'SELECT item_id FROM items_wardrobe_worn WHERE character_id = $1 ORDER BY item_id',
        [characterId],
      );
      worn = rows.map((r) => r.item_id);
      if (this.loaded(characterId)) this.worn.set(characterId, worn);
    }
    return worn;
  }

  /**
   * Puts a wardrobe costume on (taking off the worn ones that share a layer with it) or
   * takes it off. Refuses a costume the account's wardrobe does not hold. Returns what the
   * character wears from the wardrobe now.
   */
  async wearCostume(characterId: number, itemId: number, on: boolean): Promise<number[]> {
    const snapshot = this.ctx.content.snapshot();
    const def = snapshot.get(itemDefs, itemId);
    if (on) {
      if (def?.kind !== 'costume') throw new ItemFailure('not_costume', { item: itemId });
      const [owned] = await this.ctx.db.query(
        'SELECT 1 FROM items_wardrobe WHERE account_id = $1 AND item_id = $2',
        [await this.accountOf(characterId), itemId],
      );
      if (!owned) throw new ItemFailure('not_owned', { item: itemId });
    }
    const layers = new Set(def?.look.map((l) => l.layer) ?? []);
    const off = (await this.wornCostumes(characterId)).filter(
      (id) =>
        id === itemId ||
        (on && (snapshot.get(itemDefs, id)?.look ?? []).some((l) => layers.has(l.layer))),
    );
    const worn = await this.ctx.db.transaction(async (tx) => {
      await tx.query(
        'DELETE FROM items_wardrobe_worn WHERE character_id = $1 AND item_id = ANY($2)',
        [characterId, off],
      );
      if (on) {
        await tx.query(
          'INSERT INTO items_wardrobe_worn (character_id, item_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [characterId, itemId],
        );
      }
      const rows = await tx.query<{ item_id: number }>(
        'SELECT item_id FROM items_wardrobe_worn WHERE character_id = $1 ORDER BY item_id',
        [characterId],
      );
      return rows.map((r) => r.item_id);
    });
    // It may have left the world during the write: keep nothing for it then.
    if (this.loaded(characterId)) this.worn.set(characterId, worn);
    else this.worn.delete(characterId);
    this.refreshLook(characterId);
    this.send(characterId, true);
    return worn;
  }

  /** Sends the character's client its list (and the wardrobe, when it changed). */
  send(characterId: number, wardrobe: boolean): void {
    const conns = this.ctx.connections.list().filter((c) => c.session.characterId === characterId);
    if (conns.length === 0) return;
    void (async () => {
      const categories = await this.progress(characterId);
      const shown = wardrobe ? await this.wardrobe(characterId) : undefined;
      for (const conn of conns) {
        conn.send(collectionMessage, { categories });
        if (shown) conn.send(wardrobeMessage, shown);
      }
    })().catch((err: unknown) =>
      this.ctx.log.error('sending the collection failed', { characterId, err: String(err) }),
    );
  }

  /** The character left the world. */
  forget(characterId: number): void {
    this.lists.delete(characterId);
    this.applied.delete(characterId);
    this.worn.delete(characterId);
  }

  /** `character.purged`: its own list and what it wore from the wardrobe. */
  async purgeCharacter(characterId: number): Promise<void> {
    await this.ctx.db.query('DELETE FROM items_collected WHERE character_id = $1', [characterId]);
    await this.ctx.db.query('DELETE FROM items_wardrobe_worn WHERE character_id = $1', [
      characterId,
    ]);
    this.forget(characterId);
  }

  /** `account.purged`: the account's list and wardrobe. */
  async purgeAccount(accountId: number): Promise<void> {
    await this.ctx.db.query('DELETE FROM items_account_collected WHERE account_id = $1', [
      accountId,
    ]);
    await this.ctx.db.query('DELETE FROM items_wardrobe WHERE account_id = $1', [accountId]);
  }
}

const complete = (def: CollectionDef, got: Set<number> | undefined) =>
  def.items.length > 0 && def.items.every((i) => got?.has(i));
