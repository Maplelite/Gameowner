import * as THREE from 'three';
import { ATMOSPHERE_PARS } from '../atmosphere/shaders.js';
import { SHADOW_LAYER, tagMaterial } from '../atmosphere/tags.js';
import type { UvRect } from '../tileset.js';

/**
 * How a sprite stands (design 3.2):
 * - billboard: faces the camera (tilted back by the camera pitch), so characters and
 *   trees keep their proportions;
 * - upright: vertical, like a signpost seen at an angle;
 * - flat: lies on the ground, centred on its position (bridges, rugs, shadows).
 */
export type SpriteMode = 'billboard' | 'upright' | 'flat';
const MODE_INDEX: Record<SpriteMode, number> = { billboard: 0, upright: 1, flat: 2 };

export interface SpriteProps {
  /** Map pixels; z is the height of the ground under the sprite's feet. */
  x: number;
  y: number;
  z: number;
  /** World size in pixels. */
  width: number;
  height: number;
  uv: UvRect;
  mode?: SpriteMode;
  /**
   * Moves the sprite toward the camera (positive) or away, in pixels, to settle draw
   * order where depth alone is ambiguous: the editor's depth-sort override (design 3.2).
   */
  depthBias?: number;
  opacity?: number;
  /** Raises the sprite along its own up axis, in pixels (oversize weapons at the hand). */
  lift?: number;
  /**
   * The part that glows (a lamp head), as fractions of the sprite from its bottom-left,
   * and how strongly its bright pixels glow (B2.17).
   */
  glow?: SpriteGlow;
  /**
   * A colour laid over the sprite (B5.9b): `amount` 0 is the art as it is, 1 the colour
   * alone, keeping the art's outline. A hit's white flash, a status's colour.
   */
  tint?: SpriteTint;
}

/** A colour (0 to 1 each) and how much of it covers the sprite. */
export interface SpriteTint {
  r: number;
  g: number;
  b: number;
  amount: number;
}

export interface SpriteGlow {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  strength: number;
}

const NO_GLOW: SpriteGlow = { x0: 0, y0: 0, x1: 0, y1: 0, strength: 0 };
const NO_TINT: SpriteTint = { r: 1, g: 1, b: 1, amount: 0 };

const vertexShader = /* glsl */ `
  attribute vec3 iPos;
  attribute vec2 iSize;
  attribute vec4 iUv;
  attribute vec4 iMisc; // mode, depth bias, opacity, lift
  attribute vec4 iTint;
  uniform vec3 billboardUp;
  uniform vec3 viewDir;
  varying vec2 vUv;
  varying float vOpacity;
  varying vec4 vTint;
  ${ATMOSPHERE_PARS}
  #ifdef ATMOSPHERE
  attribute vec4 iGlow;
  attribute float iGlowStrength;
  varying vec2 vLocal;
  varying vec4 vGlowRect;
  varying float vGlowStrength;
  varying float vFog;
  varying float vShadow;
  #endif
  void main() {
    vec3 world = vec3(iPos.x, -iPos.y, iPos.z);
    float mode = iMisc.x;
    vec3 offset;
    if (mode < 0.5) {
      offset = vec3(position.x * iSize.x, 0.0, 0.0) + billboardUp * (position.y * iSize.y + iMisc.w);
    } else if (mode < 1.5) {
      offset = vec3(position.x * iSize.x, 0.0, position.y * iSize.y + iMisc.w);
    } else {
      // Flat sprites sit just above the stacked ground layers (3 x GROUND_LAYER_STEP).
      offset = vec3(position.x * iSize.x, (position.y - 0.5) * iSize.y, 2.0);
    }
    vec3 foot = world;
    world += offset - viewDir * iMisc.y;
    vUv = vec2(mix(iUv.x, iUv.z, uv.x), mix(iUv.y, iUv.w, uv.y));
    vOpacity = iMisc.z;
    vTint = iTint;
    #ifndef ATMOSPHERE
    // Without an atmosphere, exactly the math (and so the pixels) of before it.
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
    #else
    vec4 view = viewMatrix * vec4(world, 1.0);
    gl_Position = projectionMatrix * view;
    #endif
    if (mode < 0.5) {
      // A billboard leans back by the camera pitch, so by a wall behind it (a player at a
      // door, a bookcase in a room) its top would sink into the wall and be cut off. It takes
      // the depth it would have stood upright at its foot (B2.18): the point on the same line
      // of sight, straight above the foot, so walls behind it never hide it and anything in
      // front of its foot still does.
      float up = position.y * iSize.y + iMisc.w;
      vec3 stood = foot + vec3(position.x * iSize.x, 0.0, up / max(billboardUp.z, 0.2))
        - viewDir * iMisc.y;
      vec4 clip = projectionMatrix * viewMatrix * vec4(stood, 1.0);
      gl_Position.z = clip.z / clip.w * gl_Position.w;
    }
    #ifdef ATMOSPHERE
    vLocal = uv;
    vGlowRect = iGlow;
    vGlowStrength = iGlowStrength;
    vFog = atmoFogAt(world, -view.z);
    vShadow = 0.0;
    #ifdef SUN_SHADOWS
    // A standing sprite is lit or shaded as a whole, by the point just sunward of its foot;
    // a flat one by each corner.
    vec2 h = atmoSun.xy;
    float hl = length(h);
    vec3 probe = mode < 1.5
      ? foot + vec3(hl > 0.001 ? h / hl * 10.0 : vec2(0.0), 6.0)
      : world + vec3(0.0, 0.0, 1.0);
    vShadow = atmoShadowAt(probe, 4);
    #endif
    #endif
  }
`;

