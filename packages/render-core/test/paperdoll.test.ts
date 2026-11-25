import { beforeAll, describe, expect, it } from 'vitest';
import {
  AtlasPool,
  blitFrame,
  composeFrame,
  DEFAULT_PRESET,
  lookHash,
  PaperdollBaker,
  Raster,
  TextureAtlas,
  type AtlasUploader,
  type Look,
} from '../src/index.js';
import { lpcLibrary, lpcLook, prepared } from './lpc.js';

class RecordingUploader implements AtlasUploader {
  pages = 0;
  writes: { page: number; x: number; y: number; w: number }[] = [];
  createPage(): void {
    this.pages++;
  }
  write(page: number, x: number, y: number, frame: Raster): void {
    this.writes.push({ page, x, y, w: frame.width });
  }
}

/** The game's LPC art, every sheet the tests draw loaded up front. */
const library = lpcLibrary();
const SHIRT = 'lpc.male.torso_clothes_longsleeve';
const SWORD = { part: 'lpc.male.weapon_sword_longsword.longsword' };
const BOW = { part: 'lpc.male.weapon_ranged_bow_normal.light' };
const hero: Look = {
  ...lpcLook('cloth.blue'),
  hair_front: { part: 'lpc.male.hair_plain', palette: 'hair.chestnut' },
};

beforeAll(async () => {
  await prepared(
    library,
    { ...hero, weapon_main: SWORD },
    { ...hero, weapon_main: BOW },
    lpcLook('cloth.forest'),
  );
}, 60_000);

function pixel(r: Raster, x: number, y: number): number[] {
  const i = (y * r.width + x) * 4;
  return Array.from(r.pixels.slice(i, i + 4));
}

describe('looks', () => {
  it('hashes the same look the same way whatever the key order', () => {
    const reordered: Look = {
      legs: hero.legs,
      torso: hero.torso,
      hair_front: hero.hair_front,
      head: hero.head,
      body: hero.body,
    };
    expect(lookHash(reordered)).toBe(lookHash(hero));
    expect(lookHash({ ...hero, torso: { part: SHIRT, palette: 'cloth.red' } })).not.toBe(
      lookHash(hero),
    );
  });
});

describe('compositing', () => {
  it('recolours a material ramp through an LPC palette and keeps other colours', () => {
    const ramp = library.part(SHIRT)!.ramp!;
    const red = library.palette('cloth.red')!;
    const src = new Raster(3, 1);
    src.set(0, 0, [...ramp[1]!.slice(0, 3), 255] as [number, number, number, number]);
    src.set(1, 0, [1, 2, 3, 255]);
    src.set(2, 0, [...ramp[3]!.slice(0, 3), 128] as [number, number, number, number]);
    const out = new Raster(3, 1);
    blitFrame(out, src, 0, 0, 3, 1, red, ramp);
    expect(pixel(out, 0, 0)).toEqual([...red[1]!.slice(0, 3), 255]);
    expect(pixel(out, 1, 0)).toEqual([1, 2, 3, 255]);
    expect(pixel(out, 2, 0)).toEqual([...red[3]!.slice(0, 3), 128]);
    // A part without a ramp keeps its own colours whatever the palette.
    const kept = new Raster(3, 1);
    blitFrame(kept, src, 0, 0, 3, 1, red, undefined);
    expect(pixel(kept, 0, 0)).toEqual(pixel(src, 0, 0));
  });

  it('draws layers in depth order: the shirt covers the body', () => {
    // Body and shirt alone: the head would cover the collar.
    const look: Look = { body: hero.body, torso: hero.torso };
    const frame = composeFrame(look, library, DEFAULT_PRESET, 'idle', 'down', 0);
    const shirt = composeFrame({ torso: hero.torso }, library, DEFAULT_PRESET, 'idle', 'down', 0);
    let covered = 0;
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        if (shirt.alpha(x, y) !== 255) continue;
        expect(pixel(frame, x, y)).toEqual(pixel(shirt, x, y));
        covered++;
      }
    }
    expect(covered).toBeGreaterThan(100);
  });
});

