import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_SPRITE_DEF,
  isMonsterPart,
  MONSTER_LAYERS,
  PAPERDOLL_LAYERS,
  packLpcPart,
  unpackLpcPart,
  type LpcManifest,
  type LpcPartsFile,
} from '@mmorpg/shared';
import { readLpcManifest } from '../../tests/support/lpc.js';
import { decodePng } from '../../tests/support/png.js';
import {
  BIG_ANIMATIONS,
  FURRY_EAR_SLOTS,
  importLpc,
  SLOT_BY_TYPE,
  slotOf,
  type Selection,
  type SkippedFile,
} from './import.js';
import { encodePng } from './sheets.js';

/** The generator checkout the importer reads, when this machine has it. */
const CHECKOUT = '/home/user/liberatedpixelcup/universal-lpc-spritesheet-character-generator';

let src: string;
let out: string;

const credit = (file: string) => ({
  file,
  notes: '',
  authors: ['Ada'],
  licenses: ['CC-BY-SA 3.0'],
  urls: ['https://opengameart.org/content/x'],
});

async function json(path: string, value: unknown) {
  await mkdir(dirname(join(src, path)), { recursive: true });
  await writeFile(join(src, path), JSON.stringify(value));
}

/** A sheet of `cols` x `rows` 64-pixel frames, each frame filled with one colour. */
async function sheet(path: string, cols: number, rows: number, rgb: [number, number, number]) {
  const png = new PNG({ width: cols * 64, height: rows * 64 });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = rgb[0];
    png.data[i + 1] = rgb[1];
    png.data[i + 2] = rgb[2];
    png.data[i + 3] = 255;
  }
  await mkdir(dirname(join(src, 'spritesheets', path)), { recursive: true });
  await writeFile(join(src, 'spritesheets', path), PNG.sync.write(png));
}

beforeEach(async () => {
  src = await mkdtemp(join(tmpdir(), 'lpc-src-'));
  out = await mkdtemp(join(tmpdir(), 'lpc-out-'));
  await json('palette_definitions/body/meta_body.json', { default: 'ulpc', base: 'light' });
  await json('palette_definitions/body/body_ulpc.json', {
    light: ['#AA0000', '#BB0000'],
    dark: ['#110000', '#220000'],
  });
  // A recolourable body with walk, hurt and idle sheets.
  await json('sheet_definitions/body/body.json', {
    name: 'Body',
    type_name: 'body',
    layer_1: { zPos: 10, male: 'body/male/' },
    recolors: { material: 'body', palettes: ['ulpc'] },
    credits: [credit('body/male')],
  });
  await sheet('body/male/walk.png', 9, 4, [170, 0, 0]);
  await sheet('body/male/hurt.png', 6, 1, [187, 0, 0]);
  await sheet('body/male/idle.png', 2, 4, [170, 0, 0]);
  // The body draws the animations the weapons use, or a holder would vanish while attacking.
  await sheet('body/male/slash.png', 6, 4, [170, 0, 0]);
  // A pre-coloured weapon: a back layer, a front layer, and an oversize layer to skip.
  await json('sheet_definitions/weapons/dagger.json', {
    name: 'Dagger',
    type_name: 'weapon',
    layer_1: { zPos: 140, male: 'weapon/dagger/' },
    layer_2: { zPos: 9, male: 'weapon/dagger/behind/' },
    layer_3: { zPos: 150, custom_animation: 'slash_oversize', male: 'weapon/dagger/big/' },
    variants: ['steel', 'gold'],
    credits: [credit('weapon/dagger')],
  });
  for (const v of ['steel', 'gold']) {
    await sheet(`weapon/dagger/slash/${v}.png`, 6, 4, [200, 200, 200]);
    await sheet(`weapon/dagger/behind/slash/${v}.png`, 6, 4, [100, 100, 100]);
    await sheet(`weapon/dagger/big/${v}.png`, 18, 12, [50, 50, 50]); // 6 x 4 frames of 192
  }
});

afterEach(async () => {
  await rm(src, { recursive: true, force: true });
  await rm(out, { recursive: true, force: true });
});

const run = (items: Selection['items'], variants = 1, bodyTypes = ['male', 'female']) =>
  importLpc({
    source: src,
    out,
    selection: { bodyTypes, items, variants },
    commit: 'abc123',
  });

/** The manifest the import wrote, with every parts file merged in. */
const manifestOf = async () => readLpcManifest('all', undefined, out);

const skippedOf = async () =>
  JSON.parse(await readFile(join(out, 'skipped.json'), 'utf8')) as SkippedFile;

