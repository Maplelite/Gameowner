import { join } from 'node:path';
import { readPng, type DeathSpec, type Dir, type DirFrames, type Rect } from './build.js';
import type { Recolour, SheetSpec, VariantSpec } from './build.js';

/**
 * Where every monster sheet comes from (O2, O3): the layout of each credited pack, and the
 * recolours and bigger drawings made from them. `pnpm monsters:build` writes the sheets and
 * `monsters.json` from this list.
 */

export const ASSETS = join(import.meta.dirname, '../../assets');
const MP = 'monster-packs/';
const LP = 'lpc-packs/';

type Order = 'lpc' | 'nesw' | 'swen';
/** Which row of a four-row sheet faces where. */
const ORDER: Record<Order, Record<Dir, number>> = {
  lpc: { up: 0, left: 1, down: 2, right: 3 },
  nesw: { up: 0, right: 1, down: 2, left: 3 },
  swen: { down: 0, left: 1, right: 2, up: 3 },
};
/** The 2022 animals: back, left, right, front. */
const ANIMAL: Record<Dir, number> = { up: 0, left: 1, right: 2, down: 3 };
/**
 * The 2022 mice: row 0 rest poses, row 1 the walk to the right (three frames, a magenta filler
 * cell in column 3), row 2 the back, row 3 the front. Left is the right row mirrored.
 */
const MOUSE: Record<Dir, number> = { up: 2, left: 1, right: 1, down: 3 };
/** The 2022 animals drawn front first (the mushroom walker): front, left, right, back. */
const ANIMAL_FRONT: Record<Dir, number> = { down: 0, left: 1, right: 2, up: 3 };
/** The 2022 bears: back, faces right, faces left, front. */
const BEAR: Record<Dir, number> = { up: 0, right: 1, left: 2, down: 3 };
/** The LPC birds: flying left, up, down, right (rows 4 to 7 are the same perched). */
const BIRD: Record<Dir, number> = { left: 0, up: 1, down: 2, right: 3 };
/** The LPC cats and dogs: right, back, towards the viewer, left (row 4 sits down). */
const CAT: Record<Dir, number> = { right: 0, up: 1, down: 2, left: 3 };

/** A run of `n` frames of one row of a grid of `w` x `h` cells. */
function run(w: number, h: number, row: number, from: number, n: number, x0 = 0, y0 = 0): Rect[] {
  return Array.from({ length: n }, (_, i) => [x0 + (from + i) * w, y0 + row * h, w, h] as Rect);
}

function frames(spec: Omit<DirFrames, 'idle'> & { idle?: Rect[] }): DirFrames {
  return { ...spec, idle: spec.idle ?? [spec.walk[0]!] };
}

interface GridOpts {
  /** Frame columns used for the walk (default all `cols`). */
  walk?: number[];
  attackRows?: Record<Dir, number>;
  attack?: number[];
  hurtRow?: number;
  hurt?: number[];
  order?: Order | Record<Dir, number>;
  x0?: number;
  y0?: number;
  /**
   * The side that has the art: `'right'` draws left as the right row flipped (left's row is
   * not read), `'left'` the other way round.
   */
  mirror?: 'left' | 'right';
}

/** A sheet of rows by direction, `w` x `h` cells, the walk across the row. */
function grid(
  key: string,
  file: string,
  pack: string,
  w: number,
  h: number,
  cols: number,
  o: GridOpts = {},
  more: Partial<SheetSpec> = {},
): SheetSpec {
  const order = typeof o.order === 'object' ? o.order : ORDER[o.order ?? 'lpc'];
  const walkCols = o.walk ?? Array.from({ length: cols }, (_, i) => i);
  const dirs = {} as SheetSpec['dirs'];
  for (const d of ['up', 'left', 'down', 'right'] as Dir[]) {
    if (o.mirror && d === (o.mirror === 'left' ? 'right' : 'left')) {
      dirs[d] = { from: o.mirror, flip: true };
      continue;
    }
    const r = order[d];
    const walk = walkCols.map((c) => run(w, h, r, c, 1, o.x0, o.y0)[0]!);
    dirs[d] = frames({
      walk,
      ...(o.attack && o.attackRows
        ? { attack: o.attack.map((c) => run(w, h, o.attackRows![d], c, 1, o.x0, o.y0)[0]!) }
        : {}),
    });
  }
  return { key, file, pack, dirs, ...more };
}

