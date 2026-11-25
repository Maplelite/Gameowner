import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  CharacterLayer,
  DEFAULT_PRESET,
  DIRECTIONS,
  directionOfAngle,
  EffectLayer,
  P2DCamera,
  rasterTexture,
  ScreenShake,
  SheetLayer,
  SINK_DEPTH,
  SINK_MS,
  Sparks,
  SpriteBatch,
  TELEGRAPH_SHAPES,
  TelegraphLayer,
  toWorld,
  type EffectArt,
  type SheetDef,
} from '../src/index.js';
import { mapToWorld } from '@mmorpg/shared';
import { bytesPerCall } from '../../../tests/support/alloc.js';
import { lpcLibrary, lpcLook, prepared, rasterFromPng } from './lpc.js';

/** The LPC monster and effect art the game ships (B5.9b): tests draw with it, never with art made here. */
const ART = resolve(import.meta.dirname, '../../client-web/public/assets');

let slime: SheetDef;
let spark: EffectArt;
let fire: EffectArt;

beforeAll(async () => {
  const [sheet, death, effects] = await Promise.all([
    rasterFromPng(resolve(ART, 'lpc-monsters/slime.png')),
    rasterFromPng(resolve(ART, 'lpc-monsters/slime-death.png')),
    rasterFromPng(resolve(ART, 'lpc-effects/effects.png')),
  ]);
  slime = {
    texture: rasterTexture(sheet),
    width: sheet.width,
    height: sheet.height,
    frame: 64,
    foot: 17,
    rows: { up: 0, left: 1, down: 2, right: 3 },
    animations: {
      idle: { start: 0, frames: 3, frameMs: 200, loop: true },
      walk: { start: 0, frames: 4, frameMs: 100, loop: true },
      attack: { start: 3, frames: 3, frameMs: 100, loop: false },
    },
    death: {
      texture: rasterTexture(death),
      width: death.width,
      height: death.height,
      frame: 32,
      columns: 3,
      frames: 18,
      frameMs: 50,
    },
  };
  const texture = rasterTexture(effects);
  const cells = (list: [number, number][]) =>
    list.map(([c, r]) => ({ x: c * 32, y: r * 32, w: 32, h: 32 }));
  spark = {
    texture,
    width: effects.width,
    height: effects.height,
    frames: cells([
      [0, 2],
      [1, 2],
    ]),
    frameMs: 60,
    loop: false,
    size: 40,
    glow: 0.8,
  };
  fire = {
    ...spark,
    frames: cells([
      [17, 0],
      [18, 0],
      [19, 0],
    ]),
    loop: true,
    frameMs: 90,
  };
});

/** The sprite batches of a group that draw something now, blob shadows left out. */
function batches(group: THREE.Object3D): SpriteBatch['mesh'][] {
  const out: SpriteBatch['mesh'][] = [];
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    const g = m.geometry as THREE.InstancedBufferGeometry | undefined;
    const solid = (m.material as THREE.Material | undefined)?.depthWrite === true;
    if (g?.getAttribute?.('iTint') && g.instanceCount > 0 && o.layers.mask === 1 && solid)
      out.push(m);
  });
  return out;
}

describe('sprite tint (B5.9b)', () => {
  it('lays a colour over a sprite and changes it in place', () => {
    const batch = new SpriteBatch(new THREE.Texture());
    const uv = { u0: 0, v0: 0, u1: 1, v1: 1 };
    const id = batch.add({ x: 0, y: 0, z: 0, width: 8, height: 8, uv });
    expect(batch.get(id)?.tint).toEqual({ r: 1, g: 1, b: 1, amount: 0 });
    batch.update(id, { tint: { r: 1, g: 0.5, b: 0, amount: 0.4 } });
    expect(batch.get(id)?.tint).toEqual({ r: 1, g: 0.5, b: 0, amount: expect.closeTo(0.4, 5) });
    expect(batch.material.vertexShader).toContain('iTint');
    expect(batch.material.fragmentShader).toContain('mix(c.rgb, vTint.rgb, vTint.a)');
  });
});

