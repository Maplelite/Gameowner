import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MapGrid, type ObjectAtlas } from '@mmorpg/shared';
import {
  activeEffects,
  anyEffect,
  Atmosphere,
  atmosphereFromData,
  buildCliffs,
  buildTileLayer,
  DEFAULT_ATMOSPHERE,
  groundFootprint,
  MapView,
  ObjectLayer,
  P2DCamera,
  PARTICLE_AREA,
  PostPipeline,
  SHADOW_LAYER,
  SpriteBatch,
  SunShadow,
  sunDirection,
  tilesetFromData,
  type Tileset,
} from '../src/index.js';

/** The game's LPC object atlas, with its lamp posts' glows and lights. */
const atlas = JSON.parse(
  readFileSync(
    resolve(import.meta.dirname, '../../client-web/public/assets/lpc-objects/demo-objects.json'),
    'utf8',
  ),
) as ObjectAtlas;

const tileset: Tileset = { columns: 8, rows: 8, cellPx: 32, wallTile: 9, animated: {} };

/** A small field with a raised block, as a map view, a camera and a scene. */
function world() {
  const grid = new MapGrid({ width: 20, height: 20, tileSize: 32 });
  for (let y = 0; y < 20; y++)
    for (let x = 0; x < 20; x++) {
      grid.setTile('ground0', x, y, 1);
      grid.setHeight(x, y, x >= 8 && x < 12 && y >= 8 && y < 12 ? 64 : 16);
    }
  const scene = new THREE.Scene();
  const map = new MapView(grid, { ...tileset, emissive: { 1: 0.5 } }, new THREE.Texture());
  const objects = new ObjectLayer(atlas, new THREE.Texture(), 50);
  objects.add('lamp-post-twin', 320, 320, 16);
  scene.add(map.group, objects.group);
  const view = new P2DCamera();
  view.snap({ x: 320, y: 320 });
  return { grid, scene, map, objects, view };
}

const defines = (m: THREE.Material) => Object.keys((m as THREE.ShaderMaterial).defines ?? {});

describe('atmosphere settings', () => {
  it('reads a map row, every effect off by default', () => {
    expect(atmosphereFromData(undefined)).toEqual(DEFAULT_ATMOSPHERE);
    expect(anyEffect(DEFAULT_ATMOSPHERE)).toBe(false);
    const s = atmosphereFromData({ fog: { density: 0.4 }, particles: [{ kind: 'petals' }] });
    expect(s.fog).toEqual({ ...DEFAULT_ATMOSPHERE.fog, density: 0.4 });
    expect(s.particles).toEqual([
      { kind: 'petals', count: 40, color: '', size: 1, speed: 1, region: 0 },
    ]);
    expect(activeEffects(s)).toMatchObject({ fog: true, particles: true, shadows: false });
  });

  it('points the sun from its compass direction (x east, y north, z up)', () => {
    const near = (v: { x: number; y: number; z: number }, x: number, y: number, z: number) => {
      expect(v.x).toBeCloseTo(x, 9);
      expect(v.y).toBeCloseTo(y, 9);
      expect(v.z).toBeCloseTo(z, 9);
    };
    near(sunDirection(180, 0), 0, -1, 0);
    near(sunDirection(270, 0), -1, 0, 0);
    near(sunDirection(123, 90), 0, 0, 1);
  });
});