describe('LPC importer', () => {
  it('composes per-animation sheets into the universal layout, with palettes and credits', async () => {
    const report = await run(['body/body.json', 'weapons/dagger.json']);
    expect(report).toEqual({ parts: 2, sheets: 5, skipped: [] });
    const m = await manifestOf();
    expect(m.source.commit).toBe('abc123');
    expect(m.materials.body).toEqual({ base: 'body.light', palettes: ['body.light', 'body.dark'] });
    expect(m.palettes['body.dark']).toEqual(['#110000', '#220000']);
    expect(m.parts['lpc.male.body']).toMatchObject({
      slot: 'body',
      material: 'body',
      // Idle sits outside the universal layout: its own sheet, one row per direction.
      layers: [
        { z: 10, sheet: 'sheets/male/body/layer_1.png' },
        { z: 10, sheet: 'sheets/male/body/layer_1.idle.png', animation: 'idle' },
      ],
      animations: ['hurt', 'idle', 'slash', 'stand', 'walk'],
    });
    // Only the first variant was asked for; the oversize slash layer is kept as a big
    // layer; layers run back to front.
    expect(Object.keys(m.parts)).toEqual(['lpc.male.body', 'lpc.male.dagger.steel']);
    expect(m.parts['lpc.male.dagger.steel']!.layers).toEqual([
      { z: 9, sheet: 'sheets/male/dagger.steel/layer_2.png' },
      { z: 140, sheet: 'sheets/male/dagger.steel/layer_1.png' },
      { z: 150, sheet: 'sheets/male/dagger.steel/layer_3.png', frameSize: 192, animation: 'slash' },
    ]);
    expect(m.parts['lpc.male.dagger.steel']!.animations).toEqual(['slash']);

    const body = PNG.sync.read(
      await readFile(join(out, m.parts['lpc.male.body']!.layers[0]!.sheet)),
    );
    expect([body.width, body.height]).toEqual([832, 1344]);
    const at = (x: number, y: number) => [
      ...body.data.subarray((y * 832 + x) * 4, (y * 832 + x) * 4 + 4),
    ];
    expect(at(10, 8 * 64 + 10)).toEqual([170, 0, 0, 255]); // walk starts at row 8
    expect(at(10, 20 * 64 + 10)).toEqual([187, 0, 0, 255]); // hurt is row 20
    expect(at(10, 0 * 64 + 10)).toEqual([0, 0, 0, 0]); // no spellcast art

    expect(m.credits).toHaveLength(2);
    const credits = await readFile(join(out, 'CREDITS.md'), 'utf8');
    expect(credits).toContain('## Dagger (steel), male (`lpc.male.dagger.steel`)');
    expect(credits).toContain('- **Ada** (CC-BY-SA 3.0)');
  });

  it('refuses a sheet no credit line covers', async () => {
    await json('sheet_definitions/body/body.json', {
      name: 'Body',
      type_name: 'body',
      layer_1: { zPos: 10, male: 'body/male/' },
      credits: [credit('body/female')],
    });
    await expect(run(['body/body.json'])).rejects.toThrow(
      /no credit line covers spritesheets\/body\/male\/walk.png/,
    );
  });

  it('lists items it cannot import with the reason, and writes them to skipped.json', async () => {
    await json('sheet_definitions/body/blob.json', {
      name: 'Blob',
      type_name: 'blob',
      layer_1: { zPos: 1, male: 'blob/' },
      credits: [credit('blob')],
    });
    // Art only for an animation the preset does not play (a wheelchair's sit pose).
    await json('sheet_definitions/body/wheelchair.json', {
      name: 'Wheelchair',
      type_name: 'wheelchair',
      layer_1: { custom_animation: 'wheelchair', zPos: 1, male: 'wheelchair/' },
      credits: [credit('wheelchair')],
    });
    // A folder the checkout does not have.
    await json('sheet_definitions/hair/ghost.json', {
      name: 'Ghost',
      type_name: 'hair',
      layer_1: { zPos: 120, male: 'hair/ghost/' },
      credits: [credit('hair/ghost')],
    });
    const report = await run(['body/blob.json', 'body/wheelchair.json', 'hair/ghost.json']);
    expect(report.parts).toBe(0);
    expect(report.skipped).toEqual([
      'body/blob.json: type blob has no slot',
      'body/wheelchair.json (male): its art is only for animations the preset does not play (wheelchair)',
      'hair/ghost.json (male): the generator names sheets for it (hair/ghost/) but the checkout has none',
    ]);
    const skipped = await skippedOf();
    expect(skipped.items.map((i) => i.def)).toEqual([
      'body/blob.json',
      'body/wheelchair.json',
      'hair/ghost.json',
    ]);
    expect(skipped.layers).toEqual([
      expect.objectContaining({ def: 'body/wheelchair.json', bodyType: 'male', layer: 'layer_1' }),
      expect.objectContaining({ def: 'hair/ghost.json', bodyType: 'male', layer: 'layer_1' }),
    ]);
    // The female body is drawn for two of them (the third has no kind): not a loss, counted.
    expect(skipped.noArt).toEqual({ female: 2 });
  });

  it('imports monster parts on their own slots, front and back, sharing art between body types (B2.20)', async () => {
    await json('palette_definitions/body/body_ulpc.json', {
      light: ['#AA0000', '#BB0000'],
      green: ['#00AA00', '#00BB00'],
    });
    await json('palette_definitions/hair/meta_hair.json', { default: 'ulpc', base: 'orange' });
    await json('palette_definitions/hair/hair_ulpc.json', {
      orange: ['#FF8800', '#EE7700'],
      white: ['#FFFFFF', '#EEEEEE'],
    });
    // An orc head drawn in green, one folder for every body type.
    await json('sheet_definitions/head/heads/fantasy/heads_orc_male.json', {
      name: 'Orc male',
      type_name: 'head',
      layer_1: { zPos: 100, male: 'head/orc/', female: 'head/orc/', muscular: 'head/orc/' },
      match_body_color: true,
      recolors: { material: 'body', base: 'ulpc.green' },
      credits: [credit('head/orc')],
    });
    await sheet('head/orc/walk.png', 9, 4, [0, 170, 0]);
    await sheet('head/orc/hurt.png', 6, 1, [0, 187, 0]);
    // A pre-coloured zombie body, for male bodies only.
    await json('sheet_definitions/body/special/body_zombie.json', {
      name: 'Zombie',
      type_name: 'body',
      layer_1: { zPos: 10, male: 'body/zombie/' },
      variants: ['zombie'],
      credits: [credit('body/zombie')],
    });
    await sheet('body/zombie/walk/zombie.png', 9, 4, [90, 120, 90]);
    // A pre-coloured tail: a front image at depth 125 and a back one at 5. Variant names
    // with a space are files with an underscore.
    await json('sheet_definitions/body/tails/tail_wolf.json', {
      name: 'Wolf Tail',
      type_name: 'tail',
      layer_1: { zPos: 125, male: 'tail/wolf/fg/', female: 'tail/wolf/fg/' },
      layer_2: { zPos: 5, male: 'tail/wolf/bg/', female: 'tail/wolf/bg/' },
      variants: ['light brown', 'fur_grey'],
      credits: [{ ...credit('tail/wolf'), authors: ['JaidynReiman'] }],
    });
    for (const side of ['fg', 'bg']) {
      await sheet(`tail/wolf/${side}/walk/light_brown.png`, 9, 4, [120, 80, 40]);
    }
    // Two-colour furry ears (the inner ear keeps its colours) and their skin-coloured inside.
    await json('sheet_definitions/head/furry_ears/top/head_ears_wolf.json', {
      name: 'Wolf Ears',
      type_name: 'furry_ears',
      layer_1: { zPos: 130, male: 'ears/wolf/' },
      recolors: { color_1: { material: 'hair' }, color_2: { material: 'hair', base: 'white' } },
      credits: [credit('ears/wolf')],
    });
    await sheet('ears/wolf/walk.png', 9, 4, [255, 136, 0]);
    await json('sheet_definitions/head/furry_ears/top/head_ears_wolf_skin.json', {
      name: 'Wolf Ears Skintone',
      type_name: 'furry_ears_skin',
      layer_1: { zPos: 131, male: 'ears/wolf/skin/' },
      match_body_color: true,
      recolors: { material: 'body' },
      credits: [credit('ears/wolf')],
    });
    await sheet('ears/wolf/skin/walk.png', 9, 4, [170, 0, 0]);

    const report = await run(
      [
        'head/heads/fantasy/heads_orc_male.json',
        'body/special/body_zombie.json',
        { def: 'body/tails/tail_wolf.json', variants: ['light brown'] },
        'head/furry_ears/top/head_ears_wolf.json',
        'head/furry_ears/top/head_ears_wolf_skin.json',
      ],
      1,
      ['male', 'female', 'muscular'],
    );
    // Orc head 3 body types, zombie 1, tail 2 (no muscular art), ears and their skin 1 each;
    // body types drawn from the same art share one sheet file.
    expect(report).toEqual({ parts: 8, sheets: 6, skipped: [] });
    const m = await manifestOf();
    const head = { z: 100, sheet: 'sheets/male/heads_orc_male/layer_1.png' };
    for (const body of ['male', 'female', 'muscular']) {
      expect(m.parts[`lpc.${body}.heads_orc_male`]).toMatchObject({
        slot: 'head',
        bodyType: body,
        material: 'body',
        // Drawn in green, so a skin palette recolours it from green.
        ramp: ['#00aa00', '#00bb00'],
        layers: [head],
      });
    }
    expect(existsSync(join(out, 'sheets/female'))).toBe(false);
    expect(m.parts['lpc.male.body_zombie.zombie']).toMatchObject({
      slot: 'body',
      variant: 'zombie',
    });
    expect(m.parts['lpc.male.body_zombie.zombie']!.material).toBeUndefined();
    expect(m.parts['lpc.female.body_zombie.zombie']).toBeUndefined();
    // The tail is behind the body (5) and in front of it (125); which shows is in its art.
    expect(m.parts['lpc.female.tail_wolf.light_brown']).toMatchObject({
      slot: 'tail',
      layers: [
        { z: 5, sheet: 'sheets/male/tail_wolf.light_brown/layer_2.png' },
        { z: 125, sheet: 'sheets/male/tail_wolf.light_brown/layer_1.png' },
      ],
    });
    expect(m.parts['lpc.muscular.tail_wolf.light_brown']).toBeUndefined();
    expect(m.parts['lpc.male.head_ears_wolf']).toMatchObject({ slot: 'ears', material: 'hair' });
    expect(m.parts['lpc.male.head_ears_wolf']!.ramp).toBeUndefined(); // hair's own base
    expect(m.parts['lpc.male.head_ears_wolf_skin']).toMatchObject({
      slot: 'ears_skin',
      material: 'body',
    });
    // Each part names its own artists.
    const tail = m.parts['lpc.male.tail_wolf.light_brown']!;
    expect(tail.credits.map((i) => m.credits[i]!.authors)).toEqual([['JaidynReiman']]);
    const credits = await readFile(join(out, 'CREDITS.md'), 'utf8');
    expect(credits).toContain(
      '## Wolf Tail (light_brown), female (`lpc.female.tail_wolf.light_brown`)\n\n- **JaidynReiman** (CC-BY-SA 3.0)',
    );
    expect(credits).toContain('## Orc male, muscular (`lpc.muscular.heads_orc_male`)');
  });

  it("adds a sheet's CREDITS.csv row when it names an artist the item's credits miss", async () => {
    await writeFile(
      join(src, 'CREDITS.csv'),
      [
        'filename,notes,authors,licenses,urls',
        '"body/male/walk.png","see details, there" ,"Ada,Bea" ,"OGA-BY 3.0,CC-BY-SA 3.0" ,"https://opengameart.org/content/y"',
        '"body/male/hurt.png","" ,"Ada" ,"CC-BY-SA 3.0" ,""',
      ].join('\n'),
    );
    await run(['body/body.json']);
    const m = await manifestOf();
    expect(m.parts['lpc.male.body']!.credits.map((i) => m.credits[i])).toEqual([
      credit('body/male'),
      {
        file: 'body/male/walk.png',
        notes: 'see details, there',
        authors: ['Ada', 'Bea'],
        licenses: ['OGA-BY 3.0', 'CC-BY-SA 3.0'],
        urls: ['https://opengameart.org/content/y'],
      },
    ]);
  });

  it('places furry ears by folder: human and elf ears of the same LPC type have layers of their own', async () => {
    const ears = (folder: string, type: string, path: string) =>
      json(`sheet_definitions/head/${folder}.json`, {
        name: folder,
        type_name: type,
        layer_1: { zPos: 126, male: `${path}/` },
        credits: [credit(path)],
      });
    await ears('furry_ears/side/head_ears_lykon', 'ears', 'ears/lykon');
    await ears('furry_ears/side/head_ears_lykon_skin', 'ears_inner', 'ears/lykon/skin');
    await ears('ears/head_ears_elven', 'ears', 'ears/elven');
    for (const path of ['ears/lykon', 'ears/lykon/skin', 'ears/elven']) {
      await sheet(`${path}/walk.png`, 9, 4, [90, 60, 30]);
    }
    const report = await run(
      [
        'head/furry_ears/side/head_ears_lykon.json',
        'head/furry_ears/side/head_ears_lykon_skin.json',
        'head/ears/head_ears_elven.json',
      ],
      1,
      ['male'],
    );
    expect(report.skipped).toEqual([]);
    const m = await manifestOf();
    expect(Object.keys(m.parts).sort()).toEqual([
      'lpc.male.head_ears_elven',
      'lpc.male.head_ears_lykon',
      'lpc.male.head_ears_lykon_skin',
    ]);
    expect(m.parts['lpc.male.head_ears_lykon']!.slot).toBe('ears');
    expect(m.parts['lpc.male.head_ears_lykon_skin']!.slot).toBe('ears_skin');
    // Elf ears are worn by humans: their own layer, not the monster ears'.
    expect(m.parts['lpc.male.head_ears_elven']!.slot).toBe('human_ears');
  });

  it('imports an item only for the body types it names', async () => {
    await json('sheet_definitions/body/body.json', {
      name: 'Body',
      type_name: 'body',
      layer_1: { zPos: 10, male: 'body/male/', muscular: 'body/muscular/' },
      recolors: { material: 'body', palettes: ['ulpc'] },
      credits: [credit('body/male'), credit('body/muscular')],
    });
    await sheet('body/muscular/walk.png', 9, 4, [170, 0, 0]);
    await json('sheet_definitions/weapons/bow.json', {
      name: 'Bow',
      type_name: 'weapon',
      layer_1: { zPos: 140, male: 'weapon/bow/', muscular: 'weapon/bow/' },
      variants: ['wood'],
      credits: [credit('weapon/bow')],
    });
    await sheet('weapon/bow/shoot/wood.png', 13, 4, [120, 90, 60]);
    await sheet('body/male/shoot.png', 13, 4, [170, 0, 0]);
    // The CLI's body types still narrow an item's own list.
    await run(['body/body.json', { def: 'weapons/bow.json', bodyTypes: ['male', 'female'] }], 1, [
      'male',
      'muscular',
    ]);
    expect(Object.keys((await manifestOf()).parts).sort()).toEqual([
      'lpc.male.body',
      'lpc.male.bow.wood',
      'lpc.muscular.body',
    ]);
  });
});

