import { cashBoxes as boxes, cashEntries as entries } from '@mmorpg/module-cash-shop';
import { itemDefs, useDefs } from '@mmorpg/module-items';
import { rows, type Part, type Row } from '../write.js';
import { LOOK_ROWS, lookStrings } from './looks.js';

/**
 * KichiTale's cash shop for the beta (owner, 20 November: "have the cash shop done and ready for
 * payments. In game it should show the items- just cant purchase them yet"), from the approved
 * design (docs/design/cash-shop.md) and the owner's costume rule of 18 November:
 *
 * - **Base costumes**, sold one by one in a random colour: each colour is its own item ("Wizard
 *   Hat (Navy)"), three marked rare colours at half the chance, every chance shown.
 * - **One themed box**, the Beta Box: ten hats in every colour, each colour its own item.
 * - The **Use, Etc** items whose effects the engine has (resets, megaphones, expansions, a
 *   character slot, revive), at the design's prices.
 *
 * Costumes give no stats (owner, 20 November). Bought items can be sold or traded until worn,
 * then they are bound to the account (bound on equip, account). The colours and pieces are the
 * LPC generator's own coloured sheets (credited in assets/lpc/CREDITS.md): no art is made here.
 * Buying stays off (cash-shop setting `buying`) until payments are set up.
 */

/** The cash items' ids: 7000 on. */
const CASH = 7000;

/** The generator's 24 colours every piece here comes in, and the three marked rare. */
export const COLOURS = [
  'black',
  'blue',
  'bluegray',
  'brown',
  'charcoal',
  'forest',
  'gray',
  'green',
  'lavender',
  'leather',
  'maroon',
  'navy',
  'orange',
  'pink',
  'purple',
  'red',
  'rose',
  'sky',
  'slate',
  'tan',
  'teal',
  'walnut',
  'white',
  'yellow',
] as const;
const RARE = new Set(['lavender', 'rose', 'teal']);
const colourName = (c: string) =>
  c === 'bluegray' ? 'Blue Gray' : c.charAt(0).toUpperCase() + c.slice(1);

interface Piece {
  key: string;
  name: string;
  /** The equipment type (its costume slot). */
  equip: 'hat' | 'top';
  layer: 'hat' | 'torso';
  /** The generator's part, without its colour. */
  art: string;
}

/** Base costumes: sold one by one, each in a random colour. */
/** Base costumes: sold one by one, each in a random colour. */
export const BASE_COSTUMES: Piece[] = [
  { key: 'wizard_hat', name: 'Wizard Hat', equip: 'hat', layer: 'hat', art: 'hat_magic_wizard' },
  { key: 'tricorne', name: 'Tricorne', equip: 'hat', layer: 'hat', art: 'hat_tricorne' },
  { key: 'top_hat', name: 'Top Hat', equip: 'hat', layer: 'hat', art: 'hat_formal_tophat' },
  {
    key: 'simple_shirt',
    name: 'Simple Shirt',
    equip: 'top',
    layer: 'torso',
    art: 'torso_clothes_sleeveless',
  },
];

/**
 * The Beta Box: ten pieces of its own, in every colour. Hats: the generator has every colour of
 * these for both bodies the game offers, and of only one top (the Simple Shirt above).
 */
export const BETA_BOX: Piece[] = [
  {
    key: 'admiral_bicorne',
    name: 'Admiral Bicorne',
    equip: 'hat',
    layer: 'hat',
    art: 'hat_bicorne_athwart_admiral',
  },
  {
    key: 'captain_bicorne',
    name: 'Captain Bicorne',
    equip: 'hat',
    layer: 'hat',
    art: 'hat_bicorne_athwart_captain',
  },
  {
    key: 'commodore_bicorne',
    name: 'Commodore Bicorne',
    equip: 'hat',
    layer: 'hat',
    art: 'hat_bicorne_athwart_commodore',
  },
  {
    key: 'fore_aft_bicorne',
    name: 'Fore-and-Aft Bicorne',
    equip: 'hat',
    layer: 'hat',
    art: 'hat_bicorne_foreaft',
  },
  { key: 'bonnie_cap', name: 'Bonnie Cap', equip: 'hat', layer: 'hat', art: 'hat_cap_bonnie' },
  {
    key: 'cavalier_cap',
    name: 'Cavalier Cap',
    equip: 'hat',
    layer: 'hat',
    art: 'hat_cap_cavalier',
  },
  { key: 'leather_cap', name: 'Leather Cap', equip: 'hat', layer: 'hat', art: 'hat_cap_leather' },
  { key: 'bowler', name: 'Bowler', equip: 'hat', layer: 'hat', art: 'hat_formal_bowler' },
  {
    key: 'celestial_hat',
    name: 'Celestial Hat',
    equip: 'hat',
    layer: 'hat',
    art: 'hat_magic_celestial',
  },
  {
    key: 'moon_hat',
    name: 'Moon Hat',
    equip: 'hat',
    layer: 'hat',
    art: 'hat_magic_celestial_moon',
  },
];