describe('ground for the sun', () => {
  it('gives ground faces up, walls faces out, and tiles their glow', () => {
    const { grid } = world();
    const ground = buildTileLayer(grid, { ...tileset, emissive: { 1: 0.5 } }, 'ground0', 0, 0);
    expect(ground.normals.slice(0, 3)).toEqual([0, 0, 1]);
    expect(new Set(ground.glow)).toEqual(new Set([0.5]));
    const walls = buildCliffs(grid, tileset, 0, 0);
    const normals = new Set<string>();
    for (let i = 0; i < walls.normals.length; i += 3)
      normals.add(walls.normals.slice(i, i + 3).join(','));
    // The block's south, east and west faces look away from it.
    expect([...normals].sort()).toEqual(['-1,0,0', '0,-1,0', '1,0,0']);
    expect(walls.glow.every((g) => g === 0)).toBe(true);
  });

  it('reads the glow flag of a content tileset', () => {
    const t = tilesetFromData({
      columns: 4,
      rows: 4,
      cell_px: 32,
      wall_tile: 0,
      tiles: [
        {
          id: 3,
          name: '',
          wall: null,
          frames: 1,
          frame_ms: 250,
          autotile_border: null,
          autotile_over: [],
          emissive: 1.5,
        },
        {
          id: 4,
          name: '',
          wall: null,
          frames: 1,
          frame_ms: 250,
          autotile_border: null,
          autotile_over: [],
        },
      ],
    });
    expect(t.emissive).toEqual({ 3: 1.5 });
  });

  it('casts from walls, raised ground, roofs and standing sprites, on the shadow layer only', () => {
    const { map, objects } = world();
    const casters: string[] = [];
    map.group.traverse((o) => {
      if (o.layers.isEnabled(SHADOW_LAYER)) {
        expect(o.layers.isEnabled(0)).toBe(false);
        casters.push(o.parent!.name);
      }
    });
    // The raised block's chunk casts its ground and walls; flat chunks cast nothing.
    expect(casters.sort()).toEqual(['cliffs:0:0', 'ground0:0:0']);
    expect(objects.sprites.caster?.layers.isEnabled(SHADOW_LAYER)).toBe(true);
    expect(objects.blobs.caster).toBeUndefined();
  });
});