describe('lossless palette PNGs (B2.16b)', () => {
  /** Random RGBA pixels drawn from `colors` distinct colours, some translucent. */
  const image = (width: number, height: number, colors: number, seed = 7) => {
    let x = seed;
    const next = () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) >> 8) & 0xffff;
    const palette = Array.from({ length: colors }, (_, i) => [
      (i * 37) % 256,
      (i * 91 + 5) % 256,
      (i * 53 + 11) % 256,
      i % 5 === 0 ? 0 : i % 7 === 0 ? 100 + (i % 100) : 255,
    ]);
    // Even the colour of a clear pixel is kept: two clear colours that differ stay two.
    const data = Buffer.alloc(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      data.set(palette[i < colors ? i : next() % colors]!, i * 4);
    }
    return data;
  };

  it.each([1, 2, 3, 4, 5, 16, 17, 100, 255, 256])(
    'writes %i colours as an indexed PNG that reads back to the same pixels',
    (colors) => {
      const src = image(37, 29, colors);
      const png = encodePng(37, 29, src);
      expect(png[25]).toBe(3); // colour type 3: indexed
      expect(png[24]).toBe(colors <= 2 ? 1 : colors <= 4 ? 2 : colors <= 16 ? 4 : 8);
      // Two readers that are not the writer agree with the source on every pixel.
      expect(Buffer.from(decodePng(png).rgba).equals(src)).toBe(true);
      expect(PNG.sync.read(png).data.equals(src)).toBe(true);
    },
  );

  it('writes a sheet of more than 256 colours as plain RGBA, and still exactly', () => {
    const src = image(40, 30, 300);
    const png = encodePng(40, 30, src);
    expect(png[25]).toBe(6);
    expect(Buffer.from(decodePng(png).rgba).equals(src)).toBe(true);
  });

  it('is much smaller than the RGBA sheet it replaces', () => {
    const src = image(832, 1344, 12);
    expect(encodePng(832, 1344, src).length).toBeLessThan(
      PNG.sync.write(Object.assign(new PNG({ width: 832, height: 1344 }), { data: src })).length /
        2,
    );
  });

  it('imports a sheet with every pixel of the generator source, in the universal layout', async () => {
    // A walk and a hurt sheet with several colours, a translucent one among them.
    const walk = new PNG({ width: 9 * 64, height: 4 * 64 });
    walk.data = image(9 * 64, 4 * 64, 14, 3);
    const hurt = new PNG({ width: 6 * 64, height: 64 });
    hurt.data = image(6 * 64, 64, 9, 5);
    await mkdir(join(src, 'spritesheets/hat/plume'), { recursive: true });
    await writeFile(join(src, 'spritesheets/hat/plume/walk.png'), PNG.sync.write(walk));
    await writeFile(join(src, 'spritesheets/hat/plume/hurt.png'), PNG.sync.write(hurt));
    await json('sheet_definitions/hat.json', {
      name: 'Plume',
      type_name: 'hat_trim',
      layer_1: { zPos: 130, male: 'hat/plume/' },
      credits: [credit('hat/plume')],
    });
    await run(['hat.json'], 1, ['male']);
    const m = await manifestOf();
    const part = m.parts['lpc.male.hat']!;
    expect(part.slot).toBe('hat_trim');
    const file = await readFile(join(out, part.layers[0]!.sheet));
    expect(file[25]).toBe(3);
    const sheet = decodePng(file);
    expect([sheet.width, sheet.height]).toEqual([832, 1344]);
    const expected = Buffer.alloc(832 * 1344 * 4);
    for (let y = 0; y < 256; y++) {
      walk.data.copy(expected, (8 * 64 + y) * 832 * 4, y * 576 * 4, (y + 1) * 576 * 4);
    }
    for (let y = 0; y < 64; y++) {
      hurt.data.copy(expected, (20 * 64 + y) * 832 * 4, y * 384 * 4, (y + 1) * 384 * 4);
    }
    expect(Buffer.from(sheet.rgba).equals(expected)).toBe(true);
  });
});

