import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { CharacterLayer, DEFAULT_PRESET, DIRECTIONS, type Look } from '../src/index.js';
import { bytesPerCall } from '../../../tests/support/alloc.js';
import { lpcLibrary, lpcLook, prepared } from './lpc.js';

/** The game's LPC art, every sheet the tests draw loaded up front. */
const library = lpcLibrary();
const look = (cloth: string): Look => lpcLook(cloth);
const SWORD = { part: 'lpc.male.weapon_sword_longsword.longsword' };
const SHIELD = { part: 'lpc.male.shield_round.brown' };

beforeAll(async () => {
  await prepared(
    library,
    ...['cloth.blue', 'cloth.red', 'cloth.forest', 'cloth.purple'].map((c) => ({
      ...look(c),
      weapon_main: SWORD,
      shield: SHIELD,
    })),
  );
}, 60_000);

/** A clock that moves 1 ms each time it is read: a 4 ms budget composes 4 frames. */
function tickingClock() {
  let t = 0;
  return () => t++;
}

/** A clock whose budget is spent before the first frame: nothing is composed. */
function spentClock() {
  let t = 0;
  return () => (t += 100);
}

/** Updates until every character has the picture of what it does now. */
function settle(layer: CharacterLayer): number {
  let updates = 0;
  do {
    layer.update(16);
    updates++;
  } while (layer.pendingBakes > 0 && updates < 1000);
  return updates;
}

/** Sprites drawn on screen; the sun's caster copies (SHADOW_LAYER only) are not counted. */
function instances(layer: CharacterLayer): number {
  let n = 0;
  layer.group.traverse((o) => {
    if (
      o instanceof THREE.Mesh &&
      o.layers.isEnabled(0) &&
      o.geometry instanceof THREE.InstancedBufferGeometry
    )
      n += o.geometry.instanceCount;
  });
  return n;
}

