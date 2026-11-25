/**
 * Sprite definitions as data (design 4): frame size, the animation list and the layer draw
 * order. The paperdoll module stores them as content and the editor edits them; render-core
 * turns them into the preset it bakes with. DEFAULT_SPRITE_DEF is the engine's default, the
 * LPC Universal layout.
 */

export const DIRECTION_NAMES = ['up', 'left', 'down', 'right'] as const;

/**
 * Character layers, as listed in design 4, then the monster layers (B2.20). Back and front
 * parts are separate layers. Looks travel as indexes into this list, so new layers only
 * ever go at the end.
 */
export const PAPERDOLL_LAYERS = [
  'cape_back',
  'hair_back',
  'body',
  'head',
  'face_overlay',
  'facial_hair',
  'legs',
  'feet',
  'torso',
  'belt',
  'hands',
  'accessory',
  'hair_front',
  'hat',
  'cape_front',
  'shield',
  'weapon_off',
  'weapon_main',
  'tail',
  'wings',
  'horns',
  'fins',
  'ears',
  'ears_skin',
  // B2.16b: the rest of the LPC generator, one layer per kind of item. Each is drawn at the
  // depth (zPos) the generator gives its art, so a trim sits just over the item it trims.
  // Glasses and eye patches (the generator's `facial_eyes`); the eyes themselves are
  // `expression`, and a cyclops eye is `face_overlay`.
  'glasses',
  'eyebrows',
  'nose',
  'expression',
  'expression_crying',
  'wrinkles',
  'human_ears',
  'human_ears_inner',
  'earrings',
  'earring_left',
  'earring_right',
  'charm',
  'ring',
  'arms',
  'bracers',
  'wrists',
  'bauldron',
  'shoulders',
  'sleeves',
  'shoes_toe',
  'overalls',
  'apron',
  'dress_sleeves',
  'dress_sleeves_trim',
  'dress_trim',
  'jacket_collar',
  'jacket_pockets',
  'jacket_trim',
  'bandages',
  'buckles',
  'sash_tie',
  'cargo',
  'backpack',
  'backpack_straps',
  'quiver',
  'ammo',
  'cape_trim',
  'hairextl',
  'hairextr',
  'updo',
  'hairtie',
  'hairtie_rune',
  'bandana_overlay',
  'headcover_rune',
  'hat_accessory',
  'helmet_accessory',
  'hat_trim',
  'hat_overlay',
  'hat_buckle',
  'visor',
  'facial_mask',
  'facial_left',
  'facial_left_trim',
  'facial_right',
  'facial_right_trim',
  'shield_trim',
  'shield_pattern',
  'shield_paint',
  'weapon_magic_crystal',
  'wings_dots',
  'wings_edge',
  'prosthesis_hand',
  'prosthesis_leg',
  'wheelchair',
  'shadow',
  'wound_arm',
  'wound_brain',
  'wound_eye_left',
  'wound_eye_right',
  'wound_mouth',
  'wound_ribs',
] as const;

/** How many layers there were before B2.16b: draw orders saved then lack the later ones. */
export const LAYERS_BEFORE_B2_16B = 24;

/**
 * Layers only NPC and effect looks wear (B2.16b): things the generator draws that a player
 * does not pick at creation. Imported all the same, and marked on the part.
 */
export const NPC_ONLY_LAYERS = ['wheelchair', 'prosthesis_hand', 'prosthesis_leg'] as const;
export const EFFECT_LAYERS = [
  'shadow',
  'wound_arm',
  'wound_brain',
  'wound_eye_left',
  'wound_eye_right',
  'wound_mouth',
  'wound_ribs',
] as const;

/**
 * Layers only monster and other non-human looks wear (B2.20): tails, wings, horns, fins,
 * and furry ears with their skin-coloured insides. LPC parts on them have a front and a
 * back image at their own depth, so they show in front of the body or behind it by facing.
 */
export const MONSTER_LAYERS = [
  'tail',
  'wings',
  'horns',
  'fins',
  'ears',
  'ears_skin',
  'wings_dots',
  'wings_edge',
] as const;

const MONSTER_PART =
  /^(heads_(?!human_)|body_|tail_|wings_|head_(horns|fins)_|head_ears_(avyon|cat|lykon|wolf|zabos)(_skin)?$)/;

/**
 * Whether an LPC part id (`lpc.<body type>.<definition>[.<variant>]`, `{body}` allowed)
 * names a monster part: a non-human head, the skeleton or zombie body, or a tail, wings,
 * horns, fins or furry ears. The server knows them by id alone, without the art. Furry ears
 * are named one by one, as the human and elf ears (`head_ears_elven`) share their prefix.
 * Ids that are not LPC part ids are not monster parts.
 */
export function isMonsterPart(partId: string): boolean {
  const [source, , def = ''] = partId.split('.');
  return source === 'lpc' && MONSTER_PART.test(def);
}