describe('characters fade and take a colour (B5.9b)', () => {
  const library = lpcLibrary();
  beforeAll(async () => {
    await prepared(library, lpcLook('cloth.blue'));
  });

  it('a blink fades the picture and a hit flashes it, frame by frame', () => {
    const layer = new CharacterLayer(DEFAULT_PRESET, library);
    const id = layer.add({
      look: lpcLook('cloth.blue'),
      x: 0,
      y: 0,
      z: 0,
      direction: 'down',
      animation: 'idle',
    });
    for (let i = 0; i < 40 && layer.pendingBakes > 0; i++) layer.update(16, () => 0);
    layer.set(id, { opacity: 0.35, tint: { r: 1, g: 1, b: 1, amount: 0.85 } });
    layer.update(16);
    const [mesh] = batches(layer.group);
    const misc = mesh!.geometry.getAttribute('iMisc') as THREE.InstancedBufferAttribute;
    const tint = mesh!.geometry.getAttribute('iTint') as THREE.InstancedBufferAttribute;
    expect(misc.getZ(0)).toBeCloseTo(0.35, 5);
    expect(tint.getW(0)).toBeCloseTo(0.85, 5);
    layer.set(id, { opacity: 1, tint: { r: 1, g: 1, b: 1, amount: 0 } });
    layer.update(16);
    expect(misc.getZ(0)).toBe(1);
    expect(tint.getW(0)).toBe(0);
  });

  it('plays the same attack again from its first frame on a new swing, and keeps the weapon out', () => {
    const layer = new CharacterLayer(DEFAULT_PRESET, library, { weaponLingerMs: 1000 });
    const id = layer.add({
      look: lpcLook('cloth.blue'),
      x: 0,
      y: 0,
      z: 0,
      direction: 'down',
      animation: 'idle',
    });
    const state = () => layer.get(id) as unknown as { time: number; armedUntil: number };
    layer.set(id, { animation: 'slash' });
    // Swings every 400 ms, longer than the weapon lingers: each one starts the strip again
    // and arms the weapon again, so it never freezes on the last frame or hides mid-fight.
    for (let swing = 0; swing < 5; swing++) {
      layer.update(400);
      expect(state().time).toBeGreaterThan(0);
      layer.set(id, { animation: 'slash', restart: true });
      expect(state().time).toBe(0);
      // Armed until a second after this swing (the layer's clock is 400 per swing).
      expect(state().armedUntil).toBe(400 * (swing + 1) + 1000);
    }
    // Without a restart, the same name does not start it again.
    layer.update(400);
    layer.set(id, { animation: 'slash' });
    expect(state().time).toBeGreaterThan(0);
  });

  it('makes no objects per frame while 100 characters walk, blink and flash', async () => {
    const layer = new CharacterLayer(DEFAULT_PRESET, library);
    const ids = Array.from({ length: 100 }, (_, i) =>
      layer.add({
        look: lpcLook('cloth.blue'),
        x: i * 7,
        y: i * 3,
        z: 0,
        direction: 'down',
        animation: 'walk',
      }),
    );
    for (let i = 0; i < 400 && layer.pendingBakes > 0; i++) layer.update(16, () => 0);
    // As the live world poses them each frame (B5.9b): one reused step with its colour.
    const white = { r: 1, g: 1, b: 1, amount: 0.85 };
    const none = { r: 1, g: 1, b: 1, amount: 0 };
    const step = {
      x: 0,
      y: 0,
      z: 0,
      direction: DIRECTIONS[0]!,
      animation: 'walk',
      opacity: 1,
      tint: none,
    };
    let frame = 0;
    const walk = () => {
      frame++;
      for (let i = 0; i < ids.length; i++) {
        step.x = i * 7 + frame * 0.7;
        step.y = i * 3;
        step.opacity = (frame >> 2) % 2 ? 0.35 : 0.9;
        step.tint = (frame + i) % 8 === 0 ? white : none;
        layer.set(ids[i]!, step);
      }
      layer.update(16);
    };
    expect(await bytesPerCall(walk)).toBeLessThan(48);
  });
});

