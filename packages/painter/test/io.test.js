import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Sprite } from '../src/core/sprite.js';
import { PixelImage } from '../src/core/image.js';
import { rgba } from '../src/core/color.js';
import { readAseprite, writeAseprite } from '../src/io/aseprite.js';
import { ByteWriter, deflate, crc32, bytesToBase64, base64ToBytes } from '../src/io/bytes.js';
import { encodeGIF, quantize } from '../src/io/gif.js';
import { encodePNG, decodePNG } from '../src/io/png.js';
import { parseGpl, exportGpl, parseHexPalette, exportHexPalette, PALETTE_PRESETS } from '../src/io/palette.js';
import { buildSpriteSheet } from '../src/io/spritesheet.js';
import { decodeGIF } from './helpers.js';

const RED = rgba(255, 0, 0), BLUE = rgba(0, 0, 255), SEMI = rgba(10, 20, 30, 77);

function sample() {
  const s = new Sprite(5, 4, { palette: [RED, BLUE, rgba(0, 0, 0)] });
  const L1 = s.layers[0];
  const L2 = s.addLayer('Ink');
  L2.blendMode = 'multiply';
  L2.opacity = 200;
  L1.locked = true;
  s.addFrame(1);
  s.frames[0].duration = 80;
  s.frames[1].duration = 250;
  s.celImage(L1.id, 0).set(1, 1, RED);
  s.celImage(L1.id, 1).set(4, 3, BLUE);
  s.celImage(L2.id, 0).set(2, 2, SEMI);
  s.setCel(L2.id, 1, new PixelImage(5, 4), 128);
  s.celImage(L2.id, 1).set(0, 0, BLUE);
  s.addLayer('Hidden').visible = false;
  s.tags.push({ name: 'idle', from: 0, to: 1, direction: 'pingpong', color: rgba(0, 128, 255), repeat: 3 });
  return s;
}

test('.aseprite write then read keeps everything', async () => {
  const s = sample();
  const bytes = await writeAseprite(s);
  const view = new DataView(bytes.buffer);
  assert.equal(view.getUint32(0, true), bytes.length, 'file size in header');
  assert.equal(view.getUint16(4, true), 0xa5e0);
  assert.equal(view.getUint16(12, true), 32, 'RGBA depth');
  const r = await readAseprite(bytes);
  assert.deepEqual([r.width, r.height], [5, 4]);
  assert.deepEqual(r.frames.map((f) => f.duration), [80, 250]);
  assert.deepEqual(r.layers.map((l) => [l.name, l.blendMode, l.opacity, l.visible, l.locked]), [
    ['Layer 1', 'normal', 255, true, true],
    ['Ink', 'multiply', 200, true, false],
    ['Hidden', 'normal', 255, false, false],
  ]);
  assert.deepEqual(r.palette, [RED, BLUE, rgba(0, 0, 0)]);
  assert.deepEqual(r.tags, [{ name: 'idle', from: 0, to: 1, direction: 'pingpong', repeat: 3, color: rgba(0, 128, 255, 255) }]);
  for (let f = 0; f < 2; f++) {
    for (let i = 0; i < 2; i++) {
      const a = s.getCel(s.layers[i].id, f), b = r.getCel(r.layers[i].id, f);
      assert.ok(a.image.equals(b.image), `cel ${i}:${f}`);
      assert.equal(a.opacity, b.opacity);
    }
    assert.ok(s.renderFrame(f).equals(r.renderFrame(f)));
  }
  assert.equal(r.getCel(r.layers[2].id, 0), null, 'empty cels are not written');
});

test('.aseprite reads a file saved by Aseprite (indexed)', async () => {
  const s = await readAseprite(readFileSync(new URL('./fixtures/indexed.aseprite', import.meta.url)));
  assert.deepEqual([s.width, s.height, s.frames.length, s.palette.length], [256, 256, 1, 16]);
  assert.deepEqual(s.layers.map((l) => l.name), ['Background', 'Layer 1']);
  const img = s.renderFrame(0);
  // 16 blocks of 64x64, one per palette colour; index 0 is the transparent colour.
  assert.equal(img.get(0, 0), 0);
  assert.equal(img.get(64, 0), s.palette[1]);
  assert.equal(img.get(255, 255), s.palette[15]);
  const colours = new Set(img.data);
  assert.equal(colours.size, 16);
});

