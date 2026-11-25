import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readLpcManifest } from '../../../tests/support/lpc.js';
import {
  blitFrame,
  CharacterLayer,
  composeFrame,
  createLpcLibrary,
  DEFAULT_PRESET,
  lpcSheetFinder,
  needsOversize,
  Raster,
  type Look,
  type RasterLoader,
} from '../src/index.js';
import { diskLoader, LPC_DIR, lpcManifest } from './lpc.js';

/** The game's own LPC art (B2.10): the manifest and the sheets as committed. */
const manifest = lpcManifest();
const BODY = 'lpc.male.body';
const CAPE = 'lpc.male.cape_solid';
const SWORD = 'lpc.male.weapon_sword_longsword.longsword';

const pixels = (r: Raster) => [...r.pixels];
const pixel = (r: Raster, x: number, y: number) => [
  ...r.pixels.subarray((y * r.width + x) * 4, (y * r.width + x) * 4 + 4),
];

/** Reads the real sheets from disk, recording requests; nothing arrives until released. */
function gated(fail: string[] = []) {
  const requested: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const load: RasterLoader = async (url) => {
    requested.push(url);
    await gate;
    if (fail.some((f) => url.endsWith(f))) throw new Error(`404 ${url}`);
    return diskLoader(url);
  };
  return { load, requested, release };
}

const library = (load: RasterLoader) =>
  createLpcLibrary(manifest, DEFAULT_PRESET, {
    baseUrl: '/assets/lpc',
    load,
    loadJson: async (url) =>
      JSON.parse(readFileSync(resolve(LPC_DIR, url.replace('/assets/lpc/', '')), 'utf8')),
  });

const sheetsOf = (...parts: string[]) =>
  parts.flatMap((p) => manifest.parts[p]!.layers.map((l) => `/assets/lpc/${l.sheet}`)).sort();

const look: Look = {
  body: { part: BODY, palette: 'body.olive' },
  cape_back: { part: CAPE, palette: 'cloth.red' },
};

/** Counts pixels where `top` is opaque and `frame` shows exactly what `top` shows. */
function covers(frame: Raster, top: Raster): { opaque: number; same: number } {
  let opaque = 0;
  let same = 0;
  for (let y = 0; y < top.height; y++) {
    for (let x = 0; x < top.width; x++) {
      if (top.alpha(x, y) !== 255) continue;
      opaque++;
      if (pixel(frame, x, y).join() === pixel(top, x, y).join()) same++;
    }
  }
  return { opaque, same };
}

describe('palette ramps', () => {
  it("recolours an LPC material's ramp, within 1 per channel, and keeps other colours", () => {
    const lib = library(diskLoader);
    const ramp = lib.part(BODY)!.ramp!;
    const bronze = lib.palette('body.bronze')!;
    const [r1, g1, b1] = ramp[1]!;
    const src = new Raster(3, 1);
    src.set(0, 0, [ramp[0]![0], ramp[0]![1], ramp[0]![2], 255]);
    src.set(1, 0, [Math.min(255, r1 + 1), g1, Math.max(0, b1 - 1), 255]); // one off ramp[1]
    src.set(2, 0, [3, 250, 7, 255]); // not in the ramp
    const out = new Raster(3, 1);
    blitFrame(out, src, 0, 0, 3, 1, bronze, ramp);
    expect([pixel(out, 0, 0), pixel(out, 1, 0), pixel(out, 2, 0)]).toEqual([
      [...bronze[0]!.slice(0, 3), 255],
      [...bronze[1]!.slice(0, 3), 255],
      [3, 250, 7, 255],
    ]);
  });
});

