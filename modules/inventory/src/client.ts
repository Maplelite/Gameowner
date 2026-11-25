import type { MessageDef } from '@mmorpg/sdk';
import {
  activeAmmo,
  ammoMessage,
  bagMessage,
  closeStorage,
  depositItem,
  dropItem,
  equipItem,
  expiredMessage,
  FIRST_FREE,
  handIn,
  layoutMessage,
  moveItem,
  PLACES,
  quantityMessage,
  refusedMessage,
  sortTab,
  splitStack,
  storageGold,
  storageMessage,
  tokensMessage,
  unequipItem,
  usedMessage,
  useItem,
  useSlot,
  withdrawItem,
  type ItemView,
  type Place,
  type StackView,
} from './messages.js';

/**
 * The browser half of inventory: its messages, its strings and a small client that keeps
 * what the server says the bag, the worn gear and the open storage hold. It only asks:
 * every change is the server's, and a refusal comes back with the truth. No server code,
 * so client-web can bundle it.
 */

/** The two boxes at a storage keeper. */
export type StorageBoxName = 'storage' | 'bank';

/** One box at a storage keeper: open or not, its places, gold, fee and items. */
export interface StorageBox {
  open: boolean;
  slots: number;
  gold: number;
  fee: number;
  items: HeldItem[];
}
export * from './messages.js';
export { INVENTORY_STRINGS } from './strings.js';

/** The part of client-core's GameClient this needs. */
export interface InventoryNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

/** One item as the client keeps it: where it is, with its place by name. */
export interface HeldItem extends Omit<StackView, 'place'> {
  place: Place;
}

export interface InventoryState {
  tabs: { key: string; name: string; slots: number }[];
  /** Equipment slots in their order, and whether each holds equipment or a costume. */
  slots: { key: string; name: string; kind: string }[];
  /** Grade colours, for the slot frames. */
  grades: Map<string, { name: string; color: string }>;
  /** What the bag holds and what is worn; a stack used up stays here with quantity 0. */
  items: HeldItem[];
  defs: Map<number, ItemView>;
  /** The character's own storage, open at a storage keeper (owner, 18 November). */
  storage: StorageBox;
  /** The account's bank, open at the same keeper, shared by its characters. */
  bank: StorageBox;
  /** The player's tokens (B6.3b): every token of the game, with its balance and cap. */
  tokens: TokenView[];
  /** What a token's cap kept the player from gaining in the latest message, if anything. */
  tokensLost: { token: string; amount: number }[];
  /** The latest items that expired from the bag or body, for a notice (B6.3b). */
  expired: { items: { item: number; quantity: number }[]; at: number } | null;
  /**
   * The latest refusal: its string key and parameters, and whether it refused a use (the
   * game says those wherever the player is looking, not only in the bag window).
   */
  refused: {
    messageKey: string;
    params: Record<string, string>;
    at: number;
    use: boolean;
  } | null;
  /**
   * Cooldown groups waiting after a use (B6.3), on this page's clock (`performance.now`):
   * when each is ready and how long its wait is. Potions have none (owner, combat-potions).
   */
  cooldowns: Map<string, { readyAt: number; ms: number }>;
  /**
   * What the held weapon shoots and how many shots are left (owner, 8 November), or none
   * for a weapon that needs no ammo. `name` is a string key.
   */
  ammo: { ammo: string; name: string; count: number } | null;
}

/** One token as the character window shows it: what it is, the balance, the cap (0: none). */
export interface TokenView {
  key: string;
  name: string;
  description: string;
  icon: string;
  source: string;
  amount: number;
  cap: number;
}

const held = (s: StackView): HeldItem => ({ ...s, place: PLACES[s.place] ?? 'bag' });

/** How long a sent use holds back another of its cooldown group without an answer. */
const USE_ANSWER_MS = 1000;

/**
 * The player's bag on this client (design 2.20). Each request gets a fresh request id, so
 * a request the network sends twice is applied once.
 */
export class InventoryClient {
  private state: InventoryState = {
    tabs: [],
    slots: [],
    grades: new Map(),
    items: [],
    defs: new Map(),
    storage: { open: false, slots: 0, gold: 0, fee: 0, items: [] },
    bank: { open: false, slots: 0, gold: 0, fee: 0, items: [] },
    tokens: [],
    tokensLost: [],
    expired: null,
    refused: null,
    cooldowns: new Map(),
    ammo: null,
  };
  private sizes = new Map<string, number>();
  private names: { key: string; name: string }[] = [];
  private readonly listeners = new Set<(state: InventoryState) => void>();
  private requests = 0;
  private readonly session = Math.random().toString(36).slice(2, 10);
  /** Request ids of uses still waiting for their answer. */
  private readonly uses = new Set<string>();
  /**
   * Cooldown groups with a use on its way to the server, and when it was sent: a second
   * press meanwhile would only meet the wait the first one starts, so it is not sent.
   */
  private readonly sending = new Map<string, { request: string; at: number }>();