test('.aseprite reads raw, linked, grayscale cels and old palettes', async () => {
  // Build a minimal file by hand: grayscale 2x1, 2 frames, raw cel then linked cel.
  const w = new ByteWriter();
  w.u32(0).u16(0xa5e0).u16(2).u16(2).u16(1).u16(16).u32(1).u16(100).u32(0).u32(0).u8(0).zeros(3).u16(0)
    .u8(1).u8(1).i16(0).i16(0).u16(16).u16(16).zeros(84);
  const frame = (chunks, dur) => {
    const start = w.pos;
    w.u32(0).u16(0xf1fa).u16(chunks.length).u16(dur).zeros(2).u32(chunks.length);
    for (const [t, d] of chunks) { w.u32(d.length + 6).u16(t).bytes(d); }
    w.patchU32(start, w.pos - start);
  };
  const layer = new ByteWriter().u16(3).u16(0).u16(0).u16(0).u16(0).u16(2).u8(255).zeros(3).string('Gray').result();
  const oldPal = new ByteWriter().u16(1).u8(0).u8(2).u8(1).u8(2).u8(3).u8(4).u8(5).u8(6).result();
  const raw = new ByteWriter().u16(0).i16(0).i16(0).u8(255).u16(0).i16(0).zeros(5).u16(2).u16(1).u8(100).u8(255).u8(50).u8(128).result();
  const linked = new ByteWriter().u16(0).i16(0).i16(0).u8(255).u16(1).i16(0).zeros(5).u16(0).result();
  frame([[0x0004, oldPal], [0x2004, layer], [0x2005, raw]], 50);
  frame([[0x2005, linked]], 60);
  w.patchU32(0, w.pos);
  const s = await readAseprite(w.result());
  assert.deepEqual(s.palette, [rgba(1, 2, 3), rgba(4, 5, 6)]);
  assert.equal(s.layers[0].blendMode, 'screen');
  assert.equal(s.layers[0].name, 'Gray');
  const L = s.layers[0].id;
  assert.equal(s.getCel(L, 0).image.get(0, 0), rgba(100, 100, 100, 255));
  assert.equal(s.getCel(L, 0).image.get(1, 0), rgba(50, 50, 50, 128));
  assert.ok(s.getCel(L, 1).image.equals(s.getCel(L, 0).image));
  assert.equal(s.getCel(L, 1), s.getCel(L, 0), 'a linked cel stays linked: one picture for both frames');
  assert.deepEqual(s.linkedFrames(L, 1), [0, 1]);
});

test('.aseprite rejects other files', async () => {
  await assert.rejects(readAseprite(new Uint8Array(200)), /Not an Aseprite file/);
});

test('GIF encodes frames, delays, loop and transparency exactly', () => {
  const s = sample();
  const frames = s.frames.map((f, i) => ({ image: s.renderFrame(i), duration: f.duration }));
  const gif = encodeGIF(frames);
  const d = decodeGIF(gif);
  assert.deepEqual([d.width, d.height, d.frames.length, d.loop], [5, 4, 2, 0]);
  assert.deepEqual(d.frames.map((f) => f.delay), [8, 25]);
  frames.forEach(({ image }, fi) => {
    const fr = d.frames[fi];
    for (let i = 0; i < image.data.length; i++) {
      const c = image.data[i];
      const k = fr.indices[i];
      if ((c >>> 24) < 128) assert.equal(k, fr.transparent);
      else assert.deepEqual(d.palette[k], [c & 255, (c >>> 8) & 255, (c >>> 16) & 255]);
    }
  });
});