/**
 * Standing sprites as the sun sees them, for the shadow map: stood upright and turned to
 * face the sun, so the shadow on the ground is the sprite's own outline, stretched along
 * the light. Flat sprites cast nothing.
 */
/**
 * Where, across the light, a caster card's foot point `s` pixels from its middle lies
 * relative to the sprite's foot, in world x (east) and y (north). The card faces the sun, so
 * it runs along `side`; the part that would lie south of the foot line is laid on that line.
 * The vertex shader below does the same maths.
 */
export function casterFootOffset(
  sun: { x: number; y: number },
  s: number,
): { x: number; y: number } {
  const hl = Math.hypot(sun.x, sun.y);
  const side = hl > 0.001 ? { x: -sun.y / hl, y: sun.x / hl } : { x: 1, y: 0 };
  return { x: side.x * s, y: Math.max(side.y * s, 0) };
}

const casterVertexShader = /* glsl */ `
  attribute vec3 iPos;
  attribute vec2 iSize;
  attribute vec4 iUv;
  attribute vec4 iMisc;
  uniform vec3 atmoSun;
  varying vec2 vUv;
  void main() {
    if (iMisc.x > 1.5) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vec2 h = atmoSun.xy;
    float hl = length(h);
    vec2 side = hl > 0.001 ? vec2(-h.y, h.x) / hl : vec2(1.0, 0.0);
    // Nothing of the card's foot may reach south of the sprite's foot line (in front of it
    // on screen): the half that would is laid along the line instead. casterFootOffset mirrors this.
    vec2 across = side * position.x * iSize.x;
    across.y = max(across.y, 0.0);
    vec3 world = vec3(iPos.x, -iPos.y, iPos.z)
      + vec3(across, position.y * iSize.y + iMisc.w);
    vUv = vec2(mix(iUv.x, iUv.z, uv.x), mix(iUv.y, iUv.w, uv.y));
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`;