describe('atlas pool', () => {
  it('keeps an entry on one page, adds pages up to the budget, then evicts the least recently used', () => {
    const up = new RecordingUploader();
    // 256-pixel pages of 64-pixel cells: 16 cells, 256 KB each; a budget of two pages.
    const pool = new AtlasPool({
      pageSize: 256,
      cell: 64,
      budgetBytes: 2 * 256 * 256 * 4,
      uploader: up,
    });
    const a = pool.allocate('a', 10)!;
    const b = pool.allocate('b', 10)!; // does not fit beside a: second page
    expect([a.page, b.page, up.pages]).toEqual([0, 1, 2]);
    pool.get('a'); // a is now more recent than b
    const c = pool.allocate('c', 12)!; // no room and no budget: evicts b
    expect(c.page).toBe(1);
    expect([pool.has('a'), pool.has('b'), pool.evictions]).toEqual([true, false, 1]);
    expect(() => pool.allocate('huge', 17)).toThrow(/do not fit/);
  });

  it('never evicts an entry in use, and gives no room while every entry is', () => {
    const pool = new AtlasPool({
      pageSize: 256,
      cell: 64,
      budgetBytes: 256 * 256 * 4,
      uploader: new RecordingUploader(),
    });
    const a = pool.allocate('a', 8)!;
    const b = pool.allocate('b', 8)!;
    pool.retain(a);
    pool.retain(b);
    pool.get('a');
    // Both drawn: the third waits, and both keep their cells.
    expect(pool.allocate('c', 4)).toBeUndefined();
    expect([pool.has('a'), pool.has('b'), pool.evictions]).toEqual([true, true, 0]);
    pool.release(b);
    const c = pool.allocate('c', 4)!;
    expect(c.cells).toEqual(b.cells.slice(0, 4));
    expect([pool.has('a'), pool.has('b'), pool.evictions]).toEqual([true, false, 1]);
    expect(() => pool.release(b)).toThrow(/not in use/);
  });

  it('evicts on the page whose idle entries were used longest ago, and nowhere else', () => {
    let evicted: string[] = [];
    const pool = new AtlasPool({
      pageSize: 256,
      cell: 64,
      budgetBytes: 2 * 256 * 256 * 4,
      uploader: new RecordingUploader(),
    });
    pool.onEvict = (e) => evicted.push(e.key);
    pool.allocate('d', 4); // page 0, used longest ago
    pool.allocate('b', 10); // page 0, 2 cells left
    pool.allocate('c', 8); // page 1
    pool.allocate('e', 8); // page 1, full
    pool.get('b');
    pool.get('c');
    // 8 cells: page 0 needs d and b gone (b recent), page 1 only e (older than b). Oldest
    // first across pages would have evicted d for nothing.
    expect(pool.allocate('f', 8)!.page).toBe(1);
    expect(evicted).toEqual(['e']);
    evicted = [];
    // A full page of its own: freeing d alone is not enough on page 0, so b goes too.
    expect(pool.allocate('g', 14)!.page).toBe(0);
    expect(evicted).toEqual(['d', 'b']);
  });

  it('gives sprite UVs inside the cell', () => {
    const pool = new AtlasPool({
      pageSize: 256,
      cell: 64,
      budgetBytes: 1e9,
      uploader: new RecordingUploader(),
    });
    const e = pool.allocate('a', 6)!;
    const uv = pool.uv(e, 5); // cell 5: column 1, row 1
    expect(uv.u0).toBeCloseTo(64 / 256 + 0.5 / 256, 9);
    expect(uv.v0).toBeCloseTo(128 / 256 - 0.5 / 256, 9);
    expect(uv.v1).toBeCloseTo(64 / 256 + 0.5 / 256, 9);
  });
});

