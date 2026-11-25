import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScriptedInput, type GameClient } from '@mmorpg/client-core';
import type { MessageDef } from '@mmorpg/sdk';
import {
  diedMessage,
  healedMessage,
  healthMessage,
  hitMessage,
  projectileEndMessage,
  projectileMessage,
  reactionMessage,
  revivedMessage,
  swingMessage,
  TELEGRAPH_SHAPES,
  telegraphMessage,
} from '@mmorpg/module-combat/client';
import { mobInfo } from '@mmorpg/module-mobs/client';
import {
  castReleased,
  castStarted,
  triggeredMessage,
  type SkillLook,
} from '@mmorpg/module-skills/client';
import { statusLooksMessage } from '@mmorpg/module-status-effects/client';
import { decodePng } from '../../../tests/support/png.js';
import { bytesPerCall } from '../../../tests/support/alloc.js';

// The game's modules read the page's address as they load.
vi.hoisted(() => {
  const g = globalThis as { location?: unknown };
  g.location ??= { search: '', protocol: 'http:', host: 'localhost' };
});

import type { Stage } from '../src/render/stage.js';
import { useUi } from '../src/store.js';
import { effectsFrom, type Effect, type EffectsFile } from '../src/game/effect-art.js';
import {
  CAST_MEMORY_MS,
  CATEGORY_TINTS,
  FADE_AFTER_MS,
  FADE_MS,
  Fight,
  INVINCIBLE_TINT,
  MAX_FLIGHT_MS,
  STATUS_TINT,
  STEALTH_OPACITY,
  SWING_MS,
  tintOf,
  WHITE,
  type Pose,
} from '../src/game/fight.js';
import { MISSED_SWEEPS } from '../src/game/monsters.js';

/**
 * The fight on screen (B5.9b) with a fake connection, stand-in page elements and the
 * game's own LPC effect art: what each message draws, frame by frame, and that a frame
 * makes no objects.
 */

/** A page element with what the fight's overlays use. */
interface FakeElement {
  id: string;
  className: string;
  style: Record<string, string>;
  textContent: string;
  children: FakeElement[];
  readonly lastChild: FakeElement | null;
  append(...children: FakeElement[]): void;
  before(): void;
  remove(): void;
  querySelector(): null;
}

/** Every element the page made, newest last. */
const made: FakeElement[] = [];

function element(): FakeElement {
  const el: FakeElement = {
    id: '',
    className: '',
    style: {},
    textContent: '',
    children: [],
    get lastChild() {
      return this.children.at(-1) ?? null;
    },
    append(...children) {
      this.children.push(...children);
    },
    before() {},
    remove() {},
    querySelector: () => null,
  };
  made.push(el);
  return el;
}

/** A connection that delivers what the test says the server says. */
class FakeClient {
  private readonly handlers = new Map<string, Set<(m: unknown) => void>>();
  on<T>(def: MessageDef<T>, fn: (m: T) => void): () => void {
    const set = this.handlers.get(def.name) ?? new Set();
    set.add(fn as (m: unknown) => void);
    this.handlers.set(def.name, set);
    return () => void set.delete(fn as (m: unknown) => void);
  }
  emit<T>(def: MessageDef<T>, m: T): void {
    for (const fn of [...(this.handlers.get(def.name) ?? [])]) fn(m);
  }
}

const ME = 1;
const OTHER = 2;
const SLIME = 3;
const BURN_SKILL = 7;
const ONE_SHOT_SKILL = 8;

const LOOKS: SkillLook[] = [
  {
    skill: BURN_SKILL,
    animation: 'thrust',
    sprites: [
      { sprite: 'burn', anchor: 'projectile', at_ms: 0 },
      { sprite: 'crit', anchor: 'hit', at_ms: 0 },
    ],
    screenShake: 5,
    hitStopMs: 0,
  },
  {
    skill: ONE_SHOT_SKILL,
    animation: 'spellcast',
    // Art that plays once, named as a projectile: it must not vanish in flight.
    sprites: [{ sprite: 'hit', anchor: 'projectile', at_ms: 0 }],
    screenShake: 0,
    hitStopMs: 0,
  },
];

const EFFECTS = resolve(import.meta.dirname, '../public/assets/lpc-effects');
let art: Map<string, Effect>;

