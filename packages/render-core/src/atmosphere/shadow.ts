import * as THREE from 'three';
import { groundFootprint, type GroundBox } from './footprint.js';
import { SHADOW_LAYER } from './tags.js';

/** How far the shadow camera stands back from the ground along the light, in pixels. */
const STANDOFF = 3000;
/** Room around the visible ground, for shadows cast from just outside the view. */
const MARGIN = 96;

/**
 * The sun's shadow map (B2.17): one modest depth map, fitted every frame to the ground the
 * view sees and snapped to whole texels so shadows do not shimmer as the camera moves.
 * Casters are the meshes on SHADOW_LAYER (ground, walls, roofs, standing sprites);
 * receivers sample it with a small soft filter.
 */
export class SunShadow {
  readonly target: THREE.WebGLRenderTarget;
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, STANDOFF * 2);
  /** World to shadow-map coordinates (0..1 and depth), for the receivers' uniform. */
  readonly matrix = new THREE.Matrix4();
  /** From clip space (-1..1) to texture space (0..1). */
  private readonly bias = new THREE.Matrix4().makeScale(0.5, 0.5, 0.5).setPosition(0.5, 0.5, 0.5);
  private readonly ground: GroundBox = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
  private readonly centre = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly local = new THREE.Vector3();

  constructor(readonly size = 1024) {
    const depth = new THREE.DepthTexture(size, size);
    depth.compareFunction = THREE.LessEqualCompare;
    depth.minFilter = THREE.LinearFilter;
    depth.magFilter = THREE.LinearFilter;
    this.target = new THREE.WebGLRenderTarget(size, size, {
      depthTexture: depth,
      depthBuffer: true,
      generateMipmaps: false,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
    });
    this.camera.layers.set(SHADOW_LAYER);
  }

  get depthTexture(): THREE.DepthTexture {
    return this.target.depthTexture!;
  }

  /** World pixels one texel covers, after the last fit. */
  texel = 1;

  /**
   * Fits the shadow camera to all the ground `view` sees at height `groundZ` (a portrait
   * phone sees much more than a wide screen), lit from `sun` (a unit vector toward the
   * sun). Allocates nothing.
   */
  fit(view: THREE.PerspectiveCamera, sun: THREE.Vector3, groundZ: number): void {
    const { minX, maxX, minY, maxY } = groundFootprint(view, groundZ, this.ground);
    this.centre.set((minX + maxX) / 2, (minY + maxY) / 2, groundZ);
    // Light-space axes: any up that is not along the light.
    const cameraUp = Math.abs(sun.z) > 0.95 ? this.up.set(0, 1, 0) : this.up.set(0, 0, 1);
    this.camera.up.copy(cameraUp);
    this.camera.position.copy(this.centre).addScaledVector(sun, STANDOFF);
    this.camera.lookAt(this.centre);
    this.camera.updateMatrixWorld(true);
    this.right.setFromMatrixColumn(this.camera.matrixWorld, 0);
    this.up.setFromMatrixColumn(this.camera.matrixWorld, 1);
    // A square covering the ground box in light space, rounded so it changes rarely.
    let half = 0;
    for (let i = 0; i < 4; i++) {
      this.local.set(i & 1 ? maxX : minX, i & 2 ? maxY : minY, groundZ).sub(this.centre);
      half = Math.max(
        half,
        Math.abs(this.local.dot(this.right)),
        Math.abs(this.local.dot(this.up)),
      );
    }
    half = Math.ceil((half + MARGIN) / 64) * 64;
    this.texel = (half * 2) / this.size;
    // Snap the centre to whole texels across the light.
    const r = this.centre.dot(this.right);
    const u = this.centre.dot(this.up);
    this.centre
      .addScaledVector(this.right, Math.round(r / this.texel) * this.texel - r)
      .addScaledVector(this.up, Math.round(u / this.texel) * this.texel - u);
    this.camera.position.copy(this.centre).addScaledVector(sun, STANDOFF);
    this.camera.lookAt(this.centre);
    this.camera.left = -half;
    this.camera.right = half;
    this.camera.top = half;
    this.camera.bottom = -half;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld(true);
    this.matrix
      .copy(this.bias)
      .multiply(this.camera.projectionMatrix)
      .multiply(this.camera.matrixWorldInverse);
  }

  /** Draws the casters into the shadow map. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
    const target = renderer.getRenderTarget();
    const background = scene.background;
    scene.background = null;
    renderer.setRenderTarget(this.target);
    renderer.clear(false, true, false);
    renderer.render(scene, this.camera);
    renderer.setRenderTarget(target);
    scene.background = background;
  }

  dispose(): void {
    this.target.depthTexture?.dispose();
    this.target.dispose();
  }
}