describe('the whole generator (B2.16b)', () => {
  it('gives every kind of item a paper doll layer, new ones only at the end of the list', () => {
    const kinds = [
      'facial_eyes',
      'eyebrows',
      'nose',
      'expression',
      'expression_crying',
      'wrinkles',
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
      'accessory',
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
    ];
    const layers = kinds.map((k) => slotOf(`x/${k}.json`, k));
    for (const [i, k] of kinds.entries()) {
      expect(layers[i], k).toBeDefined();
      expect(PAPERDOLL_LAYERS as readonly string[], k).toContain(layers[i]);
    }
    // Eyes the player wears (glasses and patches) and the expressions' faces are separate.
    expect(slotOf('x/y.json', 'facial_eyes')).toBe('glasses');
    expect(slotOf('x/y.json', 'expression')).toBe('expression');
    expect(slotOf('x/y.json', 'eyes')).toBe('face_overlay');
    // Human ears and furry ears each have theirs.
    expect(slotOf('head/ears/head_ears_elven.json', 'ears')).toBe('human_ears');
    expect(slotOf('head/ears/head_ears_elven_inner.json', 'ears_inner')).toBe('human_ears_inner');
    expect(slotOf('head/furry_ears/side/head_ears_lykon.json', 'ears')).toBe('ears');
    expect(slotOf('head/furry_ears/side/lykon_skin.json', 'ears_inner')).toBe('ears_skin');
    // A kind nothing knows has none, and is reported.
    expect(slotOf('x/y.json', 'blob')).toBeUndefined();
    // Looks travel as indexes into the list: the layers it had before keep their places.
    expect([...PAPERDOLL_LAYERS].slice(0, 24)).toEqual([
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
    ]);
    expect(new Set(PAPERDOLL_LAYERS).size).toBe(PAPERDOLL_LAYERS.length);
    // The default draw orders list every later layer, so none is dropped when facing up.
    const later = PAPERDOLL_LAYERS.slice(24);
    for (const rule of DEFAULT_SPRITE_DEF.layer_order) {
      expect(rule.layers).toEqual(expect.arrayContaining([...later]));
    }
    expect(DEFAULT_SPRITE_DEF.layer_order.at(-1)!.layers).toEqual([...PAPERDOLL_LAYERS]);
  });

  it('marks wheelchairs, prostheses, shadows and wounds as NPC and effect parts', async () => {
    const kind = async (id: string, type: string) => {
      await json(`sheet_definitions/x/${id}.json`, {
        name: id,
        type_name: type,
        layer_1: { zPos: 1, male: `x/${id}/` },
        credits: [credit(`x/${id}`)],
      });
      await sheet(`x/${id}/walk.png`, 9, 4, [1, 2, 3]);
    };
    await kind('chair', 'wheelchair');
    await kind('hook', 'prosthesis_hand');
    await kind('shade', 'shadow');
    await kind('cut', 'wound_arm');
    await kind('scarf', 'neck');
    await run(['x/chair.json', 'x/hook.json', 'x/shade.json', 'x/cut.json', 'x/scarf.json'], 1, [
      'male',
    ]);
    const m = await manifestOf();
    expect(m.parts['lpc.male.chair']).toMatchObject({ slot: 'wheelchair', use: 'npc' });
    expect(m.parts['lpc.male.hook']).toMatchObject({ slot: 'prosthesis_hand', use: 'npc' });
    expect(m.parts['lpc.male.shade']).toMatchObject({ slot: 'shadow', use: 'effect' });
    expect(m.parts['lpc.male.cut']).toMatchObject({ slot: 'wound_arm', use: 'effect' });
    // What a player wears has no mark.
    expect(m.parts['lpc.male.scarf']!.use).toBeUndefined();
  });

  it('draws a face with the eye colour too: one part per head, over skin and eye palettes', async () => {
    await json('palette_definitions/eye/meta_eye.json', { default: 'ulpc', base: 'blue' });
    await json('palette_definitions/eye/eye_ulpc.json', {
      blue: ['#0000AA'],
      green: ['#00AA00'],
    });
    await json('sheet_definitions/head/faces/face_neutral.json', {
      name: 'Neutral',
      type_name: 'expression',
      replace_in_path: { head: { Human_Male: 'male', Human_Female: 'female' } },
      layer_1: { zPos: 101, male: 'head/faces/${head}/neutral/' },
      recolors: {
        color_1: { material: 'body', palettes: ['ulpc'] },
        color_2: { type_name: 'eyes', material: 'eye', palettes: ['ulpc'] },
      },
      credits: [credit('head/faces')],
    });
    await sheet('head/faces/male/neutral/walk.png', 9, 4, [170, 0, 0]);
    await sheet('head/faces/female/neutral/walk.png', 9, 4, [171, 0, 0]);
    await run(['head/faces/face_neutral.json'], 1, ['male']);
    const m = await manifestOf();
    expect(Object.keys(m.parts).sort()).toEqual([
      'lpc.male.face_neutral.female',
      'lpc.male.face_neutral.male',
    ]);
    const face = m.parts['lpc.male.face_neutral.male']!;
    expect(face).toMatchObject({
      slot: 'expression',
      material: 'body+eye',
      name: 'Neutral (male)',
    });
    expect(m.materials['body+eye']).toEqual({
      base: 'body.light+eye.blue',
      palettes: [
        'body.light+eye.blue',
        'body.light+eye.green',
        'body.dark+eye.blue',
        'body.dark+eye.green',
      ],
    });
    // Both colours are replaced: the ramp is the skin's base palette and the eyes' in a row.
    expect(face.ramp).toEqual(['#aa0000', '#bb0000', '#0000aa']);
    expect(m.palettes['body.light']).toEqual(['#aa0000', '#bb0000']);
    expect(m.palettes['eye.blue']).toEqual(['#0000aa']);
  });

  it('writes an index, a parts file for each body type and layer, and each part picture', async () => {
    await run(['body/body.json', 'weapons/dagger.json'], 1, ['male', 'child', 'female']);
    const index = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8')) as LpcManifest;
    expect(index.version).toBe(2);
    expect(index.parts).toEqual({});
    // Only the body types that have parts; children are for NPC looks.
    expect(Object.keys(index.bodyTypes!)).toEqual(['male']);
    expect(index.bodyTypes!.male!.slots).toEqual({
      body: { file: 'parts/male/body.json', parts: 1 },
      weapon_main: { file: 'parts/male/weapon_main.json', parts: 1 },
    });
    const file = JSON.parse(
      await readFile(join(out, 'parts/male/weapon_main.json'), 'utf8'),
    ) as LpcPartsFile;
    expect(file).toMatchObject({ version: 2, bodyType: 'male', slot: 'weapon_main' });
    // Packed: no layer or body type per part, one-animation sheets named once.
    const packed = file.parts['lpc.male.dagger.steel']!;
    expect(packed).not.toHaveProperty('slot');
    expect(packed).not.toHaveProperty('bodyType');
    const m = await manifestOf();
    // The file's credit lines are its own; the merged manifest's are numbered across files.
    const unpacked = unpackLpcPart(packed, file);
    expect({ ...unpacked, credits: unpacked.credits.map((i) => file.credits[i]) }).toEqual({
      ...m.parts['lpc.male.dagger.steel']!,
      credits: m.parts['lpc.male.dagger.steel']!.credits.map((i) => m.credits[i]),
    });
    expect(
      packLpcPart(
        { ...unpacked, credits: unpacked.credits },
        file.animationSets.map((x) => [...x]),
      ),
    ).toEqual(packed);
    // Item icons: the front-most plain sheet of each part.
    const icons = JSON.parse(await readFile(join(out, 'parts/male/icons.json'), 'utf8'));
    expect(icons['lpc.male.dagger.steel']).toBe('sheets/male/dagger.steel/layer_1.png');
    const child = await run(['body/body.json'], 1, ['child']);
    expect(child.parts).toBe(0);
  });

  it('writes the same files on worker threads as in one thread', async () => {
    // Enough sheets to be shared out: 40 colours of one weapon.
    const variants = Array.from({ length: 40 }, (_, i) => `c${i}`);
    await json('sheet_definitions/weapons/dagger.json', {
      name: 'Dagger',
      type_name: 'weapon',
      layer_1: { zPos: 140, male: 'weapon/dagger/' },
      variants,
      credits: [credit('weapon/dagger')],
    });
    for (const v of variants) await sheet(`weapon/dagger/slash/${v}.png`, 6, 4, [200, 9, 9]);
    const snapshot = async (dir: string) => {
      const files: Record<string, string> = {};
      const walk = (d: string) => {
        for (const e of readdirSync(d, { withFileTypes: true })) {
          const path = join(d, e.name);
          if (e.isDirectory()) walk(path);
          else {
            files[path.slice(dir.length)] = createHash('sha256')
              .update(readFileSync(path))
              .digest('hex');
          }
        }
      };
      walk(dir);
      return files;
    };
    const one = await importLpc({
      source: src,
      out,
      selection: { bodyTypes: ['male'], items: ['weapons/dagger.json'], variants: 99 },
      commit: 'abc',
      threads: 1,
    });
    const first = await snapshot(out);
    const many = await importLpc({
      source: src,
      out,
      selection: { bodyTypes: ['male'], items: ['weapons/dagger.json'], variants: 99 },
      commit: 'abc',
      threads: 3,
    });
    expect(many).toEqual(one);
    expect(one.sheets).toBe(40);
    expect(await snapshot(out)).toEqual(first);
  }, 60_000);
});