/** The common 3 by 4 sheets: three frames a row, four rows. */
function std(
  key: string,
  file: string,
  pack: string,
  order: Order = 'lpc',
  more: Partial<SheetSpec> = {},
  across = 3,
  cellW?: number,
): SheetSpec {
  const png = readPng(join(ASSETS, file));
  const w = cellW ?? Math.floor(png.width / across);
  const h = Math.floor(png.height / 4);
  const dirs = {} as SheetSpec['dirs'];
  for (const d of ['up', 'left', 'down', 'right'] as Dir[]) {
    const r = ORDER[order][d];
    const a = 0;
    dirs[d] = {
      idle: run(w, h, r, a + 1, 1),
      walk: [
        run(w, h, r, a, 1)[0]!,
        run(w, h, r, a + 1, 1)[0]!,
        run(w, h, r, a + 2, 1)[0]!,
        run(w, h, r, a + 1, 1)[0]!,
      ],
    };
  }
  return { key, file, pack, dirs, ...more };
}

/** A creature seen from the side only: every facing shows it (left is mirrored for right). */
function side(
  key: string,
  file: string,
  pack: string,
  idle: Rect[],
  walk: Rect[],
  attack: Rect[] | undefined,
  more: Partial<SheetSpec> = {},
  facesRight = false,
): SheetSpec {
  const base = frames({ idle, walk, ...(attack ? { attack } : {}) });
  const main: Dir = facesRight ? 'right' : 'left';
  const other: Dir = facesRight ? 'left' : 'right';
  return {
    key,
    file,
    pack,
    dirs: {
      up: facesRight ? { from: 'right', flip: true } : base,
      down: base,
      [main]: base,
      [other]: { from: main, flip: true },
    } as SheetSpec['dirs'],
    ...more,
  };
}

/** One look for every facing (slimes, a mushroom, a ghost). */
function once(
  key: string,
  file: string,
  pack: string,
  idle: Rect[],
  walk: Rect[],
  attack?: Rect[],
  more: Partial<SheetSpec> = {},
): SheetSpec {
  const base = frames({ idle, walk, ...(attack ? { attack } : {}) });
  return { key, file, pack, dirs: { up: base, left: base, down: base, right: base }, ...more };
}

/** The standard LPC character layout (832 x 1344, 64 px): walk, slash, shoot and cast rows. */
function universal(
  key: string,
  file: string,
  pack: string,
  attack: 'slash' | 'shoot' | 'cast' | 'thrust' = 'slash',
  more: Partial<SheetSpec> = {},
  y0 = 0,
): SheetSpec {
  const attackRow = { cast: 0, thrust: 4, slash: 12, shoot: 16 }[attack];
  const attackN = { cast: 7, thrust: 8, slash: 6, shoot: 9 }[attack];
  const dirs = {} as SheetSpec['dirs'];
  ['up', 'left', 'down', 'right'].forEach((d, i) => {
    dirs[d as Dir] = {
      idle: run(64, 64, 8 + i, 0, 1, 0, y0),
      walk: run(64, 64, 8 + i, 1, 8, 0, y0),
      attack: run(64, 64, attackRow + i, 0, attackN, 0, y0),
      hurt: run(64, 64, 20, 0, 1, 0, y0),
    };
  });
  return {
    key,
    file,
    pack,
    dirs,
    death: { file, frames: run(64, 64, 20, 0, 6, 0, y0), frameMs: 120 },
    ...more,
  };
}

/** The LPC character parts sheets cut in separate files (Walk, Slash, Hurt). */
function parts(
  key: string,
  folder: string,
  pack: string,
  more: Partial<SheetSpec> = {},
): SheetSpec {
  const dirs = {} as SheetSpec['dirs'];
  ['up', 'left', 'down', 'right'].forEach((d, i) => {
    dirs[d as Dir] = {
      idle: run(64, 64, i, 0, 1),
      walk: run(64, 64, i, 1, 8),
      attack: run(64, 64, i, 0, 6),
      hurt: run(64, 64, 0, 0, 1),
    };
  });
  return {
    key,
    file: `${folder}/Walk.png`,
    attackFile: `${folder}/Slash.png`,
    pack,
    dirs,
    ...more,
  };
}

const SLIME = `${MP}animated-slime-calciumtrice/slime spritesheet calciumtrice_0.png`;
const slimeRows = (base: number): DeathSpec => ({
  file: SLIME,
  frames: run(32, 32, base + 4, 0, 10),
  frameMs: 70,
});
const slime = (key: string, base: number): SheetSpec =>
  once(
    key,
    SLIME,
    `${MP}animated-slime-calciumtrice`,
    run(32, 32, base, 0, 4),
    run(32, 32, base + 2, 0, 6),
    run(32, 32, base + 3, 0, 6),
    { death: slimeRows(base) },
  );

