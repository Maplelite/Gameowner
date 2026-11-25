import * as THREE from 'three';
import {
  CHUNK_TILES,
  CLIFF_STEP,
  roofTop,
  TILE_LAYERS,
  type MapGrid,
  type TileLayerName,
} from '@mmorpg/shared';
import { ATMOSPHERE_PARS, ATMOSPHERE_SURFACE } from './atmosphere/shaders.js';
import { SHADOW_LAYER, tagMaterial } from './atmosphere/tags.js';
import { buildCliffs, buildRoofs, buildTileLayer, type ChunkGeometry } from './chunk-geometry.js';
import type { Tileset } from './tileset.js';

const vertexShader = /* glsl */ `
  attribute vec2 anim;
  attribute float glow;
  uniform float time;
  uniform float cellU;
  varying vec2 vUv;
  ${ATMOSPHERE_PARS}
  #ifdef ATMOSPHERE
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vFog;
  varying float vGlow;
  #endif
  #ifdef CUTAWAY
  varying vec3 vCut;
  #endif
  void main() {
    // Animated tiles step through frames laid out to the right of the first frame.
    float frame = anim.x > 1.0 ? mod(floor(time / anim.y), anim.x) : 0.0;
    vUv = uv + vec2(frame * cellU, 0.0);
    #ifdef CUTAWAY
    vCut = (modelMatrix * vec4(position, 1.0)).xyz;
    #endif
    #ifndef ATMOSPHERE
    // Without an atmosphere, exactly the math (and so the pixels) of before it.
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    #else
    vec4 world = modelMatrix * vec4(position, 1.0);
    vec4 view = viewMatrix * world;
    gl_Position = projectionMatrix * view;
    vWorld = world.xyz;
    vNormal = normal;
    vGlow = glow;
    vFog = atmoFogAt(world.xyz, -view.z);
    #endif
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D map;
  uniform float opacity;
  varying vec2 vUv;
  ${ATMOSPHERE_PARS}
  ${ATMOSPHERE_SURFACE}
  #ifdef ATMOSPHERE
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vFog;
  varying float vGlow;
  #endif
  #ifdef CUTAWAY
  // The cut-away (B2.18): a box of the world (x0, y0, x1, y1, above cutFloor) drawn with
  // only cutAlpha of its pixels, in a 4 x 4 pattern, so the player shows through. The pattern
  // is laid on the art's own pixels, so it stays put on the building as the camera follows
  // the player instead of crawling over it.
  uniform vec4 cutRect;
  uniform float cutFloor;
  uniform float cutAlpha;
  varying vec3 vCut;
  float cutPattern(vec2 p) {
    vec2 a = mod(floor(p), 2.0);
    vec2 b = mod(floor(p * 0.5), 2.0);
    float hi = 2.0 * a.x + 3.0 * a.y - 4.0 * a.x * a.y;
    float lo = 2.0 * b.x + 3.0 * b.y - 4.0 * b.x * b.y;
    return (4.0 * hi + lo + 0.5) / 16.0;
  }
  #endif
  void main() {
    #ifdef CUTAWAY
    if (cutAlpha < 1.0 && vCut.z > cutFloor && vCut.x > cutRect.x && vCut.x < cutRect.z &&
        vCut.y > cutRect.y && vCut.y < cutRect.w &&
        cutPattern(vUv * vec2(textureSize(map, 0))) >= cutAlpha)
      discard;
    #endif
    vec4 c = texture2D(map, vUv);
    if (c.a < 0.5) discard;
    vec3 rgb = c.rgb;
    #ifdef ATMOSPHERE
    rgb = atmoSurface(rgb, vWorld, normalize(vNormal), vFog, vGlow);
    #endif
    gl_FragColor = vec4(rgb, c.a * opacity);
    #include <colorspace_fragment>
  }
`;

/** Pixel-art tile material: nearest filtering, alpha test, animated cells. */
export function createTileMaterial(
  texture: THREE.Texture,
  tileset: Tileset,
  opacity = 1,
): THREE.ShaderMaterial {
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  return tagMaterial(
    new THREE.ShaderMaterial({
      uniforms: {
        map: { value: texture },
        time: { value: 0 },
        cellU: { value: 1 / tileset.columns },
        opacity: { value: opacity },
        cutRect: { value: new THREE.Vector4() },
        cutFloor: { value: 0 },
        cutAlpha: { value: 1 },
      },
      vertexShader,
      fragmentShader,
      transparent: opacity < 1,
    }),
    'surface',
  );
}

