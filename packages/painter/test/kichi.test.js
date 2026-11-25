import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PixelImage } from '../src/core/image.js';
import { rgba } from '../src/core/color.js';
import { encodePNG } from '../src/io/png.js';
import { KichiClient, KichiError, toKey } from '../src/kichi/client.js';
import { lpcTerrains, tilesetRow, objectSetRow, findShapes, packAtlas, objectIds, toKichiCorners, TILESET, OBJECT_SET } from '../src/kichi/rows.js';
import { LPCTiles } from '../src/tiles/forge.js';
import { bufToImage } from '../src/tiles/tools.js';
import { fakeKichi } from './support/fake-kichi.js';

const RED = rgba(255, 0, 0), GREEN = rgba(0, 160, 0);

test('keys and corner bits', () => {
  assert.equal(toKey('Big Oak Tree!'), 'big-oak-tree');
  assert.equal(toKey('  '), 'art');
  assert.equal(toKey('Été 2'), 'ete-2');
  // Painter TL=8,TR=4,BL=2,BR=1 -> KichiCreator TL=1,TR=2,BL=4,BR=8
  assert.equal(toKichiCorners(0b1000), 1);
  assert.equal(toKichiCorners(0b0001), 8);
  assert.equal(toKichiCorners(0b0011), 12);
  assert.equal(toKichiCorners(0b1110), 7);
});

test('an LPC terrain block becomes a terrain with fill, edges and corners', () => {
  const [t] = lpcTerrains(3, 6, { name: 'Grass' });
  assert.equal(t.name, 'Grass');
  assert.deepEqual(t.fill, [11, 16, 17, 18]); // (1,3) and row 5
  const byCorners = Object.fromEntries(t.tiles.map((x) => [x.corners, x.id]));
  assert.equal(byCorners[8], 7, 'only the bottom-right corner: the outer block top-left, (0,2)');
  assert.equal(byCorners[1], 15, 'only the top-left corner: (2,4)');
  assert.equal(byCorners[12], 8, 'bottom half: the top edge (1,2)');
  assert.equal(byCorners[7], 2, 'all but bottom-right: inner corner (1,0)');
  assert.equal(t.tiles.length, 12, 'every corner case but the two diagonals');
  assert.equal(lpcTerrains(3, 12).length, 2);
  assert.deepEqual(lpcTerrains(4, 6), [], 'not a whole number of blocks');
});

test('tileset rows: grid, terrains, and flags kept from KichiCreator on update', () => {
  const sheet = bufToImage(LPCTiles.terrainSheet('grass', { seed: 's' }));
  const row = tilesetRow({ key: 'grass', name: 'Grass', hash: 'a'.repeat(64), image: sheet, cell: 32 });
  assert.deepEqual([row.columns, row.rows, row.cell_px, row.terrains.length], [3, 6, 32, 1]);
  const edited = { ...row, wall_tile: 4, tiles: [{ id: 11, name: 'grass', solid: false }, { id: 3, solid: true }] };
  const again = tilesetRow({ key: 'grass', hash: 'b'.repeat(64), image: sheet, cell: 32, previous: edited });
  assert.equal(again.image, 'b'.repeat(64));
  assert.deepEqual(again.tiles, edited.tiles, 'solid flags set in the editor stay');
  assert.equal(again.wall_tile, 4);
  assert.equal(again.name, 'Grass');
  assert.throws(() => tilesetRow({ key: 'x', hash: 'a'.repeat(64), image: new PixelImage(50, 32), cell: 32 }), /whole number/);
  const plain = tilesetRow({ key: 'p', hash: 'a'.repeat(64), image: new PixelImage(64, 32), cell: 32 });
  assert.deepEqual(plain.terrains, []);
});

