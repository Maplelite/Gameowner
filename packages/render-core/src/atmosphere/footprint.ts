import * as THREE from 'three';

/** A box of ground in world pixels (x east, y north). */
export interface GroundBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * How far a corner ray may reach, as a multiple of the camera's distance to the ground it
 * looks at: a ray near the horizon would reach the ground very far away, or never.
 */
const REACH = 3;

const ray = new THREE.Vector3();
const forward = new THREE.Vector3();

/**
 * The ground a camera sees at height `z`: where its four corner rays meet it, each cut off
 * at a few times the camera's own distance to the ground. Portrait phones see much more
 * ground than wide screens, and this covers all of it. Allocates nothing.
 */
export function groundFootprint(
  camera: THREE.PerspectiveCamera,
  z: number,
  out: GroundBox,
): GroundBox {
  const cam = camera.position;
  camera.getWorldDirection(forward);
  // Along the view axis to the ground; looking level, the height stands in for it.
  const reach = REACH * (forward.z < -1e-3 ? (cam.z - z) / -forward.z : Math.max(cam.z - z, 1) * 4);
  out.minX = out.minY = Infinity;
  out.maxX = out.maxY = -Infinity;
  for (let i = 0; i < 4; i++) {
    ray
      .set(i & 1 ? 1 : -1, i & 2 ? 1 : -1, 0.5)
      .unproject(camera)
      .sub(cam)
      .normalize();
    const t = ray.z < -1e-3 ? Math.min((z - cam.z) / ray.z, reach) : reach;
    const x = cam.x + ray.x * t;
    const y = cam.y + ray.y * t;
    out.minX = Math.min(out.minX, x);
    out.maxX = Math.max(out.maxX, x);
    out.minY = Math.min(out.minY, y);
    out.maxY = Math.max(out.maxY, y);
  }
  return out;
}
