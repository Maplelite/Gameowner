import * as THREE from 'three';
import { ATMOSPHERE_PARS } from './shaders.js';
import { parseColour } from './settings.js';
import { tagMaterial } from './tags.js';

/** A pool of light on the ground (world pixels) in a colour (#rrggbb). */
export interface LightPool {
  x: number;
  y: number;
  z: number;
  radius: number;
  color: string;
  intensity: number;
}

/** A beam from a glowing point (world pixels) along the sun's light. */
export interface LightBeam {
  x: number;
  y: number;
  z: number;
  /** The ground under it (world pixels): the beam fades out before it reaches it. */
  ground: number;
  /** Pixels. */
  length: number;
  width: number;
  intensity: number;
}

const poolVertex = /* glsl */ `
  attribute vec4 iPool;   // world x, y, z, radius
  attribute vec4 iColour; // linear colour, intensity
  varying vec2 vLocal;
  varying vec4 vColour;
  varying float vFog;
  ${ATMOSPHERE_PARS}
  void main() {
    vec3 world = iPool.xyz + vec3(position.xy * iPool.w * 2.0, 1.5);
    vLocal = position.xy * 2.0;
    vColour = iColour;
    vec4 view = viewMatrix * vec4(world, 1.0);
    #ifdef ATMOSPHERE
    vFog = atmoFogAt(world, -view.z);
    #else
    vFog = 0.0;
    #endif
    gl_Position = projectionMatrix * view;
  }
`;

/**
 * A pool lights the ground it falls on: the output is a gain (the blending multiplies the
 * ground by 1 + gain), so the paving keeps its texture and colour and is never washed out
 * to a flat disc. No colour-space step: a gain is not a colour.
 */
const poolFragment = /* glsl */ `
  varying vec2 vLocal;
  varying vec4 vColour;
  varying float vFog;
  ${ATMOSPHERE_PARS}
  void main() {
    float r2 = dot(vLocal, vLocal);
    // Bright near the lamp, fading softly to nothing at the radius.
    float a = max(0.0, 1.0 - r2);
    a = a * a * vColour.a * (1.0 - vFog);
    #ifdef ATMOSPHERE
    a *= atmoSunParams.w;
    #endif
    gl_FragColor = vec4(vColour.rgb * a, 1.0);
  }
`;

const beamVertex = /* glsl */ `
  attribute vec4 iBeam;  // world x, y, z, length
  attribute vec3 iShape; // width, intensity, ground height
  varying vec2 vLocal;
  varying float vIntensity;
  varying float vPhase;
  ${ATMOSPHERE_PARS}
  void main() {
    #ifdef ATMOSPHERE
    vec3 dir = -atmoSun;
    #else
    vec3 dir = vec3(0.0, 0.0, -1.0);
    #endif
    vec3 start = iBeam.xyz;
    // A sunbeam heads down: it ends (faded to nothing) where it meets the ground, so the
    // ground never cuts it off with a hard edge.
    float len = iBeam.w;
    if (dir.z < -0.01) len = min(len, max(start.z - iShape.z, 0.0) / -dir.z);
    vec3 p = start + dir * len * position.y;
    // A ribbon along the beam, turned to face the camera.
    vec3 side = normalize(cross(dir, normalize(cameraPosition - p)));
    // It widens a little as it travels.
    vec3 world = p + side * position.x * iShape.x * (0.7 + 0.6 * position.y);
    vLocal = position.xy;
    vIntensity = iShape.y;
    vPhase = dot(start.xy, vec2(0.013, 0.007));
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`;