describe('monsters drawn whole from LPC sheets (B5.9b)', () => {
  it('plays each direction row and animation, an attack for any attack, and its death once', () => {
    const layer = new SheetLayer();
    const id = layer.add({
      sheet: slime,
      x: 10,
      y: 20,
      z: 0,
      direction: 'left',
      animation: 'walk',
    });
    layer.update(150);
    const [mesh] = batches(layer.group);
    const uv = mesh!.geometry.getAttribute('iUv') as THREE.InstancedBufferAttribute;
    // The second walk frame of the left row (row 1): columns 64 to 128, rows 64 to 128.
    expect(uv.getX(0)).toBeCloseTo(64 / 512, 2);
    expect(uv.getW(0)).toBeCloseTo(64 / 256, 2);
    const misc = mesh!.geometry.getAttribute('iMisc') as THREE.InstancedBufferAttribute;
    // Its feet stand on the ground, not the frame's bottom.
    expect(misc.getW(0)).toBe(-17);
    // A paper-doll attack plays the sheet's attack.
    layer.set(id, { animation: 'slash' });
    layer.update(1);
    expect(uv.getX(0)).toBeCloseTo((3 * 64) / 512, 2);
    expect(layer.get(id)).toMatchObject({ animation: 'slash', dying: false });
    // Its death, on the death sheet, held at the last frame.
    layer.set(id, { animation: 'die' });
    layer.update(10_000);
    expect(layer.dying(id)).toBe(true);
    const [dead] = batches(layer.group);
    expect(dead).not.toBe(mesh);
    const deadUv = dead!.geometry.getAttribute('iUv') as THREE.InstancedBufferAttribute;
    // The last of 18 frames, three a row: column 2 of row 5 (half a texel in).
    expect(deadUv.getX(0)).toBeCloseTo((2 * 32 + 0.5) / 96, 5);
    expect(deadUv.getY(0)).toBeCloseTo((6 * 32 - 0.5) / 192, 5);
    // Standing up again (a revive): back on its own sheet.
    layer.set(id, { animation: 'idle' });
    layer.update(1);
    expect(layer.dying(id)).toBe(false);
    expect(batches(layer.group)).toEqual([mesh]);
    layer.remove(id);
    expect(layer.size).toBe(0);
    expect(batches(layer.group)).toEqual([]);
  });

  it('fades and takes a colour, its death too, and plays an attack again from its first frame', () => {
    const layer = new SheetLayer();
    const id = layer.add({ sheet: slime, x: 0, y: 0, z: 0, direction: 'down', animation: 'idle' });
    // A poison's colour and a stealth fade reach the drawn sprite.
    const poison = { r: 0x44 / 255, g: 0xcc / 255, b: 0x66 / 255, amount: 0.32 };
    layer.set(id, { opacity: 0.45, tint: poison });
    layer.update(16);
    const [mesh] = batches(layer.group);
    const misc = mesh!.geometry.getAttribute('iMisc') as THREE.InstancedBufferAttribute;
    const tint = mesh!.geometry.getAttribute('iTint') as THREE.InstancedBufferAttribute;
    expect(misc.getZ(0)).toBeCloseTo(0.45, 5);
    expect([tint.getX(0), tint.getY(0), tint.getZ(0), tint.getW(0)]).toEqual([
      expect.closeTo(poison.r, 5),
      expect.closeTo(poison.g, 5),
      expect.closeTo(poison.b, 5),
      expect.closeTo(0.32, 5),
    ]);
    // An attack: its last frame holds once played; a new swing starts it again.
    layer.set(id, { opacity: 1, tint: { r: 1, g: 1, b: 1, amount: 0 }, animation: 'slash' });
    layer.update(1);
    const uv = mesh!.geometry.getAttribute('iUv') as THREE.InstancedBufferAttribute;
    expect(uv.getX(0)).toBeCloseTo((3 * 64) / 512, 2);
    layer.update(1000);
    expect(uv.getX(0)).toBeCloseTo((5 * 64) / 512, 2);
    layer.set(id, { animation: 'slash' });
    layer.update(1);
    expect(uv.getX(0)).toBeCloseTo((5 * 64) / 512, 2);
    layer.set(id, { animation: 'slash', restart: true });
    layer.update(1);
    expect(uv.getX(0)).toBeCloseTo((3 * 64) / 512, 2);
    expect(misc.getZ(0)).toBe(1);
    expect(tint.getW(0)).toBe(0);
    // The death on its own sheet fades with it (the body going).
    layer.set(id, { animation: 'die', opacity: 0.3 });
    layer.update(16);
    const [dead] = batches(layer.group);
    expect(dead).not.toBe(mesh);
    const deadMisc = dead!.geometry.getAttribute('iMisc') as THREE.InstancedBufferAttribute;
    expect(deadMisc.getZ(0)).toBeCloseTo(0.3, 5);
  });

  it('a sheet with no death frames fades out and sinks when it dies, and stands again when revived', () => {
    const layer = new SheetLayer();
    const bare: SheetDef = { ...slime };
    delete bare.death;
    const id = layer.add({ sheet: bare, x: 0, y: 0, z: 0, direction: 'down', animation: 'idle' });
    layer.update(16);
    expect(layer.get(id)).toMatchObject({ dying: false, sunk: 0, fade: 1 });
    layer.set(id, { animation: 'die' });
    layer.update(1);
    expect(layer.get(id)!.fade).toBeGreaterThan(0.99);
    layer.update(SINK_MS / 2);
    const half = layer.get(id)!;
    expect(half.fade).toBeCloseTo(0.5, 1);
    expect(half.sunk).toBeCloseTo(SINK_DEPTH * 64 * 0.5, 0);
    const [mesh] = batches(layer.group);
    const misc = mesh!.geometry.getAttribute('iMisc') as THREE.InstancedBufferAttribute;
    expect(misc.getZ(0)).toBeCloseTo(0.5, 1);
    layer.update(SINK_MS * 2);
    expect(layer.get(id)).toMatchObject({ fade: 0 });
    expect(layer.get(id)!.sunk).toBeCloseTo(SINK_DEPTH * 64, 0);
    expect(misc.getZ(0)).toBe(0);
    // A sheet with death frames keeps its own death: no sink, no fade here.
    const other = layer.add({
      sheet: slime,
      x: 0,
      y: 0,
      z: 0,
      direction: 'down',
      animation: 'idle',
    });
    layer.set(other, { animation: 'die' });
    layer.update(2000);
    expect(layer.get(other)).toMatchObject({ dying: true, sunk: 0, fade: 1 });
    // Standing up again undoes it.
    layer.set(id, { animation: 'idle' });
    layer.update(16);
    expect(layer.get(id)).toMatchObject({ dying: false, sunk: 0, fade: 1 });
  });

  it('makes no objects per frame while 50 monsters walk, blink, flash and swing', async () => {
    const layer = new SheetLayer();
    const ids = Array.from({ length: 50 }, (_, i) =>
      layer.add({ sheet: slime, x: i, y: i, z: 0, direction: 'down', animation: 'walk' }),
    );
    const red = { r: 1, g: 0.2, b: 0.2, amount: 0.3 };
    const none = { r: 1, g: 1, b: 1, amount: 0 };
    const step = {
      x: 0,
      y: 0,
      z: 0,
      direction: DIRECTIONS[0]!,
      animation: 'walk',
      opacity: 1,
      tint: none,
      restart: false,
    };
    let frame = 0;
    const walk = () => {
      frame++;
      for (let i = 0; i < ids.length; i++) {
        step.x = i + frame;
        step.direction = DIRECTIONS[(frame + i) & 3]!;
        // Blinking, flashing and swinging again, as a fight draws them.
        step.opacity = (frame + i) & 1 ? 0.35 : 1;
        step.tint = (frame + i) % 3 === 0 ? red : none;
        step.animation = (frame + i) % 7 === 0 ? 'slash' : 'walk';
        step.restart = (frame + i) % 14 === 0;
        layer.set(ids[i]!, step);
      }
      layer.update(16);
    };
    expect(await bytesPerCall(walk)).toBeLessThan(48);
  });
});