/**
 * Ground and walls as the sun sees them, for the shadow map: depth only, both sides of
 * every face (walls cast from either side), cut-out pixels let the light through.
 */
function createTileCasterMaterial(texture: THREE.Texture): THREE.ShaderMaterial {
  return tagMaterial(
    new THREE.ShaderMaterial({
      uniforms: { map: { value: texture } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D map;
        varying vec2 vUv;
        void main() {
          if (texture2D(map, vUv).a < 0.5) discard;
          gl_FragColor = vec4(1.0);
        }
      `,
      side: THREE.DoubleSide,
      // Pushed back a little, so lit ground never shadows itself (acne).
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 2,
    }),
    'caster',
  );
}

function toBufferGeometry(g: ChunkGeometry): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(g.positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.uvs, 2));
  geo.setAttribute('anim', new THREE.Float32BufferAttribute(g.anim, 2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.normals, 3));
  geo.setAttribute('glow', new THREE.Float32BufferAttribute(g.glow, 1));
  geo.setIndex(g.indices);
  geo.computeBoundingSphere();
  return geo;
}

/** The most common ground height of a map (heights are whole pixels, 0 to 255). */
function commonHeight(grid: MapGrid): number {
  const counts = new Uint32Array(256);
  for (const h of grid.height) counts[h]!++;
  let base = 0;
  for (let h = 1; h < 256; h++) if (counts[h]! > counts[base]!) base = h;
  return base;
}

/**
 * The layers that cast sun shadows: the base ground (raised blocks), walls, sloped roofs
 * (with their gable walls) and flat overhead tiles.
 */
export const SHADOW_CASTING_LAYERS: ReadonlySet<string> = new Set([
  'ground0',
  'cliffs',
  'roofs',
  'overhead',
]);

/** A chunk's meshes: its tile layers, its walls ('cliffs') and its sloped roofs ('roofs'). */
export type MeshLayer = TileLayerName | 'cliffs' | 'roofs';

/** Lift between stacked ground layers, in pixels: invisible, but safely above depth precision. */
export const GROUND_LAYER_STEP = 0.5;

/**
 * The height over a tile's ground above all its stacked ground layers (ground0 to ground2 at
 * 0, 0.5 and 1 pixel): anything flat on the ground (portal and node rings, the target ring,
 * loot rings, telegraphs) goes at least this high, or a painted path or edge covers it.
 */
export const ABOVE_GROUND = 3 * GROUND_LAYER_STEP;

/** Overhead opacity while a player is underneath (design 3.2). */
export const OVERHEAD_FADED = 0.4;

/**
 * How much of a building in front of the player still draws during the cut-away (B2.18):
 * the same 40% as the overhead fade (design 3.2).
 */
export const CUTAWAY_FADED = OVERHEAD_FADED;

/** Tiles the cut-away looks south of the player for a building in front. */
const CUTAWAY_REACH = 8;
/** Tiles to each side and behind it reaches when it outlines a building or a wall. */
const CUTAWAY_SIDE = 6;
const CUTAWAY_ROWS = 2 * CUTAWAY_REACH + 3;
const CUTAWAY_COLS = 2 * CUTAWAY_SIDE + 1;
/** The part of a character the cut-away keeps in view: about its middle, in pixels. */
const CUTAWAY_BODY = 24;

/**
 * The ground of one map as chunk meshes: one mesh per 16x16-tile chunk per layer, so
 * each is one draw call and Three.js frustum-culls chunks (design 3.2). The editor
 * calls rebuildChunk after an edit.
 */
export class MapView {
  readonly group = new THREE.Group();
  readonly material: THREE.ShaderMaterial;
  readonly overheadMaterial: THREE.ShaderMaterial;
  /** The ground as the sun sees it; only the shadow pass draws it (SHADOW_LAYER). */
  readonly casterMaterial: THREE.ShaderMaterial;
  /**
   * The height most of the map's ground stands on, in pixels, found once: ground at it
   * casts no sun shadow, and the atmosphere's height fog thins above it.
   */
  readonly baseHeight: number;
  private readonly meshes = new Map<string, THREE.Mesh>();
  /** The cut-away's box in map tiles (x0, y0, x1, y1), what it eases to, and scratch space. */
  private cut: { on: boolean; rect: number[]; goal: number[] | null; at: number[] } = {
    on: false,
    rect: [0, 0, -1, -1],
    goal: null,
    // Where it last looked: tile column, the columns the body covers, ground height,
    // quarter tile row, pitch.
    at: [NaN, NaN, NaN, NaN, NaN, NaN],
  };
  private readonly cutSeen = new Uint8Array(CUTAWAY_ROWS * CUTAWAY_COLS);
  private readonly cutQueue = new Int32Array(CUTAWAY_ROWS * CUTAWAY_COLS);
  private readonly cutGoal = [0, 0, 0, 0];
  /** The outline's window (its top-left tile) and queue end while a search runs. */
  private cutOx = 0;
  private cutOy = 0;
  private cutTail = 0;

  constructor(
    readonly grid: MapGrid,
    readonly tileset: Tileset,
    texture: THREE.Texture,
  ) {
    this.baseHeight = commonHeight(grid);
    this.material = createTileMaterial(texture, tileset);
    this.overheadMaterial = createTileMaterial(texture, tileset, 1);
    this.overheadMaterial.transparent = true;
    this.casterMaterial = createTileCasterMaterial(texture);
    for (let cy = 0; cy < grid.chunksY; cy++)
      for (let cx = 0; cx < grid.chunksX; cx++) this.rebuildChunk(cx, cy);
  }

  rebuildChunk(cx: number, cy: number): void {
    const layers: MeshLayer[] = [...TILE_LAYERS, 'cliffs', 'roofs'];
    const walls = buildCliffs(this.grid, this.tileset, cx, cy);
    layers.forEach((layer, order) => {
      const key = `${layer}:${cx}:${cy}`;
      const old = this.meshes.get(key);
      if (old) {
        this.group.remove(old);
        old.geometry.dispose();
        this.meshes.delete(key);
      }
      const g =
        layer === 'cliffs'
          ? walls
          : layer === 'roofs'
            ? buildRoofs(this.grid, this.tileset, cx, cy)
            : buildTileLayer(this.grid, this.tileset, layer, cx, cy);
      if (g.indices.length === 0) return;
      // Only flat overhead tiles fade (they share one see-through material); sloped roofs
      // are solid and are cut away instead (updateCutaway).
      const mesh = new THREE.Mesh(
        toBufferGeometry(g),
        layer === 'overhead' ? this.overheadMaterial : this.material,
      );
      mesh.name = key;
      // Stacked ground layers share a plane; draw order and a small offset keep them stable.
      mesh.renderOrder = order;
      mesh.position.z = order < 3 ? order * GROUND_LAYER_STEP : 0;
      // Flat ground shadows nothing: ground casts only in chunks with walls or raised ground.
      if (
        SHADOW_CASTING_LAYERS.has(layer) &&
        (layer !== 'ground0' || walls.indices.length > 0 || this.raised(cx, cy))
      ) {
        // The same geometry, seen only by the sun's shadow camera.
        const caster = new THREE.Mesh(mesh.geometry, this.casterMaterial);
        caster.layers.set(SHADOW_LAYER);
        mesh.add(caster);
      }
      this.group.add(mesh);
      this.meshes.set(key, mesh);
    });
  }

  /** Whether any tile of a chunk is above the map's base ground. */
  private raised(cx: number, cy: number): boolean {
    const { grid } = this;
    const base = this.baseHeight;
    for (let ty = cy * CHUNK_TILES; ty < Math.min((cy + 1) * CHUNK_TILES, grid.size.height); ty++)
      for (let tx = cx * CHUNK_TILES; tx < Math.min((cx + 1) * CHUNK_TILES, grid.size.width); tx++)
        if (grid.heightAt(tx, ty) > base) return true;
    return false;
  }

  get chunkMeshes(): number {
    return this.meshes.size;
  }

  /** Advances tile animation; time in milliseconds. */
  setTime(ms: number): void {
    this.material.uniforms.time!.value = ms;
    this.overheadMaterial.uniforms.time!.value = ms;
  }

  /** Overhead fade (design 3.2): 0.4 while a player stands under a roof, else 1. */
  setOverheadOpacity(opacity: number): void {
    this.overheadMaterial.uniforms.opacity!.value = opacity;
  }

  get overheadOpacity(): number {
    return this.overheadMaterial.uniforms.opacity!.value as number;
  }

  /**
   * Eases the flat overhead layer toward 0.4 when the point (map pixels) is under a flat
   * overhead tile, else 1. Sloped roofs (roof data) are their own solid meshes, which this
   * never fades; they are cut away instead (updateCutaway).
   */
  updateOverheadFade(point: { x: number; y: number }, dtSeconds: number): void {
    const ts = this.grid.size.tileSize;
    const tx = Math.floor(point.x / ts);
    const ty = Math.floor(point.y / ts);
    const under = this.grid.tile('overhead', tx, ty) !== 0 && this.grid.roofAt(tx, ty) === 0;
    const target = under ? OVERHEAD_FADED : 1;
    const k = 1 - Math.exp(-8 * dtSeconds);
    this.setOverheadOpacity(this.overheadOpacity + (target - this.overheadOpacity) * k);
  }

  /**
   * The cut-away (B2.18; the overhead fade of design 3.2 for whole buildings): when a
   * building or a room's tall wall (a tile thick) stands between the camera and the player,
   * or the player is under a roof, it and its roof draw thinly so the player stays in view.
   * `point` is where the player stands (map pixels) at ground height `z`; `pitch` is the
   * camera's, in degrees. It eases in and out and costs nothing until it is first needed.
   * Walking along a building wider than the search window, or a long wall, the outline moves
   * with the player while it stays cut away; only a building apart from the last one waits
   * for that one to fade back in.
   */
  updateCutaway(
    point: { x: number; y: number },
    z: number,
    pitch: number,
    dtSeconds: number,
  ): void {
    const { grid } = this;
    const ts = grid.size.tileSize;
    const cut = this.cut;
    const at = cut.at;
    const tx = Math.floor(point.x / ts);
    const tx0 = Math.floor((point.x - ts / 3) / ts);
    const tx1 = Math.floor((point.x + ts / 3) / ts);
    const zr = Math.round(z);
    const qy = Math.round(point.y / 4);
    // Looks again only when the player has moved on (no allocation per frame).
    if (
      at[0] !== tx ||
      at[1] !== tx0 ||
      at[2] !== tx1 ||
      at[3] !== zr ||
      at[4] !== qy ||
      at[5] !== pitch
    ) {
      at[0] = tx;
      at[1] = tx0;
      at[2] = tx1;
      at[3] = zr;
      at[4] = qy;
      at[5] = pitch;
      cut.goal = this.findCutaway(point, z, pitch) ? this.cutGoal : null;
    }
    const alpha = this.cutawayAlpha;
    const goal = cut.goal;
    // The same building (its outline overlaps the last one), or the last one has faded back.
    const take = goal !== null && (alpha > 0.98 || overlaps(goal, cut.rect));
    if (take) {
      for (let i = 0; i < 4; i++) cut.rect[i] = goal[i]!;
    }
    if (take && !cut.on) {
      cut.on = true;
      for (const m of [this.material, this.overheadMaterial]) {
        (m.defines ??= {}).CUTAWAY = '';
        m.needsUpdate = true;
      }
    }
    // (That array is made once per map, the first time a building hides the player.)
    if (!cut.on) return;
    if (take) this.setCutRect(z);
    const target = take ? CUTAWAY_FADED : 1;
    const k = 1 - Math.exp(-12 * dtSeconds);
    const next = alpha + (target - alpha) * k;
    this.setCutawayAlpha(Math.abs(next - target) < 0.005 ? target : next);
  }

  /** The cut-away's strength: 1 draws everything, CUTAWAY_FADED is fully cut away. */
  get cutawayAlpha(): number {
    return this.material.uniforms.cutAlpha!.value as number;
  }

  /** The building being cut away, in tiles (x0, y0, x1, y1), or null. */
  get cutawayTiles(): readonly number[] | null {
    return this.cut.on && this.cutawayAlpha < 1 ? this.cut.rect : null;
  }

  private setCutawayAlpha(alpha: number): void {
    this.material.uniforms.cutAlpha!.value = alpha;
    this.overheadMaterial.uniforms.cutAlpha!.value = alpha;
  }

  /** Puts the box in world units on both materials: past the eaves, above the player's feet. */
  private setCutRect(z: number): void {
    const ts = this.grid.size.tileSize;
    const [x0, y0, x1, y1] = this.cut.rect as [number, number, number, number];
    const pad = 4;
    const rect = this.material.uniforms.cutRect!.value as THREE.Vector4;
    rect.set(x0 * ts - pad, -(y1 + 1) * ts - pad, (x1 + 1) * ts + pad, -y0 * ts + pad);
    (this.overheadMaterial.uniforms.cutRect!.value as THREE.Vector4).copy(rect);
    this.material.uniforms.cutFloor!.value = z + 4;
    this.overheadMaterial.uniforms.cutFloor!.value = z + 4;
  }

  /** How high a tile stands: its ground, or its roof's top. */
  private topAt(tx: number, ty: number): number {
    const { grid } = this;
    return Math.max(grid.heightAt(tx, ty), roofTop(grid, tx, ty));
  }

  /**
   * What the cut-away may cut: buildings (roofs and the walls under them) standing higher
   * than ground at `z`, and thin walls (a room's walls, a tile thick), never a hill.
   */
  private tall(x: number, y: number, z: number): boolean {
    const { grid } = this;
    if (grid.roofAt(x, y) !== 0) return this.topAt(x, y) > z + CLIFF_STEP;
    const h = grid.heightAt(x, y);
    if (h <= z + CLIFF_STEP) return false;
    return (
      (this.lower(x, y - 1, h) && this.lower(x, y + 1, h)) ||
      (this.lower(x - 1, y, h) && this.lower(x + 1, y, h))
    );
  }

  /** Whether a tile is off the map or a step below height `h`. */
  private lower(x: number, y: number, h: number): boolean {
    return !this.grid.inBounds(x, y) || this.grid.heightAt(x, y) < h - CLIFF_STEP;
  }

  /**
   * Looks south of the player (toward the camera) for a roof over it or a building or wall
   * tall enough to hide its body, then outlines that building (or the stretch of wall near
   * the player) into cutGoal. No allocation: the search uses the scratch arrays.
   */
  private findCutaway(point: { x: number; y: number }, z: number, pitch: number): boolean {
    const { grid } = this;
    const ts = grid.size.tileSize;
    const tan = Math.tan((pitch * Math.PI) / 180);
    const tx0 = Math.floor((point.x - ts / 3) / ts);
    const tx1 = Math.floor((point.x + ts / 3) / ts);
    const py = Math.floor(point.y / ts);
    let hitX = -1;
    let hitY = -1;
    for (let k = 0; k <= CUTAWAY_REACH && hitX < 0; k++) {
      const y = py + k;
      for (let x = tx0; x <= tx1; x++) {
        if (!grid.inBounds(x, y) || !this.tall(x, y, z)) continue;
        const under = grid.roofAt(x, y) !== 0 && (grid.roofAt(x, y) & 0xff) > z + CLIFF_STEP;
        const ahead = Math.max(0, y * ts - point.y);
        if ((k === 0 && under) || (k > 0 && this.topAt(x, y) > z + CUTAWAY_BODY + ahead * tan)) {
          hitX = x;
          hitY = y;
          break;
        }
      }
    }
    if (hitX < 0) return false;
    // Outline it: the tall tiles joined to the hit within a window around the player.
    this.cutOx = Math.floor(point.x / ts) - CUTAWAY_SIDE;
    this.cutOy = py - CUTAWAY_REACH;
    this.cutSeen.fill(0);
    this.cutTail = 0;
    let head = 0;
    this.visit(hitX, hitY, z);
    const g = this.cutGoal;
    g[0] = hitX;
    g[1] = hitY;
    g[2] = hitX;
    g[3] = hitY;
    while (head < this.cutTail) {
      const i = this.cutQueue[head++]!;
      const x = this.cutOx + (i % CUTAWAY_COLS);
      const y = this.cutOy + Math.floor(i / CUTAWAY_COLS);
      g[0] = Math.min(g[0]!, x);
      g[1] = Math.min(g[1]!, y);
      g[2] = Math.max(g[2]!, x);
      g[3] = Math.max(g[3]!, y);
      this.visit(x + 1, y, z);
      this.visit(x - 1, y, z);
      this.visit(x, y + 1, z);
      this.visit(x, y - 1, z);
    }
    // In front of the player only, unless it stands under the roof.
    if (hitY > py) g[1] = Math.max(g[1]!, py);
    return true;
  }

  /** Queues a tile of the outline once, if it is inside the window and tall. */
  private visit(x: number, y: number, z: number): void {
    const ox = this.cutOx;
    const oy = this.cutOy;
    if (x < ox || y < oy || x >= ox + CUTAWAY_COLS || y >= oy + CUTAWAY_ROWS) return;
    const i = (y - oy) * CUTAWAY_COLS + (x - ox);
    if (this.cutSeen[i]) return;
    this.cutSeen[i] = 1;
    if (!this.grid.inBounds(x, y) || !this.tall(x, y, z)) return;
    this.cutQueue[this.cutTail++] = i;
  }

  dispose(): void {
    for (const m of this.meshes.values()) m.geometry.dispose();
    this.material.dispose();
    this.overheadMaterial.dispose();
    this.casterMaterial.dispose();
    this.meshes.clear();
  }
}

/** Whether two tile boxes (x0, y0, x1, y1) share a tile. */
function overlaps(a: readonly number[], b: readonly number[]): boolean {
  return a[0]! <= b[2]! && b[0]! <= a[2]! && a[1]! <= b[3]! && b[1]! <= a[3]!;
}
