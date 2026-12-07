import type { JobId } from './protocol';

export type ItemKind = 'weapon' | 'etc';
export type IconShape = 'sword' | 'wand' | 'bow' | 'dagger' | 'knuckle' | 'shell' | 'cap' | 'leaf';

export interface ItemIcon {
  shape: IconShape;
  color: string;
  accent: string;
}

export interface ItemDef {
  id: string;
  name: string;
  kind: ItemKind;
  desc: string;
  icon: ItemIcon;
  /** Weapon attack added while equipped. */
  atk?: number;
  /** Magic attack added while equipped. */
  matk?: number;
  /** Job allowed to equip it; omitted means any job. */
  job?: JobId;
  /** Shop price; also the value shown in the inventory. */
  price: number;
}

export const ITEMS: Record<string, ItemDef> = {
  trainingBlade: {
    id: 'trainingBlade',
    name: 'Training Blade',
    kind: 'weapon',
    desc: 'A chipped practice blade. Any job can swing it.',
    icon: { shape: 'sword', color: '#c3c8d2', accent: '#8a6a44' },
    atk: 3,
    price: 80,
  },
  rustyBlade: {
    id: 'rustyBlade',
    name: 'Rusty Blade',
    kind: 'weapon',
    desc: 'Heavy and pitted, but it hits hard.',
    icon: { shape: 'sword', color: '#b8a48a', accent: '#6b4a2c' },
    atk: 7,
    job: 'warrior',
    price: 320,
  },
  spareWand: {
    id: 'spareWand',
    name: 'Spare Wand',
    kind: 'weapon',
    desc: 'A wand left behind by a travelling mage.',
    icon: { shape: 'wand', color: '#b79be8', accent: '#6a4fa8' },
    matk: 6,
    job: 'magician',
    price: 300,
  },
  shortBow: {
    id: 'shortBow',
    name: 'Short Bow',
    kind: 'weapon',
    desc: 'Light enough to fire from the run.',
    icon: { shape: 'bow', color: '#c08a52', accent: '#f0dcb0' },
    atk: 6,
    job: 'bowman',
    price: 300,
  },
  bentDagger: {
    id: 'bentDagger',
    name: 'Bent Dagger',
    kind: 'weapon',
    desc: 'Its edge is crooked; its aim is not.',
    icon: { shape: 'dagger', color: '#c8d0da', accent: '#4a5570' },
    atk: 6,
    job: 'thief',
    price: 300,
  },
  leatherKnuckle: {
    id: 'leatherKnuckle',
    name: 'Leather Knuckle',
    kind: 'weapon',
    desc: 'Wrapped fists, worn smooth from practice.',
    icon: { shape: 'knuckle', color: '#a87444', accent: '#5c3a20' },
    atk: 6,
    job: 'pirate',
    price: 300,
  },
  snailShell: {
    id: 'snailShell',
    name: 'Snail Shell',
    kind: 'etc',
    desc: 'A smooth spiral shell. Somebody probably collects these.',
    icon: { shape: 'shell', color: '#e2c08a', accent: '#b98a4b' },
    price: 8,
  },
  mushroomCap: {
    id: 'mushroomCap',
    name: 'Mushroom Cap',
    kind: 'etc',
    desc: 'Still faintly warm. Best not to ask.',
    icon: { shape: 'cap', color: '#e8792f', accent: '#fff2d0' },
    price: 12,
  },
  roughLeaf: {
    id: 'roughLeaf',
    name: 'Rough Leaf',
    kind: 'etc',
    desc: 'A broad forest leaf with a ragged edge.',
    icon: { shape: 'leaf', color: '#6dae4a', accent: '#3f6f2c' },
    price: 6,
  },
};

export const ITEM_IDS = Object.keys(ITEMS);

export function isItem(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(ITEMS, id);
}

/** Weapons a given job may equip. */
export function itemsForJob(job: JobId): ItemDef[] {
  return ITEM_IDS.map((id) => ITEMS[id]).filter((def) => def.kind === 'weapon' && (!def.job || def.job === job));
}