describe('effect sprites (B5.9b)', () => {
  it('plays art once and ends, loops until stopped, and moves', () => {
    const layer = new EffectLayer();
    const once = layer.play(spark, 0, 0, 0, 26);
    const loop = layer.play(fire, 5, 5, 0);
    expect(layer.size).toBe(2);
    expect(layer.started).toBe(2);
    const [mesh] = batches(layer.group);
    const misc = mesh!.geometry.getAttribute('iMisc') as THREE.InstancedBufferAttribute;
    // In front of what it plays on, raised to the chest.
    expect(misc.getY(0)).toBeGreaterThan(0);
    expect(misc.getW(0)).toBe(26);
    layer.update(119);
    expect(layer.has(once)).toBe(true);
    layer.update(2);
    expect(layer.has(once)).toBe(false);
    layer.update(5000);
    expect(layer.has(loop)).toBe(true);
    layer.move(loop, 40, 50, 3);
    const pos = mesh!.geometry.getAttribute('iPos') as THREE.InstancedBufferAttribute;
    expect([pos.getX(0), pos.getY(0), pos.getZ(0)]).toEqual([40, 50, 3]);
    layer.stop(loop);
    expect(layer.size).toBe(0);
    layer.play(fire, 0, 0, 0);
    layer.clear();
    expect(layer.size).toBe(0);
  });

  it('makes no objects per frame while 30 effects loop', async () => {
    const layer = new EffectLayer();
    for (let i = 0; i < 30; i++) layer.play(fire, i, i, 0);
    expect(await bytesPerCall(() => layer.update(16))).toBeLessThan(48);
  });
});