describe('character layer', () => {
  it('spreads baking across frames, a frame at a time, within the time budget', () => {
    const layer = new CharacterLayer(DEFAULT_PRESET, library, { bakeBudgetMs: 4 });
    for (const p of ['cloth.blue', 'cloth.red', 'cloth.forest']) {
      layer.add({ look: look(p), x: 0, y: 0, z: 0, direction: 'down', animation: 'walk' });
    }
    const clock = tickingClock();
    layer.update(16, clock);
    // Nothing is drawn until a whole bake is in the atlas.
    expect([layer.baker.bakes, layer.pendingBakes, instances(layer)]).toEqual([0, 3, 0]);
    let updates = 1;
    while (layer.pendingBakes > 0) {
      layer.update(16, clock);
      updates++;
    }
    // Three walks of 8 frames in 4 directions, 4 frames an update.
    expect(updates).toBe((3 * 32) / 4);
    expect(layer.baker.bakes).toBe(3);
    // Three characters and three shadows.
    expect(instances(layer)).toBe(6);
  });

  it('shares bakes between characters with the same look', () => {
    const layer = new CharacterLayer(DEFAULT_PRESET, library);
    for (let i = 0; i < 20; i++)
      layer.add({
        look: look('cloth.blue'),
        x: i,
        y: 0,
        z: 0,
        direction: 'left',
        animation: 'walk',
      });
    settle(layer);
    expect(layer.baker.bakes).toBe(1);
  });

  it('draws the old picture until the new look is baked, then the new one', () => {
    const layer = new CharacterLayer(DEFAULT_PRESET, library);
    const id = layer.add({
      look: look('cloth.blue'),
      x: 0,
      y: 0,
      z: 0,
      direction: 'down',
      animation: 'walk',
    });
    settle(layer);
    const blue = layer.drawnBake(id)!;
    expect(layer.stale).toBe(0);
    layer.set(id, { look: look('cloth.purple') });
    layer.update(16, tickingClock());
    // Still the blue walk (no flicker, never nothing) while the purple one bakes.
    expect(layer.drawnBake(id)).toBe(blue);
    expect(instances(layer)).toBe(2);
    expect(layer.stale).toBe(1);
    settle(layer);
    expect(layer.drawnBake(id)!.key).not.toBe(blue.key);
    expect(layer.baker.bakes).toBe(2);
    expect(layer.stale).toBe(0);
  });

  it('rebakes on a look change and restarts an animation when it changes', () => {
    const layer = new CharacterLayer(DEFAULT_PRESET, library);
    const id = layer.add({
      look: look('cloth.blue'),
      x: 0,
      y: 0,
      z: 0,
      direction: 'down',
      animation: 'walk',
    });
    settle(layer);
    layer.set(id, { look: look('cloth.purple') });
    settle(layer);
    expect(layer.baker.bakes).toBe(2);
    layer.set(id, {
      animation: 'slash',
      look: { ...look('cloth.purple'), weapon_main: SWORD },
    });
    settle(layer);
    // One sprite on the longsword's 192-pixel slash frame (body and blade) and the shadow.
    expect(instances(layer)).toBe(2);
    expect(layer.drawnBake(id)).toMatchObject({ size: 192, big: true, directions: ['down'] });
    layer.remove(id);
    expect(instances(layer)).toBe(0);
  });

  it('bakes a big frame for the way the character faces, and turning bakes the new way', () => {
    const layer = new CharacterLayer(DEFAULT_PRESET, library);
    const id = layer.add({
      look: { ...look('cloth.blue'), weapon_main: SWORD },
      x: 0,
      y: 0,
      z: 0,
      direction: 'left',
      animation: 'slash',
    });
    settle(layer);
    const left = layer.drawnBake(id)!;
    expect(left.directions).toEqual(['left']);
    layer.set(id, { direction: 'right' });
    layer.update(16, spentClock());
    // Until the right-facing swing is baked, the left one draws.
    expect(layer.drawnBake(id)).toBe(left);
    settle(layer);
    expect(layer.drawnBake(id)!.directions).toEqual(['right']);
    // Body-size bakes hold every direction: turning while walking bakes nothing.
    layer.set(id, { animation: 'walk' });
    layer.update(2000);
    settle(layer);
    const bakes = layer.baker.bakes;
    layer.set(id, { direction: 'up' });
    settle(layer);
    expect(layer.baker.bakes).toBe(bakes);
    expect(layer.drawnBake(id)!.directions).toHaveLength(4);
  });

  it('never evicts a bake a character draws; a bake that does not fit waits for room', () => {
    // Small pages: 1024 pixels hold 25 cells of 192, four one-way slashes (6 frames each).
    const layer = new CharacterLayer(DEFAULT_PRESET, library, {
      pageSize: 1024,
      oversizeBudgetBytes: 2 * 1024 * 1024 * 4,
      showWeapons: 'always',
    });
    const cloths = ['cloth.blue', 'cloth.red', 'cloth.forest', 'cloth.purple', 'cloth.tan'];
    const ids = cloths.map((p) =>
      layer.add({
        look: { ...look(p), weapon_main: SWORD },
        x: 0,
        y: 0,
        z: 0,
        direction: 'down',
        animation: 'slash',
      }),
    );
    for (let i = 0; i < 20; i++) layer.update(16);
    const big = layer.baker.atlases[2]!;
    expect(big.options.cell).toBe(192);
    // Four swings fit; the fifth waits, drawing nothing new, and nothing in use was evicted.
    const drawn = ids.map((id) => layer.drawnBake(id));
    expect(drawn.slice(0, 4).every((b) => b?.ready && b.size === 192)).toBe(true);
    expect(drawn[4]?.size ?? 64).toBe(64);
    expect(layer.pendingBakes).toBe(1);
    expect(big.evictions).toBe(0);
    // One stops swinging: its swing is no longer in use, so the fifth takes its room.
    layer.set(ids[0]!, { animation: 'walk' });
    settle(layer);
    expect(layer.drawnBake(ids[4]!)).toMatchObject({ size: 192, ready: true });
    expect(big.evictions).toBe(1);
    for (let i = 1; i < 4; i++) expect(layer.drawnBake(ids[i]!)).toBe(drawn[i]);
  });

  it('never locks up when every bake in the body atlas is in use', () => {
    // One page of 512 pixels: 64 cells of 64, two walks in four directions (32 cells each).
    const layer = new CharacterLayer(DEFAULT_PRESET, library, {
      pageSize: 512,
      budgetBytes: 512 * 512 * 4,
    });
    const walker = (cloth: string) =>
      layer.add({ look: look(cloth), x: 0, y: 0, z: 0, direction: 'down', animation: 'walk' });
    const [a, b] = [walker('cloth.blue'), walker('cloth.red')];
    settle(layer);
    const body = layer.baker.atlases[0]!;
    const bWalk = layer.drawnBake(b)!;
    expect([body.size, layer.drawnBake(a)!.directions.length]).toEqual([2, 4]);
    // A third look finds every cell in use: it waits, and nothing in use is evicted.
    const c = walker('cloth.forest');
    for (let i = 0; i < 5; i++) layer.update(16);
    expect([layer.drawnBake(c), layer.pendingBakes, body.evictions]).toEqual([undefined, 1, 0]);
    // A stops: with no room anywhere it gives up its own walk for its idle, rather than
    // wait for room that nothing would ever free (it shows nothing for the frames the bake
    // takes). Its walk's cells then give the third look a walk for the way it faces.
    layer.set(a, { animation: 'idle' });
    for (let i = 0; i < 10; i++) layer.update(16);
    expect(layer.pendingBakes).toBe(0);
    expect(layer.drawnBake(a)).toMatchObject({ ready: true, directions: DIRECTIONS });
    expect(layer.drawnBake(c)).toMatchObject({ ready: true, directions: ['down'] });
    // B's walk was in use all along: never evicted, still drawn.
    expect(layer.drawnBake(b)).toBe(bWalk);
    expect(body.evictions).toBe(1);
    // Turning bakes the new way while the old one draws.
    layer.set(c, { direction: 'left' });
    layer.update(16, spentClock());
    expect(layer.drawnBake(c)!.directions).toEqual(['down']);
    settle(layer);
    expect(layer.drawnBake(c)!.directions).toEqual(['left']);
    expect(layer.drawnBake(b)).toBe(bWalk);
    // Room again (B leaves): the next change bakes every direction once more.
    layer.remove(b);
    layer.set(c, { animation: 'idle' });
    settle(layer);
    expect(layer.drawnBake(c)!.directions).toEqual(DIRECTIONS);
  });

  it('makes no objects per frame while 100 characters walk and turn', async () => {
    const layer = new CharacterLayer(DEFAULT_PRESET, library);
    const cloths = ['cloth.blue', 'cloth.red', 'cloth.forest', 'cloth.purple'];
    const ids = Array.from({ length: 100 }, (_, i) =>
      layer.add({
        look: look(cloths[i % 4]!),
        x: i * 7,
        y: i * 3,
        z: 0,
        direction: 'down',
        animation: 'walk',
      }),
    );
    settle(layer);
    // As the demo crowd and the live world move them: one reused change per character.
    const step = { x: 0, y: 0, z: 0, direction: DIRECTIONS[0]!, animation: 'walk' };
    const at = new Float64Array(ids.length);
    let frame = 0;
    const walk = () => {
      frame++;
      for (let i = 0; i < ids.length; i++) {
        at[i] = at[i]! + 0.7;
        step.x = at[i]!;
        step.y = i * 3 + at[i]! / 2;
        step.direction = DIRECTIONS[((frame >> 6) + i) & 3]!;
        layer.set(ids[i]!, step);
      }
      layer.update(16);
    };
    // A number or an object per character per frame would be 1,600 bytes or more (it was
    // 4,800 while the shadows and the sprites passed the batch props of two shapes), and a
    // closure per frame about 90: what is left is the engine boxing a number or two.
    expect(await bytesPerCall(walk)).toBeLessThan(48);
    expect(layer.pendingBakes).toBe(0);
  });

  it('gives up a bake nobody waits for any more', () => {
    const layer = new CharacterLayer(DEFAULT_PRESET, library);
    const id = layer.add({
      look: look('cloth.blue'),
      x: 0,
      y: 0,
      z: 0,
      direction: 'down',
      animation: 'walk',
    });
    settle(layer);
    layer.set(id, { look: look('cloth.red') });
    layer.update(16, tickingClock());
    expect(layer.baker.pending).toBe(1);
    // Changed again before the red walk was done: it is dropped and its cells freed.
    const entries = layer.baker.atlases[0]!.size;
    layer.set(id, { look: look('cloth.forest') });
    layer.update(16, spentClock());
    expect(layer.baker.pending).toBe(1);
    expect(layer.baker.atlases[0]!.size).toBe(entries);
    expect(layer.baker.abandoned).toBe(1);
    settle(layer);
    expect(layer.baker.bakes).toBe(2);
  });
});

