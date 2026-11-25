import * as THREE from 'three';
import { ABOVE_GROUND } from './map-view.js';
import { toWorld } from './space.js';

/** A portal on the ground: where it is and how near a player must stand to use it. */
export interface PortalMark {
  x: number;
  y: number;
  /** Ground height under it, in pixel units. */
  z: number;
  radius: number;
}

/** Motes rising off each portal's ring. */
export const PORTAL_MOTES = 22;
/** How long one mote lives, rising and fading (ms). */
const MOTE_MS = 1800;
/** How high a mote rises over its life, in pixels. */
const MOTE_RISE = 34;
/** The two glows (owner, 16 November: "a green and blue glow"). */
const GREEN = new THREE.Color(0x5dffb0);
const BLUE = new THREE.Color(0x5cc8ff);

/**
 * Portals as glowing rings on the ground (design 6: players see what they can use; owner,
 * 16 November: "a glowing ring ... little particle come off of them in a green and blue
 * glow"). Each ring is a soft band whose light runs around it between green and blue, with a
 * faint glow inside; motes rise off its edge and fade. Plain shapes drawn by the shaders, as
 * the sparks and the atmosphere's motes are, never pictures. Two draw calls per portal at most:
 * maps have a handful.
 */
export class PortalLayer {
  readonly group = new THREE.Group();
  private readonly ringMaterial = new THREE.ShaderMaterial({
    uniforms: {
      time: { value: 0 },
      green: { value: GREEN },
      blue: { value: BLUE },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float time;
      uniform vec3 green;
      uniform vec3 blue;
      varying vec2 vUv;
      void main() {
        float r = length(vUv);
        float a = atan(vUv.y, vUv.x);
        // The ring: a bright band at 0.78 of the radius with a soft glow either side.
        float band = exp(-pow((r - 0.78) / 0.07, 2.0));
        float halo = exp(-pow((r - 0.78) / 0.22, 2.0)) * 0.45;
        // A faint pool of light inside, and nothing past the edge.
        float pool = smoothstep(0.8, 0.0, r) * 0.18;
        float edge = 1.0 - smoothstep(0.92, 1.0, r);
        // The light runs around the ring between the two colours, and breathes.
        float mixer = 0.5 + 0.5 * sin(a * 2.0 + time * 0.0016);
        vec3 colour = mix(green, blue, mixer);
        float pulse = 0.8 + 0.2 * sin(time * 0.0033);
        float light = (band + halo + pool) * edge * pulse;
        gl_FragColor = vec4(colour * light, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  private readonly moteMaterial = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, scale: { value: 600 } },
    vertexShader: /* glsl */ `
      attribute vec3 colour;
      attribute float phase;
      uniform float time;
      uniform float scale;
      varying vec3 vColour;
      varying float vFade;
      void main() {
        // Each mote loops on its own phase: it rises from the ring and fades out at the top.
        float t = fract(time / ${MOTE_MS.toFixed(1)} + phase);
        vColour = colour;
        vFade = sin(t * 3.14159);
        vec3 p = position + vec3(0.0, 0.0, t * ${MOTE_RISE.toFixed(1)});
        vec4 view = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * view;
        gl_PointSize = 5.0 * scale / -view.z;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColour;
      varying float vFade;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = clamp(1.0 - d, 0.0, 1.0);
        gl_FragColor = vec4(vColour * vFade * a * a, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly v = new THREE.Vector3();
  private time = 0;

  constructor(marks: readonly PortalMark[]) {
    this.group.name = 'portals';
    marks.forEach((m, n) => {
      const ring = new THREE.Mesh(this.track(new THREE.PlaneGeometry(2, 2)), this.ringMaterial);
      ring.scale.setScalar(m.radius);
      // Flat on the ground (the plane is the map's x and y), just above it so it never fights
      // the tiles for depth.
      toWorld(m.x, m.y, m.z + ABOVE_GROUND + 0.1, ring.position);
      ring.renderOrder = 1;
      ring.name = 'portal-ring';
      this.group.add(ring);
      this.group.add(this.motes(m, n));
    });
  }

  private track<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  /** The motes of one portal: spread around its ring, each on its own phase and colour. */
  private motes(m: PortalMark, seed: number): THREE.Points {
    const position = new Float32Array(PORTAL_MOTES * 3);
    const colour = new Float32Array(PORTAL_MOTES * 3);
    const phase = new Float32Array(PORTAL_MOTES);
    // A fixed spread for each portal (no Math.random: the same map looks the same each time).
    let s = (seed + 1) * 9301;
    const rand = () => (s = (s * 9301 + 49297) % 233280) / 233280;
    for (let i = 0; i < PORTAL_MOTES; i++) {
      const angle = (i / PORTAL_MOTES) * Math.PI * 2 + rand() * 0.4;
      const along = m.radius * (0.7 + rand() * 0.2);
      toWorld(
        m.x + Math.cos(angle) * along,
        m.y + Math.sin(angle) * along,
        m.z + ABOVE_GROUND + 0.5,
        this.v,
      );
      position.set([this.v.x, this.v.y, this.v.z], i * 3);
      const c = i % 2 === 0 ? GREEN : BLUE;
      colour.set([c.r, c.g, c.b], i * 3);
      phase[i] = rand();
    }
    const geometry = this.track(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('colour', new THREE.BufferAttribute(colour, 3));
    geometry.setAttribute('phase', new THREE.BufferAttribute(phase, 1));
    const points = new THREE.Points(geometry, this.moteMaterial);
    points.frustumCulled = false;
    points.renderOrder = 5;
    points.name = 'portal-motes';
    return points;
  }

  get size(): number {
    return this.group.children.filter((c) => c.name === 'portal-ring').length;
  }

  /**
   * How big a pixel-sized mote looks: the drawing buffer's height over twice the tangent of
   * half the field of view (as the sparks). Call when the view's size changes.
   */
  setScale(heightPx: number, fovDegrees: number): void {
    const t = Math.tan(THREE.MathUtils.degToRad(fovDegrees) / 2);
    this.moteMaterial.uniforms.scale!.value = heightPx / (2 * t);
  }

  update(dtMs: number): void {
    this.time += dtMs;
    this.ringMaterial.uniforms.time!.value = this.time;
    this.moteMaterial.uniforms.time!.value = this.time;
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    this.ringMaterial.dispose();
    this.moteMaterial.dispose();
  }
}