const WOLF = (n: number) => `${MP}lpc-wolf-animation/wolfsheet${n}.png`;
const wolf = (key: string, n: number): SheetSpec => {
  const rightWalk = run(64, 32, 3, 0, 5, 320);
  const rightBite = run(64, 32, 5, 0, 5, 320);
  const front = run(32, 64, 3, 0, 5);
  const back = run(32, 64, 3, 0, 5, 160);
  const mk = (walk: Rect[], attack?: Rect[], flip?: boolean): DirFrames => ({
    idle: [walk[0]!],
    walk,
    ...(attack ? { attack } : {}),
    ...(flip ? { flip } : {}),
  });
  return {
    key,
    file: WOLF(n),
    pack: `${MP}lpc-wolf-animation`,
    dirs: {
      up: mk(back),
      down: mk(front),
      right: mk(rightWalk, rightBite),
      left: mk(rightWalk, rightBite, true),
    },
    death: { file: WOLF(n), frames: run(64, 32, 0, 0, 4, 320), frameMs: 150 },
  };
};

const IMP = (c: string) => `${MP}lpc-imp-2/LPC Imp 2_0/LPC Imp 2/${c}`;
const imp = (key: string, c: string): SheetSpec =>
  grid(
    key,
    `${IMP(c)}/walk - vanilla.png`,
    `${MP}lpc-imp-2`,
    64,
    64,
    4,
    { attack: [0, 1, 2, 3], attackRows: { up: 0, left: 1, down: 2, right: 3 } },
    {
      attackFile: `${IMP(c)}/attack - vanilla.png`,
      death: { file: `${IMP(c)}/imp death.png`, frames: run(64, 64, 0, 0, 7) },
    },
  );

const ANIMALS = `${LP}lpc-animals-2022/lpc animals 2022 v1.1/individual creature spritesheets/`;
const BOAR = `${LP}lpc-wild-boar/Wild Boar/Boar/`;
const GOLEM = `${MP}lpc-golem/`;
const MONSTERS = `${LP}lpc-monsters/`;
const FROG = (n: string) => `${MP}lpc-frogman/${n}.png`;
const BANDIT = `${MP}gremio-del-cazador-lpc-derived-art-buildings-and-c/gremio-del-cazador-arte-derivado-cc-by-sa-3.0/assets/lpc/monsters/monster_bandido.png`;
const MINOTAUR_AXE = (c: string) =>
  `${MP}minotaur-with-axe/minotaur_spritesheets_1/minotaurus_spritesheet_${c}.png`;

/**
 * The LPC goblins: front, faces right, back, faces left (row 4 the death); eight walk frames,
 * then the thrust in columns 8 to 10.
 */
const GOBLIN_ROWS: Record<Dir, number> = { down: 0, right: 1, up: 2, left: 3 };
const GOBLIN: GridOpts = { order: GOBLIN_ROWS, attackRows: GOBLIN_ROWS, attack: [8, 9, 10] };

/** The 2-row strip of six frames a facing, five cells a row (the centipede). */
function strip(w: number, h: number, from: number): Rect[] {
  return Array.from(
    { length: 6 },
    (_, i) => run(w, h, Math.floor((from + i) / 5), (from + i) % 5, 1)[0]!,
  );
}

function axeMinotaur(key: string, colour: string): SheetSpec {
  return side(
    key,
    MINOTAUR_AXE(colour),
    `${MP}minotaur-with-axe`,
    run(96, 96, 0, 0, 2),
    run(96, 96, 1, 0, 4),
    run(96, 96, 2, 0, 5),
    {},
    true,
  );
}