const beamFragment = /* glsl */ `
  varying vec2 vLocal;
  varying float vIntensity;
  varying float vPhase;
  ${ATMOSPHERE_PARS}
  void main() {
    float across = exp(-vLocal.x * vLocal.x * 10.0);
    float along = pow(1.0 - vLocal.y, 1.5) * smoothstep(0.0, 0.08, vLocal.y);
    float a = across * along * vIntensity;
    vec3 colour = vec3(1.0);
    #ifdef ATMOSPHERE
    a *= atmoSunParams.w * (1.0 + 0.15 * sin(atmoTime * 0.8 + vPhase * 6.28));
    colour = atmoShaftColor;
    #endif
    gl_FragColor = vec4(colour * a, 1.0);
    #include <colorspace_fragment>
  }
`;

function instanced(
  positions: number[],
  attrs: Record<string, THREE.InstancedBufferAttribute>,
): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  for (const [name, a] of Object.entries(attrs)) g.setAttribute(name, a);
  return g;
}

function additive(vertexShader: string, fragmentShader: string): THREE.ShaderMaterial {
  return tagMaterial(
    new THREE.ShaderMaterial({
      uniforms: {},
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }),
    'light',
  );
}

/** Light on a surface: the ground times (1 + the shader's gain). */
function brightening(vertexShader: string, fragmentShader: string): THREE.ShaderMaterial {
  const m = additive(vertexShader, fragmentShader);
  m.blending = THREE.CustomBlending;
  m.blendEquation = THREE.AddEquation;
  m.blendSrc = THREE.DstColorFactor;
  m.blendDst = THREE.OneFactor;
  m.blendSrcAlpha = THREE.ZeroFactor;
  m.blendDstAlpha = THREE.OneFactor;
  return m;
}

/**
 * The lights objects carry (B2.17): soft pools of light on the ground at lamps, which
 * brighten the ground they fall on, and beams slanting from windows and lamp heads along
 * the sun down to the ground. One draw call each for any number; they show while the map's
 * object lights are on (glow.lights), scaled by it.
 */
export class ObjectLights {
  readonly group = new THREE.Group();
  readonly pools: THREE.Mesh;
  readonly beams: THREE.Mesh;
  private readonly poolData: { pool: number[]; colour: number[] } = { pool: [], colour: [] };
  private readonly beamData: { beam: number[]; shape: number[] } = { beam: [], shape: [] };

  constructor() {
    this.pools = new THREE.Mesh(
      instanced([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], {}),
      brightening(poolVertex, poolFragment),
    );
    this.beams = new THREE.Mesh(
      instanced([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], {}),
      additive(beamVertex, beamFragment),
    );
    for (const m of [this.pools, this.beams]) {
      m.frustumCulled = false;
      // Off until an atmosphere turns the map's lights on.
      m.visible = false;
      this.group.add(m);
    }
    this.pools.name = 'light-pools';
    this.beams.name = 'light-beams';
  }

  get size(): { pools: number; beams: number } {
    return { pools: this.poolData.pool.length / 4, beams: this.beamData.beam.length / 4 };
  }

  addPool(p: LightPool): void {
    const [r, g, b] = parseColour(p.color, '#ffd8b0');
    const c = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
    this.poolData.pool.push(p.x, p.y, p.z, p.radius);
    this.poolData.colour.push(c.r, c.g, c.b, p.intensity);
    this.upload(this.pools, { iPool: this.poolData.pool, iColour: this.poolData.colour });
  }

  addBeam(b: LightBeam): void {
    this.beamData.beam.push(b.x, b.y, b.z, b.length);
    this.beamData.shape.push(b.width, b.intensity, b.ground);
    this.upload(this.beams, { iBeam: this.beamData.beam, iShape: this.beamData.shape });
  }

  private upload(mesh: THREE.Mesh, data: Record<string, number[]>): void {
    const g = mesh.geometry as THREE.InstancedBufferGeometry;
    let count = 0;
    for (const [name, values] of Object.entries(data)) {
      const size = name === 'iShape' ? 3 : 4;
      g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(values), size));
      count = values.length / size;
    }
    g.instanceCount = count;
  }

  dispose(): void {
    for (const m of [this.pools, this.beams]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
}