const casterFragmentShader = /* glsl */ `
  uniform sampler2D map;
  varying vec2 vUv;
  void main() {
    if (texture2D(map, vUv).a < 0.5) discard;
    gl_FragColor = vec4(1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D map;
  varying vec2 vUv;
  varying float vOpacity;
  varying vec4 vTint;
  ${ATMOSPHERE_PARS}
  #ifdef ATMOSPHERE
  varying vec2 vLocal;
  varying vec4 vGlowRect;
  varying float vGlowStrength;
  varying float vFog;
  varying float vShadow;
  #endif
  void main() {
    vec4 c = texture2D(map, vUv);
    #ifdef ALPHA_TEST
    if (c.a < 0.5) discard;
    #endif
    vec3 rgb = mix(c.rgb, vTint.rgb, vTint.a);
    #ifdef ATMOSPHERE
    vec3 lit = mix(rgb, atmoShadowColor, vShadow * atmoSunParams.y);
    float inGlow = step(vGlowRect.x, vLocal.x) * step(vLocal.x, vGlowRect.z)
      * step(vGlowRect.y, vLocal.y) * step(vLocal.y, vGlowRect.w);
    rgb = atmoFinish(lit, rgb, vFog, atmoEmission(rgb, vGlowStrength * inGlow));
    #endif
    gl_FragColor = vec4(rgb, c.a * vOpacity);
    #include <colorspace_fragment>
  }
`;

/**
 * Any number of sprites from one texture in one draw call. Depth testing with alpha
 * test sorts them against each other and the terrain (design 3.2), so no CPU sorting.
 */
export class SpriteBatch {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  /** The batch stood up toward the sun; only the shadow pass draws it. Soft batches have none. */
  readonly caster: THREE.Mesh | undefined;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private capacity: number;
  private count = 0;
  /** Sprite id to slot, and slot to id, so removal can swap the last slot in. */
  private readonly slotOf = new Map<number, number>();
  private idAt: number[] = [];
  private nextId = 1;
  private attrs!: {
    pos: THREE.InstancedBufferAttribute;
    size: THREE.InstancedBufferAttribute;
    uv: THREE.InstancedBufferAttribute;
    misc: THREE.InstancedBufferAttribute;
    glow: THREE.InstancedBufferAttribute;
    glowStrength: THREE.InstancedBufferAttribute;
    tint: THREE.InstancedBufferAttribute;
  };

