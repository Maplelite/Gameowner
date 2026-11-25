import * as THREE from 'three';
import { toMap, toWorld, type MapPoint } from './space.js';

export interface CameraSettings {
  /** Vertical field of view in degrees (design 3.2: 30). */
  fov: number;
  /** Angle between the view direction and the ground, in degrees (3.2: 50, per map). */
  pitch: number;
  /** At default zoom the view shows at least this many tiles (3.2: about 28x16). */
  tilesWide: number;
  tilesHigh: number;
  tileSize: number;
  /** Mouse-wheel zoom range around the default (3.2: within 25 percent). */
  zoomRange: number;
  /** How fast the camera catches up with its target, per second. */
  followRate: number;
}

export const DEFAULT_CAMERA: CameraSettings = {
  fov: 30,
  pitch: 50,
  tilesWide: 28,
  tilesHigh: 16,
  tileSize: 32,
  zoomRange: 0.25,
  followRate: 10,
};

const deg = THREE.MathUtils.degToRad;

/**
 * The P2D camera (design 3.2): a perspective camera tilted toward the ground, looking
 * north, following a target with smoothing. All positions are map pixels.
 */
export class P2DCamera {
  readonly camera: THREE.PerspectiveCamera;
  readonly settings: CameraSettings;
  /** Where the camera looks now (smoothed). */
  readonly focus = { x: 0, y: 0, z: 0 };
  /** Where it is heading. */
  readonly goal = { x: 0, y: 0, z: 0 };
  /**
   * Screen shake (B5.9b): map pixels added to where it looks, set each frame before
   * `update`; zero when nothing shakes.
   */
  readonly shake = { x: 0, y: 0 };
  /**
   * The map's size in pixels, when one is on screen: the camera stops where the view would
   * show past its edge, and the followed point goes off centre instead (owner, 16 November:
   * "Camera to stop at edges ... I don't want the Grey to show"). Unset: no limit.
   */
  bounds: { width: number; height: number } | undefined;
  private zoomLevel = 1;
  private readonly ray = new THREE.Raycaster();
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  private readonly tmp = new THREE.Vector3();

  constructor(settings: Partial<CameraSettings> = {}) {
    this.settings = { ...DEFAULT_CAMERA, ...settings };
    // Near plane at 10: the camera is never closer than several hundred pixels, and depth
    // precision near the ground matters for layered tiles and shadows.
    this.camera = new THREE.PerspectiveCamera(this.settings.fov, 16 / 9, 10, 20_000);
    this.camera.up.set(0, 0, 1);
    this.apply();
  }

  get zoom(): number {
    return this.zoomLevel;
  }

  setAspect(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.apply();
  }

  setPitch(degrees: number): void {
    this.settings.pitch = THREE.MathUtils.clamp(degrees, 10, 90);
    this.apply();
  }

  /**
   * Distance at zoom 1: far enough that both tilesWide across and tilesHigh along the
   * ground fit at the focus. Ground depth is foreshortened by the pitch.
   */
  baseDistance(): number {
    const { fov, pitch, tilesWide, tilesHigh, tileSize } = this.settings;
    const t = Math.tan(deg(fov) / 2);
    const forWidth = (tilesWide * tileSize) / (2 * t * this.camera.aspect);
    const forDepth = (tilesHigh * tileSize * Math.sin(deg(pitch))) / (2 * t);
    return Math.max(forWidth, forDepth);
  }

  distance(): number {
    return this.baseDistance() * this.zoomLevel;
  }

  setZoom(zoom: number): void {
    const r = this.settings.zoomRange;
    this.zoomLevel = THREE.MathUtils.clamp(zoom, 1 - r, 1 + r);
    this.apply();
  }

  /** Mouse wheel: positive steps zoom out. */
  zoomBy(steps: number): void {
    this.setZoom(this.zoomLevel * Math.pow(1.05, steps));
  }

  follow(point: MapPoint, z = 0): void {
    this.goal.x = point.x;
    this.goal.y = point.y;
    this.goal.z = z;
  }

  /** Jumps straight to a point (map change, teleport). */
  snap(point: MapPoint, z = 0): void {
    this.follow(point, z);
    this.clamp(this.goal);
    Object.assign(this.focus, this.goal);
    this.apply();
  }