beforeAll(() => {
  const file = JSON.parse(readFileSync(resolve(EFFECTS, 'effects.json'), 'utf8')) as EffectsFile;
  const textures = new Map<string, THREE.Texture>();
  for (const [key, img] of Object.entries(file.images)) {
    const png = decodePng(readFileSync(resolve(EFFECTS, img.image)));
    textures.set(key, new THREE.DataTexture(png.rgba, png.width, png.height));
  }
  art = effectsFrom(file, textures);
});

let client: FakeClient;
let input: ScriptedInput;
let stage: Stage;
let fight: Fight;
/** Where each entity is drawn: the world's `drawn`. */
const drawn = new Map<number, { x: number; y: number; z: number }>();

function fakeStage(): Stage {
  const camera = new THREE.OrthographicCamera(-480, 480, 300, -300, 0.1, 5000);
  camera.position.set(0, 0, 1000);
  camera.updateMatrixWorld();
  return {
    view: { settings: { pitch: 50, fov: 30 }, shake: { x: 0, y: 0 }, camera },
    scene: { add() {} },
    renderer: { getPixelRatio: () => 1 },
  } as unknown as Stage;
}

/** Lets the art and the skill looks arrive. */
const settle = () => new Promise((r) => setTimeout(r, 0));

async function make(
  effects: () => Promise<Map<string, Effect>> = async () => art,
  hasTarget?: () => boolean,
) {
  stage = fakeStage();
  fight = new Fight({
    stage,
    input,
    where: (e) => drawn.get(e),
    groundZ: () => 0,
    loadEffects: effects,
    loadSheets: async () => new Map(),
    ...(hasTarget ? { hasTarget } : {}),
  });
  fight.setAnimations(['walk', 'idle', 'slash', 'thrust', 'spellcast', 'shoot', 'hurt']);
  fight.attach(client as unknown as GameClient);
  fight.setYou(ME);
  await settle();
  await settle();
}

const frame = (ms = 16) => fight.update(ms, 960, 600);

const out: Pose = {
  direction: 'down',
  animation: 'idle',
  opacity: 1,
  tint: { r: 1, g: 1, b: 1, amount: 0 },
  restart: false,
};
function pose(entity: number, walking = false, sheet = false): Pose {
  fight.pose(entity, walking, sheet, out);
  return { ...out };
}

interface Hit {
  source: number;
  target: number;
  amount: number;
  critical: boolean;
  missed: boolean;
  hp: number;
  maxHp: number;
  blocked: boolean;
  reflected: boolean;
  absorbed: number;
  hit: boolean;
}

function hit(m: Partial<Hit> = {}) {
  client.emit(hitMessage, {
    source: OTHER,
    target: SLIME,
    amount: 10,
    critical: false,
    missed: false,
    hp: 90,
    maxHp: 100,
    blocked: false,
    reflected: false,
    absorbed: 0,
    hit: true,
    ...m,
  });
}

function status(
  entity: number,
  ...list: Partial<{
    key: string;
    category: string;
    tint: string;
    effect: string;
    stealth: boolean;
    invincible: boolean;
  }>[]
) {
  client.emit(statusLooksMessage, {
    entity,
    statuses: list.map((s) => ({
      key: 'x',
      category: 'special',
      tint: '',
      effect: '',
      stealth: false,
      invincible: false,
      ...s,
    })),
  });
}

function monster(entity: number, hp = 100) {
  client.emit(mobInfo, {
    entity,
    mob: 1,
    name: '',
    level: 3,
    look: 'sheet:slime',
    rank: 0,
    radius: 12,
    hp,
    maxHp: 100,
  });
}