export interface AnimationData {
  name: string;
  /** Sheet row of the first direction (rows follow up, left, down, right). */
  row: number;
  frames: number;
  frame_ms: number;
  loop: boolean;
  /** 4 for one row per direction, 1 for a single row used for every direction. */
  directions: 1 | 4;
  /** First frame to show, for animations that reuse another's row (stand). */
  first_frame: number | null;
  /** Sheet columns in play order, when frames repeat (LPC idle holds column 0 twice). */
  cycle: number[] | null;
  /** Played instead by parts that have no art for this animation. */
  fallback: string | null;
  /** An attack: the weapon shows while it plays and for a moment after. */
  armed: boolean;
}

/**
 * A draw order, back to front, for an animation and a direction; `*` matches any. The most
 * specific rule wins: animation and direction, then animation, then direction, then both `*`.
 */
export interface LayerOrderRule {
  animation: string;
  direction: '*' | (typeof DIRECTION_NAMES)[number];
  layers: string[];
}

export interface SpriteDefData {
  key: string;
  name: string;
  frame_width: number;
  frame_height: number;
  columns: number;
  rows: number;
  /** Frame size for oversize weapons, anchored at the hand point. */
  oversize_frame: number;
  animations: AnimationData[];
  layer_order: LayerOrderRule[];
  /**
   * Player creation may offer monster parts (isMonsterPart). Read from the `default`
   * definition, the one players are drawn with; off unless a game turns it on.
   */
  creation_monster_parts?: boolean;
}

const anim = (
  name: string,
  row: number,
  frames: number,
  frame_ms: number,
  loop: boolean,
  more: Partial<AnimationData> = {},
): AnimationData => ({
  name,
  row,
  frames,
  frame_ms,
  loop,
  directions: 4,
  first_frame: null,
  cycle: null,
  fallback: null,
  armed: false,
  ...more,
});

/**
 * The default sprite definition: 64x64 frames in the LPC Universal sheet layout; walk 9
 * frames, slash 6, thrust 8, spellcast 7, shoot 13, hurt 6. Idle, run and combat idle sit in
 * the rows the LPC generator's expanded layout gives them (B2.14); parts without that art
 * stand still or walk instead. Facing up, capes and back hair are in front of the body and
 * the shield and weapons behind it. Every rule lists the monster layers: LPC tails, wings
 * and ears sit in front or behind by their own depth. Player creation offers no monster parts.
 */
export const DEFAULT_SPRITE_DEF: SpriteDefData = {
  key: 'default',
  name: 'LPC Universal',
  frame_width: 64,
  frame_height: 64,
  columns: 13,
  rows: 46,
  oversize_frame: 192,
  animations: [
    anim('spellcast', 0, 7, 100, false, { armed: true }),
    anim('thrust', 4, 8, 80, false, { armed: true }),
    anim('walk', 8, 8, 90, true, { first_frame: 1 }),
    anim('slash', 12, 6, 80, false, { armed: true }),
    anim('shoot', 16, 13, 70, false, { armed: true }),
    anim('hurt', 20, 6, 100, false, { directions: 1 }),
    anim('stand', 8, 1, 1000, true),
    anim('idle', 22, 3, 400, true, { cycle: [0, 0, 1], fallback: 'stand' }),
    anim('run', 38, 8, 70, true, { fallback: 'walk' }),
    anim('combat_idle', 42, 3, 300, true, { cycle: [0, 0, 1], fallback: 'idle' }),
  ],
  layer_order: [
    {
      animation: '*',
      direction: 'up',
      layers: [
        'weapon_main',
        'shield',
        'weapon_off',
        'body',
        'head',
        'legs',
        'feet',
        'torso',
        'belt',
        'hands',
        'accessory',
        'hair_front',
        'hair_back',
        'hat',
        'cape_front',
        'cape_back',
        ...MONSTER_LAYERS,
        ...PAPERDOLL_LAYERS.slice(LAYERS_BEFORE_B2_16B).filter(
          (l) => !(MONSTER_LAYERS as readonly string[]).includes(l),
        ),
      ],
    },
    { animation: '*', direction: '*', layers: [...PAPERDOLL_LAYERS] },
  ],
  creation_monster_parts: false,
};

/** The rule that orders an animation in a direction (see LayerOrderRule). */
export function layerOrderFor(
  rules: readonly LayerOrderRule[],
  animation: string,
  direction: string,
): readonly string[] {
  const rank = (r: LayerOrderRule) =>
    (r.animation === animation ? 2 : r.animation === '*' ? 0 : -9) +
    (r.direction === direction ? 1 : r.direction === '*' ? 0 : -9);
  let best: LayerOrderRule | undefined;
  for (const r of rules) {
    if (rank(r) >= 0 && (!best || rank(r) > rank(best))) best = r;
  }
  return best?.layers ?? PAPERDOLL_LAYERS;
}
