import type { EntityId, ModuleContext, Transaction } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { LootApi } from '@mmorpg/module-loot';
import type { StatusEffectsApi } from '@mmorpg/module-status-effects';
import type { SummonsApi } from '@mmorpg/module-summons';
import type { TargetingApi } from '@mmorpg/module-targeting';
import { eggs, species, type Species } from './content.js';
import { RARITIES, settingsSchema, type PetsSettings, type Rarity } from './settings.js';

export class PetFailure extends Error {
  constructor(
    readonly code: string,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
  }
}

/** An owned pet, as saved. */
export interface Pet {
  id: number;
  characterId: number;
  species: number;
  rarity: Rarity;
  name: string;
  /** The species' skill indexes it has. */
  skills: number[];
  slotsUsed: number;
  freeSlots: number;
  /** What its upgrades added, by stat. */
  bonus: Record<string, number>;
  summoned: boolean;
}

export interface UpgradeResult {
  ok: boolean;
  stat: string;
  amount: number;
  slotKept: boolean;
  freeSlot: boolean;
}

type Row = {
  id: number;
  character_id: number;
  species: number;
  rarity: string;
  name: string;
  skills: number[];
  slots_used: number;
  free_slots: number;
  bonus: Record<string, number>;
  summoned: boolean;
};

const toPet = (r: Row): Pet => ({
  id: r.id,
  characterId: r.character_id,
  species: r.species,
  rarity: r.rarity as Rarity,
  name: r.name,
  skills: r.skills,
  slotsUsed: r.slots_used,
  freeSlots: r.free_slots,
  bonus: r.bonus,
  summoned: r.summoned,
});

/** The stat source of a pet's modifiers on its owner. */
export const petSource = (petId: number): string => `pet:${petId}`;

/** A live pet: its owner, its entity and its skills' next use. */
interface Live {
  pet: Pet;
  entity: EntityId | null;
  ready: Map<number, number>;
  nextLoot: number;
}

/**
 * Pets (B7.9; owner, 9 November, TWOM's): an egg hatches into a species and a rarity by its
 * weights. One pet at a time is out: a `summons` follower that adds its stats to its owner, uses
 * its skills when they are ready (a buff on the owner, a debuff on the owner's target) and picks up
 * its owner's loot while the owner carries the Item Pouch or Gold Magnet. Upgrades use the
 * rarity's slots; a pet can be turned in for upgrade items.
 */