describe('atmosphere', () => {
  it('binds tile and sprite materials while an effect is on, and unbinds them after', () => {
    const { scene, map, objects, view } = world();
    const atmosphere = new Atmosphere();
    atmosphere.update(scene, view, 16);
    expect(defines(map.material)).toEqual([]);
    atmosphere.set(atmosphereFromData({ fog: { density: 0.5 }, sun: { shadows: 0.5 } }));
    const version = map.material.version;
    atmosphere.update(scene, view, 16);
    expect(defines(map.material).sort()).toEqual(['ATMOSPHERE', 'SUN_SHADOWS']);
    expect(defines(objects.sprites.material).sort()).toEqual([
      'ALPHA_TEST',
      'ATMOSPHERE',
      'SUN_SHADOWS',
    ]);
    expect(map.material.version).toBeGreaterThan(version);
    // Every material shares the atmosphere's uniforms: one change reaches them all.
    expect(map.material.uniforms.atmoFog).toBe(atmosphere.uniforms.atmoFog);
    expect(objects.sprites.material.uniforms.atmoFog).toBe(atmosphere.uniforms.atmoFog);
    expect(atmosphere.uniforms.atmoFog.value.x).toBeGreaterThan(0);
    // Off again: the materials compile as they did before.
    atmosphere.set(DEFAULT_ATMOSPHERE);
    atmosphere.update(scene, view, 16);
    expect(defines(map.material)).toEqual([]);
    expect(defines(objects.sprites.material)).toEqual(['ALPHA_TEST']);
  });

  it('fogs blob and baked shadows like the ground under them; only surfaces take sun shadows', () => {
    const { scene, map, objects, view } = world();
    const atmosphere = new Atmosphere();
    atmosphere.set(atmosphereFromData({ fog: { density: 0.5 } }), map);
    atmosphere.update(scene, view, 16);
    // The soft batches compile the fog (alpha kept, colour toward the fog), with the
    // shared uniforms, so no dark patch floats on misty ground.
    for (const b of [objects.blobs, objects.shadows]) {
      expect(b.mesh.visible).toBe(true);
      expect(defines(b.material)).toEqual(['ATMOSPHERE']);
      expect(b.material.uniforms.atmoFog).toBe(atmosphere.uniforms.atmoFog);
    }
    atmosphere.set(atmosphereFromData({ fog: { density: 0.5 }, sun: { shadows: 0.5 } }), map);
    atmosphere.update(scene, view, 16);
    expect(defines(objects.blobs.material)).toEqual(['ATMOSPHERE']);
    expect(defines(objects.sprites.material)).toContain('SUN_SHADOWS');
    expect(objects.blobs.mesh.visible).toBe(false);
  });

  it("measures height fog from the map's base ground and takes its tile size", () => {
    const { scene, map, view } = world();
    // Most of the field stands at 16; the raised block does not move the base.
    expect(map.baseHeight).toBe(16);
    const atmosphere = new Atmosphere();
    atmosphere.set(atmosphereFromData({ fog: { density: 0.5, height: 2 } }), map);
    atmosphere.update(scene, view, 16);
    const u = atmosphere.uniforms;
    expect(u.atmoMap.value.toArray()).toEqual([16, 20 * 32, 20 * 32, 0]);
    expect(u.atmoFog2.value.x).toBeCloseTo(1 / 64, 9);
    // A map of 64-pixel tiles: every distance in tiles is in its tiles.
    const big = new MapView(
      new MapGrid({ width: 4, height: 4, tileSize: 64 }),
      tileset,
      new THREE.Texture(),
    );
    atmosphere.set(atmosphereFromData({ fog: { density: 0.5, height: 2 } }), big);
    expect(atmosphere.tileSize).toBe(64);
    expect(u.atmoFog2.value.x).toBeCloseTo(1 / 128, 9);
    expect(big.baseHeight).toBe(0);
  });

  it('lays fogged ground past the map edge while there is fog, so the mist has no edge', () => {
    const { map } = world();
    const atmosphere = new Atmosphere();
    expect(atmosphere.beyond.visible).toBe(false);
    atmosphere.set(atmosphereFromData({ fog: { density: 0.5 } }), map);
    expect(atmosphere.beyond.visible).toBe(true);
    // Under the map's lowest ground, reaching far past every edge.
    expect(atmosphere.beyond.position.z).toBeLessThan(0);
    expect(atmosphere.beyond.scale.x).toBeGreaterThan(640 + 20_000);
    expect((atmosphere.beyond.material as THREE.ShaderMaterial).uniforms.atmoFog).toBe(
      atmosphere.uniforms.atmoFog,
    );
    atmosphere.set(atmosphereFromData({ sun: { shadows: 0.5 } }), map);
    expect(atmosphere.beyond.visible).toBe(false);
  });

  it('hides blob and baked shadows while the sun casts, and lights lamps only when asked', () => {
    const { scene, objects, view } = world();
    const atmosphere = new Atmosphere();
    atmosphere.update(scene, view, 16);
    expect(objects.blobs.mesh.visible).toBe(true);
    expect(objects.lights.pools.visible).toBe(false);
    atmosphere.set(atmosphereFromData({ sun: { shadows: 0.5 } }));
    atmosphere.update(scene, view, 16);
    expect(objects.blobs.mesh.visible).toBe(false);
    expect(objects.shadows.mesh.visible).toBe(false);
    expect(objects.lights.pools.visible).toBe(false);
    atmosphere.set(atmosphereFromData({ glow: { lights: 1 } }));
    atmosphere.update(scene, view, 16);
    expect(objects.blobs.mesh.visible).toBe(true);
    expect(objects.lights.pools.visible).toBe(true);
    expect(objects.lights.beams.visible).toBe(true);
  });

  it('makes one instanced draw per particle kind; leaves and petals need LPC art', () => {
    const atmosphere = new Atmosphere();
    atmosphere.set(
      atmosphereFromData({
        particles: [
          { kind: 'motes', count: 70 },
          { kind: 'petals', count: 12 },
        ],
      }),
    );
    const [motes, petals] = atmosphere.particles;
    const meshes = () => atmosphere.group.children.filter((c) => c.name.startsWith('particles:'));
    expect(meshes()).toHaveLength(2);
    expect((motes!.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount).toBe(70);
    expect(motes!.mesh.visible).toBe(true);
    expect(petals!.mesh.visible).toBe(false);
    atmosphere.setParticleArt({
      texture: new THREE.Texture(),
      leaves: [],
      petals: [{ u0: 0, v0: 0.1, u1: 0.1, v1: 0, aspect: 1 }],
    });
    expect(atmosphere.particles[1]!.mesh.visible).toBe(true);
    expect(atmosphere.particles[1]!.material.defines).toHaveProperty('PETALS');
    atmosphere.set(DEFAULT_ATMOSPHERE);
    expect(meshes()).toHaveLength(0);
  });

  it('fills all the ground in view with particles, on a portrait phone as on a wide screen', () => {
    const { scene, map, view } = world();
    const atmosphere = new Atmosphere();
    atmosphere.set(atmosphereFromData({ particles: [{ kind: 'motes', count: 80 }] }), map);
    const box = () => {
      const u = atmosphere.particles[0]!.material.uniforms;
      const min = u.boxMin!.value as THREE.Vector3;
      const size = u.boxSize!.value as THREE.Vector3;
      return { minX: min.x, maxX: min.x + size.x, minY: min.y, maxY: min.y + size.y };
    };
    for (const [w, h] of [
      [16, 9],
      [360, 780],
    ] as const) {
      view.setAspect(w, h);
      atmosphere.update(scene, view, 16);
      const ground = groundFootprint(view.camera, 16, { minX: 0, maxX: 0, minY: 0, maxY: 0 });
      const b = box();
      expect(b.minX).toBeLessThanOrEqual(ground.minX);
      expect(b.maxX).toBeGreaterThanOrEqual(ground.maxX);
      expect(b.minY).toBeLessThanOrEqual(ground.minY);
      expect(b.maxY).toBeGreaterThanOrEqual(ground.maxY);
      // The same number per area of ground: a wide screen's view holds the map's count.
      const area = (b.maxX - b.minX) * (b.maxY - b.minY);
      expect(atmosphere.particles[0]!.drawn).toBe(Math.round((80 * area) / PARTICLE_AREA));
    }
    expect(atmosphere.particles[0]!.drawn).toBeGreaterThan(160);
    // Only over the map: its size bounds them (a region would add a mask).
    expect(atmosphere.uniforms.atmoMap.value.y).toBe(640);
    expect(atmosphere.particles[0]!.material.defines).not.toHaveProperty('REGION');
  });

  it("keeps a region's particles in it with a mask of its tiles", () => {
    const { map } = world();
    for (let y = 2; y < 4; y++) for (let x = 5; x < 9; x++) map.grid.setRegion(x, y, 4);
    const atmosphere = new Atmosphere();
    atmosphere.set(
      atmosphereFromData({ particles: [{ kind: 'fireflies', region: 4 }, { kind: 'motes' }] }),
      map,
    );
    const [fireflies, motes] = atmosphere.particles;
    expect(fireflies!.material.defines).toHaveProperty('REGION');
    const mask = fireflies!.material.uniforms.regionMask!.value as THREE.DataTexture;
    expect(mask.image.width).toBe(20);
    const at = (x: number, y: number) => (mask.image.data as Uint8Array)[y * 20 + x];
    expect([at(5, 2), at(8, 3), at(4, 2), at(5, 4)]).toEqual([255, 255, 0, 0]);
    expect(motes!.material.defines).not.toHaveProperty('REGION');
    atmosphere.dispose();
  });

  it('keeps leaf and petal pictures in their own shape', () => {
    const atmosphere = new Atmosphere();
    atmosphere.setParticleArt({
      texture: new THREE.Texture(),
      leaves: [{ u0: 0, v0: 0.1, u1: 0.1, v1: 0, aspect: 11 / 7 }],
      petals: [],
    });
    atmosphere.set(atmosphereFromData({ particles: [{ kind: 'leaves' }] }));
    const aspects = atmosphere.particles[0]!.material.uniforms.rectAspect!.value as number[];
    expect(aspects[0]).toBeCloseTo(11 / 7, 9);
  });
});

describe('sun shadow map', () => {
  it('covers all the ground a portrait phone sees, not only the middle', () => {
    const view = new P2DCamera();
    view.setAspect(360, 780);
    view.snap({ x: 640, y: 464 });
    const shadow = new SunShadow(1024);
    const sun = new THREE.Vector3(...Object.values(sunDirection(160, 42)));
    shadow.fit(view.camera, sun, 0);
    // The ground at the top and bottom corners of the screen, and the player's.
    const points = [
      { x: -1, y: 1 },
      { x: 1, y: 1 },
      { x: -1, y: -1 },
      { x: 1, y: -1 },
      { x: 0, y: 0 },
    ].map((ndc) => view.pick(ndc)!);
    expect(points[0]!.y).toBeLessThan(-1000);
    for (const p of points) {
      const uv = new THREE.Vector3(p.x, -p.y, 0).applyMatrix4(shadow.matrix);
      expect(uv.x).toBeGreaterThan(0);
      expect(uv.x).toBeLessThan(1);
      expect(uv.y).toBeGreaterThan(0);
      expect(uv.y).toBeLessThan(1);
    }
    shadow.dispose();
  });

  it('covers the ground in view and moves in whole texels, so shadows never shimmer', () => {
    const view = new P2DCamera();
    view.setAspect(16, 9);
    view.snap({ x: 1000, y: 800 });
    const shadow = new SunShadow(1024);
    const sun = new THREE.Vector3(...Object.values(sunDirection(200, 40)));
    shadow.fit(view.camera, sun, 0);
    const uv = (x: number, y: number) => new THREE.Vector3(x, -y, 0).applyMatrix4(shadow.matrix);
    // The focus and the view's far corners land inside the map.
    for (const [x, y] of [
      [1000, 800],
      [1000 - 500, 800 - 450],
      [1000 + 500, 800 - 450],
    ] as const) {
      const p = uv(x, y);
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(1);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(1);
    }
    // A fixed point sits at the same place within its texel after the camera moves a bit.
    const frac = (v: number) => (((v * 1024) % 1) + 1) % 1;
    const before = uv(900, 700);
    view.snap({ x: 1000.37, y: 800.21 });
    shadow.fit(view.camera, sun, 0);
    const after = uv(900, 700);
    expect(frac(after.x)).toBeCloseTo(frac(before.x), 3);
    expect(frac(after.y)).toBeCloseTo(frac(before.y), 3);
    shadow.dispose();
  });
});

describe('object glow and lights', () => {
  it('glows a lamp head, pools light at its foot and sends a beam from the glow', () => {
    const lamp = atlas.objects['lamp-post-twin']!;
    expect(lamp.glow).toBeDefined();
    const layer = new ObjectLayer(atlas, new THREE.Texture(), 50);
    layer.add('lamp-post-twin', 400, 300, 16);
    const glow = layer.sprites.get(1)!.glow!;
    // The glow is the top of the lamp, as fractions of the sprite from its bottom-left.
    expect(glow.y1).toBeCloseTo(1 - (lamp.glow!.y - lamp.sprite.y) / lamp.sprite.h, 6);
    expect(glow.y0).toBeGreaterThan(0.6);
    expect(glow.strength).toBe(lamp.glow!.strength);
    expect(layer.lights.size).toEqual({ pools: 1, beams: lamp.shaft ? 1 : 0 });
    // Objects without these get none.
    const plain = new ObjectLayer(atlas, new THREE.Texture(), 50);
    plain.add('oak', 400, 300, 16);
    expect(plain.sprites.get(1)!.glow!.strength).toBe(0);
    expect(plain.lights.size).toEqual({ pools: 0, beams: 0 });
  });

  it('glows, lights and sends a beam from flat objects too', () => {
    const flat: ObjectAtlas = {
      ...atlas,
      objects: {
        rune: {
          label: 'Rune',
          kind: 'prop',
          pack: 'x',
          sprite: { x: 0, y: 0, w: 32, h: 32 },
          foot: { x: 16, y: 16 },
          flat: true,
          glow: { x: 8, y: 8, w: 16, h: 16, strength: 2 },
          light: { radius: 64, color: '#80c0ff', intensity: 1 },
          shaft: { length: 2, width: 16, intensity: 0.4 },
        },
      },
    };
    const layer = new ObjectLayer(flat, new THREE.Texture(), 50);
    layer.add('rune', 200, 100, 16);
    expect(layer.sprites.get(1)).toMatchObject({
      mode: 'flat',
      x: 200,
      glow: { x0: 0.25, x1: 0.75, y0: 0.25, y1: 0.75, strength: 2 },
    });
    expect(layer.lights.size).toEqual({ pools: 1, beams: 1 });
    // No baked or blob shadow under something lying on the ground.
    expect(layer.shadows.size + layer.blobs.size).toBe(0);
  });

  it('writes sprite changes in place', () => {
    const batch = new SpriteBatch(new THREE.Texture());
    const id = batch.add({
      x: 1,
      y: 2,
      z: 3,
      width: 10,
      height: 20,
      uv: { u0: 0, v0: 0, u1: 1, v1: 1 },
      glow: { x0: 0, y0: 0.5, x1: 1, y1: 1, strength: 2 },
    });
    batch.update(id, { x: 5, lift: 7 });
    expect(batch.get(id)).toMatchObject({ x: 5, y: 2, z: 3, lift: 7, mode: 'billboard' });
    expect(batch.get(id)!.glow).toEqual({ x0: 0, y0: 0.5, x1: 1, y1: 1, strength: 2 });
  });
});

describe('screen effects', () => {
  it('sizes the blur by the scene, so a portrait phone gets the same blur against its tiles', () => {
    const blurOf = (w: number, h: number) => {
      const view = new P2DCamera();
      view.setAspect(w, h);
      const scale = PostPipeline.sceneScale(view, h);
      // A tile on screen, and the blur a map's blur of 5 gives.
      return { tile: scale * 32, sigma: PostPipeline.depthBlur(5, scale) };
    };
    const desktop = blurOf(1920, 1080);
    expect(desktop.tile).toBeCloseTo(1920 / 28, 6);
    expect(desktop.sigma).toBeCloseTo(5, 6);
    // A phone held upright at two device pixels per CSS pixel.
    const phone = blurOf(720, 1560);
    expect(phone.tile).toBeCloseTo(720 / 28, 6);
    expect(phone.sigma / phone.tile).toBeCloseTo(desktop.sigma / desktop.tile, 6);
  });

  it('shrinks the image before a large blur, so its taps never skip pixels', () => {
    // A small blur runs at half size; each doubling of the blur moves down a level.
    expect(PostPipeline.levelFor(2, 0)).toBe(1);
    expect(PostPipeline.levelFor(5, 0)).toBe(1);
    expect(PostPipeline.levelFor(7.2, 0)).toBe(2);
    expect(PostPipeline.levelFor(12, 0)).toBe(3);
    expect(PostPipeline.levelFor(400, 0)).toBe(4);
    // Bloom starts at a quarter size.
    expect(PostPipeline.levelFor(3, 2)).toBe(2);
    // At the chosen level the 9 taps sit at most 1.5 texels apart (sigma 1.75 steps).
    for (const sigma of [1, 3, 5.3, 7.2, 12, 20, 40])
      expect(sigma / 2 ** PostPipeline.levelFor(sigma, 0) / 1.75).toBeLessThanOrEqual(1.5);
  });
});
