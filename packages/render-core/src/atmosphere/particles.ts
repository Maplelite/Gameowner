import * as THREE from 'three';
import type { UvRect } from '../tileset.js';
import type { GroundBox } from './footprint.js';
import { ATMOSPHERE_PARS } from './shaders.js';
import { parseColour, type ParticleKind, type ParticleSettings } from './settings.js';

/** One leaf or petal picture: where it is in the texture and its shape (width / height). */
export interface ParticlePicture extends UvRect {
  aspect: number;
}

/**
 * Leaf and petal pictures for the particles that need art (LPC only, owner's rule): a
 * texture and the rectangles of single leaves in it, oriented like sprites (v0 at the
 * bottom). Motes and fireflies are soft dots drawn by the shader and need none.
 */
export interface ParticleArt {
  texture: THREE.Texture;
  leaves: ParticlePicture[];
  petals: ParticlePicture[];
}

/** Each kind's own colour, size (pixels) and how high it floats (pixels). */
const KINDS: Record<ParticleKind, { colour: string; size: number; height: number }> = {
  motes: { colour: '#fff6dc', size: 2.5, height: 140 },
  fireflies: { colour: '#d8ff8a', size: 14, height: 56 },
  leaves: { colour: '#ffffff', size: 12, height: 200 },
  petals: { colour: '#ffffff', size: 10, height: 200 },
};

/**
 * The ground area (square pixels) a wide screen sees at the default zoom: an emitter's
 * `count` is how many drift there. A view that sees more ground (a portrait phone) gets
 * more, so the density on the ground is the same on every screen.
 */
export const PARTICLE_AREA = 1280 * 768;
/** Most particles an emitter draws, as a multiple of its count. */
const MAX_SCALE = 4;
/** The particle box grows and shrinks in steps of this many pixels, so it rarely reshuffles. */
const BOX_STEP = 256;

/** Most pictures a leaf or petal emitter picks from. */
const MAX_RECTS = 16;