test('finding separate shapes, packing them, and object rows with feet', () => {
  const img = new PixelImage(40, 20);
  for (let y = 2; y < 18; y++) for (let x = 2; x < 10; x++) img.set(x, y, GREEN); // a tree
  img.set(11, 10, GREEN); // a leaf 1 px away joins the tree
  for (let y = 12; y < 18; y++) for (let x = 25; x < 35; x++) img.set(x, y, RED); // a rock
  img.set(39, 0, RED); // a stray pixel: dropped
  const shapes = findShapes(img);
  assert.deepEqual(shapes, [{ x: 2, y: 2, w: 10, h: 16 }, { x: 25, y: 12, w: 10, h: 6 }]);
  const pics = shapes.map((s) => img.crop(s.x, s.y, s.w, s.h));
  const { image, rects } = packAtlas(pics);
  assert.deepEqual(rects, [{ x: 0, y: 0, w: 10, h: 16 }, { x: 12, y: 0, w: 10, h: 6 }]);
  assert.deepEqual([image.width, image.height], [22, 16]);
  const ids = objectIds('Oak tree', 2);
  assert.deepEqual(ids, ['oak-tree', 'oak-tree-2']);
  const row = objectSetRow({ key: 'forest', name: 'Forest', hash: 'c'.repeat(64), atlas: image, rects, objects: ids.map((id) => ({ id, kind: 'tree', solid: true })) });
  assert.deepEqual(row.objects[0].foot, { x: 5, y: 16 }, 'bottom centre');
  assert.deepEqual(row.objects[1].sprite, { x: 12, y: 0, w: 10, h: 6 });
  assert.equal(row.objects[1].kind, 'tree');
  // Glow and light set in KichiCreator survive re-exporting the same object.
  const edited = { ...row, objects: [{ ...row.objects[0], glow: { x: 2, y: 2, w: 3, h: 3, strength: 2 }, light: { radius: 64, color: '#ffd8b0', intensity: 1 } }, row.objects[1]] };
  const again = objectSetRow({ key: 'forest', hash: 'd'.repeat(64), atlas: image, rects, objects: ids.map((id) => ({ id })), previous: edited });
  assert.equal(again.objects[0].light.radius, 64);
  assert.equal(again.objects[0].glow.strength, 2);
  assert.equal(again.objects[0].kind, 'tree');
  assert.equal(again.objects[0].solid, true);
});