/**
 * The pixels of a sheet this importer wrote (an indexed PNG, no row filters), read fast
 * enough to check thousands of sheets; any other PNG is read the slow way.
 */
function readSheetPixels(path: string): { width: number; height: number; data: Buffer } {
  const file = readFileSync(path);
  if (file[25] !== 3) return PNG.sync.read(file);
  const depth = file[24]!;
  const width = file.readUInt32BE(16);
  const height = file.readUInt32BE(20);
  let palette = Buffer.alloc(0);
  let alpha = Buffer.alloc(0);
  const idat: Buffer[] = [];
  for (let pos = 8; pos < file.length;) {
    const len = file.readUInt32BE(pos);
    const type = file.toString('ascii', pos + 4, pos + 8);
    const body = file.subarray(pos + 8, pos + 8 + len);
    if (type === 'PLTE') palette = body;
    else if (type === 'tRNS') alpha = body;
    else if (type === 'IDAT') idat.push(body);
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const colors = new Uint32Array(palette.length / 3);
  const bytes = Buffer.alloc(4);
  colors.forEach((_, i) => {
    bytes.set([palette[i * 3]!, palette[i * 3 + 1]!, palette[i * 3 + 2]!, alpha[i] ?? 255]);
    colors[i] = bytes.readUInt32LE(0);
  });
  const stride = Math.ceil((width * depth) / 8);
  const out = Buffer.alloc(width * height * 4);
  const words = new Uint32Array(out.buffer, out.byteOffset, width * height);
  const mask = (1 << depth) - 1;
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1);
    if (raw[row] !== 0) return PNG.sync.read(file);
    for (let x = 0; x < width; x++) {
      const byte = raw[row + 1 + Math.floor((x * depth) / 8)]!;
      words[y * width + x] = colors[(byte >> (8 - depth - ((x * depth) % 8))) & mask]!;
    }
  }
  return { width, height, data: out };
}

