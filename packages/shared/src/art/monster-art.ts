/**
 * The art every monster of the opening uses (docs/game/opening.md A4 to A7, A9 and A10, O2
 * and O3). `sprite` is the text of a mob's `sprite` field: `sheet:<name>` for a sheet in
 * `packages/client-web/public/assets/lpc-monsters/monsters.json` (built by `pnpm
 * monsters:build` from the credited packs), or paper-doll layers for a monster made of LPC
 * parts. A bigger drawing or a recolour is a sheet of its own, so a mob needs no scale or
 * tint field. A sheet with no death frames fades out and sinks when its monster dies.
 */

export interface MonsterArt {
  /** The design's name for the monster. */
  name: string;
  /** The design section it comes from: A4 to A7, A9 or A10. */
  section: 'A4' | 'A5' | 'A6' | 'A7' | 'A9' | 'A10';
  /** A mob's `sprite` text. */
  sprite: string;
  /** What differs from the design's art note, when anything does. */
  note?: string;
}

/** Paper-doll monsters: LPC parts that exist in the committed paper-doll library. */
export const SMUGGLER_LOOK =
  'body=lpc.male.body@body.olive head=lpc.male.heads_human_male@body.olive torso=lpc.male.torso_clothes_longsleeve@cloth.maroon legs=lpc.male.legs_pants@cloth.charcoal feet=lpc.male.feet_boots_basic hat=lpc.male.hat_hood_cloth@cloth.red weapon_main=lpc.male.weapon_sword_longsword.longsword';
export const FENCER_LOOK =
  'body=lpc.male.body@body.lavender head=lpc.male.heads_human_male@body.lavender torso=lpc.male.torso_clothes_longsleeve@cloth.bluegray legs=lpc.male.legs_pants@cloth.slate weapon_main=lpc.male.weapon_sword_longsword.longsword';
export const ASH_KING_LOOK =
  'body=lpc.male.body_skeleton head=lpc.male.heads_skeleton cape_back=lpc.male.cape_solid@cloth.maroon torso=lpc.male.torso_armour_plate hat=lpc.male.hat_helmet_nasal@metal.gold weapon_main=lpc.male.weapon_sword_longsword.longsword';

const s = (key: string) => `sheet:${key}`;
type Row = [name: string, sprite: string, note?: string];
const rows = (section: MonsterArt['section'], list: Row[]): MonsterArt[] =>
  list.map(([name, sprite, note]) => ({
    name,
    section,
    sprite: sprite.includes('=') ? sprite : s(sprite),
    ...(note ? { note } : {}),
  }));

