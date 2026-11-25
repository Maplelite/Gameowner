import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

/** A slot number meaning "the first free slot". */
export const FIRST_FREE = 0xffff;

/** Where an item is: in a bag tab, worn in an equipment slot (its tab), or in storage. */
export const PLACES = ['bag', 'worn', 'storage'] as const;
export type Place = (typeof PLACES)[number];

/** One item instance as a client sees it. `id` is its instance id. */
const stack = c.object({
  id: c.f64,
  item: c.u32,
  quantity: c.u32,
  /** Index in PLACES. */
  place: c.u8,
  tab: c.string,
  slot: c.u16,
  grade: c.string,
  bound: c.bool,
  /** With `bound`: to the account, not the character (B6.3b). */
  boundAccount: c.bool,
  /** When it goes, in epoch milliseconds; 0: never (B6.3b). */
  expiresAt: c.f64,
  stats: c.array(c.object({ stat: c.string, value: c.f32 })),
  upgradeSlots: c.i32,
  upgrades: c.u16,
});

/**
 * What a client needs to show an item: its name (a string key), icon (an asset hash or a
 * path), kind, equip type, tab, stack size, level and the first part of its look (the
 * icon when it has none: one frame of the artist's sheet). A usable item (B6.3) names its
 * cooldown group and time, so the skill bar can show the wait on every item of the group.
 */
const itemView = c.object({
  id: c.u32,
  name: c.string,
  icon: c.string,
  kind: c.string,
  equipType: c.string,
  tab: c.string,
  maxStack: c.u32,
  level: c.u16,
  part: c.string,
  usable: c.bool,
  group: c.string,
  cooldownMs: c.u32,
  /** The tooltip's text (a string key) and the stats the item has before any roll (B6.12). */
  description: c.string,
  /** A character holds only one (B6.3b). */
  oneOfAKind: c.bool,
  /** Binds when picked up or worn, and to whom ('character' or 'account'): the tooltip warns. */
  bindOnPickup: c.bool,
  bindOnEquip: c.bool,
  bindTo: c.string,
  stats: c.array(c.object({ stat: c.string, value: c.f32 })),
  /** Base stats needed to wear it. */
  minimums: c.array(c.object({ stat: c.string, value: c.f32 })),
  /** What it is worth in gold (the item info card). */
  value: c.u32,
  /**
   * What using it asks the player first (B7.11a): `name` (a name change), `text` (a megaphone),
   * `choice` (a Royal styler, a look change), or empty for nothing.
   */
  prompt: c.string,
});

export type StackView = CodecType<typeof stack>;
export type ItemView = CodecType<typeof itemView>;

/**
 * The bag's layout, as the player enters the world and when content changes: tabs, the
 * equipment slots and the grades with their colours (the slot frame shows the grade).
 */
export const layoutMessage = defineMessage(
  'inventory.layout',
  c.object({
    tabs: c.array(c.object({ key: c.string, name: c.string })),
    slots: c.array(c.object({ key: c.string, name: c.string, kind: c.string })),
    grades: c.array(c.object({ key: c.string, name: c.string, color: c.string })),
  }),
  { direction: 'server' },
);

/** The player's bag and what is worn: every item, each tab's size and the items' views. */
export const bagMessage = defineMessage(
  'inventory.bag',
  c.object({
    sizes: c.array(c.object({ tab: c.string, slots: c.u16 })),
    items: c.array(stack),
    defs: c.array(itemView),
  }),
  { direction: 'server' },
);

/**
 * Items that expired and were taken from the bag or the body (B6.3b), so the client can say
 * "Your Lantern has run out".
 */
export const expiredMessage = defineMessage(
  'inventory.expired',
  c.object({
    items: c.array(c.object({ item: c.u32, quantity: c.u32 })),
    defs: c.array(itemView),
  }),
  { direction: 'server' },
);

/**
 * The player's tokens (B6.3b): every token of the game with the balance and the cap (0: no
 * cap), what each one is and where it comes from, and what a cap kept the player from
 * gaining just now.
 */
export const tokensMessage = defineMessage(
  'inventory.tokens',
  c.object({
    tokens: c.array(c.object({ token: c.string, amount: c.f64, cap: c.f64 })),
    defs: c.array(
      c.object({
        key: c.string,
        name: c.string,
        description: c.string,
        icon: c.string,
        source: c.string,
      }),
    ),
    lost: c.array(c.object({ token: c.string, amount: c.f64 })),
  }),
  { direction: 'server' },
);

/** One stack's new quantity (ammo spent or given back), without the whole bag. */
export const quantityMessage = defineMessage(
  'inventory.quantity',
  c.object({ id: c.f64, quantity: c.u32 }),
  { direction: 'server' },
);

/**
 * What the held weapon shoots and how many shots are left (owner, 8 November): the ammo type
 * (empty: the weapon needs none), its name (a string key) and the count, for the HUD by the
 * attack button. Sent with the bag and with every shot.
 */
export const ammoMessage = defineMessage(
  'inventory.ammo',
  c.object({ ammo: c.string, name: c.string, count: c.u32 }),
  { direction: 'server' },
);

/** Storage or the bank, while a storage keeper has them open (design 2.20.1): items, gold and fee. */
export const storageMessage = defineMessage(
  'inventory.storage',
  c.object({
    /** 'storage' (the character's) or 'bank' (the account's); one message for each. */
    box: c.string,
    open: c.bool,
    slots: c.u16,
    gold: c.f64,
    fee: c.u32,
    items: c.array(stack),
    defs: c.array(itemView),
  }),
  { direction: 'server' },
);