const vertexShader = /* glsl */ `
  attribute vec4 seed;
  uniform vec3 boxMin;
  uniform vec3 boxSize;
  uniform float speed;
  uniform float size;
  uniform vec3 billboardUp;
  uniform vec4 rects[${MAX_RECTS}];
  uniform float rectAspect[${MAX_RECTS}];
  uniform float rectCount;
  #ifdef REGION
  uniform sampler2D regionMask;
  #endif
  varying vec2 vLocal;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vFog;
  ${ATMOSPHERE_PARS}
  void main() {
    float t = atmoTime * speed;
    float phase = seed.w * 6.2831853;
    vec3 p = vec3(seed.x * boxSize.x, seed.y * boxSize.y, 0.0);
    float s = size;
    float alpha = 1.0;
    float spin = 0.0;
    vec2 shape = vec2(1.0);
    vUv = vec2(0.0);
    #if defined(MOTES)
    // Dust hanging in the light: slow wander, a faint drift and a twinkle.
    p.z = 10.0 + seed.z * boxSize.z;
    p += vec3(
      sin(t * 0.21 + phase) * 18.0 + t * 4.0,
      cos(t * 0.17 + phase * 1.3) * 14.0 + t * 2.0,
      sin(t * 0.29 + phase * 0.7) * 10.0
    );
    alpha = 0.45 + 0.4 * sin(t * 1.7 + phase * 3.0);
    s *= 0.7 + seed.z * 0.8;
    #elif defined(FIREFLIES)
    // Low, wandering, blinking every couple of seconds.
    p.z = 6.0 + seed.z * boxSize.z;
    p += vec3(
      sin(t * 0.5 + phase) * 40.0,
      cos(t * 0.37 + phase * 1.7) * 30.0,
      sin(t * 0.8 + phase * 2.1) * 12.0
    );
    alpha = smoothstep(0.1, 0.8, sin(t * (2.2 + seed.z * 1.4) + phase * 5.0));
    #else
    // Leaves and petals fall, sway, spin and drift on the wind, then start again above.
    float fall = boxSize.z;
    p.z = fall - mod(t * (16.0 + seed.z * 12.0) + seed.w * fall, fall);
    p.x += sin(t * 1.3 + phase) * 14.0 + t * 10.0;
    p.y += cos(t * 0.9 + phase) * 6.0;
    spin = t * (1.5 + seed.z * 2.0) + phase;
    alpha = smoothstep(0.0, 6.0, p.z);
    int i = int(min(floor(seed.z * rectCount), rectCount - 1.0));
    vec4 r = rects[i];
    vUv = vec2(mix(r.x, r.z, uv.x), mix(r.y, r.w, uv.y));
    // The picture keeps its own shape: its longer side is the size.
    float aspect = rectAspect[i];
    shape = aspect > 1.0 ? vec2(1.0, 1.0 / aspect) : vec2(aspect, 1.0);
    #endif
    // The field repeats every box, so moving the box with the camera never empties it.
    vec3 world = vec3(boxMin.xy + mod(p.xy - boxMin.xy, boxSize.xy), boxMin.z + p.z);
    // Only over the map, never over the void past its edge: the ground seen behind the
    // particle (where the view ray through it meets the map's ground) must be the map's.
    // A region's particles also float over the region's own tiles.
    if (atmoMap.y > 0.0) {
      vec3 ray = world - cameraPosition;
      vec3 behind = cameraPosition + ray * (ray.z < -1e-3 ? (atmoMap.x - cameraPosition.z) / ray.z : 1.0);
      vec2 m = vec2(behind.x, -behind.y) / atmoMap.yz;
      bool outside = m.x < 0.0 || m.x > 1.0 || m.y < 0.0 || m.y > 1.0;
      #ifdef REGION
      outside = outside || texture2D(regionMask, vec2(world.x, -world.y) / atmoMap.yz).r < 0.5;
      #endif
      if (outside) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        return;
      }
    }
    vec2 q = position.xy * shape;
    float c = cos(spin);
    float sn = sin(spin);
    q = vec2(c * q.x - sn * q.y, sn * q.x + c * q.y);
    world += vec3(q.x * s, 0.0, 0.0) + billboardUp * (q.y * s);
    vLocal = position.xy + 0.5;
    vAlpha = alpha;
    vec4 view = viewMatrix * vec4(world, 1.0);
    vFog = atmoFogAt(world, -view.z);
    gl_Position = projectionMatrix * view;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 colour;
  uniform sampler2D map;
  varying vec2 vLocal;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vFog;
  ${ATMOSPHERE_PARS}
  void main() {
    float r = length(vLocal - 0.5) * 2.0;
    #if defined(MOTES)
    float a = 1.0 - smoothstep(0.0, 1.0, r);
    gl_FragColor = vec4(colour * a * a * vAlpha * (1.0 - vFog * 0.6), 1.0);
    #elif defined(FIREFLIES)
    // A hot core (it blooms) in a soft halo.
    float glow = exp(-r * r * 40.0) * 2.5 + exp(-r * r * 5.0) * 0.3;
    gl_FragColor = vec4(colour * glow * vAlpha * (1.0 - vFog * 0.5), 1.0);
    #else
    vec4 c = texture2D(map, vUv);
    if (c.a * vAlpha < 0.5) discard;
    gl_FragColor = vec4(mix(c.rgb, atmoFogColor, vFog), 1.0);
    #endif
    #include <colorspace_fragment>
  }
`;

