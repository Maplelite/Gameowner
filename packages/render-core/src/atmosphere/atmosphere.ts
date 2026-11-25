import * as THREE from 'three';
import type { MapGrid } from '@mmorpg/shared';
import type { P2DCamera } from '../camera.js';
import { groundFootprint, type GroundBox } from './footprint.js';
import { ParticleEmitter, type ParticleArt } from './particles.js';
import {
  activeEffects,
  anyEffect,
  DEFAULT_ATMOSPHERE,
  parseColour,
  sunDirection,
  type AtmosphereSettings,
} from './settings.js';
import { ATMOSPHERE_PARS } from './shaders.js';
import { SunShadow } from './shadow.js';
import type { AtmosphereTag } from './tags.js';

/**
 * How much brighter than white emissive pixels get at full bloom, so only they bloom. The
 * screen pass brings them back to their own colour at full brightness (no white-out).
 */
const GLOW_BOOST = 3;
/** Shadow-map depth bias, in pixels along the light (the map spans STANDOFF * 2). */
const SHADOW_BIAS = 2.5 / 6000;
/** The shadow edge's blur at softness 0, in map pixels; softness 1 makes it six times that. */
const SHADOW_SOFT_PX = 1.5;
/** How far the ground past the map's edges reaches, in pixels: beyond any view. */
const BEYOND = 16_000;

const beyondVertex = /* glsl */ `
  varying vec3 vWorld;
  varying float vDepth;
  ${ATMOSPHERE_PARS}
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vec4 view = viewMatrix * world;
    vWorld = world.xyz;
    vDepth = -view.z;
    gl_Position = projectionMatrix * view;
  }
`;

const beyondFragment = /* glsl */ `
  uniform vec3 colour;
  varying vec3 vWorld;
  varying float vDepth;
  ${ATMOSPHERE_PARS}
  void main() {
    gl_FragColor = vec4(mix(colour, atmoFogColor, atmoFogAt(vWorld, vDepth)), 1.0);
    #include <colorspace_fragment>
  }
`;

/**
 * The map an atmosphere dresses (a `MapView` is one): its size, regions and tile size, and
 * the height most of its ground stands on (height fog thins above it, particles float above
 * it).
 */
export interface AtmosphereMap {
  readonly grid: MapGrid;
  readonly baseHeight: number;
}

function linear(hex: string, out: THREE.Color): THREE.Color {
  const [r, g, b] = parseColour(hex);
  return out.setRGB(r, g, b, THREE.SRGBColorSpace);
}

/**
 * A map's atmosphere on screen (B2.17): owns the uniforms every tile, sprite and light
 * material shares (fog, sun, shadows, glow), the sun's shadow map and the ambient
 * particles. Each frame `update` binds new materials in the scene, follows the camera and
 * fits the shadow camera; `renderShadows` draws the shadow map before the main pass. The
 * screen effects (depth of field, bloom, light shafts) are PostPipeline's.
 *
 * With every effect off it unbinds everything, so the scene draws exactly as without it.
 */
export class Atmosphere {
  readonly uniforms = {
    atmoTime: { value: 0 },
    atmoFogColor: { value: new THREE.Color() },
    atmoFog: { value: new THREE.Vector4() },
    atmoFog2: { value: new THREE.Vector4() },
    atmoSun: { value: new THREE.Vector3(0, 0, 1) },
    atmoSunParams: { value: new THREE.Vector4() },
    atmoMap: { value: new THREE.Vector4() },
    atmoShadowColor: { value: new THREE.Color() },
    atmoShaftColor: { value: new THREE.Color(1, 1, 1) },
    atmoShadowMap: { value: null as THREE.Texture | null },
    atmoShadowMatrix: { value: new THREE.Matrix4() },
    atmoShadowParams: { value: new THREE.Vector4() },
  };
  /** The particles; add it to the scene. */
  readonly group = new THREE.Group();
  settings: AtmosphereSettings = DEFAULT_ATMOSPHERE;
  effects = activeEffects(DEFAULT_ATMOSPHERE);
  private on = false;
  private revision = 1;
  private shadow: SunShadow | undefined;
  private emitters: ParticleEmitter[] = [];
  private art: ParticleArt | undefined;
  private map: AtmosphereMap | undefined;
  /** Region masks of the particle emitters limited to a region. */
  private masks: THREE.DataTexture[] = [];
  private time = 0;
  private readonly sun = new THREE.Vector3(0, 0, 1);
  private readonly ground: GroundBox = { minX: 0, maxX: 0, minY: 0, maxY: 0 };

