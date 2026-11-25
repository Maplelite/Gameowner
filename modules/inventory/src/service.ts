import { randomUUID } from 'node:crypto';
import {
  standardEvents,
  type ConditionNode,
  type ContentSnapshot,
  type EntityId,
  type MessageDef,
  type ModuleContext,
  type Queryable,
  type StatBonus,
  type Transaction,
} from '@mmorpg/sdk';
import { CharacterFailure, type CharactersApi } from '@mmorpg/module-characters';
import {
  ammoTypes,
  grades,
  itemDefs,
  ItemFailure,
  KINDS,
  type GradeDef,
  type ItemDef,
  type ItemsApi,
  type RolledStat,
  type UseDef,
} from '@mmorpg/module-items';
import { weaponTypes } from '@mmorpg/module-combat';
import type { LookPatch, PaperdollApi } from '@mmorpg/module-paperdoll';
import { slotDefs, tabDefs, type SlotDef, type TabDef } from './content.js';
import { InventoryFailure } from './errors.js';
import {
  bagMessage,
  expiredMessage,
  layoutMessage,
  PLACES,
  quantityMessage,
  ammoMessage,
  refusedMessage,
  storageMessage,
  tokensMessage,
  usedMessage,
  type ItemView,
  type Place,
  type StackView,
} from './messages.js';
import { settingsSchema, type InventorySettings } from './settings.js';

/** One item instance: a unique item, or a stack with its quantity. */

/** The two boxes at a storage keeper (owner, 18 November): the character's storage and the account's bank. */
export const BOXES = ['storage', 'bank'] as const;
export type Box = (typeof BOXES)[number];
/** An operation's options, with the box it works on (the bank when left out). */
export type BoxOptions = Partial<OpOptions> & { box?: Box };
export interface Instance {
  id: number;
  /** The character whose bag (or worn slot, or own storage) holds it. */
  characterId: number | null;
  /** The account whose shared storage holds it. */
  accountId: number | null;
  itemId: number;
  quantity: number;
  place: Place;
  /** The bag tab, or the equipment slot it is worn in; empty in storage. */
  tab: string;
  slot: number;
  grade: string;
  bound: boolean;
  /** Bound to the account (B6.3b): its characters can pass it between them, nobody else. */
  boundAccount: boolean;
  /** When it goes, in epoch milliseconds (B6.3b); null: never. */
  expiresAt: number | null;
  /** Scroll slots left (B6.5); null: the item's own count. */
  upgradeSlots: number | null;
  upgrades: number;
  /** What it rolled when it was made, kept for good. */
  stats: RolledStat[];
}

/**
 * An item as it moves between modules (a drop, a pickup, mail, a trade, a reward): what an
 * instance keeps. Without stats a unique item is rolled as it is made (design 12).
 */
export interface ItemStack {
  item: number;
  quantity?: number;
  grade?: string;
  stats?: RolledStat[];
  bound?: boolean;
  /** With `bound`: to the account and not the character; unset: the item's `bind_to`. */
  boundAccount?: boolean;
  /**
   * When it goes (B6.3b), in epoch milliseconds. Null: never. Unset: the definition's
   * (after its time from getting it, or its date), counted from when it reaches a bag.
   */
  expiresAt?: number | null;
  /** The instance it was: kept when it comes back, so its ledger history goes on. */
  instanceId?: number;
  upgradeSlots?: number | null;
  upgrades?: number;
}

/** A token balance with its cap (0: none) as the character window shows it (B6.3b). */
export interface TokenBalance {
  token: string;
  amount: number;
  cap: number;
}

/** What a token change did: the new balance, how much moved, and what the cap refused. */
export interface TokenChange {
  balance: number;
  changed: number;
  lost: number;
}

/** How an operation is recorded and run. */
export interface OpOptions {
  /** Why, for the ledger: 'pickup', 'shop', 'mail', 'trade', 'quest', 'craft', 'gm'... */
  reason: string;
  /** A request id: the same id for the same character applies once (design 2.20.2). */
  request?: string;
  /** Who it comes from or goes to, for the ledger: a module, 'ground', 'made', 'gone'. */
  other?: string;
  /**
   * The caller's transaction (mail moving gold and items together): the change is part of
   * it, and the caller calls `changed(characterId)` after it commits.
   */
  tx?: Transaction;
}

/** What an operation did: `repeated` when its request id had applied already. */
export interface Done<T = void> {
  repeated: boolean;
  value?: T;
}

/** A drop handler (Review D5): loot places a ground item in the same transaction, or throws. */
export type DropHandler = (drop: {
  characterId: number;
  stack: ItemStack;
  tx: Transaction;
}) => void | Promise<void>;

/**
 * An overflow handler: a reward that does not fit in the bag goes somewhere else (mail,
 * B6.4). It runs inside the caller's transaction and returns true when it took the items;
 * false passes them on to the next handler.
 */
export type OverflowHandler = (gift: {
  characterId: number;
  stacks: ItemStack[];
  reason: string;
  tx: Transaction;
}) => boolean | Promise<boolean>;

/**
 * An equip modifier source (design 2.17.1): enhancement adds an item's scroll bonuses, so
 * equipping applies them with the item's own stats, under the same source.
 */
export type EquipModifiers = (characterId: number, instance: Instance) => StatBonus[];

/**
 * An upgrade slot source (B6.5): enhancement says how many scroll slots a piece of gear has
 * before any scroll touched it, so the client shows them on an item that was never scrolled.
 * null: this source has no say.
 */
export type UpgradeSlots = (def: ItemDef) => number | null;

/** Where an item is for a caller that asks: a bag slot, or an equipment slot (slot 0). */
export interface Spot {
  place: 'bag' | 'worn';
  tab: string;
  slot: number;
}

/** One line of the item ledger (design 2.20.3). */
export interface LedgerLine {
  instance: number | null;
  item: number;
  quantity: number;
  from: string;
  to: string;
  reason: string;
}

export interface LedgerEntry extends LedgerLine {
  at: Date;
  tx: string;
}

/** Where a use is asked for: a bag slot (the bag window), or an item (a hotbar key). */
export type UseAt = { tab: string; slot: number } | { item: number };

/** What a use did (B6.3). */
export interface Used {
  item: number;
  instance: number;
  /** Whether one was used up (`consumed` on the use row). */
  consumed: boolean;
  /** The cooldown group (`cooldown_group`, or `item:<id>` for the item's own) and its wait. */
  group: string;
  cooldownMs: number;
}

/** The cooldown group of an item's use: the shared one, or the item's own. */
export const useGroup = (itemId: number, use: UseDef): string =>
  use.cooldown_group || `item:${itemId}`;

/**
 * A cooldown's wait as the refusal says it: whole seconds, or tenths under a second, so a
 * potion's 0.15 s reads "0.2 s" and not "1 s".
 */
export const secondsLeft = (ms: number): number =>
  ms < 1000 ? Math.max(0.1, Math.ceil(ms / 100) / 10) : Math.ceil(ms / 1000);

/** Whether a condition tree asks for a condition to hold (not under a `not`). */
function mentions(node: ConditionNode | null | undefined, name: string): boolean {
  if (!node) return false;
  if ('all' in node) return node.all.some((n) => mentions(n, name));
  if ('any' in node) return node.any.some((n) => mentions(n, name));
  if ('not' in node) return false;
  return node.condition === name;
}

/** The condition combat registers for the dead (B5.9); without combat nobody is. */
const DEAD = { condition: 'combat.dead', params: {} };
/** status-effects' stuns and the like that stop item use (design 9.6); without it, none. */
const NO_ITEMS = { condition: 'status-effects.blocked', params: { action: 'items' } };

/** Ledger owners. */
export const owner = {
  character: (id: number) => `character:${id}`,
  storage: (scope: 'account' | 'character', id: number) => `storage:${scope}:${id}`,
};

/** The stat modifier source of a worn item: its instance id (design 2.20.2). */
export const itemSource = (instanceId: number) => `item:${instanceId}`;

/** The string key that explains a refusal: inventory's own, or items' (a hand-in). */
export const refusalKey = (err: InventoryFailure | ItemFailure): string =>
  err instanceof ItemFailure
    ? `items.error.${err.code}`
    : (err.key ?? `inventory.error.${err.code}`);

/** Equipment draws below items' costumes (200) and above the creation look. */
export const EQUIPMENT_PRIORITY = 100;

/** A character's bag while its stats are loaded. */
interface Bag {
  accountId: number;
  /** Body type, for `{body}` in look parts. */
  body: string;
  items: Map<number, Instance>;
  extra: Record<string, number>;
  /** Ammo spent and not saved yet, by instance, with its item (design 2.16: write-behind). */
  pending: Map<number, Shots>;
  /** Per ammo type, what the latest shots took, for a refund. */
  spent: Map<string, { id: number; amount: number }[]>;
  /** The ammo stack the player picked to shoot first, per ammo type. */
  activeAmmo: Map<string, number>;
  /** A storage keeper opened storage for it (the NPC block calls `storage.open`). */
  storageOpen: boolean;
}

/** Shots spent from one ammo stack: its item, and how many. */
interface Shots {
  item: number;
  n: number;
}

/**
 * What an operation in a caller's transaction (`tx`) left waiting for `changed`: the shots
 * it saved in that transaction (kept when it committed, spent again unsaved when it rolled
 * back) and whether it holds the ammo.
 */
interface Joined {
  shots: [number, Shots][];
  held: boolean;
  timer: ReturnType<typeof setTimeout>;
}

/** How long a caller's transaction may stay open before `changed` is taken as called. */
const JOINED_MS = 30_000;

/** Where `place` puts an instance. */
interface Move {
  i: Instance;
  place: Place;
  tab: string;
  slot: number;
  characterId?: number | null;
  accountId?: number | null;
}

/** What is open in a transaction: the rows of the characters it locked. */
interface Work {
  tx: Transaction;
  txId: string;
  rows: Map<number, Instance>;
  extra: Map<number, Record<string, number>>;
  ledger: LedgerLine[];
  /** Stacks added, for `item.obtained` after the commit. */
  obtained: { characterId: number; itemId: number; quantity: number; reason: string }[];
  /** Characters whose bag changed. */
  touched: Set<number>;
  /** Storage owners whose storage changed. */
  storage: Set<string>;
  /** The unsaved shots of each character this transaction saved, by instance. */
  flushed: Map<number, [number, Shots][]>;
  /** An item's effect ran another inventory operation inside this one (a gift box). */
  nested?: boolean;
  /** Items that expired and were removed by this operation, for the player's notice. */
  expired: Instance[];
  /** Token changes, told to the player once the transaction has committed. */
  tokens: { characterId: number; token: string; lost: number }[];
}

type Row = {
  instance_id: string;
  character_id: string | null;
  account_id: string | null;
  place: Place;
  tab: string;
  slot: number;
  item_id: number;
  quantity: number;
  grade: string;
  bound: boolean;
  bound_account: boolean;
  expires_at: Date | null;
  upgrade_slots: number | null;
  upgrades: number;
};

const COLUMNS =
  'instance_id, character_id, account_id, place, tab, slot, item_id, quantity, grade, bound, bound_account, expires_at, upgrade_slots, upgrades';

function instanceOf(r: Row, stats: RolledStat[] = []): Instance {
  return {
    id: Number(r.instance_id),
    characterId: r.character_id === null ? null : Number(r.character_id),
    accountId: r.account_id === null ? null : Number(r.account_id),
    itemId: r.item_id,
    quantity: r.quantity,
    place: r.place,
    tab: r.tab,
    slot: r.slot,
    grade: r.grade,
    bound: r.bound,
    boundAccount: r.bound_account,
    expiresAt: r.expires_at === null ? null : new Date(r.expires_at).getTime(),
    upgradeSlots: r.upgrade_slots,
    upgrades: r.upgrades,
    stats,
  };
}

async function readStats(q: Queryable, ids: number[]): Promise<Map<number, RolledStat[]>> {
  const out = new Map<number, RolledStat[]>();
  if (ids.length === 0) return out;
  const rows = await q.query<{ instance_id: string; stat: string; value: number }>(
    'SELECT instance_id, stat, value FROM inventory_item_stats WHERE instance_id = ANY($1) ORDER BY stat',
    [ids],
  );
  for (const r of rows) {
    const id = Number(r.instance_id);
    let list = out.get(id);
    if (!list) out.set(id, (list = []));
    list.push({ stat: r.stat, value: r.value });
  }
  return out;
}

/** Two stacks that may merge: the same item, grade, binding and moment of expiry. */
const sameKind = (
  a: Instance,
  b: {
    itemId: number;
    grade: string;
    bound: boolean;
    boundAccount: boolean;
    expiresAt: number | null;
  },
) =>
  a.itemId === b.itemId &&
  a.grade === b.grade &&
  a.bound === b.bound &&
  a.boundAccount === b.boundAccount &&
  a.expiresAt === b.expiresAt;

/** Tabs, slots and grades of one content version, worked out once. */
interface Layout {
  snapshot: ContentSnapshot;
  tabs: TabDef[];
  slots: SlotDef[];
  tabOfKind: Map<string, string>;
  rank: Map<string, number>;
  grades: GradeDef[];
}

/**
 * Bags, worn equipment and storage (design 2.20). The database is the truth: every
 * operation is one transaction that locks the character's bag row first, then its item
 * rows in instance id order (design 2.20.3: character id, then slot), checks everything
 * against what it locked, and writes the ledger. A request id applies once. Memory keeps
 * the bag of each character whose stats are loaded, for what must answer at once: the
 * equipment look, stat modifiers, ammo per shot and the client's view.
 */