describe('particles and light (B5.9b)', () => {
  it('bursts and fades, keeps to its budget by dropping the oldest, and makes no objects per frame', async () => {
    const sparks = new Sparks(32);
    sparks.burst(0, 0, 0, 20, 0xff8844);
    sparks.flash(0, 0, 10, 0xffffff);
    expect(sparks.count).toBe(21);
    // Past the budget the oldest give way: never more than it holds.
    sparks.burst(0, 0, 0, 40, 0xff8844);
    expect(sparks.count).toBe(32);
    expect(sparks.started).toBe(61);
    sparks.update(100);
    expect(sparks.count).toBe(32);
    sparks.update(1000);
    expect(sparks.count).toBe(0);
    sparks.burst(0, 0, 0, 10, 0x44ff44, 160, 1e9);
    expect(await bytesPerCall(() => sparks.update(16))).toBeLessThan(48);
    sparks.clear();
    expect(sparks.count).toBe(0);
  });
});

describe('ground telegraphs (B5.9b)', () => {
  it('draws each shape, fills toward the hit, shows the zone while it lasts, then goes', () => {
    const layer = new TelegraphLayer();
    for (const [i, shape] of TELEGRAPH_SHAPES.entries()) {
      layer.show({
        id: i,
        x: 100,
        y: 100,
        z: 0,
        facing: Math.PI / 2,
        shape,
        a: shape === 'ring' ? 20 : 60,
        b: shape === 'arc' ? 90 : 40,
        delayMs: 1000,
        durationMs: 500,
      });
    }
    expect(layer.size).toBe(5);
    expect(layer.started).toBe(5);
    // The same id again replaces it.
    layer.show({
      id: 0,
      x: 0,
      y: 0,
      z: 0,
      facing: 0,
      shape: 'circle',
      a: 30,
      b: 0,
      delayMs: 1000,
      durationMs: 0,
    });
    expect(layer.size).toBe(5);
    const circle = layer.group.children.find((g) => g.position.x === 0)!;
    const grow = circle.children[1]!;
    layer.update(500);
    expect(grow.scale.x).toBeCloseTo(0.5, 5);
    expect(grow.visible).toBe(true);
    layer.update(600);
    // Past the delay: the zone itself, no filling any more.
    expect(grow.visible).toBe(false);
    // Facing south on the map turns the shape the world's way (y up).
    const south = layer.group.children.find((g) => g.position.x === 100)!;
    expect(south.rotation.z).toBeCloseTo(-Math.PI / 2, 5);
    expect(south.position.y).toBe(-100);
    layer.update(500);
    expect(layer.size).toBe(0);
    layer.show({
      id: 9,
      x: 0,
      y: 0,
      z: 0,
      facing: 0,
      shape: 'line',
      a: 100,
      b: 10,
      delayMs: 100,
      durationMs: 0,
    });
    layer.clear();
    expect(layer.size).toBe(0);
  });
});

