import * as THREE from 'three';
import { DEFAULT_CAMERA, type P2DCamera } from '../camera.js';
import type { TiltShiftSettings } from '../tilt-shift.js';
import type { Atmosphere } from './atmosphere.js';
import { ATMOSPHERE_PARS } from './shaders.js';

/** Sigma of the blur kernel, in steps. */
const KERNEL = 1.75;
/**
 * The largest sigma one level blurs, in its own texels: the nine taps then sit at most
 * 1.5 texels apart on an image already shrunk by averaging, so pixel art leaves no lattice.
 * A larger blur moves down a level (half the size) first.
 */
const LEVEL_SIGMA = KERNEL * 1.5;
/** The smallest level: a sixteenth of the screen. */
const MAX_LEVEL = 4;
/**
 * Screen pixels per map pixel on a 1920 x 1080 screen at the default camera: the scale a
 * map's blur is given at. Blur follows the scene's scale, so a portrait phone, whose tiles
 * are smaller on screen, gets the same look rather than four times the blur.
 */
const REFERENCE_SCALE = 1920 / (DEFAULT_CAMERA.tilesWide * DEFAULT_CAMERA.tileSize);
/** Tiles of ground behind the player over which shafts grow in when the map has no fog. */
const SHAFT_RAMP_TILES = 8;

const passVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/** Half the size: one linear sample at each new pixel's centre averages the four under it. */
const copyFragment = /* glsl */ `
  uniform sampler2D source;
  varying vec2 vUv;
  void main() {
    gl_FragColor = vec4(texture2D(source, vUv).rgb, 1.0);
  }
`;

/** A 9-tap Gaussian along one axis, sigma about 1.75 steps; `step` is in texture coordinates. */
const blurFragment = /* glsl */ `
  uniform sampler2D source;
  uniform vec2 step;
  varying vec2 vUv;
  void main() {
    vec3 sum = texture2D(source, vUv).rgb * 0.2270;
    sum += (texture2D(source, vUv + step).rgb + texture2D(source, vUv - step).rgb) * 0.1945;
    sum += (texture2D(source, vUv + step * 2.0).rgb + texture2D(source, vUv - step * 2.0).rgb) * 0.1216;
    sum += (texture2D(source, vUv + step * 3.0).rgb + texture2D(source, vUv - step * 3.0).rgb) * 0.0540;
    sum += (texture2D(source, vUv + step * 4.0).rgb + texture2D(source, vUv - step * 4.0).rgb) * 0.0162;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

/** What is brighter than white (emissive pixels with bloom on), at a quarter of the size. */
const brightFragment = /* glsl */ `
  uniform sampler2D source;
  uniform vec2 texel;
  uniform float threshold;
  varying vec2 vUv;
  vec3 over(vec2 uv) { return max(texture2D(source, uv).rgb - threshold, 0.0); }
  void main() {
    vec3 c = over(vUv + texel * vec2(-1.0, -1.0)) + over(vUv + texel * vec2(1.0, -1.0))
      + over(vUv + texel * vec2(-1.0, 1.0)) + over(vUv + texel * vec2(1.0, 1.0));
    gl_FragColor = vec4(c * 0.25, 1.0);
  }