/** Whole sheets, built from a credited pack. */
export function sheetSpecs(): SheetSpec[] {
  return [
    // Firstlight Isle (A4)
    grid('snail', `${MP}slime-snail-reemax/snail_1.png`, `${MP}slime-snail-reemax`, 32, 32, 3, {
      order: { up: 0, left: 1, right: 2, down: 3 },
    }),
    std('hen', `${MP}lpc-chicken-rework/chicken_6.png`, `${MP}lpc-chicken-rework`, 'nesw'),
    slime('slime-blue', 5),
    slime('slime-green', 0),
    grid(
      'rabbit',
      `${MP}reorganised-lpc-rabbit/rabbit_2.png`,
      `${MP}reorganised-lpc-rabbit`,
      64,
      64,
      4,
    ),
    {
      key: 'beetle',
      file: `${MP}3-4-view-beetle-redshrike/manaworldbeetle1.png`,
      pack: `${MP}3-4-view-beetle-redshrike`,
      keyOut: [255, 255, 255],
      dirs: (() => {
        const row = (r: number) => run(38, 33, r, 0, 4);
        const f = (r: number) => frames({ walk: row(r) });
        return { up: f(1), left: f(0), down: f(2), right: f(3) };
      })(),
    },
    grid('mouse', `${ANIMALS}mouse, gray.png`, `${LP}lpc-animals-2022`, 32, 32, 3, {
      order: MOUSE,
      mirror: 'right',
    }),
    grid('bee', `${MONSTERS}bee.png`, `${LP}lpc-monsters`, 32, 32, 6),
    once(
      'capling',
      `${MP}lpc-big-mushroom/monster_mushroom_0.png`,
      `${MP}lpc-big-mushroom`,
      run(64, 64, 0, 0, 1),
      run(64, 64, 0, 0, 2),
    ),
    std('rat', `${MP}rodents-rat-rework/rat_1.png`, `${MP}rodents-rat-rework`, 'nesw'),
    grid('giant-rat', `${ANIMALS}giant rat (Sevarihk).png`, `${LP}lpc-animals-2022`, 80, 64, 6, {
      order: ANIMAL_FRONT,
    }),
    grid(
      'mushroom-walker',
      `${ANIMALS}mushroom walker (Sevarihk).png`,
      `${LP}lpc-animals-2022`,
      32,
      32,
      4,
      { order: ANIMAL_FRONT },
    ),
    grid(
      'treant',
      `${MP}treant-monster-reemax/treant.png`,
      `${MP}treant-monster-reemax`,
      32,
      64,
      3,
      { order: 'swen' },
      {
        death: {
          file: `${MP}treant-monster-reemax/treant.png`,
          frames: run(32, 64, 0, 3, 3),
          frameMs: 300,
        },
      },
    ),
    // Aurenhold (A5)
    std('fox', `${MP}fox-wolf-pack-rework/fox_3.png`, `${MP}fox-wolf-pack-rework`, 'nesw'),
    std(
      'fox-bright',
      `${MP}fox-wolf-pack-rework/fox-bright.png`,
      `${MP}fox-wolf-pack-rework`,
      'nesw',
    ),
    grid(
      'raven',
      `${MP}lpc-raven-and-seagull/birds_0.png`,
      `${MP}lpc-raven-and-seagull`,
      32,
      64,
      3,
      { x0: 96, order: 'swen' },
    ),
    grid(
      'gull',
      `${MP}lpc-raven-and-seagull/birds_0.png`,
      `${MP}lpc-raven-and-seagull`,
      32,
      64,
      3,
      {
        order: 'swen',
      },
    ),
    grid('goat', `${MP}lpc-goat/goat.png`, `${MP}lpc-goat`, 128, 128, 4),
    grid(
      'ram',
      `${MP}lpc-style-ram-male-sheep/ram_walk.png`,
      `${MP}lpc-style-ram-male-sheep`,
      128,
      128,
      4,
    ),
    grid('deer', `${ANIMALS}deer, dark buck.png`, `${LP}lpc-animals-2022`, 64, 96, 4, {
      order: ANIMAL,
    }),
    std('boar', `${MP}pigs-rework-stendhal/boar.png`, `${MP}pigs-rework-stendhal`, 'nesw'),
    std('beaver', `${MP}beaver-stendhal/beaver-64x64-rgb.png`, `${MP}beaver-stendhal`, 'nesw'),
    wolf('wolf-brown', 3),
    wolf('wolf-dark', 2),
    grid('goblin', `${MP}lpc-goblin/goblinsword.png`, `${MP}lpc-goblin`, 64, 64, 8, GOBLIN),
    grid('goblin-slinger', `${MP}lpc-goblin/goblin_0.png`, `${MP}lpc-goblin`, 64, 64, 8, GOBLIN),
    grid('bear-black', `${ANIMALS}bear, black.png`, `${LP}lpc-animals-2022`, 64, 64, 4, {
      order: BEAR,
    }),
    grid('bear-grizzly', `${ANIMALS}bear, grizzly.png`, `${LP}lpc-animals-2022`, 64, 64, 4, {
      order: BEAR,
    }),
    grid('bear-polar', `${ANIMALS}bear, polar.png`, `${LP}lpc-animals-2022`, 64, 64, 4, {
      order: BEAR,
    }),
    grid('ent-plant', `${MP}ents/_Plant Ent.png`, `${MP}ents`, 112, 112, 3),
    grid('ent-tree', `${MP}ents/_Tree Ent.png`, `${MP}ents`, 80, 128, 3),
    universal(
      'faun',
      `${MP}lpc-faun-and-minotaur/lpc faun_0.png`,
      `${MP}lpc-faun-and-minotaur`,
      'cast',
    ),
    universal(
      'minotaur',
      `${MP}lpc-faun-and-minotaur/lpc minotaur_0.png`,
      `${MP}lpc-faun-and-minotaur`,
    ),
    universal(
      'minotaur-muscular',
      `${MP}lpc-faun-and-minotaur/lpc muscular minotaur.png`,
      `${MP}lpc-faun-and-minotaur`,
    ),
    parts('wolfman-gray', `${MP}lpc-wolfman/lpc_wolfman/LPC Wolfman/Male/Gray`, `${MP}lpc-wolfman`),
    parts(
      'wolfman-white',
      `${MP}lpc-wolfman/lpc_wolfman/LPC Wolfman/Male/White`,
      `${MP}lpc-wolfman`,
    ),
    parts(
      'wolfman-black',
      `${MP}lpc-wolfman/lpc_wolfman/LPC Wolfman/Male/Black`,
      `${MP}lpc-wolfman`,
    ),
    grid(
      'centaur',
      `${MP}lpc-centaur-walk-cycle/Centaur.png`,
      `${MP}lpc-centaur-walk-cycle`,
      128,
      128,
      7,
    ),
    std('observer-young', `${MP}observers/young_observer-48x64.png`, `${MP}observers`, 'nesw'),
    std('observer-elder', `${MP}observers/elder_observer-48x64.png`, `${MP}observers`, 'nesw'),
    axeMinotaur('minotaur-frost', 'frost'),
    axeMinotaur('minotaur-lava', 'lava'),
    // Solmara (A6)
    grid('snake', `${MONSTERS}snake.png`, `${LP}lpc-monsters`, 64, 64, 4),
    grid(
      'ray',
      `${MP}stingray-sprite-animated-4-directional/rochen.png`,
      `${MP}stingray-sprite-animated-4-directional`,
      98,
      94,
      4,
      { order: 'swen' },
    ),
    std('monkey', `${MP}stendhal-animals/monkey.png`, `${MP}stendhal-animals`, 'nesw'),
    grid('worm', `${MONSTERS}big_worm.png`, `${LP}lpc-monsters`, 64, 64, 6),
    grid('eagle', `${LP}lpc-birds/bird_2_eagle.png`, `${LP}lpc-birds`, 32, 32, 3, { order: BIRD }),
    std(
      'cobra-red',
      `${MP}king-cobra-stendhal/king_cobra-red.png`,
      `${MP}king-cobra-stendhal`,
      'nesw',
    ),
    std(
      'cobra-blue',
      `${MP}king-cobra-stendhal/king_cobra-blue.png`,
      `${MP}king-cobra-stendhal`,
      'nesw',
    ),
    {
      key: 'centipede',
      file: `${MP}lpc-centipede/lpc_centipede/_LPC_ Centipede/png/lpc_centipede.png`,
      pack: `${MP}lpc-centipede`,
      dirs: {
        // 128 px cells, five a row, read as one strip of six frames a facing.
        down: frames({ walk: strip(128, 128, 0) }),
        up: frames({ walk: strip(128, 128, 6) }),
        left: frames({ walk: strip(128, 128, 12) }),
        right: frames({ walk: strip(128, 128, 18) }),
      },
    },
    grid('bull', `${MP}lpc-bull/bull_1.png`, `${MP}lpc-bull`, 128, 128, 4),
    grid('lion', `${ANIMALS}lion.png`, `${LP}lpc-animals-2022`, 64, 64, 4, { order: ANIMAL }),
    grid('lioness', `${ANIMALS}lioness.png`, `${LP}lpc-animals-2022`, 64, 64, 4, { order: ANIMAL }),
    parts('boarman', `${LP}lpc-boarman/Boarman`, `${LP}lpc-boarman`),
    grid(
      'wild-boar',
      `${BOAR}Boar Walk.png`,
      `${LP}lpc-wild-boar`,
      64,
      64,
      4,
      {},
      {
        death: { file: `${BOAR}Boar Die.png`, frames: run(64, 64, 1, 0, 4), frameMs: 150 },
      },
    ),
    grid('flower', `${MONSTERS}man_eater_flower.png`, `${LP}lpc-monsters`, 128, 128, 6),
    std('naga-high', `${MP}nagas-bleutailfly/high_naga.png`, `${MP}nagas-bleutailfly`, 'nesw'),
    std('naga-armed', `${MP}nagas-bleutailfly/armed_naga.png`, `${MP}nagas-bleutailfly`, 'nesw'),
    std('tiger', `${MP}stendhal-animals/tiger.png`, `${MP}stendhal-animals`, 'nesw'),
    std(
      'crocodile',
      `${MP}crocodile-bleutailfly/crocodile.png`,
      `${MP}crocodile-bleutailfly`,
      'nesw',
    ),
    std(
      'elephant',
      `${MP}elephant-rework-stendhal/elephant.png`,
      `${MP}elephant-rework-stendhal`,
      'nesw',
    ),
    std(
      'viking',
      `${MP}muscleman-ogre-minotaur-reemax/viking_0.png`,
      `${MP}muscleman-ogre-minotaur-reemax`,
      'swen',
      {},
      3,
      32,
    ),
    std(
      'hulk',
      `${MP}muscleman-ogre-minotaur-reemax/bigzombie.png`,
      `${MP}muscleman-ogre-minotaur-reemax`,
      'swen',
      {},
      3,
      32,
    ),
    std(
      'ogre',
      `${MP}muscleman-ogre-minotaur-reemax/minotaur.png`,
      `${MP}muscleman-ogre-minotaur-reemax`,
      'swen',
      {},
      3,
      32,
    ),
    imp('imp-red', 'red'),
    imp('imp-blue', 'blue'),
    imp('imp-green', 'green'),
    // The Ashfen (A7)
    universal('skeleton-blade', `${MP}lpc-skeleton/skeleton_3.png`, `${MP}lpc-skeleton`),
    universal('skeleton-bow', `${MP}lpc-skeleton/skeleton_3.png`, `${MP}lpc-skeleton`, 'shoot'),
    universal('skeleton-mage', `${MP}lpc-skeleton/skeleton_3.png`, `${MP}lpc-skeleton`, 'cast'),
    std(
      'ectoplasm',
      `${MP}animated-filthy-ectoplasm/ghost_3.png`,
      `${MP}animated-filthy-ectoplasm`,
      'swen',
    ),
    grid(
      'zombie-old',
      `${MP}zombie-and-skeleton-32x48-reemax/zombie_n_skeleton2.png`,
      `${MP}zombie-and-skeleton-32x48-reemax`,
      32,
      64,
      3,
      { order: 'swen' },
    ),
    std(
      'skeleton-warrior',
      `${MP}skeletons-rework-stendhal/warrior_skeleton.png`,
      `${MP}skeletons-rework-stendhal`,
      'nesw',
      { scale: 2 },
    ),
    std(
      'skeleton-horned',
      `${MP}skeletons-rework-stendhal/demon_skeleton_0.png`,
      `${MP}skeletons-rework-stendhal`,
      'nesw',
      { scale: 2 },
    ),
    once(
      'ghost',
      `${MP}unsealed-ghost/ghost_0.png`,
      `${MP}unsealed-ghost`,
      run(102, 90, 0, 0, 1),
      run(102, 90, 0, 0, 4),
      run(102, 90, 0, 6, 4),
    ),
    universal(
      'necromancer',
      `${MP}lpc-necromancer-sprite/lpc-necromancer.png`,
      `${MP}lpc-necromancer-sprite`,
      'cast',
    ),
    std(
      'fallen-warrior',
      `${MP}lich-death-knight-and-fallen-warrior/fallen_warrior.png`,
      `${MP}lich-death-knight-and-fallen-warrior`,
    ),
    std(
      'lich',
      `${MP}lich-death-knight-and-fallen-warrior/undead1/undead1/dead_lich.png`,
      `${MP}lich-death-knight-and-fallen-warrior`,
    ),
    std(
      'death-knight',
      `${MP}lich-death-knight-and-fallen-warrior/undead1/undead1/death_knight.png`,
      `${MP}lich-death-knight-and-fallen-warrior`,
    ),
    {
      key: 'grue',
      file: `${MP}grue/Grue_1/Grue.png`,
      pack: `${MP}grue`,
      dirs: (() => {
        const f = (x: number, y: number) => frames({ walk: [[x, y, 56, 71]] });
        return { up: f(56, 0), left: f(0, 0), down: f(0, 71), right: f(56, 71) };
      })(),
    },
    {
      key: 'grue-grin',
      file: `${MP}grue/Grue_1/GrueGrin.png`,
      pack: `${MP}grue`,
      dirs: (() => {
        const f = (x: number, y: number) => frames({ walk: [[x, y, 56, 71]] });
        return { up: f(56, 0), left: f(0, 0), down: f(0, 71), right: f(56, 71) };
      })(),
    },
    {
      key: 'grue-bloody',
      file: `${MP}grue/Grue_1/GrueBloodyGrin.png`,
      pack: `${MP}grue`,
      dirs: (() => {
        const f = (x: number, y: number) => frames({ walk: [[x, y, 56, 71]] });
        return { up: f(56, 0), left: f(0, 0), down: f(0, 71), right: f(56, 71) };
      })(),
    },
    // Dungeons (A10)
    std('bat-red', `${MP}bat-rework/bat-NESW-red.png`, `${MP}bat-rework`, 'nesw'),
    std('bat-blue', `${MP}bat-rework/bat-NESW.png`, `${MP}bat-rework`, 'nesw'),
    universal('bandit', BANDIT, `${MP}gremio-del-cazador-lpc-derived-art-buildings-and-c`, 'slash'),
    grid(
      'golem',
      `${GOLEM}golem-walk.png`,
      `${MP}lpc-golem`,
      64,
      64,
      7,
      {},
      {
        death: { file: `${GOLEM}golem-die.png`, frames: run(64, 64, 0, 0, 7), frameMs: 120 },
      },
    ),
    std('jellyfish', `${MP}jellyfish-stendhal/jellyfish.png`, `${MP}jellyfish-stendhal`, 'nesw'),
    grid('frogman', FROG('frogman_1'), `${MP}lpc-frogman`, 80, 96, 6, {
      order: { up: 4, left: 5, down: 6, right: 7 },
    }),
    grid('frogman-crown', FROG('frogman_crown'), `${MP}lpc-frogman`, 80, 96, 6, {
      order: { up: 4, left: 5, down: 6, right: 7 },
    }),
    std('mimic', `${MP}mimic-stendhal/mimic.png`, `${MP}mimic-stendhal`, 'nesw'),
    once(
      'ice-elemental',
      `${MP}ice-elemental-wolfgang-wozniak/Ice_Elemental.png`,
      `${MP}ice-elemental-wolfgang-wozniak`,
      run(32, 32, 0, 0, 1),
      run(32, 32, 0, 0, 3),
    ),
    once(
      'statue',
      `${MP}animated-statue-calciumtrice/statue spritesheet no green.png`,
      `${MP}animated-statue-calciumtrice`,
      run(64, 64, 0, 0, 4),
      run(64, 64, 1, 0, 8),
      run(64, 64, 2, 0, 5),
    ),
    once(
      'statue-mossy',
      `${MP}animated-statue-calciumtrice/statue spritesheet.png`,
      `${MP}animated-statue-calciumtrice`,
      run(64, 64, 0, 0, 4),
      run(64, 64, 1, 0, 8),
      run(64, 64, 2, 0, 5),
    ),
    universal('zombie', `${MP}lpc-zombie/Zombie_0.png`, `${MP}lpc-zombie`),
    std('mummy', `${MP}mummies-stendhal/mummy-01_0.png`, `${MP}mummies-stendhal`, 'nesw'),
    std('mummy-queen', `${MP}mummies-stendhal/mummy-02_0.png`, `${MP}mummies-stendhal`, 'nesw'),
    grid('spider', `${LP}lpc-spider/LPC_Spiders/spider07.png`, `${LP}lpc-spider`, 64, 64, 8),
    grid(
      'spiderling',
      `${MP}giant-spider-32x32/spider_3.png`,
      `${MP}giant-spider-32x32`,
      32,
      32,
      6,
      { order: 'swen' },
    ),
    std(
      'djinn',
      `${MP}djinn-stendhal/djinn-1.1/PNG/48x64_scale2x/djinn-001-NESW.png`,
      `${MP}djinn-stendhal`,
      'nesw',
    ),
    grid(
      'golem-white',
      `${MP}lpc-golem-but-white/golem_5.png`,
      `${MP}lpc-golem-but-white`,
      64,
      76,
      7,
      {
        order: { up: 0, left: 0, down: 0, right: 0 },
      },
    ),
    // Field bosses and the Ashfen
    grid(
      'wartotaur',
      `${MP}wartotaur-4-directions/taur_walk_1.png`,
      `${MP}wartotaur-4-directions`,
      128,
      128,
      4,
      {
        // Row 0 faces right, 1 the front, 2 the back; no row faces left.
        order: { right: 0, left: 0, down: 1, up: 2 },
        mirror: 'right',
      },
    ),
    std(
      'dragon-twin',
      `${MP}flying-dragon-rework/flying_twin_headed_dragon-blue.png`,
      `${MP}flying-dragon-rework`,
      'nesw',
    ),
    grid('cat-white', `${LP}lpc-cats-and-dogs/cat_0.png`, `${LP}lpc-cats-and-dogs`, 32, 32, 3, {
      order: CAT,
    }),
    grid('cat-black', `${LP}lpc-cats-and-dogs/cat_0.png`, `${LP}lpc-cats-and-dogs`, 32, 32, 3, {
      order: CAT,
      x0: 384,
    }),
  ];
}