describe('LPC library', () => {
  it('loads sheets on demand and is ready once they are in', async () => {
    const l = gated();
    const lib = library(l.load);
    expect(lib.ready!(look)).toBe(false);
    const prepared = lib.prepare!(look);
    void lib.prepare!(look); // a second request shares the loads
    l.release();
    await prepared;
    expect([...l.requested].sort()).toEqual(sheetsOf(BODY, CAPE));
    expect(lib.ready!(look)).toBe(true);
    expect(lib.partsFor('body', 'male')).toEqual([
      BODY,
      'lpc.male.body_skeleton',
      'lpc.male.body_zombie.zombie',
    ]);
    // Monster parts (B2.20) on their own layers, and the muscular body type.
    expect(lib.partsFor('tail', 'male')).toContain('lpc.male.tail_wolf.fur_grey');
    expect(lib.partsFor('wings', 'female')).toContain('lpc.female.wings_bat.black');
    expect(lib.partsFor('body', 'muscular')).toEqual(['lpc.muscular.body']);
    expect(lib.palettesFor(BODY)).toEqual(manifest.materials.body!.palettes);
    expect(lib.palettesFor(CAPE)).toEqual(manifest.materials.cloth!.palettes);
    // Pre-coloured parts take no palette.
    expect(lib.palettesFor('lpc.male.shield_round.brown')).toEqual([]);
  });

  it('draws layers by depth and recolours from the material base palette', async () => {
    const lib = library(diskLoader);
    await lib.prepare!(look);
    const frame = (l: Look, animation = 'walk', f = 0) =>
      composeFrame(l, lib, DEFAULT_PRESET, animation, 'down', f);
    // The base palette is the colours the sheets are drawn in: recolouring with it is a no-op.
    const plain = frame({ body: { part: BODY } });
    expect(pixels(frame({ body: { part: BODY, palette: manifest.materials.body!.base } }))).toEqual(
      pixels(plain),
    );
    expect(pixels(frame({ body: look.body }))).not.toEqual(pixels(plain));
    // The cape's front layer (z 85) covers the body (z 10) wherever the cape shows in front.
    const full = frame(look);
    const capeOnly = frame({ cape_back: look.cape_back });
    const bodyOnly = frame({ body: look.body });
    let front = 0;
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        if (capeOnly.alpha(x, y) !== 255 || bodyOnly.alpha(x, y) !== 255) continue;
        if (pixel(full, x, y).join() === pixel(capeOnly, x, y).join()) front++;
      }
    }
    expect(front).toBeGreaterThan(0);
  });

  it('bakes a swing with big LPC layers on the big frame, and keeps them out of walking', async () => {
    const lib = library(diskLoader);
    const armed: Look = { body: look.body, weapon_main: { part: SWORD } };
    await lib.prepare!(armed);
    expect(needsOversize(armed, lib, DEFAULT_PRESET, 'slash', 'down')).toBe(true);
    expect(needsOversize(armed, lib, DEFAULT_PRESET, 'walk', 'down')).toBe(false);
    const big = lib.part(SWORD)!.layers!.filter((l) => l.frame('slash', 'down', 0)?.w === 192);
    expect(big).toHaveLength(2); // behind the body and in front of it
    for (const l of big) expect(l.frame('walk', 'down', 0)).toBeUndefined();
    // Mid-swing the blade in front of the body hides some of it.
    const swing = composeFrame(armed, lib, DEFAULT_PRESET, 'slash', 'down', 4, 192);
    const body = composeFrame({ body: look.body }, lib, DEFAULT_PRESET, 'slash', 'down', 4, 192);
    const { opaque, same } = covers(swing, body);
    expect(same).toBeLessThan(opaque);
  });

  it('plays LPC idle and run from their own sheets, and falls back where a part has none', async () => {
    const lib = library(diskLoader);
    await lib.prepare!(look);
    const frame = (l: Look, animation: string, f: number) =>
      pixels(composeFrame(l, lib, DEFAULT_PRESET, animation, 'down', f));
    const body = { body: look.body };
    const cape = { cape_back: look.cape_back };
    // The body has its own idle and run art, so neither looks like walking.
    expect(frame(body, 'idle', 0)).not.toEqual(frame(body, 'walk', 0));
    expect(frame(body, 'run', 3)).not.toEqual(frame(body, 'walk', 3));
    // The cape has no run art: it falls back to its walk; nor combat idle: it plays idle.
    expect(frame(cape, 'run', 3)).toEqual(frame(cape, 'walk', 3));
    expect(frame(cape, 'combat_idle', 2)).toEqual(frame(cape, 'idle', 2));
  });

  it('treats a sheet that fails to load as empty instead of waiting forever', async () => {
    const walkSheet = manifest.parts[BODY]!.layers[0]!.sheet;
    const l = gated([walkSheet]);
    const lib = library(l.load);
    const warn = console.warn;
    console.warn = () => {};
    try {
      l.release();
      await lib.prepare!({ body: look.body });
    } finally {
      console.warn = warn;
    }
    expect(lib.ready!({ body: look.body })).toBe(true);
    expect(lib.part(BODY)!.layers![0]!.frame('walk', 'down', 0)).toBeUndefined();
  });

  it('bakes a character only after its sheets have loaded', async () => {
    const l = gated();
    const lib = library(l.load);
    const layer = new CharacterLayer(DEFAULT_PRESET, lib);
    layer.add({ look, x: 0, y: 0, z: 0, direction: 'down', animation: 'walk' });
    layer.update(16);
    expect(layer.baker.bakes).toBe(0);
    l.release();
    await lib.prepare!(look);
    await Promise.resolve();
    for (let i = 0; i < 100 && layer.pendingBakes > 0; i++) layer.update(16);
    expect(layer.baker.bakes).toBe(1);
    layer.dispose();
  });
});