/** The library the game ships (B2.10, B2.20, B2.16b), as committed. */
describe('the committed LPC library', () => {
  const dir = resolve(import.meta.dirname, '../../packages/client-web/public/assets/lpc');
  const index = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as LpcManifest;
  /** Every body type's parts: all 18,000 or so. */
  const all = readLpcManifest('all');
  const m = all;
  const starter = JSON.parse(
    readFileSync(join(import.meta.dirname, 'starter.json'), 'utf8'),
  ) as Selection;
  const defs = (starter.items as Exclude<Selection['items'], 'all'>).map((i) =>
    typeof i === 'string' ? i : i.def,
  );
  const MONSTER_DEFS =
    /^(head\/heads\/(beast|fantasy|farm|reptile|undead)|body\/(special|lizard|tails|wings)|head\/(appendages|furry_ears))\//;

  it('has every body type the generator draws, children for NPC looks only', () => {
    expect(Object.keys(index.bodyTypes!).sort()).toEqual([
      'child',
      'female',
      'male',
      'muscular',
      'pregnant',
      'teen',
    ]);
    expect(index.bodyTypes!.child!.npcOnly).toBe(true);
    for (const body of ['male', 'female', 'muscular', 'teen', 'pregnant']) {
      expect(index.bodyTypes![body]!.npcOnly, body).toBeUndefined();
    }
    // The index is small: a client reads it at start, and parts files only as it wears them.
    expect(statSync(join(dir, 'manifest.json')).size).toBeLessThan(120_000);
    expect(Object.keys(index.parts)).toEqual([]);
    expect(Object.keys(m.parts).length).toBeGreaterThan(15_000);
    // Faces, eyebrows, noses, backpacks, trimmed hats: their own layers, in every body type
    // that has them.
    for (const layer of ['expression', 'eyebrows', 'nose', 'backpack', 'hat_trim', 'earrings']) {
      expect(index.bodyTypes!.male!.slots[layer]?.parts, layer).toBeGreaterThan(0);
    }
  });

  it('has every monster head, body, tail, wing, horn and ear for male and female bodies', () => {
    const monsters = defs.filter((d) => MONSTER_DEFS.test(d));
    expect(monsters).toHaveLength(52);
    for (const def of monsters) {
      const id = basename(def, '.json');
      for (const body of ['male', 'female']) {
        const parts = Object.keys(m.parts).filter(
          (p) => p === `lpc.${body}.${id}` || p.startsWith(`lpc.${body}.${id}.`),
        );
        expect(parts.length, `${def} ${body}`).toBeGreaterThan(0);
        for (const p of parts) {
          expect(isMonsterPart(p), p).toBe(true);
          expect(m.parts[p]!.animations, p).toEqual(expect.arrayContaining(['walk', 'hurt']));
        }
      }
    }
    // Child heads are there now, for NPC looks.
    expect(Object.keys(m.parts).some((p) => p.startsWith('lpc.child.heads_human_child'))).toBe(
      true,
    );
  });

  it('knows monster parts by id: non-human heads and bodies, and whatever sits on a monster layer', () => {
    const monsterLayers = new Set<string>(MONSTER_LAYERS);
    for (const [id, part] of Object.entries(m.parts)) {
      const human =
        !monsterLayers.has(part.slot) &&
        !(part.slot === 'head' && !id.includes('.heads_human_')) &&
        !(part.slot === 'body' && !id.endsWith('.body'));
      expect(isMonsterPart(id), id).toBe(!human);
    }
    expect(isMonsterPart('lpc.{body}.heads_human_{body}')).toBe(false);
    expect(isMonsterPart('lpc.{body}.heads_orc_male')).toBe(true);
    // Every generator type the monster parts use has a slot, and the slots are layers.
    for (const type of ['tail', 'wings', 'horns', 'fins']) {
      expect(monsterLayers.has(SLOT_BY_TYPE[type]!), type).toBe(true);
    }
    for (const slot of Object.values(FURRY_EAR_SLOTS)) expect(monsterLayers.has(slot)).toBe(true);
    // The human and elf ears share the furry side ears' type and prefix, but are neither.
    expect(SLOT_BY_TYPE.ears).toBeUndefined();
    expect(slotOf('head/ears/head_ears_elven.json', 'ears')).toBe('human_ears');
    expect(slotOf('head/furry_ears/side/head_ears_lykon.json', 'ears')).toBe('ears');
    for (const ears of ['elven', 'big', 'long', 'medium', 'down', 'hang', 'dragon']) {
      expect(isMonsterPart(`lpc.{body}.head_ears_${ears}`), ears).toBe(false);
    }
  });

  it("credits each monster part's artists, as the generator does", () => {
    const authors = (id: string) => m.parts[id]!.credits.flatMap((i) => m.credits[i]!.authors);
    expect(authors('lpc.male.body_skeleton')).toEqual(
      expect.arrayContaining([
        'bluecarrot16',
        'Napsio',
        'JaidynReiman',
        'Johannes Sjölund (wulax)',
      ]),
    );
    expect(authors('lpc.female.heads_orc_male')).toEqual(
      expect.arrayContaining([
        'bluecarrot16',
        'Matthew Krohn (makrohn)',
        'Stephen Challener (Redshrike)',
      ]),
    );
    expect(authors('lpc.muscular.heads_minotaur')).toEqual(
      expect.arrayContaining(['Evert', 'Nila122', 'Daniel Eddeland (daneeklu)']),
    );
    expect(authors('lpc.male.tail_wolf.fur_grey')).toEqual(['JaidynReiman']);
    expect(authors('lpc.male.wings_lunar.lunar')).toEqual(['The Foreman']);
    expect(authors('lpc.male.head_horns_curled')).toEqual(['Nila122']);
    // Every sheet of every part is credited: the import stops without it.
    for (const [id, part] of Object.entries(m.parts)) {
      expect(part.credits.length, id).toBeGreaterThan(0);
      for (const i of part.credits) {
        expect(m.credits[i]!.authors.length, id).toBeGreaterThan(0);
        expect(m.credits[i]!.licenses.length, id).toBeGreaterThan(0);
      }
    }
    const credits = readFileSync(join(dir, 'CREDITS.md'), 'utf8');
    expect(credits).toContain('## Minotaur, muscular (`lpc.muscular.heads_minotaur`)');
    expect(credits).toContain('## Skeleton, female (`lpc.female.body_skeleton`)');
    expect(credits.match(/^## /gm)!.length).toBe(Object.keys(m.parts).length);
  });

  it('draws no attack a body cannot play, and stays a size the repository can hold', () => {
    const body = (p: { bodyType: string }) => m.parts[`lpc.${p.bodyType}.body`];
    expect(m.parts['lpc.muscular.body']!.animations).not.toContain('shoot');
    // No weapon or shield attacks with an animation its body type's body has no art for:
    // the body would not draw.
    const attacks = DEFAULT_SPRITE_DEF.animations.filter((a) => a.armed).map((a) => a.name);
    for (const [id, part] of Object.entries(m.parts)) {
      if (!['weapon_main', 'weapon_off', 'shield'].includes(part.slot)) continue;
      const animations = body(part)?.animations;
      if (!animations) continue;
      for (const a of part.animations.filter((x) => attacks.includes(x))) {
        // The generator's own bow for a body it draws no shooting for is the exception.
        if (!animations.includes(a)) expect(a, id).toBe('shoot');
      }
    }
    // Every sheet the manifest names exists, and the whole library stays under 400 MB.
    let bytes = 0;
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(d, e.name));
        else bytes += statSync(join(d, e.name)).size;
      }
    };
    walk(dir);
    expect(bytes).toBeLessThan(400 * 1024 * 1024);
    for (const part of Object.values(m.parts)) {
      for (const l of part.layers) expect(existsSync(join(dir, l.sheet)), l.sheet).toBe(true);
    }
  });

  it('draws every part it had before from the same art (ids and pixels)', () => {
    const golden = JSON.parse(
      readFileSync(join(import.meta.dirname, 'golden-parts.json'), 'utf8'),
    ) as Record<string, string>;
    expect(Object.keys(golden)).toHaveLength(386);
    const stale: string[] = [];
    for (const [id, hash] of Object.entries(golden)) {
      const p = m.parts[id];
      if (!p) {
        stale.push(`${id} is gone`);
        continue;
      }
      const h = createHash('sha256');
      h.update(
        JSON.stringify([p.slot, p.bodyType, p.material ?? null, p.ramp ?? null, p.animations]),
      );
      for (const l of p.layers) {
        const png = readSheetPixels(join(dir, l.sheet));
        h.update(
          JSON.stringify([l.z, l.frameSize ?? null, l.animation ?? null, png.width, png.height]),
        );
        h.update(png.data);
      }
      if (h.digest('hex').slice(0, 16) !== hash) stale.push(`${id} changed`);
    }
    expect(stale).toEqual([]);
  }, 120_000);

  it('reads sheets fast the same way the slow reader does', () => {
    const sheets = Object.values(m.parts)
      .filter((_, i) => i % 400 === 0)
      .flatMap((p) => p.layers.map((l) => l.sheet));
    expect(sheets.length).toBeGreaterThan(40);
    for (const sheet of sheets) {
      const fast = readSheetPixels(join(dir, sheet));
      const slow = PNG.sync.read(readFileSync(join(dir, sheet)));
      expect([fast.width, fast.height], sheet).toEqual([slow.width, slow.height]);
      expect(fast.data.equals(slow.data), sheet).toBe(true);
    }
  });

  it('imports every generator item with art for a body type, or lists it with the reason', () => {
    const skipped = JSON.parse(readFileSync(join(dir, 'skipped.json'), 'utf8')) as SkippedFile;
    const source = process.env.LPC_SOURCE ?? CHECKOUT;
    if (!existsSync(join(source, 'sheet_definitions'))) {
      // No checkout here (CI): the list in the repository still has to be complete.
      expect(skipped.items.every((i) => i.reason.length > 10)).toBe(true);
      return;
    }
    const sheets = join(source, 'spritesheets');
    const walkDefs = (d: string, out: string[] = []): string[] => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walkDefs(join(d, e.name), out);
        else if (e.name.endsWith('.json') && !e.name.startsWith('meta_')) out.push(join(d, e.name));
      }
      return out;
    };
    /** Whether a folder or file of the checkout holds art for one of the preset's animations. */
    const hasArt = (path: string, custom: boolean): boolean => {
      const options = [path]
        .flatMap((p) =>
          p.includes('${')
            ? ['male', 'female', 'elderly'].map((h) => p.replace('${head}', h))
            : [p],
        )
        .filter(Boolean);
      return options.some((p) => {
        if (custom) {
          return (
            existsSync(join(sheets, `${p.replace(/\/+$/, '')}.png`)) || existsSync(join(sheets, p))
          );
        }
        return ['spellcast', 'thrust', 'walk', 'slash', 'shoot', 'hurt'].some(
          (a) => existsSync(join(sheets, `${p}${a}.png`)) || existsSync(join(sheets, `${p}${a}`)),
        );
      });
    };
    const missing: string[] = [];
    let items = 0;
    for (const file of walkDefs(join(source, 'sheet_definitions'))) {
      const def = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      const rel = relative(join(source, 'sheet_definitions'), file).replaceAll('\\', '/');
      const id = basename(file, '.json');
      for (const body of Object.keys(index.bodyTypes!)) {
        const layers = Object.entries(def).filter(
          ([k, v]) =>
            /^layer_\d+$/.test(k) && typeof (v as Record<string, unknown>)[body] === 'string',
        ) as [string, Record<string, unknown>][];
        const art = layers.some(([, l]) =>
          l.custom_animation
            ? Object.hasOwn(BIG_ANIMATIONS, String(l.custom_animation)) &&
              hasArt(String(l[body]), true)
            : hasArt(String(l[body]), false),
        );
        if (!art) continue;
        items++;
        const has = Object.keys(m.parts).some(
          (p) => p.startsWith(`lpc.${body}.${id}.`) || p === `lpc.${body}.${id}`,
        );
        const listed = skipped.items.some(
          (i) => i.def === rel && (!i.bodyType || i.bodyType === body),
        );
        if (!has && !listed) missing.push(`${rel} (${body})`);
      }
    }
    expect(items).toBeGreaterThan(2500);
    expect(missing).toEqual([]);
    // What is listed has a reason, and a real file.
    for (const i of skipped.items) {
      expect(i.reason.length, i.def).toBeGreaterThan(10);
      expect(existsSync(join(source, 'sheet_definitions', i.def)), i.def).toBe(true);
    }
  }, 120_000);
});

