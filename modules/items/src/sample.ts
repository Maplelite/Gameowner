/**
 * What a new game starts with (design A.4, 2.16): the five sample grades with colours in
 * The World of Magic's way (owner, gear-random-stats), and the default ammo types, bullets
 * off. All are content the game edits.
 */
export const SAMPLE_GRADES = [
  { key: 'normal', color: '#ffffff', rank: 0, drop_weight: 70 },
  { key: 'magic', color: '#4f9dff', rank: 1, drop_weight: 20, bonus_lines_max: 1 },
  {
    key: 'rare',
    color: '#ffd23f',
    rank: 2,
    drop_weight: 8,
    bonus_lines_min: 1,
    bonus_lines_max: 2,
    bonus_percent_min: 100,
    bonus_percent_max: 120,
  },
  {
    key: 'epic',
    color: '#b25cff',
    rank: 3,
    drop_weight: 1.8,
    bonus_lines_min: 2,
    bonus_lines_max: 3,
    bonus_percent_min: 110,
    bonus_percent_max: 140,
  },
  {
    key: 'legendary',
    color: '#ff8c1a',
    rank: 4,
    drop_weight: 0.2,
    bonus_lines_min: 3,
    bonus_lines_max: 3,
    bonus_percent_min: 130,
    bonus_percent_max: 160,
  },
] as const;

export const SAMPLE_AMMO = [
  { key: 'arrow', enabled: true },
  { key: 'bolt', enabled: true },
  { key: 'throwing_star', enabled: true },
  // Guns and bullets can be added and are off by default (design 2.16).
  { key: 'bullet', enabled: false, rechargeable: true, recharge_gold: 1 },
] as const;

/** The default-locale text of the sample rows' names. */
export const SAMPLE_STRINGS: Record<string, string> = {
  'items.grade.normal': 'Normal',
  'items.grade.magic': 'Magic',
  'items.grade.rare': 'Rare',
  'items.grade.epic': 'Epic',
  'items.grade.legendary': 'Legendary',
  'items.ammo.arrow': 'Arrow',
  'items.ammo.bolt': 'Bolt',
  'items.ammo.throwing_star': 'Throwing star',
  'items.ammo.bullet': 'Bullet',
  'items.item.1.name': 'Short Sword',
  'items.item.1.description': 'A plain sword, good enough to start with.',
  'items.item.2.name': 'Battle Axe',
  'items.item.2.description': 'Heavy, and it shows.',
  'items.item.3.name': 'Hunter Bow',
  'items.item.3.description': 'For shooting what runs away.',
  'items.item.4.name': 'Bandit Bandana',
  'items.item.4.description': 'Keeps the sun out of your eyes.',
  'items.item.5.name': "Wanderer's Tunic",
  'items.item.5.description': 'A tunic that has seen some roads.',
  'items.item.6.name': 'Buckler',
  'items.item.6.description': 'A small round shield.',
  'items.item.7.name': 'Healing Potion',
  'items.item.7.description': 'Drink it to feel better.',
};

/**
 * The first items a new game has, all drawn from the character rig: a sword, an axe, a bow,
 * a cap, a tunic, a shield and a potion. Their looks are the game's own art, so the bag, the
 * ground and the character all show the item itself. A game adds its own; these are here so a
 * new game has something to wear, fight with and use.
 */
export const SAMPLE_ITEMS = [
  {
    id: 1,
    name: 'items.item.1.name',
    description: 'items.item.1.description',
    kind: 'equipment',
    equip_type: 'weapon',
    level: 0,
    value: 25,
    look: [{ layer: 'weapon_main', part: 'heroes.weapon_main.BastardSword' }],
  },
  {
    id: 2,
    name: 'items.item.2.name',
    description: 'items.item.2.description',
    kind: 'equipment',
    equip_type: 'weapon',
    level: 2,
    value: 60,
    look: [{ layer: 'weapon_main', part: 'heroes.weapon_main.BattleAxe' }],
  },
  {
    id: 3,
    name: 'items.item.3.name',
    description: 'items.item.3.description',
    kind: 'equipment',
    equip_type: 'weapon',
    level: 2,
    value: 55,
    look: [{ layer: 'weapon_main', part: 'heroes.weapon_main.BattleBow' }],
  },
  {
    id: 4,
    name: 'items.item.4.name',
    description: 'items.item.4.description',
    kind: 'equipment',
    equip_type: 'hat',
    level: 0,
    value: 15,
    look: [{ layer: 'hat', part: 'heroes.hat.BanditBandana' }],
  },
  {
    id: 5,
    name: 'items.item.5.name',
    description: 'items.item.5.description',
    kind: 'equipment',
    equip_type: 'top',
    level: 0,
    value: 20,
    look: [
      { layer: 'torso', part: 'heroes.torso.ArcherTunic' },
      { layer: 'hands', part: 'heroes.hands.ArcherTunic' },
    ],
  },
  {
    id: 6,
    name: 'items.item.6.name',
    description: 'items.item.6.description',
    kind: 'equipment',
    equip_type: 'shield',
    level: 0,
    value: 30,
    look: [{ layer: 'shield', part: 'heroes.shield.IronBuckler' }],
  },
  {
    id: 7,
    name: 'items.item.7.name',
    description: 'items.item.7.description',
    kind: 'consumable',
    use: 'potion_hp',
    max_stack: 50,
    level: 0,
    value: 8,
    look: [],
  },
] as const;

/**
 * What the sample items do when used: the healing potion heals 50 HP and shares its cooldown
 * with every other HP potion. A game adds its own uses; this one is here so a new game's
 * potion works.
 */
export const SAMPLE_USES = [
  {
    key: 'potion_hp',
    cooldown_group: 'hp',
    cooldown_ms: 500,
    effects: [{ type: 'combat.heal', amount: 50 }],
  },
] as const;