describe('weapon display (B2.15)', () => {
  const armedLook: Look = {
    ...look('cloth.blue'),
    weapon_main: SWORD,
    shield: SHIELD,
  };
  const start = (layer: CharacterLayer) =>
    layer.add({ look: armedLook, x: 0, y: 0, z: 0, direction: 'down', animation: 'idle' });

  it('shows the weapon from an attack until a second after it, walking or not', () => {
    const layer = new CharacterLayer(DEFAULT_PRESET, library);
    const id = start(layer);
    layer.update(16);
    // Idle: no weapon, but the shield is still worn.
    expect(layer.armed(id)).toBe(false);
    expect(layer.shownLook(id)!.weapon_main).toBeUndefined();
    expect(layer.shownLook(id)!.shield).toEqual(SHIELD);
    layer.set(id, { animation: 'walk' });
    layer.update(500);
    expect(layer.armed(id)).toBe(false);

    // An attack shows it at once.
    layer.set(id, { animation: 'slash' });
    expect(layer.armed(id)).toBe(true);
    expect(layer.shownLook(id)!.weapon_main).toEqual(SWORD);
    layer.update(480); // the slash plays 6 frames of 80 ms
    // Walking inside the second after it keeps the weapon out.
    layer.set(id, { animation: 'walk' });
    layer.update(990);
    expect(layer.armed(id)).toBe(true);
    layer.update(20);
    expect(layer.armed(id)).toBe(false);
    // Attacking while walking brings it back.
    layer.set(id, { animation: 'thrust' });
    expect(layer.armed(id)).toBe(true);
  });

  it('keeps the weapon while attacks follow each other, and through a long cast', () => {
    const layer = new CharacterLayer(DEFAULT_PRESET, library);
    const id = start(layer);
    layer.set(id, { animation: 'shoot' }); // 13 frames of 70 ms
    for (let t = 0; t < 900; t += 100) layer.update(100);
    expect(layer.armed(id)).toBe(true);
    layer.set(id, { animation: 'idle' });
    layer.update(1100);
    expect(layer.armed(id)).toBe(false);
  });

  it('stops queueing a look without weapons once its attack is over', () => {
    const layer = new CharacterLayer(DEFAULT_PRESET, library);
    const id = layer.add({
      look: look('cloth.red'),
      x: 0,
      y: 0,
      z: 0,
      direction: 'down',
      animation: 'slash',
    });
    layer.update(16);
    expect(layer.armed(id)).toBe(true);
    layer.set(id, { animation: 'idle' });
    settle(layer);
    const bakes = layer.baker.bakes;
    // The weapon's linger time runs out: the picture is the same, so nothing bakes, and
    // the character is not asked about again frame after frame.
    layer.update(1100);
    expect(layer.armed(id)).toBe(false);
    const request = vi.spyOn(layer.baker, 'request');
    for (let i = 0; i < 5; i++) layer.update(16);
    expect(request).not.toHaveBeenCalled();
    expect(layer.pendingBakes).toBe(0);
    expect(layer.baker.bakes).toBe(bakes);
  });

  it('bakes the weaponless look apart, and can always show weapons', () => {
    const layer = new CharacterLayer(DEFAULT_PRESET, library);
    const id = start(layer);
    settle(layer);
    const unarmed = layer.baker.bakes;
    layer.set(id, { animation: 'slash' });
    settle(layer);
    expect(layer.baker.bakes).toBe(unarmed + 1);

    const always = new CharacterLayer(DEFAULT_PRESET, library, { showWeapons: 'always' });
    const other = start(always);
    always.update(16);
    expect(always.armed(other)).toBe(true);
    expect(always.shownLook(other)!.weapon_main).toBeDefined();
  });
});