test('GIF quantises images with many colours and handles long LZW streams', () => {
  const img = new PixelImage(64, 64);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) img.set(x, y, rgba(x * 4, y * 4, (x * y) & 255));
  const d = decodeGIF(encodeGIF([{ image: img, duration: 100 }]));
  assert.equal(d.frames[0].indices.length, 4096);
  assert.ok(d.palette.length <= 256);
  let err = 0;
  for (let i = 0; i < 4096; i++) {
    const p = d.palette[d.frames[0].indices[i]], c = img.data[i];
    err += Math.abs(p[0] - (c & 255)) + Math.abs(p[1] - ((c >>> 8) & 255)) + Math.abs(p[2] - ((c >>> 16) & 255));
  }
  assert.ok(err / 4096 < 40, `mean error ${err / 4096}`);
  assert.equal(quantize([[0, 0, 0], [255, 255, 255]], 4).length, 2);
});

test('PNG encode/decode round-trip and checksums', async () => {
  const img = new PixelImage(3, 2);
  img.set(0, 0, RED); img.set(2, 1, SEMI);
  const png = await encodePNG(img);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  // Every chunk's CRC is correct.
  let p = 8;
  while (p < png.length) {
    const len = new DataView(png.buffer).getUint32(p);
    const crc = new DataView(png.buffer).getUint32(p + 8 + len);
    assert.equal(crc32(png.subarray(p + 4, p + 8 + len)), crc);
    p += 12 + len;
  }
  assert.ok((await decodePNG(png)).equals(img));
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('base64 round-trip and zlib', async () => {
  const b = Uint8Array.from({ length: 70000 }, (_, i) => (i * 7) & 255);
  assert.deepEqual(base64ToBytes(bytesToBase64(b)), b);
  const z = await deflate(b);
  assert.equal(z[0], 0x78, 'zlib header');
});

test('palettes: .gpl and .hex import/export', () => {
  const pal = [RED, BLUE, rgba(18, 52, 86)];
  const gpl = exportGpl(pal, 'Test');
  assert.match(gpl, /^GIMP Palette\nName: Test/);
  const back = parseGpl(gpl);
  assert.deepEqual([...back], pal);
  assert.equal(back.name, 'Test');
  assert.deepEqual(parseHexPalette(exportHexPalette(pal)), pal);
  assert.deepEqual(parseHexPalette('ff0000\r\n#0000ff\n; comment\n'), [RED, BLUE]);
  assert.throws(() => parseGpl('nope'));
  assert.equal(PALETTE_PRESETS['PICO-8'].length, 16);
  assert.equal(PALETTE_PRESETS.DB32.length, 32);
  assert.equal(PALETTE_PRESETS['Endesga 32'].length, 32);
  for (const p of Object.values(PALETTE_PRESETS)) assert.ok(p.every((c) => c !== null));
});

test('sprite sheet layout and Aseprite JSON', () => {
  const s = sample();
  s.addFrame();
  const h = buildSpriteSheet(s, { type: 'horizontal', name: 'hero' });
  assert.deepEqual([h.image.width, h.image.height], [15, 4]);
  assert.deepEqual(h.json.frames['hero 1.aseprite'].frame, { x: 5, y: 0, w: 5, h: 4 });
  assert.equal(h.json.frames['hero 1.aseprite'].duration, 250);
  assert.deepEqual(h.json.meta.size, { w: 15, h: 4 });
  assert.deepEqual(h.json.meta.frameTags[0], { name: 'idle', from: 0, to: 1, direction: 'pingpong', color: '#0080ffff', repeat: '3' });
  assert.equal(h.json.meta.layers[1].blendMode, 'multiply');
  const g = buildSpriteSheet(s, { type: 'rows', columns: 2, padding: 1, spacing: 2, json: 'array' });
  assert.deepEqual([g.image.width, g.image.height], [7 * 2 + 2, 6 * 2 + 2]);
  assert.ok(Array.isArray(g.json.frames));
  assert.deepEqual(g.json.frames[2].frame, { x: 1, y: 9, w: 5, h: 4 });
  assert.equal(g.image.get(2, 2), s.renderFrame(0).get(1, 1));
  const v = buildSpriteSheet(s, { type: 'vertical', tag: 'idle' });
  assert.deepEqual([v.image.width, v.image.height], [5, 8]);
});

test('.aseprite keeps Painter\'s export settings as the sprite\'s user data, and other text too', async () => {
  const s = sample();
  s.meta = { tiles: { 3: { solid: true, height: 2 } }, objects: { tree: { kind: 'tree', foot: { x: 4, y: 9 } } } };
  const r = await readAseprite(await writeAseprite(s));
  assert.deepEqual(r.meta, s.meta);
  assert.deepEqual(r.tags.map((t) => t.name), ['idle'], 'tags still read after the new chunk');
  const plain = sample();
  plain.userText = 'made in Aseprite';
  const r2 = await readAseprite(await writeAseprite(plain));
  assert.equal(r2.userText, 'made in Aseprite');
  assert.deepEqual(r2.meta, {});
});

test('.aseprite keeps linked cels linked, written as links', async () => {
  const s = new Sprite(4, 4);
  s.addFrame(); s.addFrame(); s.addFrame();
  const L = s.layers[0].id;
  s.celImage(L, 0).set(1, 1, rgba(255, 0, 0));
  s.celImage(L, 2).set(2, 2, rgba(0, 0, 255));
  s.linkCels(L, [0, 1]);
  s.linkCels(L, [2, 3]);
  const bytes = await writeAseprite(s);
  // Two cels carry pixels; the other two are links (cel type 1) to them.
  let types = [];
  for (let i = 0; i + 8 < bytes.length; i++) if (bytes[i + 4] === 0x05 && bytes[i + 5] === 0x20) types.push(bytes[i + 6 + 7] | (bytes[i + 6 + 8] << 8));
  assert.deepEqual(types.sort(), [1, 1, 2, 2]);
  const back = await readAseprite(bytes);
  const B = back.layers[0].id;
  assert.equal(back.getCel(B, 0), back.getCel(B, 1));
  assert.equal(back.getCel(B, 2), back.getCel(B, 3));
  assert.notEqual(back.getCel(B, 1), back.getCel(B, 2));
  assert.equal(back.getCel(B, 1).image.get(1, 1), rgba(255, 0, 0));
  assert.equal(back.getCel(B, 3).image.get(2, 2), rgba(0, 0, 255));
});

test('.aseprite and the sprite sheet JSON keep slices: keys, 9-slice centres, pivots, colours', async () => {
  const { makeSlice } = await import('../src/core/slices.js');
  const s = new Sprite(16, 16);
  s.addFrame();
  const a = makeSlice('Button', { x: 1, y: 2, w: 10, h: 6 }, { color: rgba(200, 30, 40), center: { x: 2, y: 2, w: 6, h: 2 }, pivot: { x: 5, y: 6 } });
  a.keys.push({ frame: 1, x: 3, y: 2, w: 10, h: 6, center: { x: 3, y: 3, w: 4, h: 1 }, pivot: { x: 4, y: 6 } });
  a.userText = 'ui';
  const b = makeSlice('Plain', { x: 0, y: 0, w: 4, h: 4 }, { color: rgba(0, 120, 255) });
  s.slices.push(a, b);
  s.tags.push({ name: 'T', from: 0, to: 1, direction: 'forward', color: rgba(10, 20, 30) });
  const back = await readAseprite(await writeAseprite(s));
  assert.equal(back.slices.length, 2);
  const [x, y] = back.slices;
  assert.equal(x.name, 'Button');
  assert.equal(x.color, rgba(200, 30, 40));
  assert.equal(x.userText, 'ui');
  assert.deepEqual(x.keys.map((k) => [k.frame, k.x, k.y, k.w, k.h]), [[0, 1, 2, 10, 6], [1, 3, 2, 10, 6]]);
  assert.deepEqual(x.keys[1].center, { x: 3, y: 3, w: 4, h: 1 });
  assert.deepEqual(x.keys[0].pivot, { x: 5, y: 6 });
  assert.equal(y.name, 'Plain');
  assert.equal(y.keys[0].center, null);
  assert.equal(y.color, rgba(0, 120, 255));
  assert.equal(back.tags[0].color, rgba(10, 20, 30), 'tag colours still read with slices after them');
  const sheet = buildSpriteSheet(s, { name: 'ui' });
  assert.deepEqual(sheet.json.meta.slices[0], {
    name: 'Button', color: '#c81e28ff',
    keys: [
      { frame: 0, bounds: { x: 1, y: 2, w: 10, h: 6 }, center: { x: 2, y: 2, w: 6, h: 2 }, pivot: { x: 5, y: 6 } },
      { frame: 1, bounds: { x: 3, y: 2, w: 10, h: 6 }, center: { x: 3, y: 3, w: 4, h: 1 }, pivot: { x: 4, y: 6 } },
    ],
  });
  assert.deepEqual(sheet.json.meta.slices[1].keys[0], { frame: 0, bounds: { x: 0, y: 0, w: 4, h: 4 } });
});

test('indexed colour: conversion, palette edits recolour, pixels kept to the palette, 8-bit .aseprite', async () => {
  const { toIndexedMode, conformSprite, recolorSprite, drawColor, drawableColors } = await import('../src/core/indexed.js');
  const RED = rgba(255, 0, 0), GREEN = rgba(0, 200, 0), BLACK = rgba(0, 0, 0);
  const s = new Sprite(4, 2, { palette: [BLACK, RED, GREEN] });
  const L = s.layers[0].id;
  const img = s.celImage(L, 0);
  img.set(0, 0, rgba(250, 10, 10)); img.set(1, 0, rgba(5, 190, 5)); img.set(2, 0, BLACK); img.set(3, 0, rgba(0, 0, 0, 40));
  toIndexedMode(s);
  // Black was the transparent entry, so a transparent entry is put first and black stays drawable.
  assert.deepEqual(s.palette, [0, BLACK, RED, GREEN]);
  assert.equal(s.transparentIndex, 0);
  const px = () => [0, 1, 2, 3].map((x) => s.getCel(L, 0).image.get(x, 0) >>> 0);
  assert.deepEqual(px(), [RED, GREEN, BLACK, 0], 'nearest palette colours; a faint pixel becomes transparent');
  assert.equal(drawColor(s, rgba(240, 20, 30)), RED);
  assert.deepEqual(drawableColors(s), [BLACK, RED, GREEN]);
  // Editing a palette colour changes its pixels in every layer and frame (also linked ones).
  s.addFrame(0, 0);
  const BLUE = rgba(0, 0, 255);
  recolorSprite(s, RED, BLUE);
  s.palette[2] = BLUE;
  assert.equal(s.getCel(L, 1).image.get(0, 0) >>> 0, BLUE);
  // Removing a colour moves its pixels to the nearest one left; a blended pixel is put back.
  s.palette.splice(3, 1);
  s.getCel(L, 0).image.set(2, 1, rgba(120, 120, 255));
  conformSprite(s);
  assert.equal(s.getCel(L, 0).image.get(1, 0) >>> 0, BLACK, 'green went with its entry: nearest left is black');
  assert.equal(s.getCel(L, 0).image.get(2, 1) >>> 0, BLUE);
  // An 8-bit file: indexes, the transparent index, and indexed again when read.
  const bytes = await writeAseprite(s);
  assert.equal(bytes[12] | (bytes[13] << 8), 8, 'colour depth 8');
  const back = await readAseprite(bytes);
  assert.equal(back.colorMode, 'indexed');
  assert.deepEqual(back.palette, s.palette);
  assert.deepEqual([0, 1, 2, 3].map((x) => back.getCel(back.layers[0].id, 0).image.get(x, 0) >>> 0), [BLUE, BLACK, BLACK, 0]);
  // RGB sprites still write 32-bit.
  s.colorMode = 'rgb';
  const rgb = await writeAseprite(s);
  assert.equal(rgb[12], 32);
  assert.equal((await readAseprite(rgb)).colorMode, 'rgb');
});