/** Deterministic random numbers, so a map's particles are the same every visit. */
function rng(seed: number): () => number {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

/**
 * One kind of ambient particle (B2.17): GPU-instanced quads, one draw call, positions
 * computed in the vertex shader from a seed and the time, so a frame costs no CPU work
 * per particle and allocates nothing. They fill a box over all the ground in view (a
 * portrait phone sees more ground and gets more of them), only over the map, and only in
 * the emitter's region when it has one (`regionMask`: 1 on its tiles).
 */
export class ParticleEmitter {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  private readonly geometry = new THREE.InstancedBufferGeometry();

  constructor(
    readonly settings: ParticleSettings,
    shared: Record<string, THREE.IUniform>,
    art: ParticleArt | undefined,
    seed: number,
    regionMask?: THREE.Texture,
  ) {
    const kind = KINDS[settings.kind];
    const rects = settings.kind === 'leaves' ? art?.leaves : art?.petals;
    this.geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3),
    );
    this.geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const random = rng(seed);
    const seeds = new Float32Array(settings.count * MAX_SCALE * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = random();
    this.geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
    this.geometry.instanceCount = settings.count;
    const pictured = settings.kind === 'leaves' || settings.kind === 'petals';
    const uvRects = Array.from({ length: MAX_RECTS }, (_, i) => {
      const r = rects?.[i % Math.max(1, rects.length)];
      return r ? new THREE.Vector4(r.u0, r.v0, r.u1, r.v1) : new THREE.Vector4();
    });
    const [cr, cg, cb] = parseColour(settings.color || kind.colour, kind.colour);
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        ...shared,
        boxMin: { value: new THREE.Vector3() },
        // A wide screen's box until the first follow: `count` particles.
        boxSize: { value: new THREE.Vector3(1280, 768, kind.height) },
        speed: { value: settings.speed },
        size: { value: kind.size * settings.size },
        billboardUp: { value: new THREE.Vector3(0, 0, 1) },
        rects: { value: uvRects },
        rectAspect: {
          value: Array.from(
            { length: MAX_RECTS },
            (_, i) => rects?.[i % Math.max(1, rects.length)]?.aspect ?? 1,
          ),
        },
        rectCount: { value: Math.min(MAX_RECTS, Math.max(1, rects?.length ?? 1)) },
        regionMask: { value: regionMask ?? null },
        colour: { value: new THREE.Color().setRGB(cr, cg, cb, THREE.SRGBColorSpace) },
        map: { value: pictured ? (art?.texture ?? null) : null },
      },
      vertexShader,
      fragmentShader,
      defines: {
        ATMOSPHERE: '',
        [settings.kind.toUpperCase()]: '',
        ...(regionMask ? { REGION: '' } : {}),
      },
      transparent: !pictured,
      depthWrite: pictured,
      blending: pictured ? THREE.NormalBlending : THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    // Leaves and petals need their LPC art; without it they are not drawn.
    this.mesh.visible = !pictured || (rects?.length ?? 0) > 0;
    this.mesh.name = `particles:${settings.kind}`;
  }

  /** How many it draws now. */
  get drawn(): number {
    return this.geometry.instanceCount;
  }

  /**
   * Fills the ground in view (world pixels, from `groundFootprint`) at height z and faces
   * the camera. The box changes size only in steps, and the count grows with it.
   */
  follow(ground: GroundBox, z: number, pitchDegrees: number): void {
    const u = this.material.uniforms;
    const size = u.boxSize!.value as THREE.Vector3;
    const w = Math.ceil((ground.maxX - ground.minX) / BOX_STEP) * BOX_STEP;
    const d = Math.ceil((ground.maxY - ground.minY) / BOX_STEP) * BOX_STEP;
    if (w !== size.x || d !== size.y) {
      size.x = w;
      size.y = d;
      const n = Math.round((this.settings.count * w * d) / PARTICLE_AREA);
      this.geometry.instanceCount = Math.max(1, Math.min(n, this.settings.count * MAX_SCALE));
    }
    (u.boxMin!.value as THREE.Vector3).set(
      (ground.minX + ground.maxX - w) / 2,
      (ground.minY + ground.maxY - d) / 2,
      z,
    );
    const p = THREE.MathUtils.degToRad(pitchDegrees);
    (u.billboardUp!.value as THREE.Vector3).set(0, Math.sin(p), Math.cos(p));
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