// Ids: each base costume a block of 25 (its pick, then its colours), from 7000; the Beta Box
// 7200 and its pieces' colours from 7201; Use and Etc items 7500 on.
const baseId = (i: number) => CASH + i * 25;
const baseColourId = (i: number, c: number) => baseId(i) + 1 + c;
export const BETA_BOX_ID = CASH + 200;
const boxColourId = (i: number, c: number) => BETA_BOX_ID + 1 + i * COLOURS.length + c;

const key = (s: string) => `opening.cash.${s}`;

function colourItems(piece: Piece, id: (c: number) => number) {
  return COLOURS.map((c, n) => ({
    id: id(n),
    name: key(`${piece.key}.${c}`),
    description: key(`${piece.key}.about`),
    kind: 'costume',
    equip_type: piece.equip,
    // Bought items trade until worn, then stay with the account (cash-shop design).
    bound_on_equip: true,
    bind_to: 'account',
    look: [{ layer: piece.layer, part: `lpc.{body}.${piece.art}.${c}` }],
    value: 1,
  }));
}

interface Goods {
  key: string;
  name: string;
  about: string;
  tab: 'use' | 'etc';
  price: number;
  effects: { type: string; params: Record<string, unknown> }[];
  stack?: number;
}

/** Use and Etc: the design's items whose effects the engine has. */
export const GOODS: Goods[] = [
  {
    key: 'ap_reset',
    name: 'AP Reset Scroll',
    about: 'Gives back all your stat points, to spend again.',
    tab: 'use',
    price: 3100,
    effects: [{ type: 'characters.reset-ap', params: {} }],
  },
  {
    key: 'sp_reset',
    name: 'SP Reset Scroll',
    about: 'Gives back all your skill points, to spend again.',
    tab: 'use',
    price: 4900,
    effects: [{ type: 'skills.reset-sp', params: {} }],
  },
  {
    key: 'megaphone',
    name: 'Megaphone',
    about: 'Your line in big letters to everyone on your map. Level 10 and up.',
    tab: 'use',
    price: 300,
    stack: 100,
    effects: [{ type: 'cash-shop.megaphone', params: { scope: 'map' } }],
  },
  {
    key: 'super_megaphone',
    name: 'Super Megaphone',
    about: 'A banner line to the whole world. Level 10 and up.',
    tab: 'use',
    price: 1300,
    stack: 100,
    effects: [{ type: 'cash-shop.megaphone', params: { scope: 'world' } }],
  },
  {
    key: 'item_megaphone',
    name: 'Item Megaphone',
    about: 'A Super Megaphone with an item anyone can tap to see.',
    tab: 'use',
    price: 1300,
    stack: 100,
    effects: [{ type: 'cash-shop.megaphone', params: { scope: 'world', show: 'item' } }],
  },
  {
    key: 'avatar_megaphone',
    name: 'Avatar Megaphone',
    about: 'Your character and your line at the top of every screen.',
    tab: 'use',
    price: 1700,
    stack: 100,
    effects: [{ type: 'cash-shop.megaphone', params: { scope: 'world', show: 'avatar' } }],
  },
  {
    key: 'wheel_of_destiny',
    name: 'Wheel of Destiny',
    about: 'Brings you back where you fell, with all your HP.',
    tab: 'use',
    price: 500,
    stack: 100,
    effects: [{ type: 'characters.revive', params: { hp_percent: 100, at: 'here' } }],
  },
  {
    key: 'bag_expansion_equip',
    name: 'Bag Expansion: Equip',
    about: 'Adds 4 places to your Equip tab.',
    tab: 'etc',
    price: 4000,
    effects: [{ type: 'inventory.expand', params: { tab: 'equipment', slots: 4 } }],
  },
  {
    key: 'bag_expansion_use',
    name: 'Bag Expansion: Use',
    about: 'Adds 4 places to your Use tab.',
    tab: 'etc',
    price: 4000,
    effects: [{ type: 'inventory.expand', params: { tab: 'consumable', slots: 4 } }],
  },
  {
    key: 'bag_expansion_etc',
    name: 'Bag Expansion: Etc',
    about: 'Adds 4 places to your Etc tab.',
    tab: 'etc',
    price: 4000,
    effects: [{ type: 'inventory.expand', params: { tab: 'misc', slots: 4 } }],
  },
  {
    key: 'storage_expansion',
    name: 'Storage Expansion',
    about: 'Adds 4 places to your storage.',
    tab: 'etc',
    price: 4000,
    effects: [{ type: 'inventory.expand-storage', params: { slots: 4 } }],
  },
  {
    key: 'friend_list_expansion',
    name: 'Friend List Expansion',
    about: 'Room for 5 more friends.',
    tab: 'etc',
    price: 2000,
    effects: [{ type: 'friends.expand', params: { places: 5 } }],
  },
  {
    key: 'name_change',
    name: 'Name Change Coupon',
    about: 'Gives your character a new name.',
    tab: 'etc',
    price: 4900,
    effects: [{ type: 'characters.rename', params: {} }],
  },
  {
    key: 'dye_random',
    name: 'Costume Dye (Random)',
    about: 'Used at the dyer: your costume in a random other colour (rare colours only this way).',
    tab: 'use',
    price: 500,
    stack: 100,
    effects: [{ type: 'cash-shop.dye', params: { colour: '' } }],
  },
  ...(['black', 'white', 'red', 'blue', 'green', 'yellow', 'pink', 'purple'] as const).map(
    (colour) => ({
      key: `dye_${colour}`,
      name: `Costume Dye (${colour[0]!.toUpperCase()}${colour.slice(1)})`,
      about: `Used at the dyer: your costume in ${colour}.`,
      tab: 'use' as const,
      price: 900,
      stack: 100,
      effects: [{ type: 'cash-shop.dye', params: { colour } }],
    }),
  ),
  {
    key: 'character_slot',
    name: 'Character Slot Coupon',
    about: 'One more character slot on your account (up to 6).',
    tab: 'etc',
    price: 6900,
    effects: [{ type: 'characters.add-slot', params: { slots: 1 } }],
  },
];
const goodsId = (i: number) => CASH + 500 + i;