  /**
   * `soft` batches (blob shadows) blend their edges and never write depth; normal
   * batches alpha-test, so depth sorts them.
   */
  constructor(texture: THREE.Texture, capacity = 256, options: { soft?: boolean } = {}) {
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    this.capacity = capacity;
    this.geometry = new THREE.InstancedBufferGeometry();
    // A unit quad: x from -0.5 to 0.5, y from 0 (feet) to 1 (top).
    this.geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3),
    );
    this.geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.allocate(capacity);
    // An empty batch draws nothing (three.js would draw its whole capacity otherwise).
    this.geometry.instanceCount = 0;
    const map = { value: texture };
    this.material = tagMaterial(
      new THREE.ShaderMaterial({
        uniforms: {
          map,
          billboardUp: { value: new THREE.Vector3(0, 0, 1) },
          viewDir: { value: new THREE.Vector3(0, 1, 0) },
        },
        vertexShader,
        fragmentShader,
        transparent: true,
        depthWrite: !options.soft,
        defines: options.soft ? {} : { ALPHA_TEST: 1 },
      }),
      // Blob and baked shadows give way to cast shadows when the map has a sun.
      options.soft ? 'baked-shadow' : 'surface',
    );
    if (options.soft) this.material.uniforms.map!.value.magFilter = THREE.LinearFilter;
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    // Instances are spread over the whole map; per-instance culling is the GPU's job.
    this.mesh.frustumCulled = false;
    if (!options.soft) {
      const caster = new THREE.Mesh(
        this.geometry,
        tagMaterial(
          new THREE.ShaderMaterial({
            uniforms: { map, atmoSun: { value: new THREE.Vector3(0, 0, 1) } },
            vertexShader: casterVertexShader,
            fragmentShader: casterFragmentShader,
            side: THREE.DoubleSide,
          }),
          'caster',
        ),
      );
      caster.frustumCulled = false;
      caster.layers.set(SHADOW_LAYER);
      this.mesh.add(caster);
      this.caster = caster;
    }
  }

  private allocate(capacity: number): void {
    const old = this.attrs;
    const make = (size: number, prev?: THREE.InstancedBufferAttribute) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      if (prev) (a.array as Float32Array).set(prev.array as Float32Array);
      return a;
    };
    this.attrs = {
      pos: make(3, old?.pos),
      size: make(2, old?.size),
      uv: make(4, old?.uv),
      misc: make(4, old?.misc),
      glow: make(4, old?.glow),
      glowStrength: make(1, old?.glowStrength),
      tint: make(4, old?.tint),
    };
    this.geometry.setAttribute('iPos', this.attrs.pos);
    this.geometry.setAttribute('iSize', this.attrs.size);
    this.geometry.setAttribute('iUv', this.attrs.uv);
    this.geometry.setAttribute('iMisc', this.attrs.misc);
    this.geometry.setAttribute('iGlow', this.attrs.glow);
    this.geometry.setAttribute('iGlowStrength', this.attrs.glowStrength);
    this.geometry.setAttribute('iTint', this.attrs.tint);
    this.capacity = capacity;
  }

  get size(): number {
    return this.count;
  }

  /** Points billboards at the camera; call when the pitch changes. */
  setCamera(pitchDegrees: number): void {
    const p = THREE.MathUtils.degToRad(pitchDegrees);
    (this.material.uniforms.billboardUp!.value as THREE.Vector3).set(0, Math.sin(p), Math.cos(p));
    (this.material.uniforms.viewDir!.value as THREE.Vector3).set(0, Math.cos(p), -Math.sin(p));
  }

  add(props: SpriteProps): number {
    if (this.count === this.capacity) this.allocate(this.capacity * 2);
    const id = this.nextId++;
    const slot = this.count++;
    this.slotOf.set(id, slot);
    this.idAt[slot] = id;
    this.write(slot, props);
    this.geometry.instanceCount = this.count;
    return id;
  }

  /**
   * Changes some of a sprite's properties. Called for every character every frame, so it
   * writes the given fields straight into the instance arrays and allocates nothing.
   */
  update(id: number, props: Partial<SpriteProps>): void {
    const slot = this.slotOf.get(id);
    if (slot === undefined) throw new Error(`sprite ${id} does not exist`);
    const { pos, size, uv, misc } = this.attrs;
    if (props.x !== undefined || props.y !== undefined || props.z !== undefined) {
      const p = pos.array as Float32Array;
      const i = slot * 3;
      if (props.x !== undefined) p[i] = props.x;
      if (props.y !== undefined) p[i + 1] = props.y;
      if (props.z !== undefined) p[i + 2] = props.z;
      pos.needsUpdate = true;
    }
    if (props.width !== undefined || props.height !== undefined) {
      const a = size.array as Float32Array;
      if (props.width !== undefined) a[slot * 2] = props.width;
      if (props.height !== undefined) a[slot * 2 + 1] = props.height;
      size.needsUpdate = true;
    }
    if (props.uv) {
      const a = uv.array as Float32Array;
      const i = slot * 4;
      a[i] = props.uv.u0;
      a[i + 1] = props.uv.v0;
      a[i + 2] = props.uv.u1;
      a[i + 3] = props.uv.v1;
      uv.needsUpdate = true;
    }
    if (
      props.mode !== undefined ||
      props.depthBias !== undefined ||
      props.opacity !== undefined ||
      props.lift !== undefined
    ) {
      const m = misc.array as Float32Array;
      const i = slot * 4;
      if (props.mode !== undefined) m[i] = MODE_INDEX[props.mode];
      if (props.depthBias !== undefined) m[i + 1] = props.depthBias;
      if (props.opacity !== undefined) m[i + 2] = props.opacity;
      if (props.lift !== undefined) m[i + 3] = props.lift;
      misc.needsUpdate = true;
    }
    if (props.glow) this.writeGlow(slot, props.glow);
    if (props.tint) this.writeTint(slot, props.tint);
  }

  remove(id: number): void {
    const slot = this.slotOf.get(id);
    if (slot === undefined) return;
    const last = this.count - 1;
    if (slot !== last) {
      this.write(slot, this.read(last));
      const movedId = this.idAt[last]!;
      this.slotOf.set(movedId, slot);
      this.idAt[slot] = movedId;
    }
    this.slotOf.delete(id);
    this.idAt.length = last;
    this.count = last;
    this.geometry.instanceCount = this.count;
  }

  get(id: number): SpriteProps | undefined {
    const slot = this.slotOf.get(id);
    return slot === undefined ? undefined : this.read(slot);
  }

  private read(slot: number): Required<SpriteProps> {
    const p = this.attrs.pos.array as Float32Array;
    const s = this.attrs.size.array as Float32Array;
    const u = this.attrs.uv.array as Float32Array;
    const m = this.attrs.misc.array as Float32Array;
    const mode = (Object.keys(MODE_INDEX) as SpriteMode[]).find(
      (k) => MODE_INDEX[k] === m[slot * 4],
    )!;
    const g = this.attrs.glow.array as Float32Array;
    const t = this.attrs.tint.array as Float32Array;
    return {
      x: p[slot * 3]!,
      y: p[slot * 3 + 1]!,
      z: p[slot * 3 + 2]!,
      width: s[slot * 2]!,
      height: s[slot * 2 + 1]!,
      uv: { u0: u[slot * 4]!, v0: u[slot * 4 + 1]!, u1: u[slot * 4 + 2]!, v1: u[slot * 4 + 3]! },
      mode,
      depthBias: m[slot * 4 + 1]!,
      opacity: m[slot * 4 + 2]!,
      lift: m[slot * 4 + 3]!,
      glow: {
        x0: g[slot * 4]!,
        y0: g[slot * 4 + 1]!,
        x1: g[slot * 4 + 2]!,
        y1: g[slot * 4 + 3]!,
        strength: (this.attrs.glowStrength.array as Float32Array)[slot]!,
      },
      tint: { r: t[slot * 4]!, g: t[slot * 4 + 1]!, b: t[slot * 4 + 2]!, amount: t[slot * 4 + 3]! },
    };
  }

  private writeGlow(slot: number, g: SpriteGlow): void {
    this.attrs.glow.setXYZW(slot, g.x0, g.y0, g.x1, g.y1);
    this.attrs.glowStrength.setX(slot, g.strength);
    this.attrs.glow.needsUpdate = true;
    this.attrs.glowStrength.needsUpdate = true;
  }

  private writeTint(slot: number, t: SpriteTint): void {
    this.attrs.tint.setXYZW(slot, t.r, t.g, t.b, t.amount);
    this.attrs.tint.needsUpdate = true;
  }

  private write(slot: number, s: SpriteProps): void {
    this.attrs.pos.setXYZ(slot, s.x, s.y, s.z);
    this.attrs.size.setXY(slot, s.width, s.height);
    this.attrs.uv.setXYZW(slot, s.uv.u0, s.uv.v0, s.uv.u1, s.uv.v1);
    this.attrs.misc.setXYZW(
      slot,
      MODE_INDEX[s.mode ?? 'billboard'],
      s.depthBias ?? 0,
      s.opacity ?? 1,
      s.lift ?? 0,
    );
    this.writeGlow(slot, s.glow ?? NO_GLOW);
    this.writeTint(slot, s.tint ?? NO_TINT);
    for (const a of Object.values(this.attrs)) a.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    (this.caster?.material as THREE.Material | undefined)?.dispose();
  }
}

/** A soft round shadow texture (design 3.2: soft blob shadows under entities). */
export function createBlobShadowTexture(size = 32): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot((x + 0.5) / size - 0.5, (y + 0.5) / size - 0.5) * 2;
      const a = Math.min(1, Math.max(0, 1 - d) * 1.6) * 0.6;
      data.set([0, 0, 0, Math.round(a * 255)], (y * size + x) * 4);
    }
  }
  const t = new THREE.DataTexture(data, size, size);
  t.needsUpdate = true;
  return t;
}
