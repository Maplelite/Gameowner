import type { ConditionNode, ContentSnapshot, ModuleContext } from '@mmorpg/sdk';
import { statDefs, type CharactersApi } from '@mmorpg/module-characters';
import { jobs } from '@mmorpg/module-classes';
import type { LookPatch, PaperdollApi } from '@mmorpg/module-paperdoll';
import { Collection } from './collection.js';
import { ItemFailure } from './errors.js';
import {
  grades,
  itemDefs,
  itemSets,
  tokens,
  useDefs,
  type GradeDef,
  type ItemDef,
  type SetDef,
  type TokenDef,
  type UseDef,
} from './content.js';
import { lowestGrade, pickGrade, rollStats, type RolledStat } from './roll.js';
import type { ItemSettings } from './settings.js';

/** An item as it is made (dropped, crafted, given): its grade and its rolled stats. */
export interface RolledItem {
  item: number;
  grade: string;
  stats: RolledStat[];
}

/** The modifier source of a set's bonuses: one per set, so removing them is exact. */
export const setSource = (key: string) => `set:${key}`;

/** Costumes draw over equipment (inventory's source goes below this) and under GM looks. */
export const COSTUME_PRIORITY = 200;

/** What comes from the active content version, worked out once per version. */
interface Cache {
  snapshot: ContentSnapshot;
  grades: GradeDef[];
  /** Stats kept in hundredths. */
  decimal: Set<string>;
  /** The set each piece belongs to. */
  setOf: Map<number, SetDef>;
}

/**
 * Items at play (design 12): definitions from the active content version, the stat roll
 * of each item made, what each character wears (inventory tells, B6.2), the weapon type that
 * gives combat (Review D29), set bonuses, equip requirements as conditions, costumes as a
 * paperdoll look source, and the collection list with the shared wardrobe.
 */
export class ItemsService {
  readonly collection: Collection;
  private cache: Cache | undefined;
  /** Per character in the world: slot to item id, as inventory reports it. */
  private readonly worn = new Map<number, Map<string, number>>();
  /** Per character: slot to the item instance on it, when the item events said which. */
  private readonly instances = new Map<number, Map<string, number>>();
  /** Per character: the set bonuses on it now, by set, as the modifiers they added. */
  private readonly sets = new Map<number, Map<string, string>>();

  constructor(
    private readonly ctx: ModuleContext,
    settings: () => ItemSettings,
    private readonly random: () => number = Math.random,
  ) {
    this.collection = new Collection(ctx, settings, (id) => this.refreshLook(id));
  }