  /**
   * Keeps a point the camera looks at inside the map: the ground the view sees around it (its
   * four screen corners on the ground) stays within the bounds. A map narrower or shorter
   * than the view is centred on that axis.
   */
  private clamp(p: { x: number; y: number; z: number }): void {
    const b = this.bounds;
    if (!b) return;
    const reach = this.reach();
    if (!reach) return;
    const fit = (v: number, lo: number, hi: number, size: number) =>
      hi - lo >= size ? (size - (hi + lo)) / 2 : Math.min(Math.max(v, -lo), size - hi);
    p.x = fit(p.x, reach.minX, reach.maxX, b.width);
    p.y = fit(p.y, reach.minY, reach.maxY, b.height);
  }

  /** The reach worked out last, and what it was worked out for. */
  private reachKey = '';
  private reachCache: { minX: number; maxX: number; minY: number; maxY: number } | null = null;

  /**
   * How far the view's corners reach on the ground from the point it looks at: the same
   * wherever it looks, so it is worked out again only when the zoom, tilt, field of view or
   * window shape changes, not every frame.
   */
  private reach(): { minX: number; maxX: number; minY: number; maxY: number } | null {
    const key = `${this.zoomLevel}|${this.settings.pitch}|${this.settings.fov}|${this.camera.aspect}`;
    if (key === this.reachKey) return this.reachCache;
    const saved = { x: this.focus.x, y: this.focus.y, z: this.focus.z };
    const sx = this.shake.x;
    const sy = this.shake.y;
    Object.assign(this.focus, { x: 0, y: 0, z: 0 });
    this.shake.x = 0;
    this.shake.y = 0;
    this.apply();
    const r = this.visibleBounds(0);
    this.shake.x = sx;
    this.shake.y = sy;
    Object.assign(this.focus, saved);
    this.apply();
    this.reachKey = key;
    this.reachCache = Number.isFinite(r.minX) && Number.isFinite(r.minY) ? r : null;
    return this.reachCache;
  }

  update(dtSeconds: number): void {
    this.clamp(this.goal);
    const k = 1 - Math.exp(-this.settings.followRate * dtSeconds);
    this.focus.x += (this.goal.x - this.focus.x) * k;
    this.focus.y += (this.goal.y - this.focus.y) * k;
    this.focus.z += (this.goal.z - this.focus.z) * k;
    this.apply();
  }

  private apply(): void {
    const p = deg(this.settings.pitch);
    const d = this.distance();
    const target = toWorld(
      this.focus.x + this.shake.x,
      this.focus.y + this.shake.y,
      this.focus.z,
      this.tmp,
    );
    this.camera.position.set(target.x, target.y - Math.cos(p) * d, target.z + Math.sin(p) * d);
    this.camera.lookAt(target);
    this.camera.updateMatrixWorld(true);
  }

  /** Normalized device coordinates (-1 to 1, y up) of a map point at a height. */
  project(point: MapPoint, z = 0): { x: number; y: number } {
    const v = toWorld(point.x, point.y, z).project(this.camera);
    return { x: v.x, y: v.y };
  }

  /**
   * Picking (design 8.2): the map point under a screen position, on the ground plane
   * at height z. Null when the ray misses the ground (looking at the sky).
   */
  pick(ndc: { x: number; y: number }, z = 0): MapPoint | null {
    this.ray.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), this.camera);
    this.plane.constant = -z;
    const hit = this.ray.ray.intersectPlane(this.plane, new THREE.Vector3());
    return hit ? toMap(hit) : null;
  }

  /** Map-pixel bounds of the ground the view can see, for chunk culling. */
  visibleBounds(z = 0): { minX: number; maxX: number; minY: number; maxY: number } {
    const corners = [
      { x: -1, y: -1 },
      { x: 1, y: -1 },
      { x: -1, y: 1 },
      { x: 1, y: 1 },
    ].map((c) => this.pick(c, z));
    const pts = corners.filter((c): c is MapPoint => c !== null);
    return {
      minX: Math.min(...pts.map((p) => p.x)),
      maxX: Math.max(...pts.map((p) => p.x)),
      minY: Math.min(...pts.map((p) => p.y)),
      maxY: Math.max(...pts.map((p) => p.y)),
    };
  }
}