/** The Safety Charm: kept in the bag, used up on death so it costs no EXP (a death charm). */
export const SAFETY_CHARM = CASH + 680;

/** Packages (the design: about 10% off), of the goods above by key. */
const PACKAGES: {
  id: number;
  key: string;
  name: string;
  items: [string, number][];
  price: number;
}[] = [
  {
    id: CASH + 690,
    key: 'reset_pack',
    name: 'Fresh Start Pack',
    items: [
      ['ap_reset', 1],
      ['sp_reset', 1],
    ],
    price: 7200,
  },
  {
    id: CASH + 691,
    key: 'megaphone_pack',
    name: 'Megaphone Bundle',
    items: [['megaphone', 11]],
    price: 3000,
  },
  {
    id: CASH + 692,
    key: 'super_megaphone_pack',
    name: 'Super Megaphone Bundle',
    items: [['super_megaphone', 11]],
    price: 13000,
  },
];

/**
 * Label and chat rings (B6.13; owner, 8 November: "label/chat rings like maplestory"), sold one
 * by one: a label ring colours the wearer's name tag, a chat ring their chat bubbles, for
 * everyone (the plain setting shows them standard). Colours only for now: a frame picture is a
 * credited pack's art the owner can add in the Database (the item's ring.frame).
 */
export const RINGS: { key: string; name: string; kind: 'label' | 'chat'; color: string }[] = [
  { key: 'gold_label_ring', name: 'Gold Label Ring', kind: 'label', color: '#ffd86b' },
  { key: 'rose_label_ring', name: 'Rose Label Ring', kind: 'label', color: '#ff9ec4' },
  { key: 'sky_label_ring', name: 'Sky Label Ring', kind: 'label', color: '#8fd3ff' },
  { key: 'mint_label_ring', name: 'Mint Label Ring', kind: 'label', color: '#9cf2c2' },
  { key: 'honey_chat_ring', name: 'Honey Chat Ring', kind: 'chat', color: '#ffe7a3' },
  { key: 'blossom_chat_ring', name: 'Blossom Chat Ring', kind: 'chat', color: '#ffc7dd' },
  { key: 'night_chat_ring', name: 'Night Chat Ring', kind: 'chat', color: '#2b3352' },
  { key: 'leaf_chat_ring', name: 'Leaf Chat Ring', kind: 'chat', color: '#bfeec9' },
];
const ringId = (i: number) => CASH + 600 + i;
/** A ring's item id by its key. */
export const ringItemId = (key: string) => ringId(RINGS.findIndex((r) => r.key === key));
/** The Beta Tester's own label ring: earned in the Beta Test Season, not sold. */
export const BETA_RING = { id: CASH + 650, key: 'beta_tester_ring', color: '#c9a2ff' };