`;

const compositeFragment = /* glsl */ `
  #include <packing>
  uniform sampler2D tScene;
  uniform sampler2D tDepth;
  uniform sampler2D tBlur;
  uniform sampler2D tBloom;
  uniform float cameraNear;
  uniform float cameraFar;
  // The camera's distance to its focus (the player), in pixels.
  uniform float focusDepth;
  uniform mat4 cameraProjectionInverse;
  uniform mat4 cameraWorld;
  // Width over height of the screen.
  uniform float aspect;
  // The focus's height, and the sine and cosine of the camera's pitch.
  uniform vec3 lean;
  // x: by depth (1) or by screen band (2), y: near start, z: far start, w: range (view depth px)
  uniform vec4 dof;
  // tilt-shift band: x: focus height (0..1)
  uniform vec4 band;
  uniform float bloomStrength;
  // x: intensity, y: spacing (screen heights), z: breathing, w: depth over which they grow in without fog
  uniform vec4 shafts;
  // Toward the sun on screen, in screen heights (x scaled by the aspect), unit length.
  uniform vec2 shaftDir;
  varying vec2 vUv;
  ${ATMOSPHERE_PARS}

  float hash1(float n) { return fract(sin(n * 127.1) * 43758.5453); }

  /** Soft wide beams across the light, faintly streaked, each breathing on its own. */
  float beams(float u, float t) {
    float cell = floor(u);
    float f = u - cell;
    float sum = 0.0;
    for (int k = -1; k <= 1; k++) {
      float id = cell + float(k);
      float h = hash1(id);
      float centre = float(k) + 0.2 + 0.6 * h;
      float width = mix(0.18, 0.45, hash1(id + 7.13));
      float x = (f - centre) / width;
      float beam = exp(-x * x * 2.0) * mix(0.35, 1.0, hash1(id + 3.31));
      float streaks = 0.85 + 0.15 * sin(x * 3.0 + h * 40.0);
      sum += beam * streaks * (1.0 + shafts.z * sin(t * 0.7 + h * 6.2831));
    }
    return sum;
  }

  void main() {
    vec3 rgb = texture2D(tScene, vUv).rgb;
    float depth = texture2D(tDepth, vUv).x;
    float viewDepth = -perspectiveDepthToViewZ(depth, cameraNear, cameraFar);
    vec3 world = vec3(0.0);
    if (depth < 1.0) {
      vec4 v = cameraProjectionInverse * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
      world = (cameraWorld * vec4(v.xyz / v.w, 1.0)).xyz;
      // Sprites take the depth they would have standing upright (B2.18). These effects see
      // each point where a billboard leaning back by the pitch would put it, so a standing
      // sprite keeps the depth and the mist of its foot, as it did before.
      float back = (world.z - lean.x) * lean.y;
      viewDepth += back;
      world += back * vec3(0.0, lean.z, -lean.y);
    }
    #ifdef BLUR
    float coc;
    if (dof.x > 1.5) {
      coc = clamp(abs(vUv.y - band.x) * 2.0, 0.0, 1.0);
    } else {
      float s = viewDepth - focusDepth;
      coc = s > 0.0
        ? smoothstep(dof.z, dof.z + dof.w, s)
        : smoothstep(dof.y, dof.y + dof.w * 0.6, -s);
    }
    rgb = mix(rgb, texture2D(tBlur, vUv).rgb, coc);
    #endif
    #ifdef SHAFTS
    {
      // Beams in screen space: stripes across the sun's direction on screen, entering from
      // the sun's side and fading as they cross the view, so they run on unbroken over
      // walls and ground. They show where there is mist to catch them.
      vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);
      vec2 across = vec2(-shaftDir.y, shaftDir.x);
      float reach = 0.5 * (abs(shaftDir.x) * aspect + abs(shaftDir.y));
      float along = (reach - dot(p, shaftDir)) / max(2.0 * reach, 1e-3);
      float enter = 1.0 - smoothstep(0.0, 1.0, along);
      float mist = atmoFog2.w > 0.5 ? 1.0 : 0.0;
      if (depth < 1.0) {
        mist = atmoFog2.w > 0.5
          ? atmoFogAt(world, viewDepth) / max(atmoFog.z, 0.01)
          : smoothstep(0.0, shafts.w, viewDepth - focusDepth);
      }
      rgb += atmoShaftColor * (shafts.x * mist * enter * beams(dot(p, across) / shafts.y, atmoTime));
    }
    #endif
    #ifdef BLOOM
    rgb += texture2D(tBloom, vUv).rgb * bloomStrength;
    #endif
    // What went past white keeps its own colour at full brightness: lit windows stay
    // cream and amber, lamp pools keep the paving's colour, nothing clips to flat white.
    rgb /= max(1.0, max(rgb.r, max(rgb.g, rgb.b)));
    gl_FragColor = vec4(rgb, 1.0);
    #include <colorspace_fragment>
  }