describe('LPC importer: review fixes', () => {
  it('leaves a mask layer out (the generator erases the body with it) and lists it', async () => {
    await json('sheet_definitions/body/peg.json', {
      name: 'Peg leg',
      type_name: 'shield',
      layer_1: { zPos: 100, is_mask: true, male: 'peg/mask/' },
      layer_2: { zPos: 60, male: 'peg/leg/' },
      credits: [credit('peg')],
    });
    await sheet('peg/mask/walk.png', 9, 4, [255, 44, 230]);
    await sheet('peg/leg/walk.png', 9, 4, [10, 10, 10]);
    await run(['body/peg.json'], 1, ['male']);
    const m = await manifestOf();
    expect(m.parts['lpc.male.peg']!.layers).toHaveLength(1);
    expect(m.parts['lpc.male.peg']!.layers[0]!.sheet).toContain('layer_2');
    const skipped = await skippedOf();
    expect(skipped.layers).toEqual([
      expect.objectContaining({ def: 'body/peg.json', layer: 'layer_1' }),
    ]);
    expect(skipped.layers[0]!.reason).toMatch(/mask/);
  });

  it('lists a layer whose named art the checkout lacks, though the item imports', async () => {
    await json('sheet_definitions/body/trimmed.json', {
      name: 'Trimmed',
      type_name: 'shield',
      layer_1: { zPos: 100, male: 'trim/shield/' },
      layer_2: { zPos: 101, male: 'trim/shield_trim/' },
      credits: [credit('trim')],
    });
    await sheet('trim/shield/walk.png', 9, 4, [1, 2, 3]);
    await run(['body/trimmed.json'], 1, ['male']);
    expect((await manifestOf()).parts['lpc.male.trimmed']).toBeDefined();
    expect((await skippedOf()).layers).toEqual([
      expect.objectContaining({ def: 'body/trimmed.json', bodyType: 'male', layer: 'layer_2' }),
    ]);
  });

  it('keeps the old art when the import stops for a missing credit', async () => {
    await run(['body/body.json'], 1, ['male']);
    const before = readdirSync(join(out, 'sheets', 'male'));
    expect(before.length).toBeGreaterThan(0);
    const oldManifest = await readFile(join(out, 'manifest.json'), 'utf8');
    await json('sheet_definitions/body/body.json', {
      name: 'Body',
      type_name: 'body',
      layer_1: { zPos: 10, male: 'body/male/' },
      credits: [credit('body/female')],
    });
    await expect(run(['body/body.json'], 1, ['male'])).rejects.toThrow(/no credit line/);
    expect(readdirSync(join(out, 'sheets', 'male'))).toEqual(before);
    expect(await readFile(join(out, 'manifest.json'), 'utf8')).toBe(oldManifest);
  });

  it('imports every palette version of a material, keeping the default version ids', async () => {
    await json('palette_definitions/body/body_lpcr.json', {
      light: ['#AA0000', '#BB0000'], // the same as ulpc: not repeated
      dark: ['#999999', '#888888'], // another colour under a known name
      ivory: ['#FFFFF0', '#EEEEE0'], // a new name
    });
    await run(['body/body.json'], 1, ['male']);
    const m = await manifestOf();
    expect(m.materials['body']!.palettes).toEqual([
      'body.light',
      'body.dark',
      'body.lpcr.dark',
      'body.ivory',
    ]);
    expect(m.palettes['body.dark']).toEqual(['#110000', '#220000']);
    expect(m.palettes['body.lpcr.dark']).toEqual(['#999999', '#888888']);
    expect(m.palettes['body.ivory']).toEqual(['#fffff0', '#eeeee0']);
  });

  it('lists the colour slots after the first that nothing recolours', async () => {
    await json('palette_definitions/cloth/meta_cloth.json', { default: 'ulpc', base: 'white' });
    await json('palette_definitions/cloth/cloth_ulpc.json', { white: ['#ffffff', '#eeeeee'] });
    await json('sheet_definitions/body/pigtail.json', {
      name: 'Pigtail',
      type_name: 'hair',
      layer_1: { zPos: 120, male: 'pigtail/' },
      recolors: {
        color_1: { material: 'body', base: null },
        color_2: { material: 'cloth', source: ['#ff0000', '#00ff00'] },
      },
      credits: [credit('pigtail')],
    });
    await sheet('pigtail/walk.png', 9, 4, [255, 0, 0]);
    await run(['body/pigtail.json'], 1, ['male']);
    expect((await skippedOf()).recolors).toEqual([
      expect.objectContaining({ def: 'body/pigtail.json', slot: 'color_2', material: 'cloth' }),
    ]);
  });
});