  constructor(private readonly net: InventoryNet) {
    net.on(layoutMessage, (m) => {
      this.names = m.tabs;
      this.state = {
        ...this.state,
        tabs: this.tabsNow(),
        slots: m.slots,
        grades: new Map(m.grades.map((g) => [g.key, { name: g.name, color: g.color }])),
      };
      this.changed();
    });
    net.on(bagMessage, (m) => {
      this.sizes = new Map(m.sizes.map((s) => [s.tab, s.slots]));
      const defs = new Map(this.state.defs);
      for (const d of m.defs) defs.set(d.id, d);
      this.state = { ...this.state, tabs: this.tabsNow(), items: m.items.map(held), defs };
      this.changed();
    });
    // A stack shot down to nothing stays known (hidden): a cancelled cast can give it back.
    net.on(quantityMessage, (m) => {
      this.state = {
        ...this.state,
        items: this.state.items.map((i) => (i.id === m.id ? { ...i, quantity: m.quantity } : i)),
      };
      this.changed();
    });
    net.on(ammoMessage, (m) => {
      this.state = {
        ...this.state,
        ammo: m.ammo ? { ammo: m.ammo, name: m.name, count: m.count } : null,
      };
      this.changed();
    });
    net.on(storageMessage, (m) => {
      const defs = new Map(this.state.defs);
      for (const d of m.defs) defs.set(d.id, d);
      this.state = {
        ...this.state,
        defs,
        [m.box === 'storage' ? 'storage' : 'bank']: {
          open: m.open,
          slots: m.slots,
          gold: m.gold,
          fee: m.fee,
          items: m.items.map(held),
        },
      };
      this.changed();
    });
    net.on(tokensMessage, (m) => {
      const have = new Map(m.tokens.map((t) => [t.token, t]));
      this.state = {
        ...this.state,
        tokens: m.defs.map((d) => ({
          ...d,
          amount: have.get(d.key)?.amount ?? 0,
          cap: have.get(d.key)?.cap ?? 0,
        })),
        tokensLost: m.lost,
      };
      this.changed();
    });
    net.on(expiredMessage, (m) => {
      const defs = new Map(this.state.defs);
      for (const d of m.defs) defs.set(d.id, d);
      this.state = { ...this.state, defs, expired: { items: m.items, at: Date.now() } };
      this.changed();
    });
    net.on(refusedMessage, (m) => {
      const use = this.uses.delete(m.request);
      this.answered(m.request);
      this.state = {
        ...this.state,
        refused: {
          messageKey: m.messageKey,
          params: Object.fromEntries(m.params.map((p) => [p.key, p.value])),
          at: Date.now(),
          use,
        },
      };
      this.changed();
    });
    net.on(usedMessage, (m) => {
      this.uses.delete(m.request);
      this.answered(m.request);
      if (m.cooldownMs <= 0) return;
      const cooldowns = new Map(this.state.cooldowns);
      cooldowns.set(m.group, { readyAt: performance.now() + m.cooldownMs, ms: m.cooldownMs });
      this.state = { ...this.state, cooldowns };
      this.changed();
    });
  }

  private tabsNow(): InventoryState['tabs'] {
    return this.names.map((t) => ({ ...t, slots: this.sizes.get(t.key) ?? 0 }));
  }

  private changed(): void {
    for (const fn of [...this.listeners]) fn(this.state);
  }

  /** What the server last said. */
  get current(): Readonly<InventoryState> {
    return this.state;
  }