beforeEach(() => {
  made.length = 0;
  vi.stubGlobal('document', {
    createElement: element,
    getElementById: () => null,
    body: element(),
  });
  vi.stubGlobal('fetch', async (url: string) =>
    url === '/api/skills/looks'
      ? new Response(JSON.stringify({ looks: LOOKS }))
      : new Response('', { status: 404 }),
  );
  useUi.setState({ reduceFlashes: false, reduceShake: false });
  client = new FakeClient();
  input = new ScriptedInput();
  drawn.clear();
  drawn.set(ME, { x: 100, y: 100, z: 0 });
  drawn.set(OTHER, { x: 200, y: 100, z: 0 });
  drawn.set(SLIME, { x: 150, y: 100, z: 0 });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('swings, deaths and revives (B5.9b)', () => {
  it('plays every swing from its first frame, even one faster than the swing itself', async () => {
    await make();
    client.emit(swingMessage, { attacker: OTHER, facing: Math.PI, animation: 'slash' });
    expect(pose(OTHER)).toMatchObject({ animation: 'slash', direction: 'left', restart: true });
    // Only its first frame restarts it.
    frame(100);
    expect(pose(OTHER)).toMatchObject({ animation: 'slash', restart: false });
    // Swings every 400 ms, shorter than a swing: each one starts the strip again.
    for (let i = 0; i < 4; i++) {
      frame(400);
      client.emit(swingMessage, { attacker: OTHER, facing: 0, animation: 'slash' });
      expect(pose(OTHER)).toMatchObject({ animation: 'slash', direction: 'right', restart: true });
    }
    // A swing ends after its time.
    frame(SWING_MS);
    expect(pose(OTHER)).toMatchObject({ animation: 'idle', restart: false });
    expect(fight.stats.swings).toBe(5);
  });

  it("the player's own key swings at once, as the server's weapon swings", async () => {
    await make();
    input.press('attack');
    expect(pose(ME)).toMatchObject({ animation: 'slash', restart: true });
    // The server says its weapon thrusts: this swing becomes a thrust, not a second swing.
    client.emit(swingMessage, { attacker: ME, facing: 0, animation: 'thrust' });
    expect(pose(ME)).toMatchObject({ animation: 'thrust' });
    expect(fight.bodyOf(ME)?.action).toBe('thrust');
    frame(SWING_MS);
    // The next press swings the thrust at once.
    input.release('attack');
    input.press('attack');
    expect(fight.bodyOf(ME)?.action).toBe('thrust');
  });

  it("the player's own key plays no swing while the server has not swung (no target: nothing to swing at), and the server's swing plays when it comes (B5.5b)", async () => {
    await make(undefined, () => false);
    input.press('attack');
    expect(pose(ME)).toMatchObject({ animation: 'idle' });
    expect(fight.bodyOf(ME)?.action).toBeFalsy();
    frame(100);
    expect(pose(ME)).toMatchObject({ animation: 'idle' });
    client.emit(swingMessage, { attacker: ME, facing: 0, animation: 'slash' });
    expect(pose(ME)).toMatchObject({ animation: 'slash', restart: true });
  });

  it('a player killed while walking lies still while it is drawn moving, until it is revived', async () => {
    await make();
    client.emit(swingMessage, { attacker: OTHER, facing: 0, animation: 'slash' });
    client.emit(diedMessage, { target: OTHER, killer: SLIME });
    // The snapshot still moves it toward where it fell (drawn 100 ms behind the server).
    for (let i = 0; i < 20; i++) {
      frame();
      expect(pose(OTHER, true)).toMatchObject({ animation: 'hurt', opacity: 1 });
    }
    // A swing or a flinch does not stand it up.
    client.emit(swingMessage, { attacker: OTHER, facing: 0, animation: 'slash' });
    client.emit(reactionMessage, { target: OTHER, x: 0, y: 0, flinchMs: 300, blinkMs: 0 });
    expect(pose(OTHER, true).animation).toBe('hurt');
    client.emit(revivedMessage, { target: OTHER });
    expect(pose(OTHER, true).animation).toBe('walk');
    expect(fight.stats).toMatchObject({ deaths: 1, revives: 1 });
  });

  it("the player's own HP message lays it down and stands it up (entering dead too)", async () => {
    await make();
    client.emit(healthMessage, { hp: 0, maxHp: 100, shield: 0, dead: true });
    expect(fight.dead(ME)).toBe(true);
    expect(pose(ME, true).animation).toBe('hurt');
    input.press('attack');
    expect(fight.bodyOf(ME)?.action).toBeNull();
    client.emit(healthMessage, { hp: 50, maxHp: 100, shield: 0, dead: false });
    expect(fight.dead(ME)).toBe(false);
  });

  it("a monster's body plays its death and fades out inside the corpse time (1000 ms)", async () => {
    await make();
    monster(SLIME);
    client.emit(diedMessage, { target: SLIME, killer: OTHER });
    expect(pose(SLIME, false, true)).toMatchObject({ animation: 'die', opacity: 1 });
    frame(FADE_AFTER_MS + FADE_MS / 2);
    expect(pose(SLIME, false, true).opacity).toBeCloseTo(0.5, 5);
    frame(FADE_MS / 2);
    expect(pose(SLIME, false, true).opacity).toBe(0);
    expect(FADE_AFTER_MS + FADE_MS).toBeLessThan(1000);
    // A player lies there; it does not fade.
    client.emit(diedMessage, { target: OTHER, killer: SLIME });
    frame(2000);
    expect(pose(OTHER).opacity).toBe(1);
  });
});

describe('reactions (B5.1c on screen)', () => {
  it('a flinch plays the hurt animation, a blink flickers the body; neither on the dead', async () => {
    await make();
    client.emit(reactionMessage, { target: OTHER, x: 0, y: 0, flinchMs: 300, blinkMs: 1500 });
    expect(pose(OTHER)).toMatchObject({ animation: 'hurt', restart: true });
    expect(fight.bodyOf(OTHER)).toMatchObject({ action: 'hurt', blinking: true });
    // The blink flickers between two opacities, frame by frame.
    const seen = new Set<number>();
    for (let i = 0; i < 12; i++) {
      frame(40);
      seen.add(pose(OTHER).opacity);
    }
    expect([...seen].sort()).toEqual([0.35, 0.9]);
    // The flinch is over; the blink goes on until its end.
    expect(pose(OTHER).animation).toBe('idle');
    frame(1500);
    expect(pose(OTHER).opacity).toBe(1);
    expect(fight.bodyOf(OTHER)?.blinking).toBe(false);
    // The dead do not flinch.
    client.emit(diedMessage, { target: OTHER, killer: SLIME });
    client.emit(reactionMessage, { target: OTHER, x: 0, y: 0, flinchMs: 300, blinkMs: 0 });
    expect(fight.bodyOf(OTHER)?.action).toBeNull();
  });
});

describe('hits (B5.9b)', () => {
  it('play a spark on the target (block and crit their own), and nothing for a miss or damage over time', async () => {
    await make();
    const play = vi.spyOn(fight.effects, 'play');
    hit();
    expect(play).toHaveBeenLastCalledWith(art.get('hit')!.art, 150, 100, 0, expect.any(Number));
    hit({ blocked: true });
    expect(play).toHaveBeenLastCalledWith(art.get('block')!.art, 150, 100, 0, expect.any(Number));
    hit({ critical: true });
    expect(play).toHaveBeenLastCalledWith(art.get('crit')!.art, 150, 100, 0, expect.any(Number));
    expect(fight.bodyOf(SLIME)?.sparks).toBe(3);
    expect(fight.stats.particles).toBeGreaterThan(0);
    play.mockClear();
    hit({ missed: true });
    hit({ hit: false });
    expect(play).not.toHaveBeenCalled();
    expect(fight.stats).toMatchObject({ hits: 5, sparks: 3 });
    // Art that did not load plays nothing and is not counted as a spark.
    const bare = fight;
    client = new FakeClient();
    await make(async () => new Map());
    hit();
    expect(fight.stats).toMatchObject({ hits: 1, sparks: 0 });
    expect(bare.stats.sparks).toBe(3);
  });

  it('flash the target white for a moment, unless No flashes is on', async () => {
    await make();
    hit();
    expect(pose(SLIME).tint).toEqual(WHITE);
    frame(100);
    expect(pose(SLIME).tint.amount).toBe(0);
    useUi.setState({ reduceFlashes: true });
    hit();
    expect(pose(SLIME).tint.amount).toBe(0);
  });

  it("a hard hit on the player flashes the screen's edge red, unless No flashes is on", async () => {
    await make();
    const edge = made.find((e) => e.id === 'hit-flash')!;
    hit({ target: ME, critical: true });
    expect(fight.stats.flashes).toBe(1);
    frame();
    expect(Number(edge.style.opacity)).toBeGreaterThan(0.5);
    frame(300);
    expect(Number(edge.style.opacity)).toBe(0);
    useUi.setState({ reduceFlashes: true });
    hit({ target: ME, critical: true });
    frame();
    expect(Number(edge.style.opacity)).toBe(0);
    expect(fight.stats.flashes).toBe(1);
  });

  it("shake the screen when the player is hit and on its own hits, by its skill's own amount, a quarter with Less screen shake", async () => {
    await make();
    hit({ target: ME });
    expect(fight.shake.peak).toBe(3);
    frame();
    // The camera itself moves.
    const view = stage.view as unknown as { shake: { x: number; y: number } };
    expect(Math.hypot(view.shake.x, view.shake.y)).toBeGreaterThan(0);
    frame(3000);
    frame();
    expect(view.shake).toEqual({ x: 0, y: 0 });

    // The player's own skill hit: its look's shake (5) and its hit art (crit).
    const play = vi.spyOn(fight.effects, 'play');
    client.emit(castStarted, {
      caster: ME,
      skill: BURN_SKILL,
      level: 1,
      aimed: true,
      facing: 0,
      windupMs: 200,
      durationMs: 200,
      animation: '',
    });
    expect(fight.bodyOf(ME)?.action).toBe('thrust');
    hit({ source: ME, target: SLIME });
    expect(fight.shake.peak).toBe(5);
    expect(play).toHaveBeenLastCalledWith(art.get('crit')!.art, 150, 100, 0, expect.any(Number));
    // Its look ties to its hits only for a while.
    frame(CAST_MEMORY_MS);
    frame(3000);
    hit({ source: ME, target: SLIME });
    expect(play).toHaveBeenLastCalledWith(art.get('hit')!.art, 150, 100, 0, expect.any(Number));

    // Less screen shake: the same hit, a quarter of it.
    client = new FakeClient();
    await make();
    useUi.setState({ reduceShake: true });
    frame();
    hit({ target: ME });
    expect(fight.shake.peak).toBe(0.75);
  });
});

describe('statuses on their holder (B5.9b)', () => {
  it("take the status's own colour, else its category's, else the invincible look", async () => {
    await make();
    status(SLIME, { key: 'poison', category: 'damage_over_time', tint: '#44cc66' });
    expect(fight.bodyOf(SLIME)?.tint).toEqual(tintOf(0x44cc66, STATUS_TINT));
    expect(pose(SLIME).tint).toEqual(tintOf(0x44cc66, STATUS_TINT));
    status(SLIME, { key: 'weak', category: 'debuff' });
    expect(pose(SLIME).tint).toEqual(tintOf(CATEGORY_TINTS.debuff!, STATUS_TINT));
    status(SLIME, { key: 'aegis', category: 'special', invincible: true });
    expect(pose(SLIME).tint).toEqual(tintOf(INVINCIBLE_TINT, STATUS_TINT));
    status(SLIME);
    expect(pose(SLIME).tint.amount).toBe(0);
  });

  it('stealth fades its holder for everyone and never hides it', async () => {
    await make();
    status(OTHER, { key: 'hide', category: 'buff', stealth: true });
    const p = pose(OTHER, true);
    expect(p.opacity).toBe(STEALTH_OPACITY);
    expect(p.animation).toBe('walk');
    expect(fight.stats.faded).toBe(1);
    status(OTHER);
    expect(pose(OTHER).opacity).toBe(1);
  });

  it('loop their effect over the holder, also when the look came before the art', async () => {
    let loaded: (a: Map<string, Effect>) => void = () => {};
    await make(() => new Promise((r) => (loaded = r)));
    status(SLIME, { key: 'poison', category: 'damage_over_time', effect: 'poison' });
    frame();
    expect(fight.stats.looping).toBe(0);
    loaded(art);
    await settle();
    frame();
    expect(fight.stats.looping).toBe(1);
    // It follows its holder.
    const move = vi.spyOn(fight.effects, 'moveTo');
    drawn.set(SLIME, { x: 400, y: 120, z: 0 });
    frame();
    expect(move).toHaveBeenCalledWith(expect.any(Number), { x: 400, y: 120, z: 0 });
    // A death ends it.
    client.emit(diedMessage, { target: SLIME, killer: OTHER });
    expect(fight.stats.looping).toBe(0);
  });
});

describe('casts, releases and triggers (B5.4b, B5.4c on screen)', () => {
  it("a release plays the skill's attack from its start; a counter swings toward its target, a proc only shows", async () => {
    await make();
    client.emit(castStarted, {
      caster: OTHER,
      skill: BURN_SKILL,
      level: 1,
      aimed: false,
      facing: 0,
      windupMs: 5000,
      durationMs: 0,
      animation: '',
    });
    pose(OTHER);
    // A long charge is still drawn after 2.5 s.
    frame(3000);
    expect(pose(OTHER)).toMatchObject({ animation: 'thrust', restart: false });
    client.emit(castReleased, {
      caster: OTHER,
      skill: BURN_SKILL,
      heldMs: 3000,
      stage: 0,
      animation: '',
    });
    expect(pose(OTHER)).toMatchObject({ animation: 'thrust', restart: true });
    frame(SWING_MS);
    expect(pose(OTHER).animation).toBe('idle');
    // A counter against the slime, west of it: a swing toward it.
    client.emit(triggeredMessage, { caster: OTHER, skill: BURN_SKILL, target: SLIME });
    expect(pose(OTHER)).toMatchObject({ animation: 'thrust', direction: 'left', restart: true });
    frame(SWING_MS);
    client.emit(triggeredMessage, { caster: OTHER, skill: BURN_SKILL, target: 0 });
    expect(pose(OTHER).animation).toBe('idle');
    expect(fight.stats).toMatchObject({ casts: 1, releases: 1, triggers: 2 });
    // The trigger's hits are drawn with its skill's look.
    const play = vi.spyOn(fight.effects, 'play');
    hit({ source: OTHER });
    expect(play).toHaveBeenLastCalledWith(art.get('crit')!.art, 150, 100, 0, expect.any(Number));
  });
});

describe('projectiles (B5.2 on screen)', () => {
  const shot = (m: Partial<{ id: number; owner: number; angle: number; x: number }> = {}) =>
    client.emit(projectileMessage, {
      id: 1,
      owner: OTHER,
      x: 100,
      y: 100,
      angle: 0,
      speed: 200,
      radius: 8,
      ...m,
    });

  it('fly along their line with a trail of sparks, and turn on a bounce', async () => {
    await make();
    const moved: { x: number; y: number }[] = [];
    vi.spyOn(fight.effects, 'moveTo').mockImplementation((_id, at) => {
      moved.push({ x: at.x, y: at.y });
    });
    shot();
    expect(fight.stats).toMatchObject({ flying: 1, flyingArt: ['bolt'] });
    frame(500);
    expect(moved.at(-1)).toEqual({ x: 200, y: 100 });
    expect(fight.stats.trails).toBe(1);
    for (let i = 0; i < 5; i++) frame(50);
    expect(fight.stats.trails).toBe(6);
    // A bounce: on from where the server says, the other way.
    shot({ x: 300, angle: Math.PI });
    frame(100);
    expect(moved.at(-1)).toEqual({ x: 280, y: expect.closeTo(100, 6) });
    expect(fight.stats.projectiles).toBe(1);
    client.emit(projectileEndMessage, { id: 1, x: 280, y: 100, exploded: true });
    expect(fight.stats.flying).toBe(0);
  });

  it("fly with their skill's own art; art that plays once flies as the bolt instead of vanishing", async () => {
    await make();
    const cast = (skill: number) =>
      client.emit(castStarted, {
        caster: OTHER,
        skill,
        level: 1,
        aimed: true,
        facing: 0,
        windupMs: 0,
        durationMs: 0,
        animation: '',
      });
    cast(BURN_SKILL);
    shot({ id: 1 });
    cast(ONE_SHOT_SKILL);
    shot({ id: 2 });
    expect(fight.stats.flyingArt).toEqual(['burn', 'bolt']);
    // Still in flight long after a one-shot effect would have ended.
    frame(2000);
    expect(fight.stats.flying).toBe(2);
    expect(fight.effects.size).toBeGreaterThanOrEqual(2);
    // One the server never ended goes in the end.
    frame(MAX_FLIGHT_MS);
    expect(fight.stats.flying).toBe(0);
  });
});

describe('ground telegraphs (B5.2 on screen)', () => {
  it("decode combat's own shape codes: each shape is drawn as itself", async () => {
    await make();
    const show = vi.spyOn(fight.telegraphs, 'show');
    for (const [code, shape] of TELEGRAPH_SHAPES.entries()) {
      client.emit(telegraphMessage, {
        id: code + 1,
        x: 0,
        y: 0,
        facing: 0,
        shape: code,
        a: 40,
        b: 20,
        delayMs: 500,
        durationMs: 0,
      });
      expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ shape }));
    }
    expect(fight.stats.telegraphsShown).toBe(TELEGRAPH_SHAPES.length);
  });
});

