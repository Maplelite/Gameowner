import type {
  Connection,
  ContentSnapshot,
  EntityId,
  MessageDef,
  ModuleContext,
  Transaction,
} from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { WorldApi } from '@mmorpg/module-core-world';
import {
  InventoryFailure,
  refusalKey,
  type InventoryApi,
  type ItemStack,
} from '@mmorpg/module-inventory';
import { grades, ItemFailure, type ItemsApi } from '@mmorpg/module-items';
import { lootTables } from './content.js';
import { LootFailure } from './errors.js';
import {
  gainedMessage,
  goneMessage,
  groundMessage,
  refusedMessage,
  type GroundView,
} from './messages.js';
import { Rates, type RateSource } from './rates.js';
import { Registry } from './registry.js';
import { levelGapPercent, rollTables, splitByDamage, tablesFor, type Drop } from './rolls.js';
import type { LootSettings } from './settings.js';

/**
 * A kill to reward (design 2.10.3): mobs calls `killed` with what its monster is, and the
 * damage shares from `entity.killed`. A boss block or any other module may call it too.
 */
export interface Kill {
  spaceId: string;
  /** Where the body lies: the drops land around it. */
  at: { x: number; y: number };
  /** What it was, for the EXP award's source: `mob:12`. */
  source: string;
  level: number;
  exp: number;
  /** The loot table it names; empty for none (shared tables still roll). */
  table: string;
  /** Its family (mobs' `pack`), for tables shared by a family. */
  family: string;
  killer: EntityId | null;
  /** Damage dealt by each attacker, as `entity.killed` gives it. */
  contributors: readonly { entity: EntityId; damage: number }[];
  /**
   * Nothing drops and no gold: town guards did most of the damage, so tagging a monster and
   * leading it to the guards is no safe farm (B7.1b). The EXP is still split by damage.
   */
  noDrops?: boolean;
}

/** Who did what to a kill: its characters' damage, most first, and all the damage dealt. */
export interface Credit {
  spaceId: string;
  shares: { characterId: number; damage: number }[];
  /** All the damage dealt, by anyone (monsters and others count, and get nothing). */
  total: number;
  /** The character with the most damage; undefined when no character hit it. */
  top: number | undefined;
}

/** One drop of a kill, as an ownership rule sees it. */
export interface DropInfo {
  index: number;
  /** The item id; 0 for gold. */
  item: number;
  quantity: number;
}

/**
 * Who may pick up a drop before it is free for all (owner, loot-ownership-pickup): the
 * characters, or undefined to pass to the next rule. parties (B7.5) registers its rule
 * (the top damage party, round robin, leader decides); without one, top damage owns.
 */
export type OwnershipRule = (credit: Credit, drop: DropInfo) => number[] | undefined;

/**
 * A gold rule's shares made safe to give: whole gold each (rounded down), one line per
 * character, in character id order, and what the rounding left goes to the picker. Shares
 * that add up to more than the pile, or none at all, give the picker the whole pile.
 */
export function wholeShares(
  picker: number,
  amount: number,
  shares: { characterId: number; amount: number }[],
  warn: (msg: string, data: Record<string, unknown>) => void = () => {},
): { characterId: number; amount: number }[] {
  const by = new Map<number, number>();
  for (const s of shares) {
    const part = Number.isFinite(s.amount) ? Math.max(0, Math.floor(s.amount)) : 0;
    if (part > 0) by.set(s.characterId, (by.get(s.characterId) ?? 0) + part);
  }
  const total = [...by.values()].reduce((a, b) => a + b, 0);
  if (total > amount) {
    warn('a gold rule shared more than the pile; the picker takes it all', { amount, total });
    by.clear();
  }
  const left = amount - [...by.values()].reduce((a, b) => a + b, 0);
  if (left > 0) by.set(picker, (by.get(picker) ?? 0) + left);
  return [...by.entries()]
    .sort(([a], [b]) => a - b)
    .map(([characterId, part]) => ({ characterId, amount: part }));
}