export const CASH_ROWS: Row[] = (() => {
  const items: Record<string, unknown>[] = [];
  const picks: Record<string, unknown>[] = [];
  const shelf: Record<string, unknown>[] = [];
  let sort = 0;
  BASE_COSTUMES.forEach((piece, i) => {
    const colours = colourItems(piece, (c) => baseColourId(i, c));
    items.push(
      {
        id: baseId(i),
        name: key(piece.key),
        description: key(`${piece.key}.pick`),
        kind: 'misc',
        value: 1,
      },
      ...colours,
    );
    picks.push({
      item: baseId(i),
      open_on_buy: true,
      prizes: colours.map((c, n) => ({
        item: c.id,
        rare: RARE.has(COLOURS[n]!),
        colour: COLOURS[n]!,
      })),
    });
    shelf.push({ id: baseId(i), tab: 'boxes', item: baseId(i), price: 1500, sort: sort++ });
  });
  const boxPrizes: Record<string, unknown>[] = [];
  BETA_BOX.forEach((piece, i) => {
    const colours = colourItems(piece, (c) => boxColourId(i, c));
    items.push(...colours);
    colours.forEach((c, n) =>
      boxPrizes.push({ item: c.id, rare: RARE.has(COLOURS[n]!), colour: COLOURS[n]! }),
    );
  });
  items.push({
    id: BETA_BOX_ID,
    name: key('beta_box'),
    description: key('beta_box.about'),
    kind: 'consumable',
    max_stack: 100,
    value: 1,
    use: 'cash_open_box',
  });
  picks.push({ item: BETA_BOX_ID, open_on_buy: false, prizes: boxPrizes });
  shelf.push({
    id: BETA_BOX_ID,
    tab: 'boxes',
    item: BETA_BOX_ID,
    price: 2000,
    badges: ['new'],
    sort: sort++,
  });
  GOODS.forEach((g, i) => {
    items.push({
      id: goodsId(i),
      name: key(g.key),
      description: key(`${g.key}.about`),
      kind: 'consumable',
      max_stack: g.stack ?? 10,
      value: 1,
      use: `cash_${g.key}`,
    });
    shelf.push({ id: goodsId(i), tab: g.tab, item: goodsId(i), price: g.price, sort: sort++ });
  });
  items.push({
    id: SAFETY_CHARM,
    name: key('safety_charm'),
    description: key('safety_charm.about'),
    kind: 'misc',
    max_stack: 100,
    value: 1,
  });
  shelf.push({ id: SAFETY_CHARM, tab: 'etc', item: SAFETY_CHARM, price: 1000, sort: sort++ });
  for (const p of PACKAGES)
    shelf.push({
      id: p.id,
      tab: 'package',
      name: key(p.key),
      items: p.items.map(([g, quantity]) => ({
        item: goodsId(GOODS.findIndex((x) => x.key === g)),
        quantity,
      })),
      price: p.price,
      sort: sort++,
    });
  RINGS.forEach((r, i) => {
    items.push({
      id: ringId(i),
      name: key(r.key),
      description: key(`${r.kind}_ring.about`),
      kind: 'costume',
      equip_type: `${r.kind}_ring`,
      bound_on_equip: true,
      bind_to: 'account',
      ring: { kind: r.kind, color: r.color },
      value: 1,
    });
    shelf.push({ id: ringId(i), tab: 'etc', item: ringId(i), price: 2000, sort: sort++ });
  });
  items.push({
    id: BETA_RING.id,
    name: key(BETA_RING.key),
    description: key('beta_tester_ring.about'),
    kind: 'costume',
    equip_type: 'label_ring',
    ring: { kind: 'label', color: BETA_RING.color },
    value: 1,
  });
  return [
    ...rows(useDefs, [
      { key: 'cash_open_box', effects: [{ type: 'cash-shop.open-box', params: {} }] },
      ...GOODS.map((g) => ({
        key: `cash_${g.key}`,
        effects: g.effects,
        // The dead use a revive; the living cannot use it up for nothing.
        ...(g.effects.some((e) => e.type === 'characters.revive')
          ? { conditions: { condition: 'combat.dead', params: {} } }
          : {}),
      })),
    ]),
    ...rows(itemDefs, items),
    ...rows(boxes, picks),
    ...rows(entries, shelf),
    ...LOOK_ROWS,
  ];
})();