  /** Hears every change; returns the remover. */
  onChange(fn: (state: InventoryState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** What is in a bag slot (a stack used up shows as empty). */
  at(tab: string, slot: number): HeldItem | undefined {
    return this.state.items.find(
      (i) => i.place === 'bag' && i.tab === tab && i.slot === slot && i.quantity > 0,
    );
  }

  /** What is worn in an equipment slot. */
  worn(slot: string): HeldItem | undefined {
    return this.state.items.find((i) => i.place === 'worn' && i.tab === slot && i.quantity > 0);
  }

  /** How many of an item the bag holds, stacks added up. */
  count(item: number): number {
    let n = 0;
    for (const i of this.state.items) if (i.place === 'bag' && i.item === item) n += i.quantity;
    return n;
  }

  private request(): string {
    return `${this.session}-${++this.requests}`;
  }

  private ask<T>(def: MessageDef<T>, payload: T): void {
    this.net.send(def, payload);
    this.net.flush();
  }

  move(tab: string, from: number, to: number): void {
    this.ask(moveItem, { request: this.request(), tab, from, to });
  }

  split(tab: string, slot: number, quantity: number, to?: number): void {
    this.ask(splitStack, { request: this.request(), tab, slot, quantity, to: to ?? FIRST_FREE });
  }

  sort(tab: string): void {
    this.ask(sortTab, { request: this.request(), tab });
  }

  drop(tab: string, slot: number, quantity: number): void {
    this.ask(dropItem, { request: this.request(), tab, slot, quantity });
  }

  /** Wears a bag item: in `to`, or the first equipment slot that fits. */
  equip(tab: string, slot: number, to?: string): void {
    this.ask(equipItem, { request: this.request(), tab, slot, to: to ?? '' });
  }

  /** Takes off what an equipment slot holds: into bag slot `to`, or the first free one. */
  unequip(slot: string, to?: number): void {
    this.ask(unequipItem, { request: this.request(), slot, to: to ?? FIRST_FREE });
  }

  /** Hands one in to a collection category, or ('') a costume to the wardrobe. */
  handIn(tab: string, slot: number, category = ''): void {
    this.ask(handIn, { request: this.request(), tab, slot, category });
  }

  /** Puts a bag stack into the bank, or into the character's storage. */
  deposit(tab: string, slot: number, quantity: number, box: StorageBoxName = 'bank'): void {
    this.ask(depositItem, { request: this.request(), box, tab, slot, quantity });
  }

  withdraw(slot: number, quantity: number, box: StorageBoxName = 'bank'): void {
    this.ask(withdrawItem, { request: this.request(), box, slot, quantity });
  }

  /** Gold into the bank or storage (positive) or out of it (negative). */
  storageGold(amount: number, box: StorageBoxName = 'bank'): void {
    this.ask(storageGold, { request: this.request(), box, amount });
  }

  closeStorage(): void {
    this.ask(closeStorage, undefined);
  }

  /**
   * Uses the item in a bag slot (the bag window's double-click, B6.3). Answers false, sending
   * nothing, while its cooldown group waits (see `useItem`).
   */
  use(tab: string, slot: number, input: Record<string, string> = {}): boolean {
    const held = this.state.items.find(
      (i) => i.place === 'bag' && i.tab === tab && i.slot === slot,
    );
    const group = held ? this.waitGroup(held.item) : undefined;
    if (group === null) return false;
    this.ask(useSlot, {
      request: this.useRequest(group),
      tab,
      slot,
      input: Object.entries(input).map(([key, value]) => ({ key, value })),
    });
    return true;
  }

  /**
   * Uses an item by its id (a skill bar key, a touch quick slot): the server takes the first
   * stack of it in the bag. A potion works at once (owner, combat-potions). While its
   * cooldown group waits, or a use of the group is still on its way, nothing is sent and it
   * answers false: the slot shows the wait, and the server would only refuse (a quick
   * second press of a potion with a short wait).
   */
  useItem(item: number): boolean {
    const group = this.waitGroup(item);
    if (group === null) return false;
    this.ask(useItem, { request: this.useRequest(group), item });
    return true;
  }

  /**
   * The cooldown group an item's use starts (undefined: none), or null when a use of it
   * must not be sent now: the group waits, or a use of it is on its way (for at most a
   * second, in case its answer is lost).
   */
  private waitGroup(item: number, now = performance.now()): string | undefined | null {
    const def = this.state.defs.get(item);
    if (!def?.group || def.cooldownMs <= 0) return undefined;
    if (this.cooling(item, now)) return null;
    const sent = this.sending.get(def.group);
    if (sent && now - sent.at < USE_ANSWER_MS) return null;
    return def.group;
  }

  /** A use's answer came: its group may be used again once its wait is over. */
  private answered(request: string): void {
    for (const [group, sent] of this.sending) {
      if (sent.request === request) this.sending.delete(group);
    }
  }

  /** A use's request id, kept until its answer comes (only the latest few: one can be lost). */
  private useRequest(group?: string): string {
    const request = this.request();
    this.uses.add(request);
    if (this.uses.size > 64) this.uses.delete(this.uses.values().next().value!);
    if (group) this.sending.set(group, { request, at: performance.now() });
    return request;
  }

  /** The cooldown an item waits for now (its group's), or undefined when it is ready. */
  cooling(item: number, now = performance.now()): { readyAt: number; ms: number } | undefined {
    const group = this.state.defs.get(item)?.group;
    const c = group ? this.state.cooldowns.get(group) : undefined;
    return c && c.readyAt > now ? c : undefined;
  }

  /** Shots take from this ammo stack first. */
  chooseAmmo(tab: string, slot: number): void {
    this.ask(activeAmmo, { tab, slot });
  }
}