/** The split manifest (B2.16b): an index, and parts files loaded as looks wear them. */
describe('LPC library over a split manifest', () => {
  const readFile = (url: string) =>
    JSON.parse(readFileSync(resolve(LPC_DIR, url.replace('/assets/lpc/', '')), 'utf8'));
  const split = () => {
    const index = readLpcManifest([]);
    const requested: string[] = [];
    const loadJson = async (url: string) => {
      requested.push(url);
      return readFile(url);
    };
    const sheets: string[] = [];
    const load: RasterLoader = (url) => (sheets.push(url), diskLoader(url));
    const lib = createLpcLibrary(index, DEFAULT_PRESET, {
      baseUrl: '/assets/lpc/',
      load,
      loadJson,
    });
    return { index, lib, requested, sheets };
  };
  const dressed: Look = {
    body: { part: BODY, palette: 'body.light' },
    hair_front: { part: 'lpc.male.hair_plain', palette: 'hair.black' },
  };

  it('starts with no parts, and loads only the parts files and sheets a look wears', async () => {
    const { index, lib, requested, sheets } = split();
    expect(Object.keys(index.parts)).toEqual([]);
    expect(lib.part(BODY)).toBeUndefined();
    expect(lib.ready(dressed)).toBe(false);
    await lib.prepare(dressed);
    expect(requested.sort()).toEqual([
      '/assets/lpc/parts/male/body.json',
      '/assets/lpc/parts/male/hair_front.json',
    ]);
    // Only the sheets of the two parts, not of the thousands next to them.
    expect(sheets.sort()).toEqual(
      ['lpc.male.body', 'lpc.male.hair_plain']
        .flatMap((p) => index.parts[p]!.layers.map((l) => `/assets/lpc/${l.sheet}`))
        .sort(),
    );
    expect(lib.ready(dressed)).toBe(true);
    expect(lib.part(BODY)).toBeDefined();
    // A second look asks for nothing it has.
    await lib.prepare(dressed);
    expect(requested).toHaveLength(2);
  });

  it('draws the same pixels as a manifest with the parts in it', async () => {
    const { lib } = split();
    await lib.prepare(dressed);
    const whole = createLpcLibrary(manifest, DEFAULT_PRESET, {
      baseUrl: '/assets/lpc/',
      load: diskLoader,
      loadJson: async (url) => readFile(url),
    });
    await whole.prepare(dressed);
    for (const direction of ['up', 'left', 'down', 'right'] as const) {
      const a = composeFrame(dressed, lib, DEFAULT_PRESET, 'walk', direction, 3);
      const b = composeFrame(dressed, whole, DEFAULT_PRESET, 'walk', direction, 3);
      expect(pixels(a)).toEqual(pixels(b));
    }
  });

  it('lists the parts of a layer once its file is loaded, without loading the others', async () => {
    const { lib, requested } = split();
    expect(lib.partsFor('hat', 'male')).toEqual([]);
    await lib.loadParts('male', ['hat']);
    expect(requested).toEqual(['/assets/lpc/parts/male/hat.json']);
    expect(lib.partsFor('hat', 'male').length).toBeGreaterThan(50);
    expect(lib.partsFor('torso', 'male')).toEqual([]);
    expect(lib.partsFor('hat', 'female')).toEqual([]);
    expect(lib.loadedParts()).toEqual([['male', 'hat']]);
    await lib.loadParts('male', ['hat']); // asked twice: fetched once
    expect(requested).toHaveLength(1);
  });

  it('shares loaded parts between libraries over one manifest (another sprite definition)', async () => {
    const { index, lib, requested } = split();
    await lib.prepare(dressed);
    const other = createLpcLibrary(index, DEFAULT_PRESET, {
      baseUrl: '/assets/lpc/',
      load: diskLoader,
      loadJson: async (url) => (requested.push(url), readFile(url)),
    });
    expect(other.part(BODY)).toBeDefined();
    await other.prepare(dressed);
    expect(requested).toHaveLength(2);
    expect(other.ready(dressed)).toBe(true);
  });

  it('tells a second library over one manifest that a missing part is missing, and ready', async () => {
    const { index, lib } = split();
    const absent: Look = { ...dressed, hair_front: { part: 'lpc.male.hair_no_such' } };
    await lib.prepare(absent);
    expect(lib.has('hair_front', 'lpc.male.hair_no_such')).toBe(false);
    const other = createLpcLibrary(index, DEFAULT_PRESET, {
      baseUrl: '/assets/lpc/',
      load: diskLoader,
      loadJson: async (url) => readFile(url),
    });
    await other.prepare(absent);
    expect(other.has('hair_front', 'lpc.male.hair_no_such')).toBe(false);
    expect(other.ready(absent)).toBe(true);
  });

  it('counts a parts file that fails as empty, so a look is ready and draws what it has', async () => {
    const index = readLpcManifest([]);
    const lib = createLpcLibrary(index, DEFAULT_PRESET, {
      baseUrl: '/assets/lpc/',
      load: diskLoader,
      loadJson: async (url) => {
        if (url.endsWith('hair_front.json')) throw new Error('404');
        return readFile(url);
      },
    });
    const warn = console.warn;
    const warned: unknown[] = [];
    console.warn = (...a) => void warned.push(a);
    try {
      await lib.prepare(dressed);
    } finally {
      console.warn = warn;
    }
    expect(warned).toHaveLength(1);
    expect(lib.ready(dressed)).toBe(true);
    expect(lib.part('lpc.male.hair_plain')).toBeUndefined();
    expect(lib.part(BODY)).toBeDefined();
  });

  it('finds an item picture without loading the manifest', async () => {
    const asked: string[] = [];
    const find = lpcSheetFinder('/assets/lpc', async (url) => (asked.push(url), readFile(url)));
    const sheet = await find('lpc.male.weapon_sword_dagger.dagger');
    expect(sheet).toMatch(/^\/assets\/lpc\/sheets\/male\/weapon_sword_dagger.*\.png$/);
    expect(await find('lpc.male.no_such_part')).toBeUndefined();
    expect(await find('item.potion')).toBeUndefined();
    expect(asked).toEqual(['/assets/lpc/parts/male/icons.json']);
  });
});