/**
 * Who gets gold picked up (owner, party-sharing): shares, or undefined to pass. parties
 * (B7.5) splits it, the picker a little more; without a rule the picker gets it all.
 * Shares are given as `wholeShares` makes them: whole gold, the rest to the picker.
 */
export type GoldShare = (pick: {
  characterId: number;
  amount: number;
  spaceId: string;
}) => { characterId: number; amount: number }[] | undefined;

/** An item or gold lying on a map (runtime only: design 2.14.4). */
export interface GroundItem {
  id: number;
  spaceId: string;
  x: number;
  y: number;
  /** The item and its instance data; null for gold. */
  stack: ItemStack | null;
  gold: number;
  /** Who may take it before `freeAt`; empty: anyone, at once. */
  owners: number[];
  freeAt: number;
  expiresAt: number;
  /** A pickup of it is being saved: nobody else can take it meanwhile. */
  taking: boolean;
  /** How clients draw it (name, icon, look part, grade colour). */
  look: { name: string; icon: string; part: string; color: string };
}

/** What a hot reload hands over: the ground, the players, and the registries. */
export interface LootState {
  items: Map<number, GroundItem>;
  bySpace: Map<string, Set<number>>;
  players: Map<number, EntityId>;
  nextId: number;
  boot: string;
  ownership: Registry<OwnershipRule>;
  goldShares: Registry<GoldShare>;
  rateSources: Registry<RateSource>;
}

/**
 * What a kill gave: each damage dealer's EXP share after the level gap (before the server
 * rate, the party split and the coupons), and the drops' ids.
 */
export interface KillResult {
  credit: Credit;
  exp: { characterId: number; amount: number }[];
  drops: number[];
}

/**
 * What loot asks summons (optional, B5.8): the owner of a living summon. Asked by module
 * id, so loot needs no import of it (summons' tests use mobs, which uses loot).
 */
interface SummonsLike {
  ownerOf(entity: EntityId): EntityId | undefined;
}

const GOLD = 0;
/** The condition combat registers for the dead (B5.9); without combat nobody is. */
const DEAD = { condition: 'combat.dead', params: {} };
/** A player's own pickup reaches this much further: its last steps may not have arrived. */
const RANGE_SLACK = 16;
/** How often a drop checks whether inventory's transaction committed. */
const COMMIT_POLL_MS = 15;
/** After this long a drop whose transaction is still open is given up, with a warning. */
const COMMIT_GIVE_UP_MS = 60_000;

/**
 * loot (design 2.10.3, 10.5): drop tables and rolls, ground items owned by the top damage
 * dealer (or their party, through the ownership registry) for a few seconds and then free
 * for all, pickup into the bag, and the drop handler inventory uses. And the kill rewards
 * (B5.7b): EXP split by damage dealt with the level-gap rule and personal rates, gold drops,
 * and the server and personal drop and gold rates.
 */