  /**
   * The ground past the map's edges, while there is fog: a plane under the map in the
   * background's colour, fogged like any ground. The far edge melts into the mist instead
   * of stopping in a line, and the void near the camera stays the background's colour.
   */
  readonly beyond: THREE.Mesh;

  /** `background` is the colour past the map's edge (the scene's background). */
  constructor(
    readonly shadowMapSize = 1024,
    background = new THREE.Color(0x0e1016),
  ) {
    this.group.name = 'atmosphere';
    this.beyond = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShaderMaterial({
        uniforms: { ...this.uniforms, colour: { value: background } },
        vertexShader: beyondVertex,
        fragmentShader: beyondFragment,
        defines: { ATMOSPHERE: '' },
      }),
    );
    this.beyond.name = 'atmosphere:beyond';
    this.beyond.visible = false;
    this.beyond.frustumCulled = false;
    // After the map's ground, so the map hides most of it before it shades a pixel.
    this.beyond.renderOrder = 10;
    this.group.add(this.beyond);
  }

  /** Whether any effect is on. */
  get active(): boolean {
    return this.on;
  }

  /** The shadow map while sun shadows are on, for tests and debugging. */
  get sunShadow(): SunShadow | undefined {
    return this.shadow;
  }

  get particles(): readonly ParticleEmitter[] {
    return this.emitters;
  }

  /** The map's tile in pixels: every distance in tiles in the settings is in these. */
  get tileSize(): number {
    return this.map?.grid.size.tileSize ?? 32;
  }

  /** The height (pixels) most of the map's ground stands on. */
  get baseHeight(): number {
    return this.map?.baseHeight ?? 0;
  }

  /** Applies a map's settings; the map turns their tiles into pixels and bounds the particles. */
  set(settings: AtmosphereSettings, map?: AtmosphereMap): void {
    this.settings = settings;
    this.map = map;
    const tileSize = this.tileSize;
    this.effects = activeEffects(settings);
    this.on = anyEffect(settings);
    this.revision++;
    const u = this.uniforms;
    const { sun, fog, shafts, glow } = settings;
    sunDirection(sun.azimuth, sun.elevation, this.sun);
    u.atmoSun.value.copy(this.sun);
    linear(fog.color, u.atmoFogColor.value);
    linear(sun.shadow_color, u.atmoShadowColor.value);
    linear(shafts.color, u.atmoShaftColor.value);
    // Bloom up to 1 also brightens what glows; past that only the halo grows.
    u.atmoSunParams.value.set(
      sun.shading,
      sun.shadows,
      GLOW_BOOST * Math.min(1, glow.bloom),
      glow.lights,
    );
    const size = map?.grid.size;
    u.atmoMap.value.set(
      this.baseHeight,
      size ? size.width * size.tileSize : 0,
      size ? size.height * size.tileSize : 0,
      0,
    );
    u.atmoFog2.value.x = fog.height > 0 ? 1 / (fog.height * tileSize) : 0;
    u.atmoFog2.value.y = fog.wisps;
    u.atmoFog2.value.w = this.effects.fog ? 1 : 0;
    // Under all of the map's ground (heights start at 0) and far past its edges.
    const w = u.atmoMap.value.y;
    const h = u.atmoMap.value.z;
    this.beyond.position.set(w / 2, -h / 2, -48);
    this.beyond.scale.set(w + BEYOND * 2, h + BEYOND * 2, 1);
    this.beyond.updateMatrix();
    this.beyond.visible = this.on && this.effects.fog;
    if (this.on && this.effects.shadows) {
      this.shadow ??= new SunShadow(this.shadowMapSize);
      u.atmoShadowMap.value = this.shadow.depthTexture;
      // The filter radius in texels follows the fitted map (update), so edges are as soft
      // in map pixels on a tall phone screen as on a wide one.
      u.atmoShadowParams.value.set(1 / this.shadow.size, 1, SHADOW_BIAS, 0);
    } else {
      this.shadow?.dispose();
      this.shadow = undefined;
      u.atmoShadowMap.value = null;
    }
    this.buildParticles();
  }

  /** Leaf and petal art for the particles that need it. */
  setParticleArt(art: ParticleArt | undefined): void {
    this.art = art;
    this.buildParticles();
  }

  private buildParticles(): void {
    for (const e of this.emitters) {
      this.group.remove(e.mesh);
      e.dispose();
    }
    for (const m of this.masks) m.dispose();
    this.masks = [];
    this.emitters = this.on
      ? this.settings.particles.map(
          (p, i) => new ParticleEmitter(p, this.uniforms, this.art, 7 + i, this.mask(p.region)),
        )
      : [];
    for (const e of this.emitters) this.group.add(e.mesh);
  }

  /** A region's tiles as a texture (1 inside), for an emitter limited to it. */
  private mask(region: number): THREE.DataTexture | undefined {
    const grid = this.map?.grid;
    if (!grid || region <= 0) return undefined;
    const { width, height } = grid.size;
    const data = new Uint8Array(width * height);
    for (let i = 0; i < data.length; i++) data[i] = grid.region[i] === region ? 255 : 0;
    // Row 0 is the map's north edge, at v = 0.
    const t = new THREE.DataTexture(data, width, height, THREE.RedFormat);
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.needsUpdate = true;
    this.masks.push(t);
    return t;
  }

  /** Per frame, before drawing: binds materials, follows the camera, fits the shadow map. */
  update(scene: THREE.Object3D, view: P2DCamera, dtMs: number): void {
    this.time += dtMs / 1000;
    scene.traverse(this.visit);
    if (!this.on) return;
    const u = this.uniforms;
    u.atmoTime.value = this.time;
    // Fog distances are in tiles of ground behind the focus; the shader measures view depth.
    const perTile = this.tileSize * Math.cos(THREE.MathUtils.degToRad(view.settings.pitch));
    const { fog } = this.settings;
    u.atmoFog.value.set(fog.density / perTile, fog.start * perTile, fog.max, fog.ground);
    u.atmoFog2.value.z = view.distance();
    // The ground in view, at the map's ground (the camera's focus may sit at zero).
    const z = Math.max(view.focus.z, this.baseHeight);
    if (this.emitters.length > 0) {
      groundFootprint(view.camera, z, this.ground);
      for (const e of this.emitters) e.follow(this.ground, z, view.settings.pitch);
    }
    if (this.shadow) {
      this.shadow.fit(view.camera, this.sun, z);
      u.atmoShadowMatrix.value.copy(this.shadow.matrix);
      const soft = SHADOW_SOFT_PX * (1 + this.settings.sun.softness * 5);
      u.atmoShadowParams.value.y = Math.max(1, soft / this.shadow.texel);
    }
  }

  /** Draws the sun's shadow map; call after update and before the main pass. */
  renderShadows(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
    if (this.on && this.shadow) this.shadow.render(renderer, scene);
  }

  /** Binds (or unbinds) one object's material; the same function every frame, no allocation. */
  private readonly visit = (o: THREE.Object3D): void => {
    const mesh = o as THREE.Mesh;
    const m = mesh.material as THREE.ShaderMaterial | undefined;
    if (!m || Array.isArray(m)) return;
    const tag = m.userData.atmosphere as AtmosphereTag | undefined;
    if (!tag) return;
    if (tag === 'baked-shadow') mesh.visible = !(this.on && this.effects.shadows);
    else if (tag === 'light') mesh.visible = this.on && this.effects.lights;
    if (m.userData.atmosphereRevision === this.revision) return;
    m.userData.atmosphereRevision = this.revision;
    Object.assign(m.uniforms, this.uniforms);
    if (tag === 'caster') return;
    const defines = (m.defines ??= {});
    // Blob and baked shadows fog like the ground under them (the same fog, alpha kept), so
    // no dark patch floats in the mist; only lit surfaces take the sun's shadows.
    const want = {
      ATMOSPHERE: this.on,
      SUN_SHADOWS: this.on && this.effects.shadows && tag === 'surface',
    };
    let changed = false;
    for (const [name, on] of Object.entries(want)) {
      if (on === name in defines) continue;
      if (on) defines[name] = '';
      else delete defines[name];
      changed = true;
    }
    if (changed) m.needsUpdate = true;
  };

  dispose(): void {
    for (const e of this.emitters) e.dispose();
    this.emitters = [];
    for (const m of this.masks) m.dispose();
    this.masks = [];
    this.shadow?.dispose();
    this.shadow = undefined;
    this.beyond.geometry.dispose();
    (this.beyond.material as THREE.Material).dispose();
  }
}