/** Faces and the rest of the generator's kinds (B2.16b), on one character. */
describe('a character wearing every new kind', () => {
  const m = readLpcManifest(['male'], undefined);
  const lib = createLpcLibrary(m, DEFAULT_PRESET, {
    baseUrl: '/assets/lpc/',
    load: diskLoader,
    loadJson: async (url) =>
      JSON.parse(readFileSync(resolve(LPC_DIR, url.replace('/assets/lpc/', '')), 'utf8')),
  });
  const first = (layer: string, filter = /./) =>
    lib.partsFor(layer as never, 'male').find((id) => filter.test(id))!;
  const worn = {
    body: { part: BODY, palette: 'body.light' },
    head: { part: 'lpc.male.heads_human_male', palette: 'body.light' },
    legs: { part: 'lpc.male.legs_pants', palette: 'cloth.brown' },
    torso: { part: 'lpc.male.torso_clothes_longsleeve', palette: 'cloth.blue' },
    glasses: { part: first('glasses') },
    eyebrows: { part: first('eyebrows'), palette: 'hair.black' },
    nose: { part: first('nose') },
    expression: { part: 'lpc.male.face_shock.male', palette: 'body.light+eye.blue' },
    earrings: { part: first('earrings') },
    backpack: { part: first('backpack') },
    hat: { part: 'lpc.male.hat_hood_cloth', palette: 'cloth.red' },
    hat_trim: { part: first('hat_trim') },
  } as Look;

  const draw = (look: Look, animation: string, direction: 'up' | 'left' | 'down' | 'right') =>
    composeFrame(look, lib, DEFAULT_PRESET, animation, direction, 0);
  const without = (layer: string): Look => {
    const l = { ...worn } as Record<string, unknown>;
    delete l[layer];
    return l as Look;
  };

  it('has parts for every new kind', () => {
    for (const layer of ['eyebrows', 'nose', 'expression', 'earrings', 'backpack', 'hat_trim']) {
      expect(lib.partsFor(layer as never, 'male').length, layer).toBeGreaterThan(0);
    }
    // A face with an eye colour has every skin and eye pair; a skin-only face has the skins.
    expect(lib.palettesFor('lpc.male.face_shock.male').length).toBeGreaterThan(100);
    expect(lib.palettesFor('lpc.male.face_happy.male')).toEqual(manifest.materials.body!.palettes);
  });

  it('draws each in the directions it shows from, in every animation', async () => {
    await lib.prepare(worn);
    // The things on the face show from the front, a backpack from behind. An earring may be
    // hidden behind the head from some sides, so it only has to show from one of them.
    const front: Record<string, ('up' | 'left' | 'down' | 'right')[]> = {
      glasses: ['down'],
      eyebrows: ['down'],
      nose: ['down'],
      expression: ['down'],
      backpack: ['up'],
    };
    const somewhere = ['earrings', 'hat_trim'];
    for (const animation of ['walk', 'idle', 'slash', 'spellcast', 'hurt']) {
      // A backpack is out of sight of the camera while the character is hurt and falling.
      const strict = animation !== 'hurt';
      const changes = (layer: string, direction: 'up' | 'left' | 'down' | 'right') =>
        pixels(draw(worn, animation, direction)).join() !==
        pixels(draw(without(layer), animation, direction)).join();
      for (const direction of ['up', 'left', 'down', 'right'] as const) {
        const all = draw(worn, animation, direction);
        expect(
          all.pixels.some((v, i) => i % 4 === 3 && v > 0),
          `${animation} ${direction}`,
        ).toBe(true);
      }
      for (const [layer, directions] of Object.entries(front)) {
        const part = lib.part(worn[layer as keyof Look]!.part)!;
        // Some layers draw nothing in some animations: the frame can only differ where the
        // layer has art.
        if (!part.layers!.some((l) => l.frame(animation, directions[0]!, 0))) continue;
        for (const direction of strict || layer !== 'backpack' ? directions : []) {
          expect(changes(layer, direction), `${layer} ${animation} ${direction}`).toBe(true);
        }
      }
      for (const layer of somewhere) {
        const part = lib.part(worn[layer as keyof Look]!.part)!;
        if (!part.layers!.some((l) => l.frame(animation, 'down', 0))) continue;
        const shown = (['up', 'left', 'down', 'right'] as const).filter((d) => changes(layer, d));
        expect(shown.length, `${layer} ${animation}`).toBeGreaterThan(0);
      }
    }
  });

  it('draws a trim over its own hat, in front and from behind', async () => {
    const hat = 'lpc.male.hat_tricorne_captain.black';
    const trim = 'lpc.male.hat_tricorne_captain_trim.base';
    const base: Look = { body: worn.body, head: worn.head };
    const dressed: Look = { ...base, hat: { part: hat }, hat_trim: { part: trim } };
    const trimAlone: Look = { hat_trim: { part: trim } };
    const hatOnly: Look = { ...base, hat: { part: hat } };
    await Promise.all([lib.prepare(dressed), lib.prepare(trimAlone), lib.prepare(hatOnly)]);
    for (const direction of ['down', 'up'] as const) {
      const frame = draw(dressed, 'walk', direction);
      // Wherever the trim is opaque, the dressed character shows the trim, not the hat or
      // the head under it.
      const seen = covers(frame, draw(trimAlone, 'walk', direction));
      expect(seen.opaque, direction).toBeGreaterThan(10);
      expect(seen.same, direction).toBe(seen.opaque);
      // And the trim is on the character: it changes the picture.
      expect(pixels(frame), direction).not.toEqual(pixels(draw(hatOnly, 'walk', direction)));
    }
  });

  it('shows the eye colour: another palette changes the face, not the skin around it', async () => {
    const face = (palette: string): Look => ({
      ...worn,
      expression: { part: 'lpc.male.face_shock.male', palette },
    });
    await lib.prepare(face('body.light+eye.blue'));
    await lib.prepare(face('body.light+eye.green'));
    const blue = draw(face('body.light+eye.blue'), 'idle', 'down');
    const green = draw(face('body.light+eye.green'), 'idle', 'down');
    let differ = 0;
    for (let i = 0; i < blue.pixels.length; i += 4) {
      if (
        pixel(blue, (i / 4) % blue.width, Math.floor(i / 4 / blue.width)).join() !==
        pixel(green, (i / 4) % blue.width, Math.floor(i / 4 / blue.width)).join()
      )
        differ++;
    }
    // A few pixels of iris, not the whole face.
    expect(differ).toBeGreaterThan(0);
    expect(differ).toBeLessThan(80);
  });
});

describe('LPC library: telling whether a part is there before its file is loaded', () => {
  it('says unknown until the parts file has loaded, then yes or no', async () => {
    const index = readLpcManifest([]);
    const lib = createLpcLibrary(index, DEFAULT_PRESET, {
      baseUrl: '/assets/lpc/',
      load: diskLoader,
      loadJson: async (url) =>
        JSON.parse(readFileSync(resolve(LPC_DIR, url.replace('/assets/lpc/', '')), 'utf8')),
    });
    expect(lib.has('hair_front', 'lpc.male.hair_plain')).toBeUndefined();
    // A body type or layer the art has no file for is a plain no.
    expect(lib.has('hair_front', 'lpc.nobody.hair_plain')).toBe(false);
    expect(lib.has('hair_front', 'item.hat')).toBe(false);
    await lib.loadParts('male', ['hair_front']);
    expect(lib.has('hair_front', 'lpc.male.hair_plain')).toBe(true);
    expect(lib.has('hair_front', 'lpc.male.hair_nosuch')).toBe(false);
    // A look names a part of a file not loaded: it is kept and loads on prepare.
    expect(lib.has('legs', 'lpc.male.legs_pants')).toBeUndefined();
  });
});