export class LootService {
  /** Who owns a kill's drops (parties, B7.5). Handed over by a hot reload, as the next. */
  ownership = new Registry<OwnershipRule>();
  /** Who gets gold picked up (parties, B7.5). */
  goldShares = new Registry<GoldShare>();
  readonly rates: Rates;
  /** Ground items by id, and the ids on each map space. */
  private items = new Map<number, GroundItem>();
  private bySpace = new Map<string, Set<number>>();
  /** Each character's entity while it is in the world. */
  private players = new Map<number, EntityId>();
  private nextId = 1;
  /** Request ids for inventory stay unique across restarts of this process. */
  private boot = Math.random().toString(36).slice(2, 10);
  /** Drops waiting for inventory's transaction to commit, and the work still running. */
  private readonly pending = new Set<Promise<unknown>>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private stopped = false;

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => LootSettings,
    /** Numbers from 0 up to 1 for every roll; tests give their own (`rollWith`). */
    private random: () => number = Math.random,
  ) {
    this.rates = new Rates(ctx);
  }

  /** Rolls from now on with `random` (tests: rolls that land where they choose). */
  rollWith(random: () => number): void {
    this.random = random;
  }

  /** A number from 0 up to 1, as the rolls use them. */
  roll(): number {
    return this.random();
  }

  /** What a hot reload hands to the next version (design 2.26.5). */
  serialize(): LootState {
    return {
      items: this.items,
      bySpace: this.bySpace,
      players: this.players,
      nextId: this.nextId,
      boot: this.boot,
      ownership: this.ownership,
      goldShares: this.goldShares,
      rateSources: this.rates.sources,
    };
  }

  /**
   * Takes over from the version before: what lies on the ground, who is where, and the
   * registries with what other modules registered in them (and their unregister).
   */
  takeOver(state: LootState): void {
    this.items = state.items;
    this.bySpace = state.bySpace;
    this.players = state.players;
    this.nextId = state.nextId;
    this.boot = state.boot;
    this.ownership = state.ownership;
    this.goldShares = state.goldShares;
    this.rates.sources = state.rateSources;
  }

  private world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }

  private chars(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  private inventory(): InventoryApi {
    return this.ctx.modules.api<InventoryApi>('inventory')!;
  }

  private itemsApi(): ItemsApi {
    return this.ctx.modules.api<ItemsApi>('items')!;
  }

  private snapshotOf(spaceId: string): ContentSnapshot {
    return this.world().instance(spaceId)?.snapshot ?? this.ctx.content.snapshot();
  }

  // ---------------------------------------------------------------- players

  /** A character arrived on a map: its entity, and what lies there for its client. */
  arrived(characterId: number, entity: EntityId | undefined, spaceId: string, send: boolean): void {
    if (entity !== undefined) this.players.set(characterId, entity);
    if (send) this.sendSpace(characterId, spaceId);
  }

  /** The character's client (a new one after a drop) gets everything on its map. */
  entered(characterId: number): void {
    const space = this.spaceOfCharacter(characterId);
    if (space) this.sendSpace(characterId, space);
  }

  left(characterId: number): void {
    this.players.delete(characterId);
    this.rates.forget(characterId);
  }

  private spaceOfCharacter(characterId: number): string | undefined {
    const entity = this.players.get(characterId);
    return entity === undefined ? undefined : this.world().spaceOf(entity)?.id;
  }

  /** The character an entity fights for: a player's own, a living summon's owner's. */
  private characterOf(entity: EntityId): { characterId: number; spaceId: string } | undefined {
    const world = this.world();
    const space = world.spaceOf(entity);
    if (!space) return undefined;
    const id = space.world.get(entity, world.characters);
    if (id !== undefined) return { characterId: id, spaceId: space.id };
    // A living summon's damage is its owner's (B5.8); an ended one's already passed over.
    const owner = this.ctx.modules.api<SummonsLike>('summons')?.ownerOf(entity);
    if (owner === undefined || owner === entity) return undefined;
    const ownerSpace = world.spaceOf(owner);
    const ownerId = ownerSpace?.world.get(owner, world.characters);
    return ownerId === undefined ? undefined : { characterId: ownerId, spaceId: ownerSpace!.id };
  }

  // ---------------------------------------------------------------- kills

  /**
   * Who gets credit for a kill: its contributors' damage summed by character (a summon's to
   * its owner), only characters on the kill's map. The top is the one with most damage; a
   * tie goes to the killer's character, else the lowest id.
   */
  credit(kill: Pick<Kill, 'spaceId' | 'killer' | 'contributors'>): Credit {
    const byCharacter = new Map<number, number>();
    let total = 0;
    for (const c of kill.contributors) {
      if (!(c.damage > 0)) continue;
      total += c.damage;
      const who = this.characterOf(c.entity);
      if (!who || who.spaceId !== kill.spaceId) continue;
      byCharacter.set(who.characterId, (byCharacter.get(who.characterId) ?? 0) + c.damage);
    }
    const killer = kill.killer === null ? undefined : this.characterOf(kill.killer)?.characterId;
    const shares = [...byCharacter]
      .map(([characterId, damage]) => ({ characterId, damage }))
      .sort(
        (a, b) =>
          b.damage - a.damage ||
          Number(b.characterId === killer) - Number(a.characterId === killer) ||
          a.characterId - b.characterId,
      );
    return { spaceId: kill.spaceId, shares, total, top: shares[0]?.characterId };
  }

  /**
   * A kill's rewards (B5.7, B5.7b): each character's EXP by its share of the damage, cut by
   * the level gap, awarded through characters (which applies the server rate and its
   * distributors, then each receiver's own EXP rate); then the drops, rolled with the owner's
   * drop and gold rates, on the ground around the body, owned as the ownership rules say.
   */
  async killed(kill: Kill): Promise<KillResult> {
    const credit = this.credit(kill);
    // The drops land while the EXP is being saved, not after it.
    const [exp, drops] = await Promise.all([this.giveExp(kill, credit), this.drop(kill, credit)]);
    return { credit, exp, drops };
  }

  private async giveExp(kill: Kill, credit: Credit): Promise<KillResult['exp']> {
    const chars = this.chars();
    const out: KillResult['exp'] = [];
    // The coupon is the holder's alone: characters applies it to each share after the
    // split, so a party member's coupon doubles what it receives and nobody else's.
    const rate = (characterId: number) => this.rates.of(characterId, 'exp');
    for (const share of splitByDamage(kill.exp, credit.shares, credit.total)) {
      const level = chars.stats.ifLoaded(share.characterId)?.block.getLevel() ?? kill.level;
      const gap = levelGapPercent(level, kill.level, this.settings().levelGap) / 100;
      // Rounded to a millionth so 70 percent of 100 is 70, not 69.99999.
      const amount = Math.round(share.amount * gap * 1e6) / 1e6;
      if (amount <= 0) continue;
      out.push({ characterId: share.characterId, amount });
      try {
        const given = await chars.progress.award({
          characterId: share.characterId,
          amount,
          source: kill.source,
          rate,
        });
        for (const g of given) {
          if (g.amount > 0) this.gained(g.characterId, { exp: g.amount });
        }
      } catch (err) {
        this.ctx.log.error('EXP for a kill was not given', {
          characterId: share.characterId,
          err: String(err),
        });
      }
    }
    return out;
  }

  private async drop(kill: Kill, credit: Credit): Promise<number[]> {
    if (kill.noDrops) return [];
    const tables = tablesFor(this.snapshotOf(kill.spaceId).all(lootTables), kill);
    if (tables.length === 0) return [];
    const s = this.settings();
    // The owner's coupons (the top damage dealer's) count for the whole kill.
    const top = credit.top;
    const rates = {
      drop: s.dropRate * (top === undefined ? 1 : await this.rates.of(top, 'drop')),
      gold: s.goldRate * (top === undefined ? 1 : await this.rates.of(top, 'gold')),
    };
    const rolled = rollTables(tables, kill.level, rates, this.random);
    const stacks = this.stacksOf(rolled);
    const now = Date.now();
    const ownerMs = s.ownerSeconds * 1000;
    return this.place(
      kill.spaceId,
      kill.at,
      stacks.map((stack, index) => {
        const info = { index, item: stack?.item ?? GOLD, quantity: stack?.quantity ?? rolled.gold };
        const owners = ownerMs > 0 ? this.ownersOf(credit, info) : [];
        return { stack, gold: stack ? 0 : rolled.gold, owners, freeAt: now + ownerMs };
      }),
    );
  }

  /**
   * The items a roll gave: each unique item made on its own by items' `roll` (owner,
   * gear-random-stats: its own stats and maybe a better grade), a stack made once; then the
   * gold (null). An item that no longer exists is left out with a warning.
   */
  private stacksOf(rolled: { drops: Drop[]; gold: number }): (ItemStack | null)[] {
    const stacks: (ItemStack | null)[] = [];
    const items = this.itemsApi();
    for (const d of rolled.drops) {
      const def = items.item(d.item);
      if (!def) {
        this.ctx.log.warn('a loot table names an item that does not exist', { item: d.item });
        continue;
      }
      try {
        const unique = def.max_stack === 1;
        for (let i = 0; i < (unique ? d.quantity : 1); i++) {
          const r = items.roll(d.item, { ...(d.grade && { grade: d.grade }), random: this.random });
          stacks.push({
            item: d.item,
            quantity: unique ? 1 : d.quantity,
            grade: r.grade,
            stats: r.stats,
          });
        }
      } catch (err) {
        if (!(err instanceof ItemFailure)) throw err;
        this.ctx.log.warn('a loot table line could not be rolled', { item: d.item, err: err.code });
      }
    }
    if (rolled.gold > 0) stacks.push(null);
    return stacks;
  }

  /**
   * Puts what a roll gave on the ground (a chest, an event, the GM command `loot.drop`):
   * free for all, unless `owners` keep it for `ownerMs`.
   */
  spill(
    spaceId: string,
    at: { x: number; y: number },
    rolled: { drops: Drop[]; gold: number },
    owners: number[] = [],
    ownerMs = 0,
  ): number[] {
    const freeAt = Date.now() + ownerMs;
    return this.place(
      spaceId,
      at,
      this.stacksOf(rolled).map((stack) => ({
        stack,
        gold: stack ? 0 : rolled.gold,
        owners: ownerMs > 0 ? owners : [],
        freeAt,
      })),
    );
  }

  /** The first ownership rule that answers; else the top damage dealer alone. */
  private ownersOf(credit: Credit, drop: DropInfo): number[] {
    for (const rule of this.ownership.values()) {
      const owners = rule(credit, drop);
      if (owners) return owners;
    }
    return credit.top === undefined ? [] : [credit.top];
  }

  // ---------------------------------------------------------------- the ground

  /**
   * Puts items and gold on the ground of a map, spread in rows of up to seven around `at`
   * (`spread` pixels apart), and tells the players there. Returns their ids. Past
   * `maxPerMap` the oldest on the map goes.
   */
  place(
    spaceId: string,
    at: { x: number; y: number },
    drops: { stack: ItemStack | null; gold: number; owners: number[]; freeAt: number }[],
  ): number[] {
    if (drops.length === 0 || !this.world().instance(spaceId)) return [];
    const s = this.settings();
    const now = Date.now();
    const snapshot = this.snapshotOf(spaceId);
    const ids: number[] = [];
    const per = 7;
    drops.forEach((d, i) => {
      const row = Math.floor(i / per);
      const inRow = Math.min(per, drops.length - row * per);
      const col = i % per;
      const g: GroundItem = {
        id: this.newId(),
        spaceId,
        x: at.x + (col - (inRow - 1) / 2) * s.spread,
        y: at.y + row * s.spread * 0.75,
        stack: d.stack,
        gold: d.gold,
        owners: d.owners,
        freeAt: d.owners.length === 0 ? now : d.freeAt,
        expiresAt: now + s.groundSeconds * 1000,
        taking: false,
        look: this.lookOf(d.stack, snapshot),
      };
      this.items.set(g.id, g);
      let set = this.bySpace.get(spaceId);
      if (!set) this.bySpace.set(spaceId, (set = new Set()));
      set.add(g.id);
      ids.push(g.id);
    });
    const list = this.bySpace.get(spaceId)!;
    const over = list.size - s.maxPerMap;
    if (over > 0) this.remove([...list].slice(0, over));
    this.broadcast(
      spaceId,
      ids.filter((id) => this.items.has(id)),
      true,
    );
    return ids;
  }

  private newId(): number {
    const id = this.nextId;
    // Wire ids are u32; wrap far past anything one map holds.
    this.nextId = this.nextId >= 0xfffffff0 ? 1 : this.nextId + 1;
    return id;
  }

  private lookOf(stack: ItemStack | null, snapshot: ContentSnapshot): GroundItem['look'] {
    if (!stack) return { name: 'loot.gold', icon: '', part: '', color: '' };
    const def = this.itemsApi().item(stack.item);
    const grade = stack.grade ? snapshot.get(grades, stack.grade) : undefined;
    return {
      name: def?.name ?? '',
      icon: def?.icon ?? '',
      part: (def?.look.find((l) => l.part)?.part ?? '').replaceAll('{body}', 'male'),
      color: grade?.color ?? '',
    };
  }

  /** What lies on a map (tests, pets, GM tools). */
  groundIn(spaceId: string): GroundItem[] {
    return [...(this.bySpace.get(spaceId) ?? [])].map((id) => this.items.get(id)!);
  }

  item(id: number): GroundItem | undefined {
    return this.items.get(id);
  }

  /** Takes items off the ground and tells the players on their maps. */
  private remove(ids: number[]): void {
    const bySpace = new Map<string, number[]>();
    for (const id of ids) {
      const g = this.items.get(id);
      if (!g) continue;
      this.items.delete(id);
      this.bySpace.get(g.spaceId)?.delete(id);
      if (this.bySpace.get(g.spaceId)?.size === 0) this.bySpace.delete(g.spaceId);
      bySpace.set(g.spaceId, [...(bySpace.get(g.spaceId) ?? []), id]);
    }
    for (const [spaceId, gone] of bySpace) {
      for (const { conn } of this.clientsIn(spaceId)) conn.send(goneMessage, { ids: gone });
    }
  }

  /**
   * Items that lay too long go (each tick), and so do expiring items (B6.3b) whose time is
   * up: one dropped keeps its clock running on the ground.
   */
  expire(now = Date.now()): void {
    const old: number[] = [];
    const inventory = this.inventory();
    for (const g of this.items.values()) {
      if (g.taking) continue;
      if (g.expiresAt <= now || (g.stack && inventory.expired(g.stack, now))) old.push(g.id);
    }
    if (old.length > 0) this.remove(old);
  }

  /** A map closed: what lay there is gone with it. */
  spaceClosed(spaceId: string): void {
    for (const id of this.bySpace.get(spaceId) ?? []) this.items.delete(id);
    this.bySpace.delete(spaceId);
  }

  // ---------------------------------------------------------------- pickup

  /**
   * Picks an item up for a character (the pick-up key; pets call this for their owner, B7.9,
   * with `at` their own spot). It must be on the character's map, within `pickupRange` of
   * `at` (else the character), the character alive, and the character's or free for all.
   * An item goes in the bag
   * through inventory (a full bag refuses and it stays); gold through characters' gold
   * helper, shared as the gold rules say. Two at once: one gets it, the other `gone`.
   */
  async pickup(
    characterId: number,
    id: number,
    options: { at?: { x: number; y: number } } = {},
  ): Promise<void> {
    const g = this.items.get(id);
    if (!g || g.taking) throw new LootFailure('gone');
    const entity = this.players.get(characterId);
    const world = this.world();
    if (entity === undefined || world.spaceOf(entity)?.id !== g.spaceId) {
      throw new LootFailure('not_here');
    }
    // The dead pick nothing up until they wake (B5.9), nor does a pet for them.
    if (this.ctx.conditions.has(DEAD.condition) && this.ctx.conditions.evaluate(DEAD, entity)) {
      throw new LootFailure('dead');
    }
    const at = options.at ?? world.position(entity);
    const reach = this.settings().pickupRange + (options.at ? 0 : RANGE_SLACK);
    if (!at || Math.hypot(at.x - g.x, at.y - g.y) > reach) {
      throw new LootFailure('too_far');
    }
    if (Date.now() < g.freeAt && !g.owners.includes(characterId)) {
      throw new LootFailure('not_yours');
    }
    g.taking = true;
    const work = this.take(characterId, g);
    this.pending.add(work);
    try {
      await work;
    } catch (err) {
      g.taking = false;
      throw err;
    } finally {
      this.pending.delete(work);
    }
  }

  private async take(characterId: number, g: GroundItem): Promise<void> {
    if (g.stack) {
      await this.inventory().add(characterId, [g.stack], {
        reason: 'pickup',
        other: 'ground',
        request: `loot:${this.boot}:${g.id}`,
      });
      this.remove([g.id]);
      this.gained(characterId, {
        item: g.stack.item,
        quantity: g.stack.quantity ?? 1,
        name: g.look.name,
      });
      return;
    }
    let shares: { characterId: number; amount: number }[] | undefined;
    for (const rule of this.goldShares.values()) {
      shares = rule({ characterId, amount: g.gold, spaceId: g.spaceId });
      if (shares) break;
    }
    const given = wholeShares(characterId, g.gold, shares ?? [], (msg, data) =>
      this.ctx.log.warn(msg, data),
    );
    // The rows change in character id order, as gold transfers lock them: two pickups shared
    // by the same party at once wait for each other instead of deadlocking.
    await this.ctx.db.transaction(async (tx) => {
      for (const s of given) await this.chars().gold.change(s.characterId, s.amount, 'pickup', tx);
    });
    this.remove([g.id]);
    for (const s of given) this.gained(s.characterId, { gold: s.amount });
  }

  /**
   * A player's pickup from the client: a refusal goes back with its string key, and so does
   * a failure (logged), so the client always hears why nothing came.
   */
  pickupFor(characterId: number, id: number): void {
    this.pickup(characterId, id).catch((err: unknown) => {
      if (
        err instanceof LootFailure ||
        err instanceof InventoryFailure ||
        err instanceof ItemFailure
      ) {
        const key = err instanceof LootFailure ? `loot.error.${err.code}` : refusalKey(err);
        this.sendTo(characterId, refusedMessage, { id, messageKey: key });
      } else {
        this.ctx.log.error('a pickup failed', { characterId, err: String(err) });
        this.sendTo(characterId, refusedMessage, { id, messageKey: 'loot.error.failed' });
      }
    });
  }

  // ---------------------------------------------------------------- the drop handler

  /**
   * inventory's drop handler (Review D5): the item leaves the bag in inventory's
   * transaction and lands at the player's feet once that transaction commits (a rollback
   * leaves nothing on the ground). It is the dropper's alone for `droppedOwnerSeconds`.
   */
  async dropped(drop: { characterId: number; stack: ItemStack; tx: Transaction }): Promise<void> {
    const entity = this.players.get(drop.characterId);
    const world = this.world();
    const space = entity === undefined ? undefined : world.spaceOf(entity);
    const at = entity === undefined ? undefined : world.position(entity);
    if (!space || !at) throw new InventoryFailure('no_drop');
    const [row] = await drop.tx.query<{ xid: string }>('SELECT pg_current_xact_id()::text AS xid');
    const ownerMs = this.settings().droppedOwnerSeconds * 1000;
    const spot = { x: at.x, y: at.y };
    this.afterCommit(row!.xid, () =>
      this.place(space.id, spot, [
        {
          stack: drop.stack,
          gold: 0,
          owners: ownerMs > 0 ? [drop.characterId] : [],
          freeAt: Date.now() + ownerMs,
        },
      ]),
    );
  }

  /** Runs `then` once the transaction `xid` has committed; never if it rolls back. */
  private afterCommit(xid: string, then: () => void): void {
    const started = performance.now();
    const done = new Promise<void>((resolve) => {
      const check = () => {
        if (this.stopped) return resolve();
        this.ctx.db
          .query<{ status: string | null }>('SELECT pg_xact_status($1::xid8) AS status', [xid])
          .then(([r]) => {
            const status = r?.status;
            if (status === 'committed') {
              then();
              resolve();
            } else if (
              status === 'in progress' &&
              performance.now() - started < COMMIT_GIVE_UP_MS
            ) {
              this.later(check, COMMIT_POLL_MS);
            } else {
              if (status !== 'aborted') {
                this.ctx.log.warn('a dropped item was not placed', { status: status ?? 'unknown' });
              }
              resolve();
            }
          })
          .catch((err: unknown) => {
            this.ctx.log.error('a dropped item was not placed', { err: String(err) });
            resolve();
          });
      };
      this.later(check, 0);
    });
    this.pending.add(done);
    void done.finally(() => this.pending.delete(done));
  }

  private later(fn: () => void, ms: number): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      fn();
    }, ms);
    this.timers.add(timer);
  }

  /** Resolves when no drop waits for its commit and no pickup is being saved (tests). */
  async idle(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled([...this.pending]);
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  // ---------------------------------------------------------------- clients

  /** The clients of the characters on a map space now (one pass over the connections). */
  private clientsIn(spaceId: string): { conn: Connection; characterId: number }[] {
    const world = this.world();
    const out: { conn: Connection; characterId: number }[] = [];
    for (const conn of this.ctx.connections.list()) {
      const characterId = conn.session.characterId;
      const entity = characterId === null ? undefined : this.players.get(characterId);
      if (entity !== undefined && world.spaceOf(entity)?.id === spaceId) {
        out.push({ conn, characterId: characterId! });
      }
    }
    return out;
  }

  private view(g: GroundItem, characterId: number, now: number, fresh: boolean): GroundView {
    const locked = now < g.freeAt;
    return {
      id: g.id,
      x: g.x,
      y: g.y,
      item: g.stack?.item ?? GOLD,
      quantity: g.stack ? (g.stack.quantity ?? 1) : Math.min(g.gold, 0xffffffff),
      grade: g.stack?.grade ?? '',
      color: g.look.color,
      name: g.look.name,
      icon: g.look.icon,
      part: g.look.part,
      mine: locked && g.owners.includes(characterId),
      freeIn: locked ? Math.ceil(g.freeAt - now) : 0,
      fresh,
    };
  }

  private broadcast(spaceId: string, ids: number[], fresh: boolean): void {
    if (ids.length === 0) return;
    const now = Date.now();
    const range = this.settings().pickupRange;
    for (const { conn, characterId } of this.clientsIn(spaceId)) {
      const items = ids.map((id) => this.view(this.items.get(id)!, characterId, now, fresh));
      conn.send(groundMessage, { reset: false, range, items });
    }
  }

  /** Everything on a map, to one character's client (it entered the map). */
  private sendSpace(characterId: number, spaceId: string): void {
    const now = Date.now();
    this.sendTo(characterId, groundMessage, {
      reset: true,
      range: this.settings().pickupRange,
      items: this.groundIn(spaceId).map((g) => this.view(g, characterId, now, false)),
    });
  }

  private gained(
    characterId: number,
    what: { exp?: number; gold?: number; item?: number; quantity?: number; name?: string },
  ): void {
    this.sendTo(characterId, gainedMessage, {
      exp: what.exp ?? 0,
      gold: what.gold ?? 0,
      item: what.item ?? 0,
      quantity: what.quantity ?? 0,
      name: what.name ?? '',
    });
  }

  private sendTo<T>(characterId: number, def: MessageDef<T>, payload: T): void {
    for (const conn of this.ctx.connections.list()) {
      if (conn.session.characterId === characterId) conn.send(def, payload);
    }
  }
}
