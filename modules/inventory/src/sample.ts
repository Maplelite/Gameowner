import type { SlotDef, TabDef } from './content.js';

/**
 * The sample bag (design 12 and appendix A.4): four tabs of 24 slots to start, 4 more per
 * expansion item, up to 96 (owner, storage-sharing: tabs grow with expansion items).
 */
export const SAMPLE_TABS: Partial<TabDef>[] = [
  { key: 'equipment', sort_order: 0, kinds: ['equipment'] },
  { key: 'consumable', sort_order: 1, kinds: ['consumable', 'ammo'] },
  { key: 'misc', sort_order: 2, kinds: ['material', 'quest', 'misc'] },
  { key: 'setup', sort_order: 3, kinds: ['setup', 'costume'] },
];

const slot = (
  key: string,
  order: number,
  accepts: string[],
  more: Partial<SlotDef> = {},
): Partial<SlotDef> => ({ key, sort_order: order, accepts, ...more });

/**
 * The sample equipment slots (design 12): weapon, shield, hat, top, bottom, gloves, boots,
 * cape, belt, necklace, two rings and an earring, plus costume layers. A two-handed weapon
 * blocks the shield and an overall the bottom.
 */
export const SAMPLE_SLOTS: Partial<SlotDef>[] = [
  slot('weapon', 0, ['weapon', 'two_handed'], {
    blocks: [{ equip_types: ['two_handed'], slots: ['shield'] }],
  }),
  slot('shield', 1, ['shield']),
  slot('hat', 2, ['hat']),
  slot('top', 3, ['top', 'overall'], {
    blocks: [{ equip_types: ['overall'], slots: ['bottom'] }],
  }),
  slot('bottom', 4, ['bottom']),
  slot('gloves', 5, ['gloves']),
  slot('boots', 6, ['boots']),
  slot('cape', 7, ['cape']),
  slot('belt', 8, ['belt']),
  slot('necklace', 9, ['necklace']),
  slot('ring_1', 10, ['ring']),
  slot('ring_2', 11, ['ring']),
  slot('earring', 12, ['earring']),
  slot('costume_hat', 20, ['hat'], { kind: 'costume' }),
  slot('costume_top', 21, ['top', 'overall'], { kind: 'costume' }),
  slot('costume_bottom', 22, ['bottom'], { kind: 'costume' }),
  slot('costume_boots', 23, ['boots'], { kind: 'costume' }),
  slot('costume_cape', 24, ['cape'], { kind: 'costume' }),
  slot('costume_weapon', 25, ['weapon', 'two_handed'], { kind: 'costume' }),
];

/** English names of the sample tabs and slots, as the content's string keys. */
export const SAMPLE_STRINGS: Record<string, string> = {
  'inventory.tab.equipment': 'Equip',
  'inventory.tab.consumable': 'Use',
  'inventory.tab.misc': 'Etc',
  'inventory.tab.setup': 'Setup',
  'inventory.slot.weapon': 'Weapon',
  'inventory.slot.shield': 'Shield',
  'inventory.slot.hat': 'Hat',
  'inventory.slot.top': 'Top',
  'inventory.slot.bottom': 'Bottom',
  'inventory.slot.gloves': 'Gloves',
  'inventory.slot.boots': 'Boots',
  'inventory.slot.cape': 'Cape',
  'inventory.slot.belt': 'Belt',
  'inventory.slot.necklace': 'Necklace',
  'inventory.slot.ring_1': 'Ring',
  'inventory.slot.ring_2': 'Ring',
  'inventory.slot.earring': 'Earring',
  'inventory.slot.costume_hat': 'Hat look',
  'inventory.slot.costume_top': 'Top look',
  'inventory.slot.costume_bottom': 'Bottom look',
  'inventory.slot.costume_boots': 'Boots look',
  'inventory.slot.costume_cape': 'Cape look',
  'inventory.slot.costume_weapon': 'Weapon look',
};