describe("monsters' HP bars (B5.9b)", () => {
  it('fall with hits, fill again with heals, and go when the monster dies', async () => {
    await make();
    monster(SLIME);
    frame();
    expect(fight.overheads.tag(SLIME)).toMatchObject({ bar: false, hp: 1 });
    hit({ hp: 50 });
    frame();
    expect(fight.overheads.tag(SLIME)).toMatchObject({ bar: true, hp: 0.5 });
    // Home after a leash reset: healed to full on the server, and on screen.
    client.emit(healedMessage, { source: 0, target: SLIME, amount: 50, hp: 100, maxHp: 100 });
    frame();
    expect(fight.overheads.tag(SLIME)).toMatchObject({ bar: false, hp: 1 });
    hit({ hp: 0 });
    client.emit(diedMessage, { target: SLIME, killer: OTHER });
    frame();
    expect(fight.overheads.tag(SLIME)).toMatchObject({ bar: false });
    expect(fight.stats.bars).toBe(0);
  });
});

describe('what the fight keeps (B5.9b)', () => {
  it('forgets bodies and monsters never drawn after a few sweeps, never the player', async () => {
    await make();
    // The map tells everyone about hits and deaths far away, out of view.
    for (let e = 100; e < 150; e++) {
      monster(e);
      hit({ target: e });
      client.emit(diedMessage, { target: e, killer: OTHER });
    }
    client.emit(castStarted, {
      caster: 200,
      skill: BURN_SKILL,
      level: 1,
      aimed: false,
      facing: 0,
      windupMs: 0,
      durationMs: 0,
      animation: '',
    });
    hit({ target: ME });
    expect(fight.stats.bodies).toBe(52);
    expect(fight.stats.monsters).toBe(50);
    const onScreen = (e: number) => e === SLIME;
    for (let i = 0; i < MISSED_SWEEPS; i++) {
      frame(1000);
      fight.sweep(onScreen);
    }
    expect(fight.stats.bodies).toBe(1);
    expect(fight.bodyOf(ME)).toBeDefined();
    expect(fight.stats.monsters).toBe(0);
  });

  it("a new connection's word replaces the old one's: statuses and deaths are told again", async () => {
    await make();
    monster(SLIME);
    status(SLIME, { key: 'poison', category: 'damage_over_time', tint: '#44cc66' });
    client.emit(diedMessage, { target: OTHER, killer: SLIME });
    const next = new FakeClient();
    client = next;
    fight.attach(next as unknown as GameClient);
    expect(fight.bodyOf(SLIME)).toMatchObject({ statuses: [], tint: null });
    expect(fight.dead(OTHER)).toBe(false);
    // Which monster it is stays until the new connection says so (or the sweep).
    expect(fight.isMonster(SLIME)).toBe(true);
  });
});