export const MONSTER_ART: MonsterArt[] = [
  ...rows('A4', [
    ['Driftshell Snail', 'snail'],
    ['Runaway Hen', 'hen'],
    ['Tide Slime', 'slime-blue'],
    ['Meadow Bunny', 'rabbit'],
    ['Petal Slime', 'slime-green'],
    ['Dew Beetle', 'beetle'],
    ['Big Bun', 'rabbit-big'],
    ['Reed Mouse', 'mouse'],
    ['Reed Bee', 'bee'],
    ['Capling', 'capling'],
    ['Old Capling', 'capling-old'],
    ['Cave Rat', 'rat'],
    [
      'Cave Bat',
      'bat',
      'the lpc-monsters bat sheet (the combined bat sheet is not laid out in rows)',
    ],
    ['Old Gnawtooth', 'giant-rat-old'],
    ['Ash Slime', 'slime-grey'],
    ['Ashcap Walker', 'mushroom-walker-grey'],
  ]),
  ...rows('A5', [
    ['Russet Fox', 'fox'],
    ['Lake Raven', 'raven'],
    ['Highland Goat', 'goat'],
    ['Old Shagmane', 'goat-old'],
    ['Downs Ram', 'ram'],
    ['Silver Fox', 'fox-bright'],
    ['Heather Stag', 'deer'],
    ['Old Greyhorn', 'ram-old'],
    ['Pine Boar', 'boar'],
    ['Lake Beaver', 'beaver'],
    ['Whisperpine Wolf', 'wolf-grey'],
    ['Timber Wolf', 'wolf-brown'],
    ['Packmother Frost', 'wolf-packmother'],
    ['Ridge Goblin', 'goblin'],
    ['Goblin Slinger', 'goblin-slinger'],
    ['Ridge Bear', 'bear-black'],
    ['Scrapjaw the Foreman', 'goblin-foreman'],
    ['Seedspitter Ent', 'ent-plant'],
    ['Faun Piper', 'faun'],
    ['Mossback Ent', 'ent-tree'],
    ['Elder Rootwarden', 'ent-tree-elder'],
    ['Hornfell Minotaur', 'minotaur'],
    ['Pass Grizzly', 'bear-grizzly'],
    ['Ironbrow Minotaur', 'minotaur-muscular'],
    ['Bullhorn the Elder', 'minotaur-muscular-elder'],
    ['Greyfen Wolfman', 'wolfman-gray'],
    ['Moor Outrider', 'centaur'],
    ['Bog Watcher', 'observer-young'],
    ['Fenhowl', 'wolfman-white-fenhowl'],
    ['Black Wolfman', 'wolfman-black'],
    ['Rimehorn Minotaur', 'minotaur-frost'],
    ['Elder Watcher', 'observer-elder'],
    ['The Cairnbreaker', 'minotaur-frost-cairnbreaker'],
  ]),
  ...rows('A6', [
    ['Strand Adder', 'snake'],
    ['Harbour Gull', 'gull'],
    ['Strand Ray', 'ray'],
    ['Old Flatback', 'ray-flatback'],
    ['Palm Monkey', 'monkey'],
    ['Sand Burrower', 'worm'],
    ['Sea Eagle', 'eagle'],
    ['Old Coconut', 'monkey-old'],
    ['Sunhood Cobra', 'cobra-red'],
    ['Ochre Centipede', 'centipede'],
    ['Savanna Bull', 'bull'],
    ['Maned Lion', 'lion', 'the lioness of the pack is sheet:lioness'],
    ['Queen of the Kopjes', 'lioness-queen'],
    ['Boarman Raider', 'boarman'],
    ['Boarman Hurler', 'boarman'],
    ['Wild Tusker', 'wild-boar'],
    [
      'Ironback',
      'wild-boar-ironback',
      'the boar with a metal-grey recolour (the armour layers are separate parts)',
    ],
    ['Man-eater Bloom', 'flower'],
    ['Naga Seer', 'naga-high'],
    ['Armed Naga', 'naga-armed'],
    ['The Coiled Matron', 'naga-matron'],
    ['Reed Tiger', 'tiger'],
    ['Delta Crocodile', 'crocodile'],
    ['Delta Tusker', 'elephant'],
    ['Grey Tusker', 'elephant-grey'],
    ['Ruin Brute', 'viking'],
    ['Ember Imp', 'imp-red'],
    ['Imp Hexer', 'imp-blue'],
    ['The Aqueduct Warlord', 'viking-warlord'],
    ['Glass Imp', 'imp-green'],
    ['Lava Minotaur', 'minotaur-lava'],
    ['Boulder Ogre', 'ogre'],
    ['Cinderhorn', 'minotaur-lava-cinderhorn'],
  ]),
  ...rows('A7', [
    ['Ash Skeleton (blade)', 'skeleton-blade'],
    ['Ash Skeleton (bow)', 'skeleton-bow'],
    ['Ash Skeleton (mage)', 'skeleton-mage'],
    ['Bog Ectoplasm', 'ectoplasm'],
    ['Ashbound Zombie', 'zombie-old'],
    ['Mire Hulk', 'hulk'],
    ['Cinder Hulk', 'hulk-cinder'],
    ['The Gravewarden', 'skeleton-gravewarden'],
    ['Horned Skeleton', 'skeleton-horned'],
    ['Ash Shade', 'ghost'],
    ['Barrow Caller', 'necromancer'],
    ['Fallen Fencer', 'fallen-warrior'],
    ['Lurking Grue', 'grue'],
    ['Ashen Courier', 'ghost-courier'],
    ['Ash Revenant', 'skeleton-revenant'],
    [
      'Phantom Fencer',
      FENCER_LOOK,
      'the Fencing Yard trial: paper-doll fencers (the longsword stands in for a rapier until the rapier is imported)',
    ],
  ]),
  ...rows('A9', [
    ['Hollowbough', 'treant-hollowbough'],
    ['Hollowbough (withered)', 'treant-withered'],
    ['Old Ironhide', 'grizzly-ironhide'],
    ['Mother Scute', 'crocodile-scute'],
    ['The Wartotaur', 'wartotaur-boss'],
    ['The Twinhead Wyrm', 'dragon-twinhead'],
  ]),
  ...rows('A10', [
    ['Mine Rat', 'rat'],
    ['Blood Bat', 'bat-red'],
    ['Lampwick Thief', 'bandit'],
    ['Lakestone Golem', 'golem'],
    ['Grotto Jelly', 'jellyfish'],
    ['Grotto Frogman', 'frogman'],
    [
      'Grotto Smuggler',
      SMUGGLER_LOOK,
      'paper doll: a hood for the bandana and a longsword for the cutlass',
    ],
    ['Pearl Mimic', 'mimic'],
    ['Icicle Bat', 'bat-blue'],
    ['Rime Sprite', 'ice-elemental'],
    ['Rimefur Bear', 'bear-polar'],
    ['Rimebound Miner', 'zombie-miner'],
    ['Temple Bat', 'bat'],
    ['Temple Cobra', 'cobra-blue'],
    ['Sandstone Sentry', 'statue'],
    ['Temple Mummy', 'mummy'],
    ['Barrow Ghoul', 'zombie'],
    ['Barrow Skeleton (blade)', 'skeleton-blade'],
    ['Barrow Skeleton (bow)', 'skeleton-bow'],
    ['Barrow Skeleton (mage)', 'skeleton-mage'],
    ['Filth Wisp', 'ectoplasm'],
    ['Fallen Warrior', 'fallen-warrior'],
    ['Barrow Lich', 'lich'],
    ['Maddoc the Lampwick', 'bandit-maddoc'],
    ['the Seam Guardian', 'golem-seam'],
    [
      'Quartermaster Hesk',
      SMUGGLER_LOOK,
      'the smuggler look; the paper doll has no size, so he is not drawn bigger',
    ],
    ['Pearlmaw', 'mimic-pearlmaw'],
    ['Old Whitecoat', 'bear-polar-whitecoat'],
    ['the Shard Warden', 'ice-elemental-warden'],
    ['the Sunstone Guardian', 'statue-sunstone'],
    ['the Veiled Queen', 'mummy-queen-veiled'],
    ['the Grey Herald', 'death-knight-herald'],
    [
      'Old Grin',
      'grue-old-grin',
      'the sheet swaps to grue-grin when it attacks and to grue-bloody below 30%',
    ],
    ['The Webmother', 'spider-webmother'],
    ['Spiderling', 'spiderling'],
    ['King Brackwater', 'frogman-king'],
    ['The Rime Colossus', 'golem-colossus'],
    ['The Rime Colossus (half)', 'golem-colossus-half'],
    ['The Sand Djinn', 'djinn-sand'],
    ['The Ash-Crowned King', ASH_KING_LOOK, 'question 5: the paper-doll skeleton king, about 1.6x'],
  ]),
];

/** The art of a design monster by its name. */
export function monsterArt(name: string): MonsterArt {
  const found = MONSTER_ART.find((m) => m.name === name);
  if (!found) throw new Error(`no art for monster ${name}`);
  return found;
}

/** Every sheet name the art uses (`sheet:<name>`). */
export function monsterSheets(): string[] {
  return [
    ...new Set(
      MONSTER_ART.filter((m) => m.sprite.startsWith('sheet:')).map((m) => m.sprite.slice(6)),
    ),
  ];
}