export class PetsService {
  private readonly live = new Map<number, Live>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => PetsSettings,
    private random: () => number = Math.random,
    private readonly clock: () => number = () => Date.now(),
  ) {}

  private api<T extends object>(id: string): T | undefined {
    return this.ctx.modules.api<T>(id);
  }
  private inv(): InventoryApi {
    return this.api<InventoryApi>('inventory')!;
  }
  private chars(): CharactersApi {
    return this.api<CharactersApi>('characters')!;
  }
  private speciesOf(id: number): Species {
    const s = this.ctx.content.snapshot().get(species, id);
    if (!s) throw new PetFailure('no_species', { species: id });
    return s;
  }
  private rarityIndex(r: Rarity): number {
    return RARITIES.indexOf(r);
  }

  /** A game's own settings, over what is stored (the opening's pets part). */
  async seedSettings(settings: Partial<PetsSettings>): Promise<void> {
    await this.ctx.settings.set({ ...(await this.ctx.settings.get(settingsSchema)), ...settings });
  }

  /** Replaces the random source (tests). */
  useRandom(fn: () => number): void {
    this.random = fn;
  }

  // ------------------------------------------------------------------ owned pets

  async list(characterId: number): Promise<Pet[]> {
    const rows = await this.ctx.db.query<Row>(
      'SELECT * FROM pets_owned WHERE character_id = $1 ORDER BY id',
      [characterId],
    );
    return rows.map(toPet);
  }

  async get(characterId: number, petId: number): Promise<Pet> {
    const [row] = await this.ctx.db.query<Row>(
      'SELECT * FROM pets_owned WHERE id = $1 AND character_id = $2',
      [petId, characterId],
    );
    if (!row) throw new PetFailure('no_pet');
    return toPet(row);
  }

  /** The upgrade slots a pet has in all: its rarity's and the free ones it won. */
  slotsOf(pet: Pet): number {
    return this.settings().slots[this.rarityIndex(pet.rarity)]! + pet.freeSlots;
  }

  /** The stats a pet gives its owner: its species' at its rarity's percent, plus upgrades. */
  statsOf(pet: Pet): Record<string, number> {
    const out: Record<string, number> = {};
    const pct = this.settings().statPercent[this.rarityIndex(pet.rarity)]! / 100;
    for (const s of this.speciesOf(pet.species).stats) {
      out[s.stat] = (out[s.stat] ?? 0) + Math.round(s.value * pct);
    }
    for (const [stat, v] of Object.entries(pet.bonus)) out[stat] = (out[stat] ?? 0) + v;
    return out;
  }

  // ------------------------------------------------------------------ hatching

  /** Picks what an egg hatches into by its weights. */
  roll(eggItem: number): { species: number; rarity: Rarity } {
    const egg = this.ctx.content.snapshot().get(eggs, eggItem);
    if (!egg) throw new PetFailure('not_egg');
    const total = egg.hatches.reduce((n, h) => n + h.weight, 0);
    let r = this.random() * total;
    for (const h of egg.hatches) {
      if ((r -= h.weight) < 0) return { species: h.species, rarity: h.rarity };
    }
    const last = egg.hatches[egg.hatches.length - 1]!;
    return { species: last.species, rarity: last.rarity };
  }

  /** The skills a new pet gets: every `always` one, then rolled ones up to its rarity's count. */
  rollSkills(s: Species, rarity: Rarity): number[] {
    const count = this.settings().skillCount[this.rarityIndex(rarity)]!;
    const out = s.skills.flatMap((k, i) => (k.always ? [i] : []));
    const rest = s.skills.flatMap((k, i) => (k.always ? [] : [i]));
    while (out.length < count && rest.length > 0) {
      out.push(rest.splice(Math.floor(this.random() * rest.length), 1)[0]!);
    }
    return out.sort((a, b) => a - b);
  }

  /** Hatches an egg (its item use takes the egg): a new pet for the character. */
  async hatch(characterId: number, eggItem: number, tx?: Transaction): Promise<Pet> {
    if (!this.settings().enabled) throw new PetFailure('off');
    const db = tx ?? this.ctx.db;
    const [{ n }] = (await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM pets_owned WHERE character_id = $1',
      [characterId],
    )) as [{ n: number }];
    if (n >= this.settings().maxPets) throw new PetFailure('too_many');
    const { species: id, rarity } = this.roll(eggItem);
    const s = this.speciesOf(id);
    const [row] = await db.query<Row>(
      `INSERT INTO pets_owned (character_id, species, rarity, skills)
       VALUES ($1, $2, $3, $4::jsonb) RETURNING *`,
      [characterId, id, rarity, JSON.stringify(this.rollSkills(s, rarity))],
    );
    return toPet(row!);
  }

  async rename(characterId: number, petId: number, name: string): Promise<void> {
    const clean = name.trim().slice(0, 16);
    if (clean.length === 0) throw new PetFailure('bad_name');
    await this.get(characterId, petId);
    const tag = this.settings().nameTag;
    if (tag > 0 && (await this.inv().count(characterId, tag)) < 1) throw new PetFailure('need_tag');
    await this.ctx.db.transaction(async (tx) => {
      if (tag > 0) {
        await this.inv().remove(characterId, tag, 1, { reason: 'pet-rename', other: 'gone', tx });
      }
      await tx.query('UPDATE pets_owned SET name = $1 WHERE id = $2', [clean, petId]);
    });
    if (tag > 0) await this.inv().changed(characterId);
    const l = this.live.get(characterId);
    if (l?.pet.id === petId) l.pet.name = clean;
  }

  // ------------------------------------------------------------------ out and in

  /** Brings a pet out (one at a time: another out goes back in). */
  async summon(characterId: number, petId: number): Promise<void> {
    if (!this.settings().enabled) throw new PetFailure('off');
    const pet = await this.get(characterId, petId);
    await this.ctx.db.query('UPDATE pets_owned SET summoned = (id = $2) WHERE character_id = $1', [
      characterId,
      petId,
    ]);
    this.takeIn(characterId);
    pet.summoned = true;
    this.live.set(characterId, { pet, entity: null, ready: new Map(), nextLoot: 0 });
    this.applyStats(characterId, pet);
    this.ensureOut(characterId);
  }

  /** Puts the character's pet back in. */
  async dismiss(characterId: number): Promise<void> {
    await this.ctx.db.query('UPDATE pets_owned SET summoned = false WHERE character_id = $1', [
      characterId,
    ]);
    this.takeIn(characterId);
  }

  /** The pet that is out, if any. */
  out(characterId: number): Pet | undefined {
    return this.live.get(characterId)?.pet;
  }

  private takeIn(characterId: number): void {
    const l = this.live.get(characterId);
    if (!l) return;
    this.live.delete(characterId);
    this.chars().stats.removeBySource(characterId, petSource(l.pet.id));
    if (l.entity !== null) this.api<SummonsApi>('summons')?.dismiss(l.entity);
  }

  private applyStats(characterId: number, pet: Pet): void {
    const stats = this.chars().stats;
    stats.removeBySource(characterId, petSource(pet.id));
    if (!stats.ifLoaded(characterId)) return;
    for (const [stat, value] of Object.entries(this.statsOf(pet))) {
      if (value !== 0) {
        stats.addModifier(characterId, { source: petSource(pet.id), stat, stage: 'flat', value });
      }
    }
  }

  /** Puts the pet's follower next to its owner when it has none (a new map, a login). */
  private ensureOut(characterId: number): void {
    const l = this.live.get(characterId);
    const owner = this.api<CombatApi>('combat')?.entityOf(characterId);
    const summons = this.api<SummonsApi>('summons');
    if (!l || owner === undefined || !summons) return;
    if (l.entity !== null && summons.summonsOf(owner).includes(l.entity)) return;
    const r = summons.summon(owner, this.speciesOf(l.pet.species).summon);
    l.entity = r.ok ? (r.entities[0] ?? null) : null;
  }

  /** On entering the world: the pet that was out comes out again. */
  async entered(characterId: number): Promise<void> {
    const [row] = await this.ctx.db.query<Row>(
      'SELECT * FROM pets_owned WHERE character_id = $1 AND summoned LIMIT 1',
      [characterId],
    );
    if (!row || !this.settings().enabled) return;
    const pet = toPet(row);
    this.live.set(characterId, { pet, entity: null, ready: new Map(), nextLoot: 0 });
    this.applyStats(characterId, pet);
    this.ensureOut(characterId);
  }

  left(characterId: number): void {
    this.takeIn(characterId);
  }

  // ------------------------------------------------------------------ what a pet does

  /** Each beat: back next to the owner, skills that are ready, one pickup. */
  async beat(): Promise<void> {
    const now = this.clock();
    for (const [characterId, l] of this.live) {
      try {
        this.ensureOut(characterId);
        this.useSkills(characterId, l, now);
      } catch (err) {
        this.ctx.log.warn('pets: a pet beat failed', { characterId, err: String(err) });
      }
      if (now >= l.nextLoot) {
        l.nextLoot = now + this.settings().lootEveryMs;
        await this.pickOne(characterId, l).catch(() => undefined);
      }
    }
  }

  /** Uses each of the pet's ready skills: a buff on its owner, a debuff on the owner's target. */
  useSkills(characterId: number, l: Live, now: number): string[] {
    const combat = this.api<CombatApi>('combat');
    const statuses = this.api<StatusEffectsApi>('status-effects');
    const owner = combat?.entityOf(characterId);
    if (!combat || !statuses || owner === undefined || combat.isDead(owner)) return [];
    const used: string[] = [];
    const s = this.speciesOf(l.pet.species);
    for (const i of l.pet.skills) {
      const k = s.skills[i];
      if (!k || (l.ready.get(i) ?? 0) > now) continue;
      let target: EntityId | undefined = owner;
      if (k.on === 'enemy') {
        target = this.api<TargetingApi>('targeting')?.selected(owner);
        if (target === undefined || combat.isDead(target) || !this.near(owner, target, k.range)) {
          continue;
        }
      }
      statuses.apply(target, k.status, { source: l.entity ?? owner });
      l.ready.set(i, now + k.cooldown_ms);
      used.push(k.status);
    }
    return used;
  }

  private near(a: EntityId, b: EntityId, range: number): boolean {
    const world = this.api<WorldApi>('core-world');
    const pa = world?.position(a);
    const pb = world?.position(b);
    return !!pa && !!pb && Math.hypot(pa.x - pb.x, pa.y - pb.y) <= range;
  }

  /** Picks up the nearest thing it may: items with the Item Pouch, gold with the Gold Magnet. */
  private async pickOne(characterId: number, l: Live): Promise<void> {
    const loot = this.api<LootApi>('loot');
    const world = this.api<WorldApi>('core-world');
    if (!loot || !world || l.entity === null) return;
    const at = world.position(l.entity);
    const space = world.spaceOf(l.entity);
    if (!at || !space) return;
    const { itemPouch, goldMagnet } = this.settings();
    const items = itemPouch === 0 || (await this.inv().count(characterId, itemPouch)) > 0;
    const gold = goldMagnet === 0 || (await this.inv().count(characterId, goldMagnet)) > 0;
    const now = this.clock();
    const mine = loot
      .groundIn(space.id)
      .filter(
        (g) =>
          !g.taking &&
          (g.stack ? items : gold) &&
          (g.owners.length === 0 || g.owners.includes(characterId) || g.freeAt <= now),
      )
      .sort((a, b) => Math.hypot(a.x - at.x, a.y - at.y) - Math.hypot(b.x - at.x, b.y - at.y));
    if (mine[0]) await loot.pickup(characterId, mine[0].id, { at });
  }

  // ------------------------------------------------------------------ upgrades

  /**
   * One upgrade (owner: +1, +2 or +3 for 1, 3 or 6 upgrade items, a random stat, 50%). It uses a
   * slot, unless it fails and a slot-saving item is used; a support item raises the chance. A
   * working upgrade may win a free extra slot.
   */
  async upgrade(
    characterId: number,
    petId: number,
    size: 1 | 2 | 3,
    options: { support?: boolean; saver?: boolean } = {},
  ): Promise<UpgradeResult> {
    const st = this.settings();
    if (!st.enabled || st.upgradeItem === 0) throw new PetFailure('off');
    if (![1, 2, 3].includes(size)) throw new PetFailure('bad_size');
    const pet = await this.get(characterId, petId);
    if (pet.slotsUsed >= this.slotsOf(pet)) throw new PetFailure('no_slots');
    const support = !!options.support && st.supportEnabled && st.supportItem > 0;
    const saver = !!options.saver && st.saverEnabled && st.saverItem > 0;
    const cost = st.upgradeCost[size - 1]!;
    const inv = this.inv();
    if ((await inv.count(characterId, st.upgradeItem)) < cost) {
      throw new PetFailure('need_items', { count: cost });
    }
    if (support && (await inv.count(characterId, st.supportItem)) < 1) {
      throw new PetFailure('need_support');
    }
    if (saver && (await inv.count(characterId, st.saverItem)) < 1)
      throw new PetFailure('need_saver');
    const ok = this.random() * 100 < st.successPercent + (support ? st.supportPercent : 0);
    const stat = st.upgradeStats[Math.floor(this.random() * st.upgradeStats.length)] ?? 'str';
    const freeSlot = ok && this.random() * 100 < st.freePercent;
    const slotKept = !ok && saver;
    const reason = { reason: 'pet-upgrade', other: 'gone' };
    await this.ctx.db.transaction(async (tx) => {
      const take = async (item: number, n: number) => {
        await inv.remove(characterId, item, n, { ...reason, tx });
      };
      await take(st.upgradeItem, cost);
      if (support) await take(st.supportItem, 1);
      if (saver && !ok) await take(st.saverItem, 1);
      const bonus = { ...pet.bonus };
      if (ok) bonus[stat] = (bonus[stat] ?? 0) + size;
      await tx.query(
        `UPDATE pets_owned SET slots_used = slots_used + $2, free_slots = free_slots + $3,
         bonus = $4::jsonb WHERE id = $1`,
        [petId, slotKept ? 0 : 1, freeSlot ? 1 : 0, JSON.stringify(bonus)],
      );
      pet.bonus = bonus;
    });
    await inv.changed(characterId);
    const l = this.live.get(characterId);
    if (l?.pet.id === petId) {
      l.pet = await this.get(characterId, petId);
      this.applyStats(characterId, l.pet);
    }
    return { ok, stat, amount: ok ? size : 0, slotKept, freeSlot };
  }

  /** Turns a pet in for upgrade items (owner: "turn a pet in for an upgrade item"). */
  async turnIn(characterId: number, petId: number): Promise<number> {
    const st = this.settings();
    if (!st.enabled || st.upgradeItem === 0) throw new PetFailure('off');
    const pet = await this.get(characterId, petId);
    const count = st.turnInItems[this.rarityIndex(pet.rarity)]!;
    if (this.live.get(characterId)?.pet.id === petId) this.takeIn(characterId);
    await this.ctx.db.transaction(async (tx) => {
      await tx.query('DELETE FROM pets_owned WHERE id = $1', [petId]);
      if (count > 0) {
        await this.inv().add(characterId, [{ item: st.upgradeItem, quantity: count }], {
          reason: 'pet-turn-in',
          other: 'made',
          tx,
        });
      }
    });
    await this.inv().changed(characterId);
    return count;
  }

  async purged(characterId: number): Promise<void> {
    this.takeIn(characterId);
    await this.ctx.db.query('DELETE FROM pets_owned WHERE character_id = $1', [characterId]);
  }
}