describe('baker', () => {
  function setup() {
    const up = new RecordingUploader();
    const pool = new AtlasPool({
      pageSize: 2048,
      cell: 64,
      budgetBytes: 96 * 2 ** 20,
      uploader: up,
    });
    const oversize = new AtlasPool({
      pageSize: 2048,
      cell: 192,
      budgetBytes: 32 * 2 ** 20,
      uploader: new RecordingUploader(),
    });
    return { up, baker: new PaperdollBaker(DEFAULT_PRESET, library, pool, oversize) };
  }

  it('bakes a look and animation once and shares it between identical looks', () => {
    const { up, baker } = setup();
    const walk = baker.bake(hero, 'walk');
    expect(up.writes).toHaveLength(8 * 4);
    const again = baker.bake({ ...hero }, 'walk');
    expect(again.key).toBe(walk.key);
    expect(baker.bakes).toBe(1);
    baker.bake({ ...hero, torso: { part: SHIRT, palette: 'cloth.forest' } }, 'walk');
    expect(baker.bakes).toBe(2);
    expect(walk.uv('left', 3)).not.toEqual(walk.uv('right', 3));
    expect(walk.uv('left', 3)).toEqual(walk.uv('left', 11));
  });

  it('bakes single-direction animations once for every direction', () => {
    const { up, baker } = setup();
    const hurt = baker.bake(hero, 'hurt');
    expect(up.writes).toHaveLength(6);
    expect(hurt.uv('left', 2)).toEqual(hurt.uv('up', 2));
  });

  it('bakes swings with an oversize weapon on the big frame', () => {
    const { baker } = setup();
    const look: Look = { ...hero, weapon_main: SWORD };
    const slash = baker.bake(look, 'slash');
    // The body is centred in the 192-pixel frame, so the sprite is lowered by 64.
    expect([slash.big, slash.size, slash.lift]).toEqual([true, 192, -64]);
    // Walking has no oversize art: a normal bake.
    expect(baker.bake(look, 'walk')).toMatchObject({ big: false, size: 64, lift: -0 });
  });

  it('bakes a big frame in the smallest atlas that holds it, for the way it faces', () => {
    const atlas = (cell: number) =>
      new AtlasPool({
        pageSize: 2048,
        cell,
        budgetBytes: 32 * 2 ** 20,
        uploader: new RecordingUploader(),
      });
    const baker = new PaperdollBaker(DEFAULT_PRESET, library, atlas(64), [atlas(192), atlas(128)]);
    const sword: Look = { ...hero, weapon_main: SWORD };
    const bow: Look = { ...hero, weapon_main: BOW };
    const slash = baker.request(sword, 'slash', 'left')!;
    expect(slash).toMatchObject({ size: 192, big: true, atlas: 2, directions: ['left'] });
    // Started, not composed: `work` composes it a frame at a time.
    expect([slash.ready, baker.pending, baker.bakes]).toEqual([false, 1, 0]);
    let frames = 0;
    expect(baker.work(() => frames++ >= 2)).toBe(2);
    expect(slash.ready).toBe(false);
    baker.work(() => false);
    expect([slash.ready, baker.pending, baker.bakes]).toEqual([true, 0, 1]);
    // The same request again is the same bake; LPC bows walk on a 128-pixel frame.
    expect(baker.request(sword, 'slash', 'left')).toBe(slash);
    expect(baker.request(bow, 'walk', 'up')).toMatchObject({ size: 128, atlas: 1, lift: -32 });
    // Body-size animations bake every direction.
    expect(baker.request(sword, 'walk', 'up')!.directions).toHaveLength(4);
  });

  it('centres the body in the big frame and draws the blade around it', () => {
    const body = { body: hero.body };
    const small = composeFrame(body, library, DEFAULT_PRESET, 'slash', 'right', 2);
    const centred = composeFrame(body, library, DEFAULT_PRESET, 'slash', 'right', 2, 192);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) expect(centred.alpha(x + 64, y + 64)).toBe(small.alpha(x, y));
    }
    // Mid-swing (frame 4) the longsword reaches well past the body frame.
    const big = composeFrame(
      { ...body, weapon_main: SWORD },
      library,
      DEFAULT_PRESET,
      'slash',
      'right',
      4,
      192,
    );
    let outside = 0;
    for (let y = 0; y < 192; y++) {
      for (let x = 0; x < 192; x++) {
        const inBody = x >= 64 && x < 128 && y >= 64 && y < 128;
        if (!inBody && big.alpha(x, y) > 0) outside++;
      }
    }
    expect(outside).toBeGreaterThan(200);
  });
});

describe('texture atlas', () => {
  it('copies a baked frame into its page and uploads it as one rectangle', () => {
    const atlas = new TextureAtlas();
    atlas.createPage(0, 128);
    const t = atlas.textures[0]!;
    // Making the page uploads one pixel, not the page (WebGL starts it blank).
    expect(t.updateRanges).toEqual([{ start: 0, count: 4 }]);
    const frame = new Raster(64, 64);
    frame.set(0, 0, [1, 2, 3, 255]);
    atlas.write(0, 64, 64, frame);
    atlas.write(0, 0, 64, frame);
    const i = (64 * 128 + 64) * 4;
    expect(Array.from((t.image.data as Uint8Array).slice(i, i + 4))).toEqual([1, 2, 3, 255]);
    expect(atlas.pending(0)).toBe(2);
    // Each frame goes up in one copy from the page's own pixels into its texture.
    const copies: unknown[][] = [];
    const renderer = {
      copyTextureToTexture: (
        src: { image: { data: unknown } },
        dst: unknown,
        region: { min: { x: number; y: number }; max: { x: number; y: number } },
        at: { x: number; y: number },
      ) => {
        expect(src.image.data).toBe(t.image.data);
        copies.push([dst, region.min.x, region.min.y, region.max.x, region.max.y, at.x, at.y]);
      },
    } as unknown as Parameters<TextureAtlas['upload']>[0];
    atlas.upload(renderer, 0);
    expect(copies).toEqual([
      [t, 64, 64, 128, 128, 64, 64],
      [t, 0, 64, 64, 128, 0, 64],
    ]);
    // Nothing new: nothing to send.
    atlas.upload(renderer, 0);
    expect([copies.length, atlas.pending(0), atlas.uploads]).toEqual([2, 0, 2]);
  });
});