describe('map to world (B5.9b)', () => {
  it('places a map point as the shared convention says, with no new array', async () => {
    const v = new THREE.Vector3();
    for (const [x, y, z] of [
      [0, 0, 0],
      [320, 96, 8.6],
      [-5, 12, -3],
    ] as const) {
      expect(toWorld(x, y, z, v).toArray()).toEqual(mapToWorld(x, y, z));
    }
    expect(await bytesPerCall(() => toWorld(3, 4, 5, v))).toBeLessThan(8);
  });
});

describe('facing (B5.9b)', () => {
  it('turns an angle on the map into the way a body faces', () => {
    expect(directionOfAngle(0)).toBe('right');
    expect(directionOfAngle(Math.PI / 2)).toBe('down');
    expect(directionOfAngle(Math.PI)).toBe('left');
    expect(directionOfAngle(-Math.PI / 2)).toBe('up');
    expect(directionOfAngle(2 * Math.PI + 0.3)).toBe('right');
    expect(directionOfAngle(-3)).toBe('left');
  });
});

describe('screen shake (B5.9b)', () => {
  it('kicks, dies away, adds up to a cap, and follows the comfort switch', () => {
    const shake = new ScreenShake(1, 12);
    shake.kick(4);
    shake.update(16);
    expect(Math.hypot(shake.offset.x, shake.offset.y)).toBeGreaterThan(0);
    expect(shake.peak).toBe(4);
    for (let i = 0; i < 100; i++) shake.update(16);
    expect(shake.active).toBe(false);
    expect(shake.offset).toEqual({ x: 0, y: 0 });
    for (let i = 0; i < 10; i++) shake.kick(5);
    expect(shake.peak).toBe(12);
    // Less shake: a quarter; none: nothing at all.
    const reduced = new ScreenShake(0.25);
    reduced.kick(8);
    expect(reduced.peak).toBe(2);
    const off = new ScreenShake(0);
    off.kick(8);
    expect(off.kicks).toBe(0);
  });

  it('moves the camera by its offset, and back', () => {
    const view = new P2DCamera();
    view.snap({ x: 500, y: 400 });
    const still = view.camera.position.clone();
    view.shake.x = 6;
    view.shake.y = -3;
    view.update(0);
    expect(view.camera.position.x - still.x).toBeCloseTo(6, 5);
    expect(view.camera.position.y - still.y).toBeCloseTo(3, 5);
    view.shake.x = 0;
    view.shake.y = 0;
    view.update(0);
    expect(view.camera.position.distanceTo(still)).toBeCloseTo(0, 5);
  });
});