describe('frames (B5.9b)', () => {
  it('make no objects while 30 monsters stand tagged and hurt, statuses loop, a body blinks and projectiles fly', async () => {
    await make();
    for (let e = 10; e < 40; e++) {
      drawn.set(e, { x: e * 20, y: 200, z: 0 });
      monster(e, 60);
      if (e % 3 === 0) status(e, { key: 'poison', category: 'damage_over_time', effect: 'poison' });
    }
    client.emit(reactionMessage, { target: 12, x: 0, y: 0, flinchMs: 0, blinkMs: 1e9 });
    let walking = false;
    // A millisecond a frame: the projectiles below fly on through every measured frame.
    const step = () => {
      walking = !walking;
      for (let e = 10; e < 40; e++) fight.pose(e, walking, true, out);
      fight.update(1, 960, 600);
    };
    step();
    expect(fight.stats).toMatchObject({ tags: 30, bars: 30, looping: 10 });
    // The layers' own bound: an iterator or a tag's text for each of 30 monsters would be
    // hundreds of bytes.
    expect(await bytesPerCall(step, 1000)).toBeLessThan(48);

    // A pixel a millisecond along x: whole pixels every frame, as the layers' own tests
    // move their sprites (a fraction read from an object is a number object to V8).
    for (let id = 1; id <= 5; id++) {
      client.emit(projectileMessage, {
        id,
        owner: OTHER,
        x: 100,
        y: 100 + id,
        angle: 0,
        speed: 1000,
        radius: 4,
      });
    }
    step();
    expect(fight.stats.flying).toBe(5);
    // Only their trails' spark bursts, one each every 45 ms, make anything.
    expect(await bytesPerCall(step, 1000)).toBeLessThan(96);
    expect(fight.stats.flying).toBe(5);
  });
});