/** The Beta Test Season's cash rewards (bound to the character there): ids by key. */
export const CASH_ITEMS = {
  betaBox: BETA_BOX_ID,
  megaphone: goodsId(GOODS.findIndex((g) => g.key === 'megaphone')),
  apReset: goodsId(GOODS.findIndex((g) => g.key === 'ap_reset')),
  wheelOfDestiny: goodsId(GOODS.findIndex((g) => g.key === 'wheel_of_destiny')),
  bagExpansionEtc: goodsId(GOODS.findIndex((g) => g.key === 'bag_expansion_etc')),
  wizardHat: baseId(0),
  betaTesterRing: BETA_RING.id,
} as const;

export function cashStrings(): Record<string, string> {
  const out: Record<string, string> = {
    ...lookStrings(),
    [key('beta_box')]: 'Beta Box',
    [key('beta_box.about')]:
      'Thanks for testing KichiTale! Opens into one of ten hats, in one of 24 colours. Lavender, Rose and Teal are rare.',
  };
  for (const piece of [...BASE_COSTUMES, ...BETA_BOX]) {
    out[key(`${piece.key}.about`)] =
      `A ${piece.name.toLowerCase()} to wear over your gear. Looks only.`;
    for (const c of COLOURS) out[key(`${piece.key}.${c}`)] = `${piece.name} (${colourName(c)})`;
  }
  for (const piece of BASE_COSTUMES) {
    out[key(piece.key)] = `${piece.name} (Random Colour)`;
    out[key(`${piece.key}.pick`)] =
      `Becomes a ${piece.name} in one of 24 colours when bought. Lavender, Rose and Teal are rare.`;
  }
  for (const r of RINGS) out[key(r.key)] = r.name;
  out[key('safety_charm')] = 'Safety Charm';
  out[key('safety_charm.about')] =
    'Kept in your bag: if you fall, one is used up and you lose no EXP.';
  for (const p of PACKAGES) out[key(p.key)] = p.name;
  out[key('label_ring.about')] =
    'Worn in the label ring slot: your name shows in its colour to everyone. Looks only.';
  out[key('chat_ring.about')] =
    'Worn in the chat ring slot: your chat bubbles show in its colour to everyone. Looks only.';
  out[key(BETA_RING.key)] = 'Beta Tester Ring';
  out[key('beta_tester_ring.about')] =
    'For those who tested KichiTale in its beta. Your name shows in lavender. Looks only.';
  out['opening.slot.label_ring'] = 'Label ring';
  out['opening.slot.chat_ring'] = 'Chat ring';
  for (const g of GOODS) {
    out[key(g.key)] = g.name;
    out[key(`${g.key}.about`)] = g.about;
  }
  return out;
}

export const cashShop: Part = {
  id: 'cash-shop',
  async write(w) {
    if (!w.ctx.modules.has('cash-shop')) return;
    await w.saveAll(CASH_ROWS);
  },
};