/**
 * A request the server refused: its id, a string key (`inventory.error.*`) and the
 * parameters its text fills in. The bag is sent again after it, so the client shows the
 * truth.
 */
export const refusedMessage = defineMessage(
  'inventory.refused',
  c.object({
    request: c.string,
    messageKey: c.string,
    params: c.array(c.object({ key: c.string, value: c.string })),
  }),
  { direction: 'server' },
);

/**
 * An item was used (B6.3): the request that used it, the item, and its cooldown group with
 * the wait it starts (0: none, owner combat-potions). The bag follows.
 */
export const usedMessage = defineMessage(
  'inventory.used',
  c.object({ request: c.string, item: c.u32, group: c.string, cooldownMs: c.u32 }),
  { direction: 'server' },
);

// Every request carries a request id (design 2.20.2): the same id twice applies once.
const OPS = { direction: 'client' as const, rateLimit: { perSecond: 10, burst: 20 } };

/**
 * Moves what is in a bag slot to another slot of the same tab: into an empty slot, onto
 * the same item (the stacks merge up to the stack size) or onto another item (they swap).
 */
export const moveItem = defineMessage(
  'inventory.move',
  c.object({ request: c.string, tab: c.string, from: c.u16, to: c.u16 }),
  OPS,
);

/** Splits `quantity` off a stack into slot `to` of the same tab (FIRST_FREE for any). */
export const splitStack = defineMessage(
  'inventory.split',
  c.object({ request: c.string, tab: c.string, slot: c.u16, quantity: c.u32, to: c.u16 }),
  OPS,
);

/** Sorts a tab: stacks of the same item merge, and items go in order. */
export const sortTab = defineMessage(
  'inventory.sort',
  c.object({ request: c.string, tab: c.string }),
  { direction: 'client', rateLimit: { perSecond: 2, burst: 4 } },
);

/** Drops `quantity` of a stack on the ground (through loot's drop handler, Review D5). */
export const dropItem = defineMessage(
  'inventory.drop',
  c.object({ request: c.string, tab: c.string, slot: c.u16, quantity: c.u32 }),
  OPS,
);

/** Wears the item in a bag slot: in equipment slot `to`, or ('') the first that fits. */
export const equipItem = defineMessage(
  'inventory.equip',
  c.object({ request: c.string, tab: c.string, slot: c.u16, to: c.string }),
  OPS,
);

/** Takes off what is worn in an equipment slot, into its tab: slot `to` or FIRST_FREE. */
export const unequipItem = defineMessage(
  'inventory.unequip',
  c.object({ request: c.string, slot: c.string, to: c.u16 }),
  OPS,
);

/**
 * Hands one of a bag slot's item in to the collection list (it is used up): in `category`,
 * or ('') a costume into the account's wardrobe.
 */
export const handIn = defineMessage(
  'inventory.hand-in',
  c.object({ request: c.string, tab: c.string, slot: c.u16, category: c.string }),
  OPS,
);

/**
 * Potions are pressed fast and often (owner, combat-potions: no wait, players carry
 * hundreds), so using has a looser limit than the other operations.
 */
const USE = { direction: 'client' as const, rateLimit: { perSecond: 20, burst: 40 } };

/** Uses the item in a bag slot (the bag window, design 2.20.4): one of a stack. */
export const useSlot = defineMessage(
  'inventory.use',
  c.object({
    request: c.string,
    tab: c.string,
    slot: c.u16,
    /**
     * What the player gave the item (B7.11a): a new name (`name`), a line (`text`), a chosen
     * look or option (`choice`). Checked by the effect that reads it.
     */
    input: c.array(c.object({ key: c.string, value: c.string })),
  }),
  USE,
);

/**
 * Uses an item by its id (a hotbar key or a touch quick slot): the first stack of it in
 * the bag, as MapleStory's quick slots do.
 */
export const useItem = defineMessage(
  'inventory.use-item',
  c.object({ request: c.string, item: c.u32 }),
  USE,
);

/** Puts `quantity` of a bag stack into the open storage (a small fee per item). */
export const depositItem = defineMessage(
  'inventory.deposit',
  c.object({ request: c.string, box: c.string, tab: c.string, slot: c.u16, quantity: c.u32 }),
  OPS,
);

/** Takes `quantity` of a storage stack back into the bag. */
export const withdrawItem = defineMessage(
  'inventory.withdraw',
  c.object({ request: c.string, box: c.string, slot: c.u16, quantity: c.u32 }),
  OPS,
);

/** Moves gold into the open storage (a positive amount) or out of it (a negative one). */
export const storageGold = defineMessage(
  'inventory.storage-gold',
  c.object({ request: c.string, box: c.string, amount: c.i32 }),
  OPS,
);

/** The player closes the storage window. */
export const closeStorage = defineMessage('inventory.close-storage', c.empty, {
  direction: 'client',
  rateLimit: { perSecond: 2, burst: 4 },
});

/** Chooses the ammo stack shots take from first (design 2.16: the active stack). */
export const activeAmmo = defineMessage(
  'inventory.active-ammo',
  c.object({ tab: c.string, slot: c.u16 }),
  { direction: 'client', rateLimit: { perSecond: 4, burst: 8 } },
);