test('the client uploads pictures and saves rows; re-saving uses the revision; conflicts and refusals are explained', async () => {
  const kc = fakeKichi();
  const c = new KichiClient({ label: 'Test Creator' }, { fetch: kc.fetch });
  assert.equal((await c.access()).edit, true);
  assert.ok(await c.hasType(TILESET));
  assert.ok(!(await c.hasType('paperdoll.part')));
  const png = await encodePNG(bufToImage(LPCTiles.terrainSheet('dirt', { seed: 'x' })));
  const asset = await c.uploadAsset(png, { name: 'dirt.png', tags: ['tiles', 'painter'] });
  assert.match(asset.hash, /^[0-9a-f]{64}$/);
  assert.deepEqual([...(await c.fetchAsset(asset.hash))].slice(0, 8), [...png.slice(0, 8)]);
  assert.equal(await c.row(TILESET, 'dirt'), null);
  const row = tilesetRow({ key: 'dirt', name: 'Dirt', hash: asset.hash, image: bufToImage(LPCTiles.terrainSheet('dirt', { seed: 'x' })), cell: 32 });
  const saved = await c.save(TILESET, 'dirt', row, 0);
  assert.equal(saved.revision, 1);
  assert.equal((await c.rows(TILESET)).length, 1);
  const again = await c.save(TILESET, 'dirt', row, 1);
  assert.equal(again.revision, 2);
  await assert.rejects(c.save(TILESET, 'dirt', row, 1), (e) => e instanceof KichiError && e.status === 409 && /changed it in Test Creator/.test(e.message));
  await assert.rejects(c.save(OBJECT_SET, 'bad', { key: 'bad', image: 'nope', objects: [] }, 0), (e) => e.status === 400 && /image: an asset hash/.test(e.message));
  const out = new KichiClient({}, { fetch: fakeKichi({ signedIn: false }).fetch });
  await assert.rejects(out.access(), /Sign in to KichiCreator first/);
  const viewer = new KichiClient({}, { fetch: fakeKichi({ canEdit: false }).fetch });
  await assert.rejects(viewer.uploadAsset(png, { name: 'x' }), /may not change the game's content/);
});

test('tile settings made in Painter: solid, height, walls, doors, glow, autotile', async () => {
  const { tilesetRow, flagsFromRow } = await import('../src/kichi/rows.js');
  const img = new PixelImage(64, 64); // 2 × 2 tiles
  const flags = { 1: { solid: true, name: 'wall top' }, 2: { height: 3, ramp: true }, 3: { above: 1, wall: 4 }, 4: { emissive: 1.5, autotile_border: 2, autotile_over: [1, 3] } };
  const row = tilesetRow({ key: 'castle', hash: 'a'.repeat(64), image: img, cell: 32, flags });
  const byId = Object.fromEntries(row.tiles.map((t) => [t.id, t]));
  assert.equal(byId[1].solid, true);
  assert.equal(byId[1].name, 'wall top');
  assert.deepEqual([byId[2].height, byId[2].ramp], [3, true]);
  assert.deepEqual([byId[3].above, byId[3].wall], [1, 4]);
  assert.deepEqual([byId[4].emissive, byId[4].autotile_border, byId[4].autotile_over], [1.5, 2, [1, 3]]);
  // Painter's settings win over KichiCreator's when it has some; back from a row they are the same.
  const back = flagsFromRow(row);
  assert.deepEqual(back.flags[3], { above: 1, wall: 4 });
  assert.equal(back.frames, 1);
});

test('animated tiles: frames side by side, every id and reference remapped, terrains too', async () => {
  const { tilesetRow, animatedSheet, flagsFromRow } = await import('../src/kichi/rows.js');
  // A 3 × 6 LPC water block in 3 frames (each frame a different blue).
  const frames = [0, 1, 2].map((k) => { const im = bufToImage(LPCTiles.terrainSheet('water', { seed: 'w' })); im.data.forEach((c, i) => { if (c >>> 24) im.data[i] = (c & 0xff00ffff) | ((40 + k * 60) << 16); }); return im; });
  const { image, mapId } = animatedSheet(frames, 32);
  assert.deepEqual([image.width, image.height], [96 * 3, 192]);
  assert.equal(mapId(1), 1);
  assert.equal(mapId(2), 4, 'tile 2 starts after tile 1’s three frames');
  assert.equal(mapId(4), 10, 'the second row starts at 3 × 3 + 1');
  // Tile (1,0) frame 2 sits at column 1×3+2.
  assert.equal(image.get((1 * 3 + 2) * 32 + 16, 16), frames[2].get(32 + 16, 16));
  const row = tilesetRow({ key: 'water', name: 'Water', hash: 'a'.repeat(64), image, cell: 32, frames: 3, frameMs: 200, flags: { 11: { solid: true }, 2: { above: 5 } }, terrainImage: frames[0] });
  assert.deepEqual([row.columns, row.rows], [9, 6]);
  assert.equal(row.tiles.length, 18, 'every tile animated');
  assert.ok(row.tiles.every((t) => t.frames === 3 && t.frame_ms === 200));
  assert.equal(row.tiles.find((t) => t.id === mapId(11)).solid, true);
  assert.equal(row.tiles.find((t) => t.id === mapId(2)).above, mapId(5));
  const [terr] = row.terrains;
  assert.deepEqual(terr.fill, [11, 16, 17, 18].map(mapId));
  assert.ok(terr.tiles.every((t) => (t.id - 1) % 3 === 0), 'terrain tiles name each tile’s first frame');
  assert.throws(() => tilesetRow({ key: 'x', hash: 'a'.repeat(64), image: new PixelImage(32 * 100 * 3, 32), cell: 32, frames: 3 }), /256/);
  // Opening the row again gives back the one-frame ids.
  const back = flagsFromRow(row);
  assert.equal(back.frames, 3);
  assert.deepEqual(back.flags[11], { solid: true });
  assert.deepEqual(back.flags[2], { above: 5 });
});

test('object light and glow set in Painter; none removes them', () => {
  const atlas = new PixelImage(10, 10);
  const rects = [{ x: 0, y: 0, w: 10, h: 10 }];
  const lit = objectSetRow({ key: 'lamp', hash: 'e'.repeat(64), atlas, rects, objects: [{ id: 'lamp', light: { radius: 96, color: '#ffeeaa' }, glow: 2.5, foot: { x: 5, y: 9 } }] });
  assert.deepEqual(lit.objects[0].light, { radius: 96, color: '#ffeeaa', intensity: 1 });
  assert.deepEqual(lit.objects[0].glow, { x: 0, y: 0, w: 10, h: 10, strength: 2.5 });
  assert.deepEqual(lit.objects[0].foot, { x: 5, y: 9 });
  const off = objectSetRow({ key: 'lamp', hash: 'e'.repeat(64), atlas, rects, objects: [{ id: 'lamp', light: null, glow: 0 }], previous: lit });
  assert.equal(off.objects[0].light, null);
  assert.equal(off.objects[0].glow, null);
  assert.equal(off.objects[0].shaft, null, 'a light shaft needs a glow');
});