`;

function target(w: number, h: number, type: THREE.TextureDataType): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(w, h, {
    type,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    depthBuffer: false,
  });
}

function pass(fragmentShader: string, uniforms: Record<string, THREE.IUniform>) {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: passVertex,
    fragmentShader,
    depthTest: false,
    depthWrite: false,
  });
}

/** Two targets at one level of a shrinking chain (level 1 is half size, 2 a quarter). */
type Level = { a: THREE.WebGLRenderTarget; b: THREE.WebGLRenderTarget };

/**
 * The screen effects (B2.17), cheap enough for phones at 60 fps: depth of field by camera
 * distance (or tilt-shift's screen band, B2.9), bloom from what is brighter than white,
 * and light shafts slanting in from the sun's side of the screen through the mist. Blurs
 * run on the scene shrunk by averaging to half size or smaller (the larger the blur, the
 * smaller), so taps never skip pixels; blur sizes follow the scene's scale, the same on a
 * phone as on a wide screen. The scene draws once into a half-float target with its depth;
 * a few small passes and one full-size composite follow. With none of them on, `active` is
 * false: the scene draws straight to the screen as before, and `release` frees the targets.
 */
export class PostPipeline {
  private scene: THREE.WebGLRenderTarget | undefined;
  /** The depth of field's chain, and bloom's (from a quarter size). */
  private blurLevels: Level[] = [];
  private bloomLevels: Level[] = [];
  private readonly quad: THREE.Mesh;
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly copy = pass(copyFragment, { source: { value: null } });
  private readonly blurPass = pass(blurFragment, {
    source: { value: null },
    step: { value: new THREE.Vector2() },
  });
  private readonly bright = pass(brightFragment, {
    source: { value: null },
    texel: { value: new THREE.Vector2() },
    threshold: { value: 1 },
  });
  private readonly composite: THREE.ShaderMaterial;
  private width = 1;
  private height = 1;
  private tilt: TiltShiftSettings | null = null;
  private blurAllowed = true;
  private atmosphere: Atmosphere | undefined;
  private type: THREE.TextureDataType = THREE.HalfFloatType;
  /** The composite's defines as bits, so they change (and recompile) only when needed. */
  private defines = -1;
  private readonly sunA = new THREE.Vector3();
  private readonly sunB = new THREE.Vector3();

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    const geometry = new THREE.BufferGeometry();
    // One triangle covering the screen.
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
    );
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.quad = new THREE.Mesh(geometry, this.copy);
    this.quad.frustumCulled = false;
    this.composite = pass(compositeFragment, {
      tScene: { value: null },
      tDepth: { value: null },
      tBlur: { value: null },
      tBloom: { value: null },
      cameraNear: { value: 10 },
      cameraFar: { value: 20000 },
      focusDepth: { value: 1000 },
      cameraProjectionInverse: { value: new THREE.Matrix4() },
      cameraWorld: { value: new THREE.Matrix4() },
      aspect: { value: 1 },
      lean: { value: new THREE.Vector3(0, 0, 1) },
      dof: { value: new THREE.Vector4() },
      band: { value: new THREE.Vector4() },
      bloomStrength: { value: 0 },
      shafts: { value: new THREE.Vector4() },
      shaftDir: { value: new THREE.Vector2(0, 1) },
    });
    // Half-float targets keep emissive pixels above white for bloom; without them, bloom
    // falls back to the brightest plain pixels.
    const ext = renderer.extensions;
    const float = ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float');
    this.type = float ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.bright.uniforms.threshold!.value = float ? 1 : 0.85;
  }

  /** The canvas size in CSS pixels and the pixel ratio, as the renderer has them. */
  setSize(width: number, height: number, pixelRatio: number): void {
    this.width = Math.max(1, Math.round(width * pixelRatio));
    this.height = Math.max(1, Math.round(height * pixelRatio));
    this.release();
  }

  setTiltShift(settings: TiltShiftSettings | null): void {
    this.tilt = settings && settings.strength > 0 ? settings : null;
  }

  /**
   * The player's comfort switch (B2.19b): off, neither the map's depth of field nor
   * tilt-shift blurs, whatever the map sets, now and after every map change. The other
   * effects stay.
   */
  setDepthBlur(on: boolean): void {
    this.blurAllowed = on;
  }

  /** Whether a depth blur (depth of field or tilt-shift) draws now. */
  get blurring(): boolean {
    const e = this.effects;
    return e.depth || e.band;
  }

  setAtmosphere(atmosphere: Atmosphere | undefined): void {
    this.atmosphere = atmosphere;
    if (atmosphere) Object.assign(this.composite.uniforms, atmosphere.uniforms);
  }

  /** The screen effects on now, refreshed in place (no allocation per frame). */
  private readonly fx = { depth: false, band: false, bloom: false, shafts: false };

  private get effects() {
    const a = this.atmosphere?.active ? this.atmosphere.effects : undefined;
    const fx = this.fx;
    fx.depth = this.blurAllowed && (a?.depthOfField ?? false);
    fx.band = this.blurAllowed && !fx.depth && this.tilt !== null;
    fx.bloom = a?.bloom ?? false;
    fx.shafts = a?.shafts ?? false;
    return fx;
  }

  /** Whether any screen effect is on; when not, draw the scene directly. */
  get active(): boolean {
    const e = this.effects;
    return e.depth || e.band || e.bloom || e.shafts;
  }

  /** Whether it holds render targets (made by the first render, freed by `release`). */
  get allocated(): boolean {
    return this.scene !== undefined;
  }

  /**
   * Screen pixels per map pixel at the camera's focus, for a canvas `heightPx` pixels tall:
   * blur sizes follow it, so they keep their size against the tiles on any screen.
   */
  static sceneScale(view: P2DCamera, heightPx: number): number {
    const fov = THREE.MathUtils.degToRad(view.camera.fov);
    return heightPx / (2 * view.distance() * Math.tan(fov / 2));
  }

  /** The blur (sigma, screen pixels) that a map's `blur` gives at a scene scale. */
  static depthBlur(blur: number, scale: number): number {
    return blur * (scale / REFERENCE_SCALE);
  }

  /** The level a blur of `sigma` full-size pixels runs at, from `from` (its source's level). */
  static levelFor(sigma: number, from: number): number {
    let level = Math.max(from, 1);
    while (level < MAX_LEVEL && sigma / 2 ** level > LEVEL_SIGMA) level++;
    return level;
  }

  private level(chain: Level[], l: number): Level {
    let t = chain[l];
    if (!t) {
      const w = Math.max(1, Math.round(this.width / 2 ** l));
      const h = Math.max(1, Math.round(this.height / 2 ** l));
      t = chain[l] = { a: target(w, h, this.type), b: target(w, h, this.type) };
    }
    return t;
  }

  private run(material: THREE.ShaderMaterial, out: THREE.WebGLRenderTarget | null): void {
    this.quad.material = material;
    this.renderer.setRenderTarget(out);
    this.renderer.render(this.quad, this.camera);
  }

  /**
   * Blurs `source` (at level `from`; 0 is full size) by `sigma` full-size pixels: shrinks
   * it by halves to the level where the taps sit close enough, then blurs it there in two
   * passes. Returns the blurred texture.
   */
  private blur(chain: Level[], source: THREE.Texture, from: number, sigma: number): THREE.Texture {
    const to = PostPipeline.levelFor(sigma, from);
    let src = source;
    for (let l = from + 1; l <= to; l++) {
      const t = this.level(chain, l);
      this.copy.uniforms.source!.value = src;
      this.run(this.copy, t.a);
      src = t.a.texture;
    }
    const { a, b } = this.level(chain, to);
    const step = sigma / 2 ** to / KERNEL;
    const u = this.blurPass.uniforms;
    u.source!.value = src;
    (u.step!.value as THREE.Vector2).set(step / a.width, 0);
    this.run(this.blurPass, b);
    u.source!.value = b.texture;
    (u.step!.value as THREE.Vector2).set(0, step / a.height);
    this.run(this.blurPass, a);
    return a.texture;
  }

  /** Draws the scene through the screen effects onto the canvas. */
  render(scene: THREE.Scene, view: P2DCamera): void {
    if (!this.scene) {
      this.scene = target(this.width, this.height, this.type);
      this.scene.depthBuffer = true;
      this.scene.depthTexture = new THREE.DepthTexture(this.width, this.height);
    }
    const e = this.effects;
    const s = this.atmosphere?.settings;
    const camera = view.camera;
    const sceneTarget = this.scene;
    this.renderer.setRenderTarget(sceneTarget);
    this.renderer.render(scene, camera);

    // Screen pixels per map pixel at the focus, and the map's tile.
    const scale = PostPipeline.sceneScale(view, this.height);
    const relative = scale / REFERENCE_SCALE;
    const tileSize = this.atmosphere?.tileSize ?? view.settings.tileSize;
    const u = this.composite.uniforms;

    const blur = e.depth || e.band;
    if (blur) {
      // The map's blur at the reference scale, or tilt-shift's (given at 960 pixels wide).
      const sigma = e.depth
        ? PostPipeline.depthBlur(s!.depth_of_field.blur, scale)
        : this.tilt!.strength * 2.5 * relative;
      u.tBlur!.value = this.blur(this.blurLevels, sceneTarget.texture, 0, sigma);
    }
    if (e.bloom) {
      const q = this.level(this.bloomLevels, 2);
      (this.bright.uniforms.texel!.value as THREE.Vector2).set(1 / this.width, 1 / this.height);
      this.bright.uniforms.source!.value = sceneTarget.texture;
      this.run(this.bright, q.a);
      // The halo's radius in tiles, as screen pixels.
      const sigma = Math.max(2, (s!.glow.radius * tileSize * scale) / 2);
      u.tBloom!.value = this.blur(this.bloomLevels, q.a.texture, 2, sigma);
    }

    const defines =
      (blur ? 1 : 0) | (e.bloom ? 2 : 0) | (e.shafts ? 4 : 0) | (this.atmosphere?.active ? 8 : 0);
    if (defines !== this.defines) {
      this.defines = defines;
      this.composite.defines = {
        ...(blur ? { BLUR: '' } : {}),
        ...(e.bloom ? { BLOOM: '' } : {}),
        ...(e.shafts ? { SHAFTS: '' } : {}),
        ...(this.atmosphere?.active ? { ATMOSPHERE: '' } : {}),
      };
      this.composite.needsUpdate = true;
    }
    u.tScene!.value = sceneTarget.texture;
    u.tDepth!.value = sceneTarget.depthTexture;
    u.cameraNear!.value = camera.near;
    u.cameraFar!.value = camera.far;
    u.focusDepth!.value = view.distance();
    u.aspect!.value = this.width / this.height;
    const pitch = THREE.MathUtils.degToRad(view.settings.pitch);
    (u.lean!.value as THREE.Vector3).set(view.focus.z, Math.sin(pitch), Math.cos(pitch));
    (u.cameraProjectionInverse!.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
    (u.cameraWorld!.value as THREE.Matrix4).copy(camera.matrixWorld);
    // Distances in the map's tiles, as view depth.
    const perTile = tileSize * Math.cos(THREE.MathUtils.degToRad(view.settings.pitch));
    if (e.depth) {
      const d = s!.depth_of_field;
      (u.dof!.value as THREE.Vector4).set(1, d.near * perTile, d.far * perTile, d.range * perTile);
    } else if (e.band) {
      (u.dof!.value as THREE.Vector4).set(2, 0, 0, 1);
      (u.band!.value as THREE.Vector4).set(this.tilt!.focus, 0, 0, 0);
    }
    u.bloomStrength!.value = s?.glow.bloom ?? 0;
    if (e.shafts && s) this.aimShafts(view, s.shafts, perTile);
    this.run(this.composite, null);
  }

  /** Points the shafts from the sun's side of the screen, `beams` of them across the view. */
  private aimShafts(
    view: P2DCamera,
    shafts: { intensity: number; beams: number; breathing: number },
    perTile: number,
  ): void {
    const u = this.composite.uniforms;
    const sun = this.atmosphere!.uniforms.atmoSun.value;
    const f = view.focus;
    // The focus and a point a little toward the sun from it, on screen (world y is map y
    // flipped).
    this.sunA.set(f.x, -f.y, f.z).project(view.camera);
    this.sunB.set(f.x + sun.x * 64, -f.y + sun.y * 64, f.z + sun.z * 64).project(view.camera);
    const aspect = this.width / this.height;
    const dir = u.shaftDir!.value as THREE.Vector2;
    dir.set((this.sunB.x - this.sunA.x) * aspect, this.sunB.y - this.sunA.y);
    // Straight along the view, the sun is above the screen.
    if (dir.lengthSq() < 1e-8) dir.set(0, 1);
    dir.normalize();
    const across = Math.abs(dir.y) * aspect + Math.abs(dir.x);
    (u.shafts!.value as THREE.Vector4).set(
      shafts.intensity,
      across / shafts.beams,
      shafts.breathing,
      SHAFT_RAMP_TILES * perTile,
    );
  }

  /** Frees the render targets; the next render makes them again. */
  release(): void {
    if (!this.scene) return;
    this.scene.depthTexture?.dispose();
    this.scene.dispose();
    this.scene = undefined;
    for (const l of [...this.blurLevels, ...this.bloomLevels]) {
      l?.a.dispose();
      l?.b.dispose();
    }
    this.blurLevels = [];
    this.bloomLevels = [];
  }

  dispose(): void {
    this.release();
    this.quad.geometry.dispose();
    for (const m of [this.copy, this.blurPass, this.bright, this.composite]) m.dispose();
  }
}