  private characters(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  private content(): Cache {
    const snapshot = this.ctx.content.snapshot();
    if (this.cache?.snapshot !== snapshot) {
      const setOf = new Map<number, SetDef>();
      for (const s of snapshot.all(itemSets).values()) {
        for (const p of s.pieces) setOf.set(p, s);
      }
      this.cache = {
        snapshot,
        grades: [...snapshot.all(grades).values()],
        decimal: new Set(
          [...snapshot.all(statDefs).values()]
            .filter((s) => s.value_type === 'decimal')
            .map((s) => s.key),
        ),
        setOf,
      };
    }
    return this.cache;
  }

  /** An item definition of the active content version. */
  item(id: number): ItemDef | undefined {
    return this.ctx.content.snapshot().get(itemDefs, id);
  }

  /**
   * When one of this item made at `now` goes (B6.3b), in epoch milliseconds: its date, or
   * `expires_after_s` seconds from now. Undefined: it does not expire. Inventory stamps
   * every instance with it, so a later change of the definition never moves a held item.
   */
  expiryFor(def: ItemDef, now = Date.now()): number | undefined {
    if (def.expires_at) {
      const at = Date.parse(def.expires_at);
      if (!Number.isNaN(at)) return at;
    }
    return def.expires_after_s > 0 ? now + def.expires_after_s * 1000 : undefined;
  }

  /** A token of the active content version (B6.3b). */
  token(key: string): TokenDef | undefined {
    return this.ctx.content.snapshot().get(tokens, key);
  }

  /** Every token, in their order. */
  allTokens(): TokenDef[] {
    return [...this.ctx.content.snapshot().all(tokens).values()].sort(
      (a, b) => a.sort_order - b.sort_order || a.key.localeCompare(b.key),
    );
  }

  /** How an item is used (inventory runs it, B6.3), or undefined when it has no use. */
  useOf(id: number): UseDef | undefined {
    const def = this.item(id);
    return def?.use ? this.ctx.content.snapshot().get(useDefs, def.use) : undefined;
  }

  /**
   * Makes one item: its grade (the definition's when it has one, else the one asked for,
   * else one by drop weight for gear and the lowest for the rest) and every stat rolled
   * once, which the item keeps (inventory stores them in `inventory_item_stats`). Loot,
   * crafting, rewards and GM gives all call this.
   */
  roll(id: number, options: { grade?: string; random?: () => number } = {}): RolledItem {
    const def = this.item(id);
    if (!def) throw new ItemFailure('unknown_item', { item: id });
    const random = options.random ?? this.random;
    const { grades: all, decimal } = this.content();
    if (options.grade !== undefined && !all.some((g) => g.key === options.grade)) {
      throw new ItemFailure('unknown_grade', { grade: options.grade });
    }
    const grade =
      def.grade ||
      options.grade ||
      (def.kind === 'equipment' ? pickGrade(all, random) : lowestGrade(all))?.key ||
      '';
    return { item: id, grade, stats: rollStats(def.stats, random, decimal) };
  }

  /**
   * What a character wears, slot by slot, as inventory reports it as the character enters
   * the world (B6.2); `equip` then follows each change. Set bonuses and costume looks follow.
   */
  wear(characterId: number, slots: Readonly<Record<string, number>>): void {
    const before = this.worn.get(characterId);
    this.worn.set(characterId, new Map(Object.entries(slots)));
    this.instances.delete(characterId);
    this.changed(characterId, [...(before?.values() ?? []), ...Object.values(slots)]);
  }

  /**
   * One slot changed: an item put on it, or null for nothing (`item.equipped` comes here
   * with its instance).
   */
  equip(characterId: number, slot: string, itemId: number | null, instanceId?: number): void {
    let slots = this.worn.get(characterId);
    if (!slots) this.worn.set(characterId, (slots = new Map()));
    let instances = this.instances.get(characterId);
    if (instanceId !== undefined && itemId !== null) {
      if (!instances) this.instances.set(characterId, (instances = new Map()));
      instances.set(slot, instanceId);
    } else {
      instances?.delete(slot);
    }
    const before = slots.get(slot);
    if (before === (itemId ?? undefined)) return;
    if (itemId === null) slots.delete(slot);
    else slots.set(slot, itemId);
    this.changed(characterId, [before, itemId ?? undefined]);
  }

  /**
   * An item taken off a slot (`item.unequipped`). The slot empties only while that item
   * (and that instance, when known) is still on it, so a swap told in either order ends
   * with the new item worn.
   */
  unequip(characterId: number, slot: string, itemId: number, instanceId?: number): void {
    if (this.worn.get(characterId)?.get(slot) !== itemId) return;
    const on = this.instances.get(characterId)?.get(slot);
    if (on !== undefined && instanceId !== undefined && on !== instanceId) return;
    this.equip(characterId, slot, null);
  }

  /** What a character wears, slot by slot. */
  wornBy(characterId: number): Record<string, number> {
    return Object.fromEntries(this.worn.get(characterId) ?? []);
  }

  private changed(characterId: number, items: (number | undefined)[]): void {
    this.applySets(characterId);
    if (items.some((id) => id !== undefined && this.item(id)?.kind === 'costume')) {
      this.refreshLook(characterId);
    }
  }

  /**
   * The weapon type a character holds (characters' `equipment.weapon`, Review D29): that of
   * the first worn item that names one. undefined is bare hands.
   */
  weapon(characterId: number): string | undefined {
    for (const id of this.worn.get(characterId)?.values() ?? []) {
      const type = this.item(id)?.weapon_type;
      if (type) return type;
    }
    return undefined;
  }

  /**
   * Puts each set's bonuses for the pieces worn on the character (source `set:<key>`) and
   * takes off those no longer reached. Each piece counts once, however many are worn.
   * Nothing while its stats are not loaded: the load puts them on. `again` puts every bonus
   * on afresh (the stats loaded, or the content changed).
   */
  applySets(characterId: number, again = false): void {
    const stats = this.characters().stats;
    if (!stats.ifLoaded(characterId)) return;
    const { setOf } = this.content();
    const count = new Map<SetDef, number>();
    for (const id of new Set(this.worn.get(characterId)?.values() ?? [])) {
      const set = setOf.get(id);
      if (set) count.set(set, (count.get(set) ?? 0) + 1);
    }
    const before = this.sets.get(characterId) ?? new Map<string, string>();
    const now = new Map<string, string>();
    for (const [set, pieces] of count) {
      const modifiers = set.bonuses.filter((b) => b.pieces <= pieces).flatMap((b) => b.modifiers);
      if (modifiers.length === 0) continue;
      const shown = JSON.stringify(modifiers);
      now.set(set.key, shown);
      if (!again && before.get(set.key) === shown) continue;
      const source = setSource(set.key);
      stats.removeBySource(characterId, source);
      for (const m of modifiers) stats.addModifier(characterId, { source, ...m });
    }
    for (const key of before.keys()) {
      if (!now.has(key)) stats.removeBySource(characterId, setSource(key));
    }
    this.sets.set(characterId, now);
  }

  /** Every bonus again for the characters in the world (a new content version). */
  reapply(): void {
    for (const id of this.worn.keys()) this.applySets(id, true);
    this.collection.reapply();
  }

  /**
   * An item's requirements as one condition (owner, equip-stat-requirements: MapleStory's
   * level, class and stats), which inventory checks at equip and use: `characters.level`,
   * `classes.job` (the job or one that branches from it), `items.job-weapon` for a weapon
   * when classes is on (the job's weapon types), `items.stat` for each minimum, and the
   * item's own condition. null when it needs nothing.
   */
  requirementOf(def: ItemDef): ConditionNode | null {
    const all: ConditionNode[] = [];
    if (def.level > 0) all.push({ condition: 'characters.level', params: { min: def.level } });
    if (def.jobs.length > 0) {
      all.push({ condition: 'classes.job', params: { jobs: def.jobs, descendants: true } });
    }
    if (def.weapon_type && this.ctx.modules.has('classes')) {
      all.push({ condition: 'items.job-weapon', params: { weapon_type: def.weapon_type } });
    }
    for (const s of def.stat_minimums) {
      all.push({ condition: 'items.stat', params: { stat: s.stat, min: s.min } });
    }
    if (def.requirement) all.push(def.requirement);
    return all.length > 0 ? { all } : null;
  }

  /**
   * Whether a character's job can use a weapon type (classes' `weapons`, design 12): the
   * nearest job up its tree that lists weapon types decides, and with none listed any
   * weapon goes. Without classes there are no job rules. false when its stats are not loaded.
   */
  jobCanUse(characterId: number, weaponType: string): boolean {
    const jobId = this.characters().stats.ifLoaded(characterId)?.jobId;
    if (jobId === undefined) return false;
    if (!this.ctx.modules.has('classes')) return true;
    const snapshot = this.ctx.content.snapshot();
    let job = snapshot.get(jobs, jobId);
    for (let depth = 0; job && depth < 64; depth++) {
      if (job.weapons.length > 0) return job.weapons.includes(weaponType);
      job = job.parent === null ? undefined : snapshot.get(jobs, job.parent);
    }
    return true;
  }

  /** Whether a character (stats loaded) meets an item's requirements now. */
  meets(characterId: number, itemId: number): boolean {
    const def = this.item(itemId);
    if (!def) return false;
    const node = this.requirementOf(def);
    return node === null || this.ctx.conditions.evaluate(node, null, { data: { characterId } });
  }

  /**
   * The costume look source (design 4 and 12): worn costumes (from inventory's slots, then
   * the wardrobe) put their parts on their layers, over equipment.
   */
  async look(characterId: number): Promise<LookPatch | undefined> {
    const snapshot = this.ctx.content.snapshot();
    const ids = [
      ...(this.worn.get(characterId)?.values() ?? []),
      ...(await this.collection.wornCostumes(characterId)),
    ];
    let patch: LookPatch | undefined;
    for (const id of ids) {
      const def = snapshot.get(itemDefs, id);
      if (def?.kind !== 'costume') continue;
      patch ??= {};
      for (const l of def.look) {
        patch[l.layer] = l.part ? { part: l.part, ...(l.palette && { palette: l.palette }) } : null;
      }
    }
    return patch;
  }

  /** Builds the character's look again when paperdoll is on (a costume put on or off). */
  refreshLook(characterId: number): void {
    const paperdoll = this.ctx.modules.api<PaperdollApi>('paperdoll');
    void paperdoll
      ?.refresh(characterId)
      .catch((err: unknown) =>
        this.ctx.log.error('refreshing a look failed', { characterId, err: String(err) }),
      );
  }

  /** A character's stats loaded: set and collection bonuses go back on. */
  async onLoad(characterId: number): Promise<void> {
    this.applySets(characterId, true);
    await this.collection.load(characterId);
  }

  /** The character left the world: what it wore and its bonuses went with it. */
  forget(characterId: number): void {
    this.worn.delete(characterId);
    this.instances.delete(characterId);
    this.sets.delete(characterId);
    this.collection.forget(characterId);
  }
}