const grey: Recolour = { sat: 0.12, val: 0.95 };
const white: Recolour = { sat: 0.1, val: 1.7 };
const rust: Recolour = { tint: [170, 80, 40], amount: 0.35 };

/** Recolours and bigger drawings of the sheets above. */
export const VARIANTS: VariantSpec[] = [
  { key: 'slime-grey', from: 'slime-blue', recolour: grey },
  { key: 'mushroom-walker-grey', from: 'mushroom-walker', recolour: grey },
  { key: 'rabbit-big', from: 'rabbit', scale: 2 },
  { key: 'capling-old', from: 'capling', scale: 1.8 },
  { key: 'giant-rat-old', from: 'giant-rat', scale: 1.5 },
  { key: 'treant-hollowbough', from: 'treant', scale: 2 },
  { key: 'treant-withered', from: 'treant-hollowbough', recolour: { sat: 0.2, val: 0.8 } },
  { key: 'goat-old', from: 'goat', scale: 1.5 },
  { key: 'ram-old', from: 'ram', scale: 1.5 },
  { key: 'wolf-grey', from: 'wolf-dark', recolour: { sat: 0.15, val: 2 } },
  { key: 'wolf-white', from: 'wolf-brown', recolour: white },
  { key: 'wolf-packmother', from: 'wolf-white', scale: 1.4 },
  { key: 'goblin-foreman', from: 'goblin', scale: 1.3, recolour: rust },
  { key: 'ent-tree-elder', from: 'ent-tree', scale: 1.4 },
  { key: 'minotaur-muscular-elder', from: 'minotaur-muscular', scale: 1.3 },
  { key: 'wolfman-white-fenhowl', from: 'wolfman-white', scale: 1.3 },
  { key: 'minotaur-frost-cairnbreaker', from: 'minotaur-frost', scale: 1.4 },
  { key: 'grizzly-ironhide', from: 'bear-grizzly', scale: 2.2 },
  { key: 'ray-flatback', from: 'ray', scale: 1.5 },
  { key: 'monkey-old', from: 'monkey', scale: 1.6 },
  { key: 'lioness-queen', from: 'lioness', scale: 1.4 },
  { key: 'wild-boar-ironback', from: 'wild-boar', scale: 1.3, recolour: { sat: 0.5, val: 1.1 } },
  { key: 'naga-matron', from: 'naga-high', scale: 1.5 },
  { key: 'crocodile-scute', from: 'crocodile', scale: 2.2 },
  { key: 'elephant-grey', from: 'elephant', scale: 1.3, recolour: grey },
  { key: 'viking-warlord', from: 'viking', scale: 1.4 },
  { key: 'minotaur-lava-cinderhorn', from: 'minotaur-lava', scale: 1.4 },
  { key: 'zombie-miner', from: 'zombie', recolour: { hue: 190, sat: 0.7 } },
  { key: 'skeleton-gravewarden', from: 'skeleton-warrior', scale: 2.8 },
  { key: 'skeleton-revenant', from: 'skeleton-warrior', scale: 3 },
  { key: 'ghost-courier', from: 'ghost', recolour: grey },
  { key: 'hulk-cinder', from: 'hulk', recolour: { hue: -30, sat: 1.1 } },
  { key: 'bandit-maddoc', from: 'bandit', scale: 1.25 },
  { key: 'golem-seam', from: 'golem', scale: 1.5 },
  { key: 'mummy-queen-veiled', from: 'mummy-queen', scale: 1.4 },
  { key: 'mimic-pearlmaw', from: 'mimic', scale: 1.6 },
  { key: 'bear-polar-whitecoat', from: 'bear-polar', scale: 1.5 },
  { key: 'ice-elemental-warden', from: 'ice-elemental', scale: 2.5 },
  { key: 'statue-sunstone', from: 'statue-mossy', scale: 1.5 },
  { key: 'death-knight-herald', from: 'death-knight', scale: 1.5 },
  { key: 'grue-old-grin', from: 'grue', scale: 1.4 },
  { key: 'spider-webmother', from: 'spider', scale: 2 },
  { key: 'frogman-king', from: 'frogman-crown', scale: 1.6 },
  { key: 'golem-colossus', from: 'golem-white', scale: 2 },
  { key: 'golem-colossus-half', from: 'golem-white', scale: 1.3 },
  { key: 'djinn-sand', from: 'djinn', scale: 2.2 },
  { key: 'wartotaur-boss', from: 'wartotaur', scale: 1.25 },
  { key: 'dragon-twinhead', from: 'dragon-twin', scale: 1.5 },
  { key: 'kichi-tuxedo', from: 'cat-black', mix: { with: 'cat-white', below: 0.55 } },
];