export class InventoryService {
  private readonly bags = new Map<number, Bag>();
  private readonly tails = new Map<number, Promise<unknown>>();
  /**
   * Operations that can take stacks out of a bag, being saved, per character: no shot is
   * allowed meanwhile, so none comes from a stack that is about to go.
   */
  private readonly holds = new Map<number, number>();
  /** Operations in callers' transactions waiting for `changed`, per character, by tx id. */
  private readonly joined = new Map<number, Map<string, Joined>>();
  private savepoints = 0;
  private readonly drops = new Map<string, DropHandler>();
  private readonly overflows = new Map<string, OverflowHandler>();
  private readonly modifierSources = new Map<string, EquipModifiers>();
  private readonly slotSources = new Map<string, UpgradeSlots>();
  private cache: Layout | undefined;
  /**
   * The work of each item use while its effects run (B6.3), by its transaction: an effect
   * of inventory's own (a gift box, an expansion) joins it instead of waiting for it.
   */
  private readonly uses = new Map<Transaction, Work>();
  /** Per character in the world: when each cooldown group is ready (server clock). */
  private readonly cooldowns = new Map<number, Map<string, number>>();
  /** Per character in the world: the timer of its next expiring item (B6.3b). */
  private readonly expiryTimers = new Map<number, ReturnType<typeof setTimeout>>();
  /** Characters whose tokens changed and whose client has not heard yet (B6.3b). */
  private readonly tokenDirty = new Set<number>();
  /** What a token's cap kept a character from gaining, until its client is told. */
  private readonly tokenLost = new Map<number, Map<string, number>>();
  /** Token changes made in a caller's transaction, told once it is known to have committed. */
  private readonly joinedTokens = new Map<
    number,
    { txId: string; token: string; lost: number }[]
  >();
  private readonly cleaning = new Set<number>();
  /** The item dates the held instances were last brought to (see restampDates). */
  private datesApplied: string | null = null;
  private stopped = false;

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => InventorySettings,
  ) {}

  /**
   * Stores inventory settings for a new game (a content module's seed: the level gifts and
   * the protection charms). Fields left out keep what is stored.
   */
  async seedSettings(settings: Partial<InventorySettings>): Promise<void> {
    await this.ctx.settings.set({ ...(await this.ctx.settings.get(settingsSchema)), ...settings });
  }

  private characters(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  private items(): ItemsApi {
    return this.ctx.modules.api<ItemsApi>('items')!;
  }

  // ---------------------------------------------------------------- content

  layout(): Layout {
    const snapshot = this.ctx.content.snapshot();
    if (this.cache?.snapshot !== snapshot) {
      const order = <T extends { sort_order: number; key: string }>(a: T, b: T) =>
        a.sort_order - b.sort_order || a.key.localeCompare(b.key);
      const tabs = [...snapshot.all(tabDefs).values()].sort(order);
      const tabOfKind = new Map<string, string>();
      for (const t of tabs) for (const k of t.kinds) if (!tabOfKind.has(k)) tabOfKind.set(k, t.key);
      const all = [...snapshot.all(grades).values()].sort((a, b) => a.rank - b.rank);
      this.cache = {
        snapshot,
        tabs,
        slots: [...snapshot.all(slotDefs).values()].sort(order),
        tabOfKind,
        rank: new Map(all.map((g) => [g.key, g.rank])),
        grades: all,
      };
    }
    return this.cache;
  }

  private def(itemId: number): ItemDef {
    const def = this.items().item(itemId);
    if (!def) throw new InventoryFailure('unknown_item', { item: itemId });
    return def;
  }

  /** The tab an item goes in: the one it names, else the first that lists its kind. */
  tabOf(def: ItemDef): string {
    const l = this.layout();
    if (def.tab && l.tabs.some((t) => t.key === def.tab)) return def.tab;
    const tab = l.tabOfKind.get(def.kind) ?? l.tabs[0]?.key;
    if (tab === undefined) throw new InventoryFailure('unknown_tab', { tab: def.tab });
    return tab;
  }

  /** How many slots a tab has for a character, with the expansions it bought. */
  sizeOf(tab: string, extra: Record<string, number>): number {
    const def = this.layout().tabs.find((t) => t.key === tab);
    if (!def) return 0;
    return Math.min(def.max_slots, def.start_slots + (extra[tab] ?? 0));
  }

  /** Whether a stack of this item and grade keeps its instance id in the ledger (D19). */
  private detailed(def: ItemDef, grade: string): boolean {
    if (def.max_stack <= 1) return true;
    const rank = this.layout().rank;
    const from = rank.get(this.settings().ledgerStackGrade);
    return from !== undefined && (rank.get(grade) ?? -1) >= from;
  }

  // ---------------------------------------------------------------- registries

  /**
   * The drop-handler registry (Review D5): loot registers the handler that puts a dropped
   * item on the ground. Without one, dropping is refused with a message.
   */
  readonly dropHandlers = {
    register: (name: string, handler: DropHandler): (() => void) => {
      if (this.drops.has(name)) throw new Error(`drop handler ${name} is already registered`);
      this.drops.set(name, handler);
      return () => {
        if (this.drops.get(name) === handler) this.drops.delete(name);
      };
    },
    has: () => this.drops.size > 0,
  };

  /**
   * The overflow registry (B6.4): mail registers the handler that takes a reward the bag has
   * no room for. Without one, such a reward waits where it is (a level gift) or is refused.
   */
  readonly overflow = {
    register: (name: string, handler: OverflowHandler): (() => void) => {
      if (this.overflows.has(name))
        throw new Error(`overflow handler ${name} is already registered`);
      this.overflows.set(name, handler);
      return () => {
        if (this.overflows.get(name) === handler) this.overflows.delete(name);
      };
    },
    /** Offers items to the handlers in turn; true when one took them. */
    offer: async (gift: Parameters<OverflowHandler>[0]): Promise<boolean> => {
      for (const handler of [...this.overflows.values()]) {
        if (await handler(gift)) return true;
      }
      return false;
    },
  };

  /**
   * The equip modifier source registry (design 2.17.1, 2.9.5): enhancement adds scroll
   * bonuses on top of an item's own stats. Re-applied to everything worn on registering.
   */
  readonly equipModifiers = {
    register: (name: string, source: EquipModifiers): (() => void) => {
      if (this.modifierSources.has(name)) throw new Error(`${name} is already registered`);
      this.modifierSources.set(name, source);
      this.reapply();
      return () => {
        if (this.modifierSources.get(name) === source) this.modifierSources.delete(name);
        this.reapply();
      };
    },
  };

  /**
   * The upgrade slot source registry (B6.5): enhancement tells how many scroll slots a piece
   * of gear starts with. Clients are sent the bag again when one is added or taken away.
   */
  readonly upgradeSlots = {
    register: (name: string, source: UpgradeSlots): (() => void) => {
      if (this.slotSources.has(name)) throw new Error(`${name} is already registered`);
      this.slotSources.set(name, source);
      this.contentChanged();
      return () => {
        if (this.slotSources.get(name) === source) this.slotSources.delete(name);
        this.contentChanged();
      };
    },
  };

  private readonly holdSources = new Map<
    string,
    (characterId: number, instance: number) => boolean
  >();

  /**
   * Items other modules hold where they are (security audit, 19 November): trade holds what is
   * offered in an open trade, so enhancement (or anything that changes an item in place) leaves
   * it as the other side saw it. A module registers who holds what; `held` asks them all.
   */
  readonly itemHolds = {
    register: (
      name: string,
      source: (characterId: number, instance: number) => boolean,
    ): (() => void) => {
      if (this.holdSources.has(name)) throw new Error(`${name} is already registered`);
      this.holdSources.set(name, source);
      return () => {
        if (this.holdSources.get(name) === source) this.holdSources.delete(name);
      };
    },
  };

  /** Whether some module holds an item where it is (it is offered in a trade). */
  held(characterId: number, instance: number): boolean {
    for (const source of this.holdSources.values()) if (source(characterId, instance)) return true;
    return false;
  }

  /** The scroll slots an instance has: its own count, else what a source says, else -1. */
  private slotsOf(i: Instance): number {
    if (i.upgradeSlots !== null) return i.upgradeSlots;
    const def = this.items().item(i.itemId);
    if (!def || def.kind !== 'equipment') return -1;
    for (const source of this.slotSources.values()) {
      const n = source(def);
      if (n !== null) return n;
    }
    return -1;
  }

  // ---------------------------------------------------------------- reading

  private async readRows(
    q: Queryable,
    where: string,
    params: unknown[],
    lock = false,
  ): Promise<Instance[]> {
    const rows = await q.query<Row>(
      `SELECT ${COLUMNS} FROM inventory_items WHERE ${where} ORDER BY instance_id${lock ? ' FOR UPDATE' : ''}`,
      params,
    );
    const stats = await readStats(
      q,
      rows.map((r) => Number(r.instance_id)),
    );
    return rows.map((r) => instanceOf(r, stats.get(Number(r.instance_id))));
  }

  /** A character's bag and worn items, and its expansions, from the database. */
  private async readBag(
    characterId: number,
    q: Queryable = this.ctx.db,
  ): Promise<{ items: Map<number, Instance>; extra: Record<string, number> }> {
    // What ran out is not in the bag any more, though its row waits for the next operation
    // or the sweep to go (B6.3b).
    const now = Date.now();
    const list = (
      await this.readRows(q, "character_id = $1 AND place <> 'storage'", [characterId])
    ).filter((i) => i.expiresAt === null || i.expiresAt > now);
    const [bag] = await q.query<{ extra: Record<string, number> }>(
      'SELECT extra FROM inventory_bags WHERE character_id = $1',
      [characterId],
    );
    return { items: new Map(list.map((i) => [i.id, i])), extra: bag?.extra ?? {} };
  }

  /** The bag in memory, or read from the database for a character not loaded. */
  private async view(characterId: number): Promise<{
    items: Map<number, Instance>;
    extra: Record<string, number>;
  }> {
    return this.bags.get(characterId) ?? (await this.readBag(characterId));
  }

  /** Everything in a character's bag and worn, in slot order. */
  async contents(characterId: number): Promise<Instance[]> {
    const { items } = await this.view(characterId);
    return [...items.values()]
      .filter((i) => i.quantity > 0)
      .sort(
        (a, b) => a.place.localeCompare(b.place) || a.tab.localeCompare(b.tab) || a.slot - b.slot,
      );
  }

  /**
   * The label or chat ring a loaded character wears (B6.13): its colour and frame, or undefined.
   * Read from the bag in memory, so name tags and chat bubbles can ask at once.
   */
  ringOf(
    characterId: number,
    kind: 'label' | 'chat',
  ): { color: string; frame: string } | undefined {
    const bag = this.bags.get(characterId);
    if (!bag) return undefined;
    const snap = this.ctx.content.snapshot();
    for (const i of bag.items.values()) {
      if (i.place !== 'worn') continue;
      const ring = snap.get(itemDefs, i.itemId)?.ring;
      if (ring?.kind === kind && (ring.color || ring.frame)) {
        return { color: ring.color, frame: ring.frame };
      }
    }
    return undefined;
  }

  /** What a character wears, slot by slot. */
  async worn(characterId: number): Promise<Record<string, Instance>> {
    const out: Record<string, Instance> = {};
    for (const i of (await this.view(characterId)).items.values()) {
      if (i.place === 'worn') out[i.tab] = i;
    }
    return out;
  }

  /** How many of an item a character has in its bag (not worn), stacks added up. */
  async count(characterId: number, itemId: number): Promise<number> {
    let n = 0;
    for (const i of (await this.view(characterId)).items.values()) {
      if (i.place === 'bag' && i.itemId === itemId) n += Math.max(0, i.quantity);
    }
    return n;
  }

  /** `count` for a character whose bag is in memory (0 otherwise), for conditions. */
  countLoaded(characterId: number, itemId: number): number {
    let n = 0;
    for (const i of this.bags.get(characterId)?.items.values() ?? []) {
      if (i.place === 'bag' && i.itemId === itemId) n += Math.max(0, i.quantity);
    }
    return n;
  }

  /** Whether a character has at least `quantity` of an item in its bag. */
  async has(characterId: number, itemId: number, quantity = 1): Promise<boolean> {
    return (await this.count(characterId, itemId)) >= quantity;
  }

  /** The weapon type a character holds (design 2.16), from what items knows is worn. */
  equippedWeaponType(characterId: number): string | undefined {
    return this.items().weapon(characterId);
  }

  // ---------------------------------------------------------------- the operation frame

  /**
   * Runs `fn` after every earlier operation on these characters in this process, so the
   * bag in memory follows the database in order. Each id's queue is joined at once, so two
   * operations on the same pair never wait on each other.
   */
  private serial<T>(ids: number[], fn: () => Promise<T>): Promise<T> {
    const before = ids.map((id) => this.tails.get(id) ?? Promise.resolve());
    const run = Promise.allSettled(before).then(fn);
    const tail = run.catch(() => {});
    for (const id of ids) this.tails.set(id, tail);
    void tail.then(() => {
      for (const id of ids) if (this.tails.get(id) === tail) this.tails.delete(id);
    });
    return run;
  }

  /** A fresh transaction's work. */
  private work(tx: Transaction): Work {
    return {
      tx,
      txId: randomUUID(),
      rows: new Map(),
      extra: new Map(),
      ledger: [],
      obtained: [],
      touched: new Set(),
      storage: new Set(),
      flushed: new Map(),
      expired: [],
      tokens: [],
    };
  }

  /**
   * Opens an operation in a transaction: locks the bag rows of `ids` in id order, records
   * the request id of the first (false when it applied already: stop), then locks their
   * item rows in instance id order and saves the shots spent from memory on them, so
   * nothing in the operation counts ammo already shot.
   */
  private async open(w: Work, ids: number[], request?: string): Promise<boolean> {
    const sorted = [...new Set(ids)].sort((a, b) => a - b);
    await w.tx.query(
      `INSERT INTO inventory_bags (character_id) SELECT unnest($1::bigint[]) ORDER BY 1
       ON CONFLICT DO NOTHING`,
      [sorted],
    );
    const bags = await w.tx.lockRows<{ character_id: string; extra: Record<string, number> }>(
      'inventory_bags',
      'character_id',
      sorted,
    );
    for (const b of bags) w.extra.set(Number(b.character_id), b.extra ?? {});
    if (request !== undefined) {
      const fresh = await w.tx.query(
        `INSERT INTO inventory_requests (character_id, request) VALUES ($1, $2)
         ON CONFLICT DO NOTHING RETURNING 1`,
        [ids[0], request],
      );
      if (fresh.length === 0) return false;
    }
    const rows = await this.readRows(
      w.tx,
      "character_id = ANY($1) AND place <> 'storage'",
      [sorted],
      true,
    );
    // Items past their time go first, so nothing in the operation sees (or uses) one.
    const now = Date.now();
    await this.purgeExpired(
      w,
      rows.filter((i) => i.expiresAt !== null && i.expiresAt <= now),
    );
    const gone = new Set(w.expired.map((i) => i.id));
    for (const i of rows) if (!gone.has(i.id)) w.rows.set(i.id, i);
    await this.saveShots(w, sorted);
    return true;
  }

  /**
   * Removes expired instances (B6.3b) in the operation's transaction, each written to the
   * ledger as gone ('expired'). The rows are locked already. The player is told after the
   * commit, and what was worn comes off with the refresh.
   */
  private async purgeExpired(w: Work, list: Instance[]): Promise<void> {
    if (list.length === 0) return;
    await w.tx.query('DELETE FROM inventory_items WHERE instance_id = ANY($1)', [
      list.map((i) => i.id),
    ]);
    for (const i of list) {
      const from =
        i.place === 'storage'
          ? i.accountId !== null
            ? owner.storage('account', i.accountId)
            : owner.storage('character', i.characterId!)
          : owner.character(i.characterId!);
      this.log(w, i, i.quantity, from, 'gone', 'expired');
      w.expired.push(i);
      if (i.characterId !== null && i.place !== 'storage') w.touched.add(i.characterId);
    }
  }

  /**
   * One operation on the characters `ids` (the first is the one acting, whose request id
   * it is): one transaction that opens them (`open`: bag rows, request id, item rows, the
   * shots spent), runs `fn` and writes the ledger. After the commit the bags in memory
   * follow, clients are told and `item.obtained` is sent. `saving` refuses shots
   * meanwhile, for operations that can take stacks out of the bag.
   *
   * With the caller's `tx` it runs inside a savepoint of that transaction (a refusal undoes
   * only this part), and what memory learns waits for `changed` after the caller commits.
   */
  private async operate<T>(
    ids: number[],
    options: { request?: string | undefined; tx?: Transaction | undefined; saving?: boolean },
    fn: (w: Work) => Promise<T>,
  ): Promise<Done<T>> {
    const sorted = [...new Set(ids)].sort((a, b) => a - b);
    const run = async (w: Work): Promise<Done<T>> => {
      if (!(await this.open(w, ids, options.request))) return { repeated: true };
      const value = await fn(w);
      await this.writeLedger(w.tx, w.txId, w.ledger);
      return { repeated: false, value };
    };
    const held = options.saving ? sorted.filter((id) => this.bags.has(id)) : [];
    if (options.tx) {
      const w = this.work(options.tx);
      const point = `inventory_op_${++this.savepoints}`;
      for (const id of held) this.hold(id, 1);
      let done: Done<T>;
      try {
        await w.tx.query(`SAVEPOINT ${point}`);
        done = await run(w);
        await w.tx.query(`RELEASE SAVEPOINT ${point}`);
      } catch (err) {
        await w.tx.query(`ROLLBACK TO SAVEPOINT ${point}`).catch(() => {});
        this.unsave(w.flushed);
        for (const id of held) this.hold(id, -1);
        throw err;
      }
      this.join(w, done.repeated ? [] : held);
      if (!done.repeated) {
        for (const t of w.tokens) {
          const list = this.joinedTokens.get(t.characterId) ?? [];
          list.push({ txId: w.txId, token: t.token, lost: t.lost });
          this.joinedTokens.set(t.characterId, list);
        }
      }
      if (done.repeated) for (const id of held) this.hold(id, -1);
      // Inside an item use (a gift box): what it gave is told when the use commits.
      const use = this.uses.get(options.tx);
      if (use && !done.repeated) {
        use.nested = true;
        use.obtained.push(...w.obtained);
      }
      return done;
    }
    return this.serial(sorted, async () => {
      for (const id of held) this.hold(id, 1);
      const box: { w?: Work } = {};
      let done: Done<T>;
      try {
        done = await this.ctx.db.transaction((tx) => run((box.w = this.work(tx))));
      } catch (err) {
        if (box.w) {
          this.unsave(box.w.flushed);
          // A refusal undoes the removal of what expired with it: clear it on its own.
          if (box.w.expired.length > 0) for (const id of sorted) this.expireNow(id);
        }
        throw err;
      } finally {
        for (const id of held) this.hold(id, -1);
      }
      // Committed: what follows only tells memory and clients, so a failure there (a lost
      // connection) is logged and never rejects, or a caller would take a committed change
      // for one that did not happen (loot would leave a picked-up item on the ground).
      try {
        if (done.repeated) await this.refresh(ids[0]!);
        else await this.after(box.w!, sorted);
      } catch (err) {
        this.ctx.log.error('telling an inventory change failed after its commit', {
          characters: sorted,
          err: String(err),
        });
      }
      return done;
    });
  }

  private hold(characterId: number, by: 1 | -1): void {
    const n = (this.holds.get(characterId) ?? 0) + by;
    if (n > 0) this.holds.set(characterId, n);
    else this.holds.delete(characterId);
  }

  /**
   * An operation in a caller's transaction is done: until `changed` (or, if it never comes,
   * JOINED_MS), its saved shots and its hold wait for the caller's commit.
   */
  private join(w: Work, held: number[]): void {
    for (const id of new Set([...w.flushed.keys(), ...held])) {
      const shots = w.flushed.get(id) ?? [];
      if (shots.length === 0 && !held.includes(id)) continue;
      const timer = setTimeout(() => {
        this.ctx.log.warn('changed() was not called after a caller transaction', {
          characterId: id,
        });
        void this.serial([id], async () => {
          await this.settle(id, [w.txId]);
          await this.refresh(id);
        }).catch((err: unknown) =>
          this.ctx.log.error('settling a caller transaction failed', { err: String(err) }),
        );
      }, JOINED_MS);
      timer.unref?.();
      let open = this.joined.get(id);
      if (!open) this.joined.set(id, (open = new Map()));
      open.set(w.txId, { shots, held: held.includes(id), timer });
    }
  }

  /**
   * Settles what operations in callers' transactions left for a character: shots saved in
   * a transaction that committed (its ledger lines are there) stay saved; the others are
   * spent again, unsaved; holds end.
   */
  private async settle(characterId: number, only?: string[]): Promise<void> {
    const open = this.joined.get(characterId);
    if (!open) return;
    const txs = (only ?? [...open.keys()]).filter((t) => open.has(t));
    const asked = txs.filter((t) => open.get(t)!.shots.length > 0);
    const committed = new Set(
      asked.length === 0
        ? []
        : (
            await this.ctx.db.query<{ tx: string }>(
              'SELECT DISTINCT tx FROM inventory_ledger WHERE tx = ANY($1::uuid[])',
              [asked],
            )
          ).map((r) => r.tx),
    );
    for (const t of txs) {
      const j = open.get(t);
      if (!j) continue;
      open.delete(t);
      clearTimeout(j.timer);
      if (j.shots.length > 0 && !committed.has(t)) this.unsave(new Map([[characterId, j.shots]]));
      if (j.held) this.hold(characterId, -1);
    }
    if (open.size === 0) this.joined.delete(characterId);
  }

  /** After a commit: bags in memory, clients, storage windows and `item.obtained`. */
  private async after(w: Work, ids: number[]): Promise<void> {
    for (const t of w.tokens) this.noteToken(t.characterId, t.token, t.lost);
    for (const id of ids) await this.refresh(id);
    for (const o of w.obtained) this.ctx.events.emit(standardEvents.itemObtained, o);
    this.tellExpired(w.expired);
    if (w.storage.size > 0) {
      for (const [id, bag] of this.bags) {
        if (bag.storageOpen && (await this.storageKeys(id)).some((k) => w.storage.has(k))) {
          await this.sendStorage(id);
        }
      }
    }
  }

  /**
   * The caller's transaction (`tx` in OpOptions) ended: call it after the commit, and after
   * a rollback too. The character's bag in memory reads the database again, the shots the
   * operation saved stay saved only if the caller committed, and its client is told.
   */
  async changed(characterId: number): Promise<void> {
    await this.serial([characterId], async () => {
      await this.settleTokens(characterId);
      await this.settle(characterId);
      await this.refresh(characterId);
    });
  }

  /** The module starts (again, after a stop): expiry timers may be set. */
  resume(): void {
    this.stopped = false;
  }

  /** Clears the timers of callers' transactions (the server stops). */
  stop(): void {
    this.stopped = true;
    for (const open of this.joined.values()) for (const j of open.values()) clearTimeout(j.timer);
    for (const t of this.expiryTimers.values()) clearTimeout(t);
    this.expiryTimers.clear();
  }

  private async writeLedger(tx: Queryable, txId: string, ledger: LedgerLine[]): Promise<void> {
    if (ledger.length === 0) return;
    // Lines without an instance (summed-up stacks, D19) add up per item, owners and reason.
    const lines: LedgerLine[] = [];
    const summed = new Map<string, LedgerLine>();
    for (const l of ledger) {
      if (l.instance !== null) {
        lines.push(l);
        continue;
      }
      const key = `${l.item}|${l.from}|${l.to}|${l.reason}`;
      const same = summed.get(key);
      if (same) same.quantity += l.quantity;
      else summed.set(key, { ...l });
    }
    lines.push(...summed.values());
    await tx.query(
      `INSERT INTO inventory_ledger (tx, instance_id, item_id, quantity, from_owner, to_owner, reason)
       SELECT $1, unnest($2::bigint[]), unnest($3::int[]), unnest($4::int[]), unnest($5::text[]),
              unnest($6::text[]), unnest($7::text[])`,
      [
        txId,
        lines.map((l) => l.instance),
        lines.map((l) => l.item),
        lines.map((l) => l.quantity),
        lines.map((l) => l.from),
        lines.map((l) => l.to),
        lines.map((l) => l.reason),
      ],
    );
  }

  /** A ledger line, with the instance id only when the item keeps a full history. */
  private log(w: Work, i: Instance, quantity: number, from: string, to: string, reason: string) {
    const def = this.items().item(i.itemId);
    const keep = !def || this.detailed(def, i.grade);
    w.ledger.push({ instance: keep ? i.id : null, item: i.itemId, quantity, from, to, reason });
  }

  // ---------------------------------------------------------------- rows in a transaction

  private bagOf(w: Work, characterId: number): Instance[] {
    return [...w.rows.values()].filter((i) => i.characterId === characterId);
  }

  private at(w: Work, characterId: number, place: Place, tab: string, slot: number) {
    for (const i of w.rows.values()) {
      if (i.characterId === characterId && i.place === place && i.tab === tab && i.slot === slot) {
        return i;
      }
    }
    return undefined;
  }

  private size(w: Work, characterId: number, tab: string): number {
    return this.sizeOf(tab, w.extra.get(characterId) ?? {});
  }

  /** The lowest free slot of a tab, or undefined when it is full. */
  private free(w: Work, characterId: number, tab: string, taken: Set<number> = new Set()) {
    const used = new Set(taken);
    for (const i of this.bagOf(w, characterId))
      if (i.place === 'bag' && i.tab === tab) used.add(i.slot);
    const size = this.size(w, characterId, tab);
    for (let s = 0; s < size; s++) if (!used.has(s)) return s;
    return undefined;
  }

  private bagItem(w: Work, characterId: number, tab: string, slot: number): Instance {
    if (!this.layout().tabs.some((t) => t.key === tab)) {
      throw new InventoryFailure('unknown_tab', { tab });
    }
    const i = this.at(w, characterId, 'bag', tab, slot);
    if (!i) throw new InventoryFailure('empty');
    return i;
  }

  private async insert(
    w: Work,
    where: {
      characterId: number | null;
      accountId: number | null;
      place: Place;
      tab: string;
      slot: number;
    },
    s: {
      itemId: number;
      quantity: number;
      grade: string;
      bound: boolean;
      boundAccount: boolean;
      expiresAt: number | null;
      stats: RolledStat[];
    },
    keep?: {
      instanceId?: number | undefined;
      upgradeSlots?: number | null | undefined;
      upgrades?: number | undefined;
    },
  ): Promise<Instance> {
    let id = keep?.instanceId;
    if (id !== undefined) {
      const used = await w.tx.query('SELECT 1 FROM inventory_items WHERE instance_id = $1', [id]);
      if (used.length > 0) id = undefined;
    }
    const [row] = await w.tx.query<Row>(
      `INSERT INTO inventory_items (${id === undefined ? '' : 'instance_id, '}character_id, account_id, place, tab, slot,
         item_id, quantity, grade, bound, upgrade_slots, upgrades, bound_account, expires_at)
       VALUES (${id === undefined ? '' : '$14, '}$1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING ${COLUMNS}`,
      [
        where.characterId,
        where.accountId,
        where.place,
        where.tab,
        where.slot,
        s.itemId,
        s.quantity,
        s.grade,
        s.bound,
        keep?.upgradeSlots ?? null,
        keep?.upgrades ?? 0,
        s.boundAccount,
        s.expiresAt === null ? null : new Date(s.expiresAt),
        ...(id === undefined ? [] : [id]),
      ],
    );
    if (s.stats.length > 0) {
      await w.tx.query(
        `INSERT INTO inventory_item_stats (instance_id, stat, value)
         SELECT $1, unnest($2::text[]), unnest($3::float8[])`,
        [row!.instance_id, s.stats.map((x) => x.stat), s.stats.map((x) => x.value)],
      );
    }
    const i = instanceOf(row!, s.stats);
    if (i.place !== 'storage') w.rows.set(i.id, i);
    if (i.characterId !== null && i.place !== 'storage') w.touched.add(i.characterId);
    return i;
  }

  private async setQuantity(w: Work, i: Instance, quantity: number): Promise<void> {
    if (quantity <= 0) {
      await w.tx.query('DELETE FROM inventory_items WHERE instance_id = $1', [i.id]);
      w.rows.delete(i.id);
    } else {
      await w.tx.query('UPDATE inventory_items SET quantity = $2 WHERE instance_id = $1', [
        i.id,
        quantity,
      ]);
    }
    i.quantity = quantity;
    if (i.characterId !== null) w.touched.add(i.characterId);
  }

  /**
   * Puts instances where they go, all at once: each first to a slot no other row can have
   * (minus its instance id), so swaps never meet the one-item-per-slot rule halfway.
   */
  private async place(w: Work, moves: Move[]): Promise<void> {
    if (moves.length === 0) return;
    await w.tx.query('UPDATE inventory_items SET slot = -instance_id WHERE instance_id = ANY($1)', [
      moves.map((m) => m.i.id),
    ]);
    for (const m of moves) {
      const characterId = m.characterId === undefined ? m.i.characterId : m.characterId;
      const accountId = m.accountId === undefined ? m.i.accountId : m.accountId;
      await w.tx.query(
        `UPDATE inventory_items SET place = $2, tab = $3, slot = $4, character_id = $5, account_id = $6
         WHERE instance_id = $1`,
        [m.i.id, m.place, m.tab, m.slot, characterId, accountId],
      );
      if (m.i.characterId !== null) w.touched.add(m.i.characterId);
      if (characterId !== null) w.touched.add(characterId);
      m.i.place = m.place;
      m.i.tab = m.tab;
      m.i.slot = m.slot;
      m.i.characterId = characterId;
      m.i.accountId = accountId;
      if (m.place === 'storage') w.rows.delete(m.i.id);
      else w.rows.set(m.i.id, m.i);
    }
  }

  /**
   * The grade and stats of one instance being made from a stack: what the stack brings,
   * else rolled by items (a unique item rolls its stats, design 12).
   */
  private made(def: ItemDef, s: ItemStack): { grade: string; stats: RolledStat[] } {
    const unique = def.max_stack <= 1;
    if (s.grade !== undefined && (s.stats !== undefined || !unique)) {
      return { grade: s.grade, stats: unique ? (s.stats ?? []) : [] };
    }
    try {
      const rolled = this.items().roll(def.id, s.grade ? { grade: s.grade } : {});
      return { grade: rolled.grade, stats: unique ? (s.stats ?? rolled.stats) : [] };
    } catch (err) {
      if (err instanceof ItemFailure) throw new InventoryFailure('unknown_item', { item: def.id });
      throw err;
    }
  }

  /**
   * Puts stacks in a character's bag: a stackable item fills stacks of the same item,
   * grade and binding first, then free slots; a unique item takes one slot each, each
   * rolled as it is made when the stack brings no stats. Nothing fits: bag_full, and the
   * transaction rolls back with nothing lost.
   */
  private async putIn(
    w: Work,
    characterId: number,
    stacks: ItemStack[],
    reason: string,
    from: string | null,
  ): Promise<Instance[]> {
    const placed: Instance[] = [];
    for (const s of stacks) {
      const def = this.def(s.item);
      const quantity = s.quantity ?? 1;
      if (!Number.isInteger(quantity) || quantity < 1) {
        throw new InventoryFailure('bad_quantity');
      }
      const tab = this.tabOf(def);
      const bound = s.bound ?? def.bound_on_pickup;
      const boundAccount = bound && (s.boundAccount ?? def.bind_to === 'account');
      const expiresAt = s.expiresAt !== undefined ? s.expiresAt : this.expiryOf(def);
      if (expiresAt !== null && expiresAt <= Date.now()) {
        throw new InventoryFailure('expired', { item: def.id });
      }
      if (def.one_of_a_kind) await this.checkUnique(w, characterId, def, quantity);
      const stackable = def.max_stack > 1;
      // A stack has one grade; each unique item is made (and rolled) on its own.
      const first = this.made(def, s);
      let left = quantity;
      if (stackable) {
        const kind = { itemId: def.id, grade: first.grade, bound, boundAccount, expiresAt };
        const existing = this.bagOf(w, characterId)
          .filter((i) => i.place === 'bag' && i.tab === tab && sameKind(i, kind))
          .sort((a, b) => a.slot - b.slot);
        for (const i of existing) {
          const room = def.max_stack - i.quantity;
          if (room <= 0 || left === 0) continue;
          const n = Math.min(room, left);
          await this.setQuantity(w, i, i.quantity + n);
          left -= n;
          placed.push(i);
          if (from !== null) this.log(w, i, n, from, owner.character(characterId), reason);
        }
      }
      while (left > 0) {
        const slot = this.free(w, characterId, tab);
        if (slot === undefined) throw new InventoryFailure('bag_full', { tab });
        const n = stackable ? Math.min(left, def.max_stack) : 1;
        const one = stackable || left === quantity ? first : this.made(def, s);
        const i = await this.insert(
          w,
          { characterId, accountId: null, place: 'bag', tab, slot },
          {
            itemId: def.id,
            quantity: n,
            grade: one.grade,
            bound,
            boundAccount,
            expiresAt,
            stats: one.stats,
          },
          // Only one instance can keep an id: the first unit of a unique item.
          left === quantity
            ? { instanceId: s.instanceId, upgradeSlots: s.upgradeSlots, upgrades: s.upgrades }
            : undefined,
        );
        left -= n;
        placed.push(i);
        if (from !== null) this.log(w, i, n, from, owner.character(characterId), reason);
      }
      w.obtained.push({ characterId, itemId: def.id, quantity, reason });
    }
    return placed;
  }

  /** The stack an instance becomes as it leaves (all of it, or `quantity` split off). */
  private stackOf(i: Instance, quantity: number): ItemStack {
    const whole = quantity >= i.quantity;
    return {
      item: i.itemId,
      quantity,
      grade: i.grade,
      stats: i.stats,
      bound: i.bound,
      boundAccount: i.boundAccount,
      expiresAt: i.expiresAt,
      ...(whole ? { instanceId: i.id } : {}),
      upgradeSlots: i.upgradeSlots,
      upgrades: i.upgrades,
    };
  }

  /** Takes `quantity` out of an instance, logging it as gone to `to`. */
  private async takeFrom(
    w: Work,
    i: Instance,
    quantity: number,
    to: string,
    reason: string,
    log = true,
  ): Promise<ItemStack> {
    const stack = this.stackOf(i, quantity);
    if (log && i.characterId !== null) {
      this.log(w, i, quantity, owner.character(i.characterId), to, reason);
    }
    await this.setQuantity(w, i, i.quantity - quantity);
    return stack;
  }

  /** Takes `quantity` of an item out of a character's bag, lowest slots first. */
  private async takeOut(
    w: Work,
    characterId: number,
    itemId: number,
    quantity: number,
    to: string,
    reason: string,
    log = true,
  ): Promise<ItemStack[]> {
    if (!Number.isInteger(quantity) || quantity < 1) throw new InventoryFailure('bad_quantity');
    const stacks = this.bagOf(w, characterId)
      .filter((i) => i.place === 'bag' && i.itemId === itemId)
      .sort((a, b) => a.tab.localeCompare(b.tab) || a.slot - b.slot);
    const have = stacks.reduce((n, i) => n + i.quantity, 0);
    if (have < quantity) throw new InventoryFailure('not_enough', { item: itemId, have });
    const out: ItemStack[] = [];
    let left = quantity;
    for (const i of stacks) {
      if (left === 0) break;
      const n = Math.min(left, i.quantity);
      out.push(await this.takeFrom(w, i, n, to, reason, log));
      left -= n;
    }
    return out;
  }

  // ---------------------------------------------------------------- services (B6.3b)

  /** When a new one of an item goes (epoch ms), or null when it never does. */
  private expiryOf(def: ItemDef): number | null {
    return this.items().expiryFor(def) ?? null;
  }

  /**
   * Whether a stack on its way somewhere (a mail attachment, an item on the ground) has
   * expired: its own time, else the definition's date. Loot and mail ask this.
   */
  expired(stack: ItemStack, now = Date.now()): boolean {
    const def = this.items().item(stack.item);
    const at = stack.expiresAt !== undefined ? stack.expiresAt : def ? this.expiryOf(def) : null;
    return at !== null && at <= now;
  }

  /** Whether two characters belong to one account. */
  private async sameAccount(a: number, b: number): Promise<boolean> {
    if (a === b) return true;
    const service = this.characters().service;
    return (await service.accountOf(a)) === (await service.accountOf(b));
  }

  /**
   * One of a kind (B6.3b): a character holds one only, counting its bag, what it wears
   * and its storage (the account's when storage is shared). The storage row is locked, as
   * a deposit locks it, so two characters of one account cannot each take one in at once.
   */
  private async checkUnique(
    w: Work,
    characterId: number,
    def: ItemDef,
    quantity: number,
    except?: number,
  ): Promise<void> {
    const held = () => new InventoryFailure('unique_held', { item: def.id });
    if (quantity > 1) throw held();
    if (this.bagOf(w, characterId).some((i) => i.itemId === def.id)) throw held();
    // Neither the character's storage nor the account's bank may hold another.
    for (const box of BOXES) {
      const store = await this.lockStorage(w, characterId, box);
      if (store.items.some((i) => i.itemId === def.id && i.id !== except)) throw held();
    }
  }

  // ---------------------------------------------------------------- the API other modules call

  /**
   * Puts items in a character's bag (design 2.20.3): a pickup, a shop buy, a mail claim,
   * a reward, a GM give. All of them or none: a full bag throws bag_full with nothing
   * written. `other` is where they come from (default 'made').
   */
  async add(
    characterId: number,
    stacks: ItemStack[],
    options: OpOptions,
  ): Promise<Done<Instance[]>> {
    return this.operate([characterId], options, (w) =>
      this.putIn(w, characterId, stacks, options.reason, options.other ?? 'made'),
    );
  }

  /**
   * Takes items out of a character's bag (not what it wears), lowest slots first, and
   * returns what was taken with its instance data so it can go somewhere else. Not enough:
   * not_enough, nothing taken. `other` is where they go (default 'gone').
   */
  async remove(
    characterId: number,
    itemId: number,
    quantity: number,
    options: OpOptions,
  ): Promise<Done<ItemStack[]>> {
    return this.operate([characterId], { ...options, saving: true }, (w) =>
      this.takeOut(w, characterId, itemId, quantity, options.other ?? 'gone', options.reason),
    );
  }

  /** Takes one instance (or `quantity` of its stack) out of a character's bag. */
  async removeInstance(
    characterId: number,
    instanceId: number,
    quantity: number | undefined,
    options: OpOptions,
  ): Promise<Done<ItemStack>> {
    return this.operate([characterId], { ...options, saving: true }, async (w) => {
      const i = w.rows.get(instanceId);
      if (!i || i.characterId !== characterId || i.place !== 'bag') {
        throw new InventoryFailure('empty');
      }
      const n = quantity ?? i.quantity;
      if (!Number.isInteger(n) || n < 1 || n > i.quantity)
        throw new InventoryFailure('bad_quantity');
      return this.takeFrom(w, i, n, options.other ?? 'gone', options.reason);
    });
  }

  /**
   * Reads the instances at some places of a character's bag, their rows locked, inside the
   * caller's transaction (B6.5: enhancement decides on what it read, and nothing else can
   * change those rows until it commits). `undefined` for an empty place. With a request id
   * that applied already it returns `repeated` and nothing else.
   */
  async inspect(
    characterId: number,
    spots: Spot[],
    options: OpOptions,
  ): Promise<Done<(Instance | undefined)[]>> {
    return this.operate([characterId], options, async (w) =>
      spots.map((s) => {
        const i = this.at(w, characterId, s.place, s.tab, s.slot);
        return i ? { ...i, stats: [...i.stats] } : undefined;
      }),
    );
  }

  /**
   * Sets the scroll slots left and the scrolls applied on one instance, in the bag or worn
   * (B6.5). The change is part of the caller's transaction; call `changed` after it ends.
   */
  async setUpgrades(
    characterId: number,
    instanceId: number,
    change: { slots: number | null; upgrades: number },
    options: OpOptions,
  ): Promise<Done> {
    return this.operate([characterId], options, async (w) => {
      const i = w.rows.get(instanceId);
      if (!i || i.characterId !== characterId || i.place === 'storage') {
        throw new InventoryFailure('empty');
      }
      await w.tx.query(
        'UPDATE inventory_items SET upgrade_slots = $2, upgrades = $3 WHERE instance_id = $1',
        [i.id, change.slots, change.upgrades],
      );
      i.upgradeSlots = change.slots;
      i.upgrades = change.upgrades;
      w.touched.add(characterId);
    });
  }

  /**
   * Destroys one instance, in the bag or worn (a failed risk scroll, B6.5). The ledger shows
   * it going to 'gone'. What is worn comes off first in memory when the bag is told.
   */
  async destroy(
    characterId: number,
    instanceId: number,
    options: OpOptions,
  ): Promise<Done<ItemStack>> {
    return this.operate([characterId], { ...options, saving: true }, async (w) => {
      const i = w.rows.get(instanceId);
      if (!i || i.characterId !== characterId || i.place === 'storage') {
        throw new InventoryFailure('empty');
      }
      return this.takeFrom(w, i, i.quantity, options.other ?? 'gone', options.reason);
    });
  }

  /**
   * Moves items from one character's bag to another's in one transaction (trades, mail
   * between players, GM moves): both bag rows locked in id order. Bound items stay with
   * their character; account-bound ones (B6.3b) move between the account's characters.
   */
  async transfer(
    from: number,
    to: number,
    itemId: number,
    quantity: number,
    options: OpOptions,
  ): Promise<Done<Instance[]>> {
    return this.operate([from, to], { ...options, saving: true }, async (w) => {
      const same = await this.sameAccount(from, to);
      const stacks = await this.takeOut(
        w,
        from,
        itemId,
        quantity,
        owner.character(to),
        options.reason,
        false,
      );
      if (stacks.some((s) => s.bound && !(s.boundAccount && same))) {
        throw new InventoryFailure('bound');
      }
      return this.putIn(w, to, stacks, options.reason, owner.character(from));
    });
  }

  // ---------------------------------------------------------------- player operations

  /**
   * Moves a bag slot's contents to another slot of the same tab: into an empty slot, onto
   * a stack of the same item (they merge up to the stack size, the rest stays), or onto
   * another item (they swap).
   */
  async move(
    characterId: number,
    tab: string,
    from: number,
    to: number,
    options: Partial<OpOptions> = {},
  ): Promise<Done> {
    // A merge can take a stack away: no ammo is spent from it meanwhile.
    return this.operate([characterId], { ...options, saving: true }, async (w) => {
      const src = this.bagItem(w, characterId, tab, from);
      if (to < 0 || to >= this.size(w, characterId, tab))
        throw new InventoryFailure('unknown_slot');
      if (to === from) return;
      const dst = this.at(w, characterId, 'bag', tab, to);
      if (!dst) {
        await this.place(w, [{ i: src, place: 'bag', tab, slot: to }]);
        return;
      }
      const def = this.def(src.itemId);
      if (def.max_stack > 1 && sameKind(dst, src) && dst.quantity < def.max_stack) {
        const n = Math.min(src.quantity, def.max_stack - dst.quantity);
        this.log(w, src, n, `instance:${src.id}`, `instance:${dst.id}`, 'merge');
        await this.setQuantity(w, dst, dst.quantity + n);
        await this.setQuantity(w, src, src.quantity - n);
        return;
      }
      await this.place(w, [
        { i: src, place: 'bag', tab, slot: to },
        { i: dst, place: 'bag', tab, slot: from },
      ]);
    });
  }

  /** Splits `quantity` off a stack into slot `to` of its tab, or the first free one. */
  async split(
    characterId: number,
    tab: string,
    slot: number,
    quantity: number,
    to: number | undefined,
    options: Partial<OpOptions> = {},
  ): Promise<Done<Instance>> {
    // The stack shrinks: no shot is taken from it meanwhile.
    return this.operate([characterId], { ...options, saving: true }, async (w) => {
      const src = this.bagItem(w, characterId, tab, slot);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity >= src.quantity) {
        throw new InventoryFailure('bad_quantity');
      }
      let target = to;
      if (target === undefined || this.at(w, characterId, 'bag', tab, target)) {
        target = this.free(w, characterId, tab);
      }
      if (target === undefined) throw new InventoryFailure('bag_full', { tab });
      if (target < 0 || target >= this.size(w, characterId, tab)) {
        throw new InventoryFailure('unknown_slot');
      }
      await this.setQuantity(w, src, src.quantity - quantity);
      const made = await this.insert(
        w,
        { characterId, accountId: null, place: 'bag', tab, slot: target },
        {
          itemId: src.itemId,
          quantity,
          grade: src.grade,
          bound: src.bound,
          boundAccount: src.boundAccount,
          expiresAt: src.expiresAt,
          stats: [],
        },
      );
      this.log(w, made, quantity, `instance:${src.id}`, owner.character(characterId), 'split');
      return made;
    });
  }

  /**
   * Sorts a tab: stacks of the same item, grade and binding merge, then the items are packed
   * from slot 0 in this order: the item's kind (equipment, costume, consumable, ammo,
   * material, quest, setup, misc), gear by the order of the equipment slot that takes its
   * type (weapon, shield, hat...), the item id, the better grade first, the bigger stack
   * first.
   */
  async sort(characterId: number, tab: string, options: Partial<OpOptions> = {}): Promise<Done> {
    return this.operate([characterId], { ...options, saving: true }, async (w) => {
      if (!this.layout().tabs.some((t) => t.key === tab)) {
        throw new InventoryFailure('unknown_tab', { tab });
      }
      const list = this.bagOf(w, characterId)
        .filter((i) => i.place === 'bag' && i.tab === tab)
        .sort((a, b) => a.slot - b.slot);
      for (const i of list) {
        if (i.quantity <= 0) continue;
        const def = this.items().item(i.itemId);
        if (!def || def.max_stack <= 1) continue;
        for (const j of list) {
          if (j === i || j.slot < i.slot || j.quantity <= 0 || !sameKind(j, i)) continue;
          const n = Math.min(j.quantity, def.max_stack - i.quantity);
          if (n <= 0) break;
          this.log(w, j, n, `instance:${j.id}`, `instance:${i.id}`, 'merge');
          await this.setQuantity(w, i, i.quantity + n);
          await this.setQuantity(w, j, j.quantity - n);
        }
      }
      const layout = this.layout();
      const kindOrder = (itemId: number) => {
        const def = this.items().item(itemId);
        return def ? KINDS.indexOf(def.kind) : KINDS.length;
      };
      const gearOrder = (itemId: number) => {
        const def = this.items().item(itemId);
        const at = def ? layout.slots.findIndex((x) => x.accepts.includes(def.equip_type)) : -1;
        return at < 0 ? layout.slots.length : at;
      };
      const kept = list
        .filter((i) => i.quantity > 0)
        .sort(
          (a, b) =>
            kindOrder(a.itemId) - kindOrder(b.itemId) ||
            gearOrder(a.itemId) - gearOrder(b.itemId) ||
            a.itemId - b.itemId ||
            (layout.rank.get(b.grade) ?? 0) - (layout.rank.get(a.grade) ?? 0) ||
            Number(b.bound) - Number(a.bound) ||
            b.quantity - a.quantity ||
            a.id - b.id,
        );
      const moves = kept
        .map((i, slot) => ({ i, place: 'bag' as const, tab, slot }))
        .filter((m) => m.i.slot !== m.slot);
      await this.place(w, moves);
    });
  }

  /**
   * Drops `quantity` of a stack on the ground through loot's drop handler (Review D5), in
   * the same transaction. Without a handler, or for a bound item, it is refused.
   */
  async drop(
    characterId: number,
    tab: string,
    slot: number,
    quantity: number,
    options: Partial<OpOptions> = {},
  ): Promise<Done> {
    const handler = [...this.drops.values()][0];
    if (!handler) throw new InventoryFailure('no_drop');
    return this.operate([characterId], { ...options, saving: true }, async (w) => {
      const src = this.bagItem(w, characterId, tab, slot);
      if (src.bound) throw new InventoryFailure('bound');
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > src.quantity) {
        throw new InventoryFailure('bad_quantity');
      }
      const stack = await this.takeFrom(w, src, quantity, 'ground', options.reason ?? 'drop');
      await handler({ characterId, stack, tx: w.tx });
    });
  }

  /** The equipment slots that fit an item, in their order. */
  slotsFor(def: ItemDef): SlotDef[] {
    if (def.kind !== 'equipment' && def.kind !== 'costume') return [];
    return this.layout().slots.filter(
      (s) => s.kind === def.kind && (s.accepts.length === 0 || s.accepts.includes(def.equip_type)),
    );
  }

  /** The slots an item of `equipType` worn in `slot` blocks (a two-hander: the shield). */
  private blockedBy(slot: string, equipType: string): string[] {
    const def = this.layout().slots.find((s) => s.key === slot);
    return (def?.blocks ?? [])
      .filter((b) => b.equip_types.includes(equipType))
      .flatMap((b) => b.slots);
  }

  /**
   * Wears the item in a bag slot (design 2.20.2): in `to`, or the first fitting slot that
   * is free, else the first that fits. Its requirements (level, job, stats and weapon type
   * through the condition registry, owner equip-stat-requirements) are checked with the
   * stats as they are now. What it replaces, and what it blocks or is blocked by (a
   * two-hander and a shield), goes back to the bag; no room refuses. Bound on equip binds
   * it. After the commit its stats go on as modifiers with its instance id as the source,
   * `item.equipped` and `item.unequipped` go out and the look follows.
   */
  async equip(
    characterId: number,
    tab: string,
    slot: number,
    to: string | undefined,
    options: Partial<OpOptions> = {},
  ): Promise<Done<string>> {
    await this.characters().stats.state(characterId);
    return this.operate([characterId], options, async (w) => {
      const src = this.bagItem(w, characterId, tab, slot);
      const def = this.def(src.itemId);
      const fits = this.slotsFor(def);
      if (fits.length === 0) throw new InventoryFailure('not_wearable');
      const wornAt = (key: string) => this.at(w, characterId, 'worn', key, 0);
      const target = to
        ? fits.find((s) => s.key === to)
        : (fits.find((s) => !wornAt(s.key)) ?? fits[0]);
      if (!target) throw new InventoryFailure('wrong_slot', { slot: to ?? '' });
      if (!this.items().meets(characterId, def.id)) throw new InventoryFailure('requirements');
      const off: Instance[] = [];
      const current = wornAt(target.key);
      if (current) off.push(current);
      for (const b of this.blockedBy(target.key, def.equip_type)) {
        const worn = wornAt(b);
        if (worn && !off.includes(worn)) off.push(worn);
      }
      for (const worn of this.bagOf(w, characterId)) {
        if (worn.place !== 'worn' || off.includes(worn) || worn.tab === target.key) continue;
        const wornDef = this.items().item(worn.itemId);
        if (wornDef && this.blockedBy(worn.tab, wornDef.equip_type).includes(target.key)) {
          off.push(worn);
        }
      }
      const moves: Move[] = [{ i: src, place: 'worn', tab: target.key, slot: 0 }];
      const taken = new Map<string, Set<number>>();
      for (const worn of off) {
        const wornTab = this.tabOf(this.def(worn.itemId));
        let set = taken.get(wornTab);
        if (!set) taken.set(wornTab, (set = new Set()));
        // The item it replaces takes the freed slot when they share a tab.
        let free = wornTab === tab && !set.has(slot) ? slot : undefined;
        if (free === undefined) {
          const others = new Set(set);
          if (wornTab === tab) others.add(slot);
          free = this.free(w, characterId, wornTab, others);
        }
        if (free === undefined) throw new InventoryFailure('bag_full', { tab: wornTab });
        set.add(free);
        moves.push({ i: worn, place: 'bag', tab: wornTab, slot: free });
      }
      await this.place(w, moves);
      if (def.bound_on_equip && !src.bound) {
        const account = def.bind_to === 'account';
        await w.tx.query(
          'UPDATE inventory_items SET bound = true, bound_account = $2 WHERE instance_id = $1',
          [src.id, account],
        );
        src.bound = true;
        src.boundAccount = account;
      }
      return target.key;
    });
  }

  /** Takes off what is worn in an equipment slot, into its tab: slot `to`, or the first free. */
  async unequip(
    characterId: number,
    slot: string,
    to: number | undefined,
    options: Partial<OpOptions> = {},
  ): Promise<Done> {
    return this.operate([characterId], options, async (w) => {
      const worn = this.at(w, characterId, 'worn', slot, 0);
      if (!worn) throw new InventoryFailure('empty');
      const tab = this.tabOf(this.def(worn.itemId));
      let target = to;
      if (
        target === undefined ||
        target >= this.size(w, characterId, tab) ||
        this.at(w, characterId, 'bag', tab, target)
      ) {
        target = this.free(w, characterId, tab);
      }
      if (target === undefined) throw new InventoryFailure('bag_full', { tab });
      await this.place(w, [{ i: worn, place: 'bag', tab, slot: target }]);
    });
  }

  /**
   * A tab grows by its expansion step (or `slots`), up to its maximum (owner,
   * storage-sharing: tabs grow with expansion items). Refused at the maximum.
   */
  async expand(
    characterId: number,
    tab: string,
    slots: number | undefined,
    options: Partial<OpOptions> = {},
  ): Promise<Done<number>> {
    return this.operate([characterId], options, async (w) => {
      const def = this.layout().tabs.find((t) => t.key === tab);
      if (!def) throw new InventoryFailure('unknown_tab', { tab });
      const extra = { ...(w.extra.get(characterId) ?? {}) };
      const before = this.sizeOf(tab, extra);
      if (before >= def.max_slots) throw new InventoryFailure('tab_maxed', { tab });
      extra[tab] = (extra[tab] ?? 0) + (slots ?? def.expand_step);
      await w.tx.query('UPDATE inventory_bags SET extra = $2 WHERE character_id = $1', [
        characterId,
        JSON.stringify(extra),
      ]);
      w.extra.set(characterId, extra);
      w.touched.add(characterId);
      return this.sizeOf(tab, extra);
    });
  }

  /**
   * Hands one of a bag slot's item in to items' collection list (owner,
   * collection-uses-items: it is used up), in the same transaction: in `category`, or with
   * none, a costume into the account's wardrobe. items' refusals (an unknown category, an
   * item it does not list, one already handed in) keep the item. After the commit items
   * reloads the list, so bonuses and clients never show a hand-in that rolled back.
   */
  async handIn(
    characterId: number,
    tab: string,
    slot: number,
    category: string | undefined,
    options: Partial<OpOptions> = {},
  ): Promise<Done> {
    const collection = this.items().collection;
    const done = await this.operate([characterId], { ...options, saving: true }, async (w) => {
      const src = this.bagItem(w, characterId, tab, slot);
      await this.takeFrom(w, src, 1, 'collection', options.reason ?? 'hand-in');
      if (category) await collection.collect(characterId, category, src.itemId, { tx: w.tx });
      else await collection.addToWardrobe(characterId, src.itemId, { tx: w.tx });
    });
    if (!done.repeated && !options.tx) await collection.reload(characterId);
    return done;
  }

  /**
   * Takes off worn items whose requirements the character no longer meets (its stats were
   * reset), into the bag while there is room.
   */
  async recheck(characterId: number): Promise<void> {
    if (!this.characters().stats.ifLoaded(characterId)) return;
    const worn = Object.values(await this.worn(characterId));
    for (const i of worn) {
      if (this.items().meets(characterId, i.itemId)) continue;
      try {
        await this.unequip(characterId, i.tab, undefined, { reason: 'requirements' });
      } catch (err) {
        if (!(err instanceof InventoryFailure)) throw err;
      }
    }
  }

  // ---------------------------------------------------------------- item use (design 2.20.4)

  /**
   * Uses an item (B6.3, design 2.20.4): the one in a bag slot (the bag window), or the first
   * stack of an item (a hotbar key or a touch quick slot: owner combat-potions, potions work
   * at once). One transaction: it locks the bag, checks the slot, who may use it (alive, not
   * stopped by a status, the item's own requirements, the use's conditions; the dead only for
   * a use whose conditions ask for them) and the cooldown group, uses one up when the use row
   * says so, and runs the effects in order through the effect registry before it commits.
   * Effects write in this transaction (`transaction` in their context) and do what follows a
   * commit after it. An effect with no handler refuses before anything runs; an effect that
   * refuses (a book that cannot raise) rolls the use back with what earlier effects wrote,
   * so the item is kept and the player told why. Effects that only change memory (a heal)
   * stay done, so a use that can refuse lists those last. After the commit: `item.used`, and
   * the client hears `inventory.used` with the bag.
   */
  async use(
    characterId: number,
    at: UseAt,
    options: { reason?: string; request?: string; input?: Record<string, string> } = {},
  ): Promise<Done<Used>> {
    const reason = options.reason ?? 'use';
    let started: { group: string; readyAt: number; before: number | undefined } | undefined;
    let work: Work | undefined;
    let done: Done<Used>;
    // What other modules' effects do once the use commits (their memory, events, messages):
    // their database writes went into the use's transaction (design 2.20.4).
    const committed: (() => void | Promise<void>)[] = [];
    try {
      done = await this.operate([characterId], options, async (w) => {
        work = w;
        const here = this.inWorld(characterId);
        if (!here) throw new InventoryFailure('not_in_world');
        const i =
          'item' in at
            ? this.firstStack(w, characterId, at.item)
            : this.bagItem(w, characterId, at.tab, at.slot);
        const def = this.def(i.itemId);
        const use = this.items().useOf(def.id);
        // Ammo is spent by shots, never used from the bag (design 2.16).
        if (!use || def.kind === 'ammo') throw new InventoryFailure('not_usable');
        const { entity, spaceId } = here;
        const is = (node: { condition: string; params: unknown }) =>
          this.ctx.conditions.has(node.condition) &&
          this.ctx.conditions.evaluate(node, entity, { spaceId, data: { characterId } });
        // The dead use nothing, unless the use is for them (a revive item: its conditions
        // ask for combat.dead, design 2.20.4).
        if (is(DEAD) && !mentions(use.conditions, DEAD.condition)) {
          throw new InventoryFailure('dead');
        }
        if (is(NO_ITEMS)) throw new InventoryFailure('blocked');
        if (!this.items().meets(characterId, def.id)) throw new InventoryFailure('requirements');
        if (
          use.conditions &&
          !this.ctx.conditions.evaluate(use.conditions, entity, { spaceId, data: { characterId } })
        ) {
          throw new InventoryFailure('conditions');
        }
        const group = useGroup(def.id, use);
        const groups = this.cooldowns.get(characterId);
        const now = Date.now();
        const readyAt = groups?.get(group) ?? 0;
        if (readyAt > now) {
          throw new InventoryFailure('cooldown', { seconds: secondsLeft(readyAt - now) });
        }
        // A missing handler (its module off) keeps the item and says so (design 2.20.4).
        for (const e of use.effects) {
          const missing = !this.ctx.effects.hasEffect(e.type);
          if (missing || this.ctx.effects.validateEffects([e]).length > 0) {
            this.ctx.log.warn('an item use has an effect that cannot run', {
              item: def.id,
              effect: e.type,
              reason: missing ? 'no handler' : 'invalid parameters',
            });
            throw new InventoryFailure('no_effect', { effect: e.type });
          }
        }
        if (use.consumed) await this.takeFrom(w, i, 1, 'used', reason);
        // The cooldown starts as the effects run, so a second use queued behind this one
        // already meets it; a refusal or a rollback gives the old one back.
        if (use.cooldown_ms > 0) {
          let mine = groups;
          if (!mine) this.cooldowns.set(characterId, (mine = new Map()));
          started = { group, readyAt: now + use.cooldown_ms, before: mine.get(group) };
          mine.set(group, started.readyAt);
        }
        this.uses.set(w.tx, w);
        try {
          for (const e of use.effects)
            await this.runEffect(e, def.id, {
              source: entity,
              target: entity,
              spaceId,
              data: {
                // What the player gave the item (B7.11a); the item's own fields come after,
                // so input never overrides them.
                ...options.input,
                characterId,
                item: def.id,
                instance: i.id,
                source: `item:${def.id}`,
                actor: 'item',
                reason,
                tx: w.tx,
              },
              transaction: { tx: w.tx, afterCommit: (fn) => void committed.push(fn) },
            });
        } finally {
          this.uses.delete(w.tx);
        }
        return {
          item: def.id,
          instance: i.id,
          consumed: use.consumed,
          group,
          cooldownMs: use.cooldown_ms,
        };
      });
    } catch (err) {
      if (started) {
        const groups = this.cooldowns.get(characterId);
        if (groups?.get(started.group) === started.readyAt) {
          if (started.before === undefined) groups.delete(started.group);
          else groups.set(started.group, started.before);
        }
      }
      throw err;
    } finally {
      // An effect ran an inventory operation inside the use (a gift box, an expansion): it
      // is settled now, kept if the use committed and undone if it rolled back.
      if (work?.nested) await this.changed(characterId);
    }
    for (const fn of committed) {
      try {
        await fn();
      } catch (err) {
        this.ctx.log.error('an item effect failed after its use committed', {
          characterId,
          err: String(err),
        });
      }
    }
    if (!done.repeated && done.value) {
      const used = done.value;
      this.ctx.events.emit(standardEvents.itemUsed, {
        characterId,
        itemId: used.item,
        instanceId: used.instance,
      });
      if (options.request?.startsWith('client:')) {
        this.sendTo(characterId, usedMessage, {
          request: options.request.slice('client:'.length),
          item: used.item,
          group: used.group,
          cooldownMs: used.cooldownMs,
        });
      }
    }
    return done;
  }

  /**
   * Runs one effect of a use. A refusal keeps the item: inventory's own (a full bag for a
   * gift box) as it is; another module's with its own reason when it gives one (a coded
   * error whose `<module>.error.<code>` string exists), else a plain refusal.
   */
  private async runEffect(
    e: { type: string; params?: unknown },
    item: number,
    context: Parameters<ModuleContext['effects']['run']>[1],
  ): Promise<void> {
    try {
      await this.ctx.effects.run([e], context);
    } catch (err) {
      if (err instanceof InventoryFailure || err instanceof ItemFailure) throw err;
      const coded = err as { code?: unknown; params?: unknown };
      const key = `${e.type.split('.')[0]}.error.${String(coded.code)}`;
      if (typeof coded.code === 'string' && this.ctx.strings.has(key)) {
        const params =
          coded.params && typeof coded.params === 'object'
            ? (coded.params as Record<string, string | number>)
            : {};
        throw new InventoryFailure('effect', params, key);
      }
      this.ctx.log.error('an item effect failed', { item, effect: e.type, err: String(err) });
      throw new InventoryFailure('effect');
    }
  }

  /** The first stack of an item in the bag (a hotbar key), in tab and slot order. */
  private firstStack(w: Work, characterId: number, itemId: number): Instance {
    const first = this.bagOf(w, characterId)
      .filter((i) => i.place === 'bag' && i.itemId === itemId && i.quantity > 0)
      .sort((a, b) => a.tab.localeCompare(b.tab) || a.slot - b.slot)[0];
    if (!first) throw new InventoryFailure('none_left', { item: itemId });
    return first;
  }

  /** The character's entity and map space while it plays (a connection that is in the world). */
  private inWorld(characterId: number): { entity: EntityId; spaceId: string } | undefined {
    for (const conn of this.ctx.connections.list()) {
      if (conn.session.characterId === characterId && conn.view) return conn.view;
    }
    return undefined;
  }

  /**
   * An effect's data names the transaction of the item use running it (`data.tx`): an
   * effect of inventory's own joins it (a gift box, an expansion), so it neither waits for
   * the use nor commits apart from it. Anything else runs on its own.
   */
  joining(data: Record<string, unknown> | undefined): { tx?: Transaction } {
    const tx = data?.tx as Transaction | undefined;
    return tx && this.uses.has(tx) ? { tx } : {};
  }

  /** How long until a cooldown group is ready for a character, in ms (0: ready). */
  cooldownLeft(characterId: number, group: string): number {
    return Math.max(0, (this.cooldowns.get(characterId)?.get(group) ?? 0) - Date.now());
  }

  // ---------------------------------------------------------------- storage

  /** The box's settings: storage (the character's) or the bank (the account's). */
  private boxSettings(box: Box) {
    return box === 'bank' ? this.settings().bank : this.settings().storage;
  }

  private async storageOwner(
    characterId: number,
    box: Box,
  ): Promise<{
    scope: 'account' | 'character';
    column: 'account_id' | 'character_id';
    id: number;
  }> {
    if (box === 'bank') {
      const accountId =
        this.bags.get(characterId)?.accountId ??
        this.characters().stats.ifLoaded(characterId)?.accountId ??
        (await this.characters().service.accountOf(characterId));
      return { scope: 'account', column: 'account_id', id: accountId };
    }
    return { scope: 'character', column: 'character_id', id: characterId };
  }

  private async storageKeys(characterId: number): Promise<string[]> {
    const keys: string[] = [];
    for (const box of BOXES) {
      const o = await this.storageOwner(characterId, box);
      keys.push(owner.storage(o.scope, o.id));
    }
    return keys;
  }

  /** Locks (making it when new) the storage row, after the bag rows. */
  private async lockStorage(
    w: Work,
    characterId: number,
    box: Box,
  ): Promise<{
    key: string;
    scope: 'account' | 'character';
    column: 'account_id' | 'character_id';
    id: number;
    gold: number;
    slots: number;
    items: Instance[];
  }> {
    const o = await this.storageOwner(characterId, box);
    await w.tx.query(
      `INSERT INTO inventory_storage (${o.column}) VALUES ($1)
       ON CONFLICT (${o.column}) WHERE ${o.column} IS NOT NULL DO NOTHING`,
      [o.id],
    );
    const [row] = await w.tx.query<{ gold: string; extra_slots: number }>(
      `SELECT gold, extra_slots FROM inventory_storage WHERE ${o.column} = $1 FOR UPDATE`,
      [o.id],
    );
    const all = await this.readRows(w.tx, `${o.column} = $1 AND place = 'storage'`, [o.id], true);
    const now = Date.now();
    const stale = all.filter((i) => i.expiresAt !== null && i.expiresAt <= now);
    await this.purgeExpired(w, stale);
    const items = all.filter((i) => !stale.includes(i));
    const s = this.boxSettings(box);
    const key = owner.storage(o.scope, o.id);
    w.storage.add(key);
    return {
      ...o,
      key,
      gold: Number(row!.gold),
      slots: Math.min(s.maxSlots, s.slots + row!.extra_slots),
      items,
    };
  }

  /** What is in a character's storage, or its account's bank, and its gold. */
  async storageContents(
    characterId: number,
    box: Box = 'bank',
  ): Promise<{ gold: number; slots: number; items: Instance[] }> {
    const o = await this.storageOwner(characterId, box);
    const [row] = await this.ctx.db.query<{ gold: string; extra_slots: number }>(
      `SELECT gold, extra_slots FROM inventory_storage WHERE ${o.column} = $1`,
      [o.id],
    );
    const s = this.boxSettings(box);
    const items = await this.readRows(this.ctx.db, `${o.column} = $1 AND place = 'storage'`, [
      o.id,
    ]);
    return {
      gold: Number(row?.gold ?? 0),
      slots: Math.min(s.maxSlots, s.slots + (row?.extra_slots ?? 0)),
      items: items
        .filter((i) => i.expiresAt === null || i.expiresAt > Date.now())
        .sort((a, b) => a.slot - b.slot),
    };
  }

  /**
   * Storage, as a storage keeper opens it (inventory calls this on `npc.interacted`
   * with the storage role, D7): the client is sent its contents and may deposit and
   * withdraw until it closes it, leaves the map or the world.
   */
  readonly storage = {
    open: async (characterId: number): Promise<void> => {
      const bag = this.bags.get(characterId);
      if (bag) bag.storageOpen = true;
      await this.sendStorage(characterId);
    },
    close: (characterId: number): void => {
      const bag = this.bags.get(characterId);
      if (!bag?.storageOpen) return;
      bag.storageOpen = false;
      for (const box of BOXES) {
        this.sendTo(characterId, storageMessage, {
          box,
          open: false,
          slots: 0,
          gold: 0,
          fee: 0,
          items: [],
          defs: [],
        });
      }
    },
    isOpen: (characterId: number): boolean => this.bags.get(characterId)?.storageOpen ?? false,
    /** The bank's contents unless `box` is 'storage'. */
    contents: (characterId: number, box: Box = 'bank') => this.storageContents(characterId, box),
    deposit: (
      characterId: number,
      tab: string,
      slot: number,
      quantity: number,
      options: BoxOptions = {},
    ) => this.deposit(characterId, tab, slot, quantity, options),
    withdraw: (characterId: number, slot: number, quantity: number, options: BoxOptions = {}) =>
      this.withdraw(characterId, slot, quantity, options),
    gold: (characterId: number, amount: number, options: BoxOptions = {}) =>
      this.storageGold(characterId, amount, options),
    expand: (characterId: number, slots: number, options: BoxOptions = {}) =>
      this.expandStorage(characterId, slots, options),
  };

  /**
   * Puts `quantity` of a bag stack into storage for the fee (owner, storage-sharing: a
   * small gold fee for each item stored), taken in the same transaction. Items stored
   * nowhere, and character-bound or character-only items in shared storage, are refused;
   * account-bound ones (B6.3b) may go in.
   */
  private async deposit(
    characterId: number,
    tab: string,
    slot: number,
    quantity: number,
    options: BoxOptions,
  ): Promise<Done> {
    return this.operate([characterId], { ...options, saving: true }, async (w) => {
      const src = this.bagItem(w, characterId, tab, slot);
      const def = this.def(src.itemId);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > src.quantity) {
        throw new InventoryFailure('bad_quantity');
      }
      const box = options.box ?? 'bank';
      const store = await this.lockStorage(w, characterId, box);
      if (
        def.storage === 'none' ||
        (store.scope === 'account' &&
          (def.storage === 'character' || (src.bound && !src.boundAccount)))
      ) {
        throw new InventoryFailure('not_storable');
      }
      const fee = this.boxSettings(box).fee;
      if (fee > 0) await this.pay(characterId, -fee, 'storage-fee', w.tx);
      const where = {
        characterId: store.scope === 'character' ? store.id : null,
        accountId: store.scope === 'account' ? store.id : null,
      };
      let left = quantity;
      if (def.max_stack > 1) {
        for (const i of store.items.sort((a, b) => a.slot - b.slot)) {
          if (left === 0 || !sameKind(i, src) || i.quantity >= def.max_stack) continue;
          const n = Math.min(left, def.max_stack - i.quantity);
          this.log(w, i, n, owner.character(characterId), store.key, options.reason ?? 'deposit');
          await w.tx.query(
            'UPDATE inventory_items SET quantity = quantity + $2 WHERE instance_id = $1',
            [i.id, n],
          );
          left -= n;
        }
        if (left < quantity) await this.setQuantity(w, src, src.quantity - (quantity - left));
      }
      if (left === 0) return;
      const used = new Set(store.items.map((i) => i.slot));
      let free: number | undefined;
      for (let s = 0; s < store.slots; s++) {
        if (!used.has(s)) {
          free = s;
          break;
        }
      }
      if (free === undefined) throw new InventoryFailure('storage_full');
      this.log(w, src, left, owner.character(characterId), store.key, options.reason ?? 'deposit');
      if (left === src.quantity) {
        await this.place(w, [{ i: src, place: 'storage', tab: '', slot: free, ...where }]);
      } else {
        await this.setQuantity(w, src, src.quantity - left);
        await this.insert(
          w,
          { ...where, place: 'storage', tab: '', slot: free },
          {
            itemId: src.itemId,
            quantity: left,
            grade: src.grade,
            bound: src.bound,
            boundAccount: src.boundAccount,
            expiresAt: src.expiresAt,
            stats: [],
          },
        );
      }
    });
  }

  /** Takes `quantity` of a storage stack back into the bag (its tab), merging stacks first. */
  private async withdraw(
    characterId: number,
    slot: number,
    quantity: number,
    options: BoxOptions,
  ): Promise<Done> {
    return this.operate([characterId], options, async (w) => {
      const store = await this.lockStorage(w, characterId, options.box ?? 'bank');
      const src = store.items.find((i) => i.slot === slot);
      if (!src) throw new InventoryFailure('empty');
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > src.quantity) {
        throw new InventoryFailure('bad_quantity');
      }
      const def = this.def(src.itemId);
      const tab = this.tabOf(def);
      const reason = options.reason ?? 'withdraw';
      // A one-of-a-kind item is whole (never more than one), so it always takes the direct
      // path, after a check that leaves this very instance out of the storage count.
      if (def.one_of_a_kind) await this.checkUnique(w, characterId, def, quantity, src.id);
      if (quantity === src.quantity && (def.max_stack <= 1 || def.one_of_a_kind)) {
        const free = this.free(w, characterId, tab);
        if (free === undefined) throw new InventoryFailure('bag_full', { tab });
        this.log(w, src, quantity, store.key, owner.character(characterId), reason);
        await this.place(w, [
          { i: src, place: 'bag', tab, slot: free, characterId, accountId: null },
        ]);
        return;
      }
      // A stack: into the bag as more of the same, then out of storage.
      await this.putIn(w, characterId, [this.stackOf(src, quantity)], reason, null);
      this.log(w, src, quantity, store.key, owner.character(characterId), reason);
      w.obtained.pop();
      if (quantity === src.quantity) {
        await w.tx.query('DELETE FROM inventory_items WHERE instance_id = $1', [src.id]);
      } else {
        await w.tx.query('UPDATE inventory_items SET quantity = $2 WHERE instance_id = $1', [
          src.id,
          src.quantity - quantity,
        ]);
      }
    });
  }

  /** Moves gold into storage (a positive amount) or out of it (a negative one). */
  private async storageGold(
    characterId: number,
    amount: number,
    options: BoxOptions,
  ): Promise<Done<number>> {
    if (!Number.isSafeInteger(amount) || amount === 0) throw new InventoryFailure('bad_quantity');
    return this.operate([characterId], options, async (w) => {
      const store = await this.lockStorage(w, characterId, options.box ?? 'bank');
      if (amount < 0 && store.gold < -amount) {
        throw new InventoryFailure('not_enough_gold', { amount: -amount });
      }
      await this.pay(
        characterId,
        -amount,
        amount > 0 ? 'storage-deposit' : 'storage-withdraw',
        w.tx,
      );
      const [row] = await w.tx.query<{ gold: string }>(
        `UPDATE inventory_storage SET gold = gold + $2 WHERE ${store.column} = $1 RETURNING gold`,
        [store.id, amount],
      );
      return Number(row!.gold);
    });
  }

  /** Storage grows by `slots`, up to its maximum (an expansion item or a GM). */
  private async expandStorage(
    characterId: number,
    slots: number,
    options: BoxOptions,
  ): Promise<Done<number>> {
    if (!Number.isInteger(slots) || slots < 1) throw new InventoryFailure('bad_quantity');
    return this.operate([characterId], options, async (w) => {
      const store = await this.lockStorage(w, characterId, options.box ?? 'bank');
      const max = this.boxSettings(options.box ?? 'bank').maxSlots;
      if (store.slots >= max) throw new InventoryFailure('storage_maxed');
      await w.tx.query(
        `UPDATE inventory_storage SET extra_slots = extra_slots + $2 WHERE ${store.column} = $1`,
        [store.id, slots],
      );
      return Math.min(max, store.slots + slots);
    });
  }

  /** Gold through characters' gold helper (design 5.2.1), in the same transaction. */
  private async pay(characterId: number, delta: number, reason: string, tx: Queryable) {
    try {
      await this.characters().gold.change(characterId, delta, reason, tx);
    } catch (err) {
      if (err instanceof CharacterFailure && err.code === 'not_enough_gold') {
        throw new InventoryFailure('not_enough_gold', { amount: -delta });
      }
      if (err instanceof CharacterFailure && err.code === 'not_found') {
        throw new InventoryFailure('no_character');
      }
      throw err;
    }
  }

  // ---------------------------------------------------------------- memory, equipment and look

  /**
   * A character's stats loaded (characters' `stats.onLoad`): its bag is read, its worn
   * items' stats go on as modifiers, and items learns what it wears (the weapon type,
   * sets, costumes). Runs before the character is placed on a map, so its first look has
   * its equipment.
   */
  async load(characterId: number): Promise<void> {
    const chars = this.characters();
    const loaded = chars.stats.ifLoaded(characterId);
    if (!loaded) return;
    const [{ items, extra }, appearance] = await Promise.all([
      this.readBag(characterId),
      chars.service.appearance(characterId),
    ]);
    const old = this.bags.get(characterId);
    if (old)
      for (const i of old.items.values())
        if (i.place === 'worn') chars.stats.removeBySource(characterId, itemSource(i.id));
    const bag: Bag = {
      accountId: loaded.accountId,
      body: appearance.body ?? '',
      items,
      extra,
      pending: old?.pending ?? new Map(),
      spent: new Map(),
      activeAmmo: old?.activeAmmo ?? new Map(),
      storageOpen: false,
    };
    this.spendUnsaved(characterId, bag);
    this.bags.set(characterId, bag);
    this.armExpiry(characterId, items.values());
    const slots: Record<string, number> = {};
    for (const i of items.values()) {
      if (i.place !== 'worn') continue;
      slots[i.tab] = i.itemId;
      this.applyModifiers(characterId, i);
    }
    this.items().wear(characterId, slots);
  }

  /** The bag in memory reads the database again; what is worn follows, and the client. */
  private async refresh(characterId: number): Promise<void> {
    const bag = this.bags.get(characterId);
    if (bag) {
      const { items, extra } = await this.readBag(characterId);
      const before = this.wornIn(bag);
      bag.items = items;
      bag.extra = extra;
      this.spendUnsaved(characterId, bag);
      this.wornChanged(characterId, before, this.wornIn(bag));
      this.armExpiry(characterId, bag.items.values());
    }
    await this.send(characterId);
    if (this.tokenDirty.delete(characterId)) await this.sendTokens(characterId);
  }

  // ---------------------------------------------------------------- expiry (B6.3b)

  /**
   * Sets the timer of a loaded character's next expiring item, so it goes on the moment
   * its time is up (the sweep catches storage and characters who are away).
   */
  private armExpiry(characterId: number, items: Iterable<Instance>): void {
    clearTimeout(this.expiryTimers.get(characterId));
    this.expiryTimers.delete(characterId);
    if (this.stopped) return;
    let next = Infinity;
    for (const i of items) if (i.expiresAt !== null && i.expiresAt < next) next = i.expiresAt;
    if (next === Infinity) return;
    // setTimeout holds delays up to about 24 days; a longer wait re-arms when it fires.
    const delay = Math.min(Math.max(0, next - Date.now()) + 2, 2_000_000_000);
    const timer = setTimeout(() => {
      this.expiryTimers.delete(characterId);
      this.expireNow(characterId);
    }, delay);
    timer.unref?.();
    this.expiryTimers.set(characterId, timer);
  }

  /** An empty operation: opening it removes what expired, and the refresh re-arms the timer. */
  private expireNow(characterId: number): void {
    // One clean-up at a time per character, so a failing one cannot start itself again.
    if (this.stopped || this.cleaning.has(characterId)) return;
    this.cleaning.add(characterId);
    this.operate([characterId], { saving: true }, async () => {})
      .catch((err: unknown) =>
        this.ctx.log.error('removing expired items failed', { characterId, err: String(err) }),
      )
      .finally(() => this.cleaning.delete(characterId));
  }

  /**
   * An item whose definition has an "expires at" date goes at that date wherever it is,
   * also when players held it before the date was set, and when the date is moved. Held
   * instances take the definition's date once per change of the dates (the sweep asks; it
   * costs a query only when a date is new), and loaded bags read the database again.
   */
  private async restampDates(): Promise<void> {
    const dated = new Map<number, Date>();
    for (const def of this.ctx.content.snapshot().all(itemDefs).values()) {
      const at = def.expires_at ? Date.parse(def.expires_at) : NaN;
      if (!Number.isNaN(at)) dated.set(def.id, new Date(at));
    }
    const signature = [...dated].map(([id, at]) => `${id}:${at.getTime()}`).join(',');
    if (signature === this.datesApplied) return;
    const ids = [...dated.keys()];
    const times = ids.map((id) => dated.get(id)!);
    const moved = ids.length
      ? await this.ctx.db.query<{ character_id: string | null }>(
          `UPDATE inventory_items i SET expires_at = d.at
           FROM unnest($1::int[], $2::timestamptz[]) AS d(id, at)
           WHERE i.item_id = d.id AND i.expires_at IS DISTINCT FROM d.at
           RETURNING i.character_id`,
          [ids, times],
        )
      : [];
    this.datesApplied = signature;
    const who = new Set(moved.map((r) => (r.character_id === null ? 0 : Number(r.character_id))));
    for (const id of who) {
      if (id > 0 && this.bags.has(id)) await this.serial([id], () => this.refresh(id));
    }
  }

  /**
   * The sweep (every few seconds): removes what expired in bags nobody has loaded, and in
   * storage, where no timer watches. Items in a loaded bag go by their own timers.
   */
  async sweepExpired(now = Date.now()): Promise<number> {
    await this.restampDates();
    const at = new Date(now);
    const bags = await this.ctx.db.query<{ character_id: string }>(
      `SELECT DISTINCT character_id FROM inventory_items
       WHERE expires_at <= $1 AND place <> 'storage'`,
      [at],
    );
    for (const b of bags) {
      const id = Number(b.character_id);
      await this.operate([id], { saving: true }, async () => {}).catch((err: unknown) =>
        this.ctx.log.error('removing expired items failed', { characterId: id, err: String(err) }),
      );
    }
    const stale = await this.ctx.db.transaction(async (tx) => {
      const rows = await this.readRows(tx, "place = 'storage' AND expires_at <= $1", [at], true);
      if (rows.length === 0) return rows;
      const w = this.work(tx);
      await this.purgeExpired(w, rows);
      await this.writeLedger(tx, w.txId, w.ledger);
      return rows;
    });
    if (stale.length > 0) {
      const keys = new Set(
        stale.map((i) =>
          i.accountId !== null
            ? owner.storage('account', i.accountId)
            : owner.storage('character', i.characterId!),
        ),
      );
      for (const [id, bag] of this.bags) {
        if (bag.storageOpen && (await this.storageKeys(id)).some((k) => keys.has(k))) {
          await this.sendStorage(id);
        }
      }
    }
    return bags.length + stale.length;
  }

  /** Tells each player what expired from their bag or body. */
  private tellExpired(list: Instance[]): void {
    const by = new Map<number, Map<number, number>>();
    for (const i of list) {
      if (i.place === 'storage' || i.characterId === null) continue;
      let items = by.get(i.characterId);
      if (!items) by.set(i.characterId, (items = new Map()));
      items.set(i.itemId, (items.get(i.itemId) ?? 0) + i.quantity);
    }
    for (const [id, items] of by) {
      this.sendTo(id, expiredMessage, {
        items: [...items].map(([item, quantity]) => ({ item, quantity })),
        defs: this.itemViews(items.keys(), this.bags.get(id)?.body),
      });
    }
  }

  /**
   * The bag just read from the database, less the shots not saved yet: those spent in
   * memory, and those saved in a caller's transaction that `changed` has not settled.
   */
  private spendUnsaved(characterId: number, bag: Bag): void {
    const spend = (id: number, n: number) => {
      const i = bag.items.get(id);
      if (i) i.quantity -= n;
    };
    for (const [id, p] of bag.pending) spend(id, p.n);
    for (const j of this.joined.get(characterId)?.values() ?? []) {
      for (const [id, p] of j.shots) spend(id, p.n);
    }
  }

  private wornIn(bag: Bag): Map<string, Instance> {
    const out = new Map<string, Instance>();
    for (const i of bag.items.values()) if (i.place === 'worn') out.set(i.tab, i);
    return out;
  }

  /**
   * What is worn changed: modifiers come off and go on by instance, `item.unequipped` then
   * `item.equipped` go out (items follows: the weapon type, sets, costumes; design 2.20.2)
   * and the look is built again.
   */
  private wornChanged(
    characterId: number,
    before: Map<string, Instance>,
    after: Map<string, Instance>,
  ): void {
    const stats = this.characters().stats;
    let changed = false;
    for (const [slot, i] of before) {
      if (after.get(slot)?.id === i.id) continue;
      changed = true;
      if (stats.ifLoaded(characterId)) stats.removeBySource(characterId, itemSource(i.id));
      this.ctx.events.emit(standardEvents.itemUnequipped, {
        characterId,
        itemId: i.itemId,
        instanceId: i.id,
        slot,
      });
    }
    for (const [slot, i] of after) {
      if (before.get(slot)?.id === i.id) continue;
      changed = true;
      this.applyModifiers(characterId, i);
      this.ctx.events.emit(standardEvents.itemEquipped, {
        characterId,
        itemId: i.itemId,
        instanceId: i.id,
        slot,
      });
    }
    if (changed) this.refreshLook(characterId);
  }

  /**
   * A worn item's rolled stats, and what equip modifier sources add (scrolls, B6.5), go on
   * as flat modifiers with its instance id as the source. Costumes carry none (owner,
   * costume-stats).
   */
  private applyModifiers(characterId: number, i: Instance): void {
    const stats = this.characters().stats;
    if (!stats.ifLoaded(characterId)) return;
    const source = itemSource(i.id);
    stats.removeBySource(characterId, source);
    const def = this.items().item(i.itemId);
    if (!def || def.kind !== 'equipment') return;
    for (const s of i.stats) {
      if (s.value !== 0)
        stats.addModifier(characterId, { source, stat: s.stat, stage: 'flat', value: s.value });
    }
    for (const [name, more] of this.modifierSources) {
      try {
        for (const b of more(characterId, i)) stats.addModifier(characterId, { source, ...b });
      } catch (err) {
        this.ctx.log.error('an equip modifier source failed', { source: name, err: String(err) });
      }
    }
  }

  /**
   * Every worn item's modifiers again (a new content version, a new modifier source), or
   * those of one character (its scroll bonuses changed).
   */
  reapply(characterId?: number): void {
    for (const [id, bag] of this.bags) {
      if (characterId !== undefined && id !== characterId) continue;
      for (const i of bag.items.values()) if (i.place === 'worn') this.applyModifiers(id, i);
      this.refreshLook(id);
    }
  }

  /**
   * The equipment look source (design 4): each worn equipment item puts its look parts on
   * their layers (`{body}` becomes the character's body type); an empty part empties the
   * layer (a helmet over hair). Costumes are items' own source, drawn over this one.
   */
  async look(characterId: number): Promise<LookPatch | undefined> {
    const bag = this.bags.get(characterId);
    const items = bag?.items ?? (await this.readBag(characterId)).items;
    // Read each time, as paperdoll does: the salon may have changed the body.
    const body = (await this.characters().service.appearance(characterId)).body ?? '';
    if (bag) bag.body = body;
    const order = new Map(this.layout().slots.map((s, n) => [s.key, n]));
    const worn = [...items.values()]
      .filter((i) => i.place === 'worn')
      .sort((a, b) => (order.get(a.tab) ?? 999) - (order.get(b.tab) ?? 999));
    let patch: LookPatch | undefined;
    for (const i of worn) {
      const def = this.items().item(i.itemId);
      if (def?.kind !== 'equipment') continue;
      for (const l of def.look) {
        patch ??= {};
        patch[l.layer] = l.part
          ? { part: l.part.replaceAll('{body}', body), ...(l.palette && { palette: l.palette }) }
          : null;
      }
    }
    return patch;
  }

  /** The salon changed a creation choice: item icons follow the body type (the look reads it). */
  async appearanceChanged(characterId: number): Promise<void> {
    const bag = this.bags.get(characterId);
    if (!bag) return;
    bag.body = (await this.characters().service.appearance(characterId)).body ?? '';
    await this.send(characterId);
  }

  private refreshLook(characterId: number): void {
    const paperdoll = this.ctx.modules.api<PaperdollApi>('paperdoll');
    void paperdoll
      ?.refresh(characterId)
      .catch((err: unknown) =>
        this.ctx.log.error('refreshing a look failed', { characterId, err: String(err) }),
      );
  }

  /** A new content version: modifiers again, and each client's layout and bag. */
  contentChanged(): void {
    this.reapply();
    for (const id of this.bags.keys()) {
      this.sendLayout(id);
      void this.send(id);
      void this.sendTokens(id);
    }
  }

  /** Saves the ammo a character spent now (a map change, design 2.16). */
  async saveAmmo(characterId: number): Promise<void> {
    await this.serial([characterId], () => this.flushAmmo(characterId)).catch((err: unknown) =>
      this.ctx.log.error('saving ammo failed', { characterId, err: String(err) }),
    );
  }

  /**
   * The character left the world: unsaved ammo is saved, and its bag leaves memory. A new
   * bag loaded meanwhile (the character came straight back) stays.
   */
  async forget(characterId: number): Promise<void> {
    const bag = this.bags.get(characterId);
    // Cooldowns still running stay, so leaving and coming back does not skip one.
    const groups = this.cooldowns.get(characterId);
    for (const [group, readyAt] of groups ?? []) if (readyAt <= Date.now()) groups!.delete(group);
    if (groups?.size === 0) this.cooldowns.delete(characterId);
    try {
      await this.serial([characterId], () => this.flushAmmo(characterId));
    } finally {
      if (this.bags.get(characterId) === bag) {
        this.bags.delete(characterId);
        clearTimeout(this.expiryTimers.get(characterId));
        this.expiryTimers.delete(characterId);
      }
    }
  }

  // ---------------------------------------------------------------- ammo (design 2.16)

  /** Ammo stacks a shot may take from, the chosen one first, then in bag order. */
  private ammoStacks(characterId: number, bag: Bag, ammo: string): Instance[] {
    const usable = [...bag.items.values()]
      .filter((i) => {
        if (i.place !== 'bag' || i.quantity <= 0) return false;
        const def = this.items().item(i.itemId);
        return def?.kind === 'ammo' && def.ammo_type === ammo;
      })
      .filter((i) => this.items().meets(characterId, i.itemId))
      .sort((a, b) => a.tab.localeCompare(b.tab) || a.slot - b.slot);
    const active = bag.activeAmmo.get(ammo);
    const first = usable.findIndex((i) => i.id === active);
    if (first > 0) usable.unshift(...usable.splice(first, 1));
    return usable;
  }

  /** Whether the ammo type is in play: a game with no ammo types, or one turned off, needs none. */
  private ammoInPlay(ammo: string): boolean {
    return this.ctx.content.snapshot().get(ammoTypes, ammo)?.enabled === true;
  }

  /**
   * The cost handler's check: enough usable ammo of the type, nothing spent. Undefined when
   * the shot may go; 'busy' while an operation that can take stacks out is saved.
   */
  ammoCheck(
    characterId: number | undefined,
    ammo: string,
    amount: number,
  ): 'no_ammo' | 'busy' | undefined {
    if (characterId === undefined || amount <= 0 || !this.ammoInPlay(ammo)) return undefined;
    const bag = this.bags.get(characterId);
    if (!bag) return 'no_ammo';
    if (this.holds.has(characterId)) return 'busy';
    let n = 0;
    for (const i of this.ammoStacks(characterId, bag, ammo)) n += i.quantity;
    return n >= amount ? undefined : 'no_ammo';
  }

  /**
   * The cost handler's commit, as the shot is released: takes from the chosen stack, then
   * in bag order, in memory, saved write-behind (and on logout, a map change and inside
   * every bag operation's transaction; a crash can lose shots, never make ammo). Returns
   * the first stack's ammo attack for this one attack.
   */
  ammoCommit(characterId: number | undefined, ammo: string, amount: number): StatBonus[] {
    if (characterId === undefined || amount <= 0 || !this.ammoInPlay(ammo)) return [];
    const bag = this.bags.get(characterId);
    if (!bag) return [];
    const took: { id: number; amount: number }[] = [];
    let attack = 0;
    let left = amount;
    for (const i of this.ammoStacks(characterId, bag, ammo)) {
      if (left === 0) break;
      const n = Math.min(left, i.quantity);
      if (took.length === 0) attack = this.items().item(i.itemId)?.ammo_attack ?? 0;
      i.quantity -= n;
      left -= n;
      took.push({ id: i.id, amount: n });
      bag.pending.set(i.id, { item: i.itemId, n: (bag.pending.get(i.id)?.n ?? 0) + n });
      this.sendTo(characterId, quantityMessage, { id: i.id, quantity: Math.max(0, i.quantity) });
    }
    this.sendAmmo(characterId);
    let spent = bag.spent.get(ammo);
    if (!spent) bag.spent.set(ammo, (spent = []));
    spent.push(...took);
    // Only the latest shots can be cancelled: keep a few.
    if (spent.length > 32) spent.splice(0, spent.length - 32);
    this.ctx.db.writeBehind.markDirty(`inventory.ammo:${characterId}`, () =>
      this.serial([characterId], () => this.flushAmmo(characterId)),
    );
    return attack > 0
      ? [{ stat: this.settings().ammoAttackStat, stage: 'flat', value: attack }]
      : [];
  }

  /** The cost handler's refund: a cast cancelled before its release gives the ammo back. */
  ammoRefund(characterId: number | undefined, ammo: string, amount: number): void {
    if (characterId === undefined || amount <= 0) return;
    const bag = this.bags.get(characterId);
    const spent = bag?.spent.get(ammo);
    if (!bag || !spent) return;
    let left = amount;
    while (left > 0 && spent.length > 0) {
      const last = spent[spent.length - 1]!;
      const n = Math.min(left, last.amount);
      last.amount -= n;
      if (last.amount === 0) spent.pop();
      left -= n;
      const i = bag.items.get(last.id);
      const was = bag.pending.get(last.id);
      if (was) {
        if (was.n === n) bag.pending.delete(last.id);
        else bag.pending.set(last.id, { item: was.item, n: was.n - n });
      }
      if (i) {
        const was = i.quantity;
        i.quantity += n;
        // A stack that had run out is not in the client's view any more: the whole bag.
        if (was <= 0) void this.send(characterId);
        else this.sendTo(characterId, quantityMessage, { id: i.id, quantity: i.quantity });
      }
    }
    this.sendAmmo(characterId);
  }

  /**
   * The ammo type the held weapon spends, or empty for none (a club, a slingshot, no combat).
   * Combat names it on the weapon type; items says which weapon type is worn.
   */
  ammoOfWeapon(characterId: number): string {
    if (!this.ctx.modules.has('combat')) return '';
    const type = this.equippedWeaponType(characterId);
    if (!type) return '';
    const ammo = this.ctx.content.snapshot().get(weaponTypes, type)?.ammo ?? '';
    return ammo && this.ammoInPlay(ammo) ? ammo : '';
  }

  /** How many shots a character has of an ammo type: the stacks it may shoot from. */
  ammoLeft(characterId: number, ammo: string): number {
    const bag = this.bags.get(characterId);
    if (!bag) return 0;
    let n = 0;
    for (const i of this.ammoStacks(characterId, bag, ammo)) n += i.quantity;
    return n;
  }

  /**
   * Tells the client what the held weapon shoots and how many are left, for the ammo count
   * by the attack button (owner, 8 November). Sent with the bag and with every shot; a
   * weapon with no ammo sends an empty type so the count goes away.
   */
  sendAmmo(characterId: number): void {
    if (!this.connected(characterId)) return;
    const ammo = this.ammoOfWeapon(characterId);
    const name = ammo ? (this.ctx.content.snapshot().get(ammoTypes, ammo)?.name ?? ammo) : '';
    this.sendTo(characterId, ammoMessage, {
      ammo,
      name,
      count: ammo ? this.ammoLeft(characterId, ammo) : 0,
    });
  }

  /** Picks the ammo stack shots take from first (design 2.16: the active stack). */
  chooseAmmo(characterId: number, tab: string, slot: number): void {
    const bag = this.bags.get(characterId);
    if (!bag) return;
    for (const i of bag.items.values()) {
      if (i.place !== 'bag' || i.tab !== tab || i.slot !== slot) continue;
      const def = this.items().item(i.itemId);
      if (def?.kind === 'ammo') bag.activeAmmo.set(def.ammo_type, i.id);
    }
  }

  /**
   * Saves the ammo spent since the last save in a transaction of its own, opened like any
   * operation (the bag row, then the item rows in instance id order). Call only in the
   * character's queue.
   */
  private async flushAmmo(characterId: number): Promise<void> {
    const bag = this.bags.get(characterId);
    if (!bag || bag.pending.size === 0) return;
    const box: { w?: Work } = {};
    try {
      await this.ctx.db.transaction(async (tx) => {
        const w = (box.w = this.work(tx));
        await this.open(w, [characterId]);
        await this.writeLedger(tx, w.txId, w.ledger);
      });
    } catch (err) {
      if (box.w) this.unsave(box.w.flushed);
      throw err;
    }
  }

  /**
   * Saves the shots spent from memory on the rows a transaction locked: each stack goes
   * down, an empty one goes, and the ledger sums the shots per item (D19). A stack merged
   * or moved away by another server meanwhile passes its shots to another stack of the
   * same item in the bag. What was saved is kept in the work, to spend again if the
   * transaction rolls back.
   */
  private async saveShots(w: Work, ids: number[]): Promise<void> {
    for (const id of ids) {
      const bag = this.bags.get(id);
      if (!bag || bag.pending.size === 0) continue;
      const shots = [...bag.pending].sort((a, b) => a[0] - b[0]);
      bag.pending.clear();
      w.flushed.set(id, shots);
      for (const [instance, { item, n }] of shots) {
        if (n <= 0) continue;
        const mine = (i: Instance | undefined) => i?.characterId === id && i.place === 'bag';
        const row = mine(w.rows.get(instance))
          ? w.rows.get(instance)!
          : [...w.rows.values()]
              .filter((i) => mine(i) && i.itemId === item)
              .sort((a, b) => a.id - b.id)[0];
        if (!row) {
          this.ctx.log.warn('ammo spent from a stack that is gone', {
            characterId: id,
            instance,
            n,
          });
          continue;
        }
        this.log(w, row, Math.min(n, row.quantity), owner.character(id), 'gone', 'ammo');
        await this.setQuantity(w, row, row.quantity - n);
      }
    }
  }

  /** Shots saved in a transaction that did not commit are spent again, unsaved. */
  private unsave(flushed: Map<number, [number, Shots][]>): void {
    for (const [id, shots] of flushed) {
      const bag = this.bags.get(id);
      if (!bag) continue;
      for (const [instance, p] of shots) {
        const was = bag.pending.get(instance);
        bag.pending.set(instance, { item: p.item, n: (was?.n ?? 0) + p.n });
      }
      this.ctx.db.writeBehind.markDirty(`inventory.ammo:${id}`, () =>
        this.serial([id], () => this.flushAmmo(id)),
      );
    }
  }

  // ---------------------------------------------------------------- the client's view

  private sendTo<T>(characterId: number, def: MessageDef<T>, payload: T): void {
    for (const conn of this.ctx.connections.list()) {
      if (conn.session.characterId === characterId) conn.send(def, payload);
    }
  }

  private connected(characterId: number): boolean {
    return this.ctx.connections.list().some((c) => c.session.characterId === characterId);
  }

  private stackView(i: Instance): StackView {
    return {
      id: i.id,
      item: i.itemId,
      quantity: Math.max(0, i.quantity),
      place: PLACES.indexOf(i.place),
      tab: i.tab,
      slot: i.slot,
      grade: i.grade,
      bound: i.bound,
      boundAccount: i.boundAccount,
      expiresAt: i.expiresAt ?? 0,
      stats: i.stats,
      upgradeSlots: this.slotsOf(i),
      upgrades: i.upgrades,
    };
  }

  /**
   * What using an item asks the player first, by effect type (B7.11a): modules whose effects need
   * a name, a line or a choice say so here, and the item view carries it to the client.
   */
  readonly prompts = new Map<string, 'name' | 'text' | 'choice' | 'dye'>([
    ['characters.rename', 'name'],
    ['characters.change-look', 'choice'],
  ]);

  itemViews(ids: Iterable<number>, body = ''): ItemView[] {
    const out: ItemView[] = [];
    for (const id of new Set(ids)) {
      const def = this.items().item(id);
      if (!def) continue;
      const use = this.items().useOf(id);
      out.push({
        id,
        name: def.name,
        icon: def.icon,
        kind: def.kind,
        equipType: def.equip_type,
        tab: this.layout().tabs.length > 0 ? this.tabOf(def) : '',
        maxStack: def.max_stack,
        level: def.level,
        part: (def.look.find((l) => l.part)?.part ?? '').replaceAll('{body}', body || 'male'),
        usable: use !== undefined && def.kind !== 'ammo',
        group: use ? useGroup(id, use) : '',
        cooldownMs: use?.cooldown_ms ?? 0,
        prompt: use?.effects.map((e) => this.prompts.get(e.type)).find(Boolean) ?? '',
        description: def.description,
        oneOfAKind: def.one_of_a_kind,
        bindOnPickup: def.bound_on_pickup,
        bindOnEquip: def.bound_on_equip,
        bindTo: def.bind_to,
        stats: def.stats.map((x) => ({ stat: x.stat, value: x.base })),
        minimums: def.stat_minimums.map((x) => ({ stat: x.stat, value: x.min })),
        value: def.value,
      });
    }
    return out;
  }

  /** The layout to a character's client: tabs, equipment slots and grade colours. */
  sendLayout(characterId: number): void {
    const l = this.layout();
    this.sendTo(characterId, layoutMessage, {
      tabs: l.tabs.map((t) => ({ key: t.key, name: t.name })),
      slots: l.slots.map((s) => ({ key: s.key, name: s.name, kind: s.kind })),
      grades: l.grades.map((g) => ({ key: g.key, name: g.name, color: g.color })),
    });
  }

  /** The bag to a character's client. */
  async send(characterId: number): Promise<void> {
    if (!this.connected(characterId)) return;
    const { items, extra } = await this.view(characterId);
    const list = [...items.values()].filter((i) => i.quantity > 0);
    this.sendTo(characterId, bagMessage, {
      sizes: this.layout().tabs.map((t) => ({ tab: t.key, slots: this.sizeOf(t.key, extra) })),
      items: list.map((i) => this.stackView(i)),
      defs: this.itemViews(
        list.map((i) => i.itemId),
        this.bags.get(characterId)?.body,
      ),
    });
    this.sendAmmo(characterId);
  }

  /** Storage to a character's client while it is open. */
  async sendStorage(characterId: number): Promise<void> {
    if (!this.connected(characterId)) return;
    for (const box of BOXES) {
      const s = await this.storageContents(characterId, box);
      this.sendTo(characterId, storageMessage, {
        box,
        open: this.storage.isOpen(characterId),
        slots: s.slots,
        gold: s.gold,
        fee: this.boxSettings(box).fee,
        items: s.items.map((i) => this.stackView(i)),
        defs: this.itemViews(
          s.items.map((i) => i.itemId),
          this.bags.get(characterId)?.body,
        ),
      });
    }
  }

  /** A refusal to a character's client, then the truth. */
  refuse(characterId: number, request: string, err: InventoryFailure | ItemFailure): void {
    this.sendTo(characterId, refusedMessage, {
      request,
      messageKey: refusalKey(err),
      params: Object.entries(err.params).map(([key, value]) => ({ key, value: String(value) })),
    });
    void this.send(characterId);
  }

  // ---------------------------------------------------------------- tokens (B6.3b)

  /**
   * Tokens, the currencies other than gold (items' `items.token` rows say their names and
   * caps; the balances are here, per character). Adding stops at the cap: what does not
   * fit is lost and told to the player. Spending needs the balance. Both are one
   * operation, so a request id applies once and a caller's `tx` joins its transaction.
   */
  readonly tokens = {
    balance: async (characterId: number, token: string): Promise<number> => {
      const [row] = await this.ctx.db.query<{ amount: string }>(
        'SELECT amount FROM inventory_tokens WHERE character_id = $1 AND token = $2',
        [characterId, token],
      );
      return Number(row?.amount ?? 0);
    },
    /** Every token of the game with the character's balance and the cap. */
    all: async (characterId: number): Promise<TokenBalance[]> => {
      const rows = await this.ctx.db.query<{ token: string; amount: string }>(
        'SELECT token, amount FROM inventory_tokens WHERE character_id = $1',
        [characterId],
      );
      const have = new Map(rows.map((r) => [r.token, Number(r.amount)]));
      return this.items()
        .allTokens()
        .map((t) => ({ token: t.key, amount: have.get(t.key) ?? 0, cap: t.cap }));
    },
    /**
     * Adds `amount` (at least 1). `upTo` is a ceiling for this source alone (coins buy honor
     * only up to a middle rank): nothing is added past it, and what it kept out counts as
     * lost, like the token's own cap.
     */
    add: async (
      characterId: number,
      token: string,
      amount: number,
      options: Partial<OpOptions> & { upTo?: number } = {},
    ): Promise<Done<TokenChange>> => {
      if (!Number.isSafeInteger(amount) || amount < 1) throw new InventoryFailure('bad_quantity');
      return this.changeToken(characterId, token, amount, options);
    },
    /**
     * Takes `amount` (at least 1); fewer than that held: not_enough_tokens. With `clamp`
     * it takes what there is, down to nothing (deaths lose honor), in the same operation,
     * and `changed` says what was taken (as a negative number).
     */
    spend: async (
      characterId: number,
      token: string,
      amount: number,
      options: Partial<OpOptions> & { clamp?: boolean } = {},
    ): Promise<Done<TokenChange>> => {
      if (!Number.isSafeInteger(amount) || amount < 1) throw new InventoryFailure('bad_quantity');
      return this.changeToken(characterId, token, -amount, options);
    },
  };

  private async changeToken(
    characterId: number,
    token: string,
    delta: number,
    options: Partial<OpOptions> & { upTo?: number; clamp?: boolean },
  ): Promise<Done<TokenChange>> {
    if (!Number.isSafeInteger(delta) || delta === 0) throw new InventoryFailure('bad_quantity');
    const def = this.items().token(token);
    if (!def) throw new InventoryFailure('unknown_token', { token });
    const done = await this.operate([characterId], options, async (w) => {
      const [row] = await w.tx.query<{ amount: string }>(
        'SELECT amount FROM inventory_tokens WHERE character_id = $1 AND token = $2 FOR UPDATE',
        [characterId, token],
      );
      const have = Number(row?.amount ?? 0);
      let changed = delta;
      let lost = 0;
      if (delta > 0) {
        let ceiling = def.cap > 0 ? def.cap : Number.MAX_SAFE_INTEGER;
        if (options.upTo !== undefined) ceiling = Math.min(ceiling, Math.max(0, options.upTo));
        const room = Math.max(0, ceiling - have);
        changed = Math.min(delta, room);
        lost = delta - changed;
      } else if (have < -delta) {
        if (!options.clamp) throw new InventoryFailure('not_enough_tokens', { token, have });
        changed = -have;
      }
      const balance = have + changed;
      await w.tx.query(
        `INSERT INTO inventory_tokens (character_id, token, amount) VALUES ($1, $2, $3)
         ON CONFLICT (character_id, token) DO UPDATE SET amount = EXCLUDED.amount`,
        [characterId, token, balance],
      );
      await w.tx.query(
        `INSERT INTO inventory_token_ledger (character_id, token, change, balance, lost, reason, tx)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [characterId, token, changed, balance, lost, options.reason ?? 'token', w.txId],
      );
      w.tokens.push({ characterId, token, lost });
      return { balance, changed, lost } satisfies TokenChange;
    });
    return done;
  }

  /** A token change has committed: the player is told, with what the cap kept out. */
  private noteToken(characterId: number, token: string, lost: number): void {
    if (lost > 0) {
      let map = this.tokenLost.get(characterId);
      if (!map) this.tokenLost.set(characterId, (map = new Map()));
      map.set(token, (map.get(token) ?? 0) + lost);
    }
    this.tokenDirty.add(characterId);
  }

  /** The caller's transaction is over: tell only the token changes that really committed. */
  private async settleTokens(characterId: number): Promise<void> {
    const notes = this.joinedTokens.get(characterId);
    if (!notes) return;
    this.joinedTokens.delete(characterId);
    const ids = [...new Set(notes.map((n) => n.txId))];
    const rows = await this.ctx.db.query<{ tx: string }>(
      'SELECT DISTINCT tx FROM inventory_token_ledger WHERE character_id = $1 AND tx = ANY($2::text[])',
      [characterId, ids],
    );
    const committed = new Set(rows.map((r) => r.tx));
    for (const n of notes) if (committed.has(n.txId)) this.noteToken(characterId, n.token, n.lost);
  }

  /** The token window's contents to a character's client. */
  async sendTokens(characterId: number): Promise<void> {
    const lost = this.tokenLost.get(characterId);
    this.tokenLost.delete(characterId);
    if (!this.connected(characterId)) return;
    const defs = this.items().allTokens();
    if (defs.length === 0 && !lost) return;
    const list = await this.tokens.all(characterId);
    this.sendTo(characterId, tokensMessage, {
      tokens: list,
      defs: defs.map((t) => ({
        key: t.key,
        name: t.name,
        description: t.description,
        icon: t.icon,
        source: t.source,
      })),
      lost: [...(lost ?? [])].map(([token, amount]) => ({ token, amount })),
    });
  }

  // ---------------------------------------------------------------- ledger and purge

  /**
   * The ledger (design 2.20.3), for admin: one instance's whole history, or an owner's
   * latest `limit` lines; oldest first either way.
   */
  readonly ledger = {
    history: async (instanceId: number): Promise<LedgerEntry[]> =>
      this.ledgerRows('instance_id = $1', [instanceId]),
    of: async (who: string, limit = 100): Promise<LedgerEntry[]> =>
      (await this.ledgerRows('from_owner = $1 OR to_owner = $1', [who], limit, true)).reverse(),
    /**
     * Lines for a move another module made inside its own transaction (mail deleting an
     * expired attachment): written in the caller's `tx`, so they commit with the change.
     */
    record: (tx: Queryable, lines: LedgerLine[]): Promise<void> =>
      this.writeLedger(tx, randomUUID(), lines),
  };

  private async ledgerRows(
    where: string,
    params: unknown[],
    limit = 10_000,
    latest = false,
  ): Promise<LedgerEntry[]> {
    const rows = await this.ctx.db.query<{
      at: Date;
      tx: string;
      instance_id: string | null;
      item_id: number;
      quantity: number;
      from_owner: string;
      to_owner: string;
      reason: string;
    }>(
      `SELECT at, tx, instance_id, item_id, quantity, from_owner, to_owner, reason
       FROM inventory_ledger WHERE ${where}
       ORDER BY id${latest ? ' DESC' : ''} LIMIT ${Math.max(1, Math.floor(limit))}`,
      params,
    );
    return rows.map((r) => ({
      at: r.at,
      tx: r.tx,
      instance: r.instance_id === null ? null : Number(r.instance_id),
      item: r.item_id,
      quantity: r.quantity,
      from: r.from_owner,
      to: r.to_owner,
      reason: r.reason,
    }));
  }

  /**
   * A character is gone for good (`character.purged`): its items, bag, storage and request
   * ids go, and the ledger keeps each item's history with the owner made anonymous.
   */
  async purgeCharacter(characterId: number): Promise<void> {
    this.bags.delete(characterId);
    this.cooldowns.delete(characterId);
    clearTimeout(this.expiryTimers.get(characterId));
    this.expiryTimers.delete(characterId);
    await this.ctx.db.transaction(async (tx) => {
      await tx.query('DELETE FROM inventory_items WHERE character_id = $1', [characterId]);
      await tx.query('DELETE FROM inventory_storage WHERE character_id = $1', [characterId]);
      await tx.query('DELETE FROM inventory_bags WHERE character_id = $1', [characterId]);
      await tx.query('DELETE FROM inventory_requests WHERE character_id = $1', [characterId]);
      await tx.query('DELETE FROM inventory_level_gifts WHERE character_id = $1', [characterId]);
      await tx.query('DELETE FROM inventory_tokens WHERE character_id = $1', [characterId]);
      await tx.query('DELETE FROM inventory_token_ledger WHERE character_id = $1', [characterId]);
      await this.anonymize(tx, [
        owner.character(characterId),
        owner.storage('character', characterId),
      ]);
    });
  }

  /** An account is gone for good: its shared storage goes, the ledger made anonymous. */
  async purgeAccount(accountId: number): Promise<void> {
    await this.ctx.db.transaction(async (tx) => {
      await tx.query('DELETE FROM inventory_items WHERE account_id = $1', [accountId]);
      await tx.query('DELETE FROM inventory_storage WHERE account_id = $1', [accountId]);
      await this.anonymize(tx, [owner.storage('account', accountId)]);
    });
  }

  private async anonymize(tx: Queryable, owners: string[]): Promise<void> {
    await tx.query(
      `UPDATE inventory_ledger SET from_owner = 'deleted' WHERE from_owner = ANY($1)`,
      [owners],
    );
    await tx.query(`UPDATE inventory_ledger SET to_owner = 'deleted' WHERE to_owner = ANY($1)`, [
      owners,
    ]);
  }

  /** Request ids older than a day are forgotten. */
  async sweepRequests(): Promise<void> {
    await this.ctx.db.query(`DELETE FROM inventory_requests WHERE at < now() - interval '1 day'`);
  }
}
