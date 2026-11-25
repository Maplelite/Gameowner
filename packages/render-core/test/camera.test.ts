import { describe, expect, it } from 'vitest';
import { P2DCamera } from '../src/index.js';

const TS = 32;

function camera(width = 1600, height = 900) {
  const cam = new P2DCamera();
  cam.setAspect(width, height);
  cam.snap({ x: 4000, y: 3000 });
  return cam;
}

describe('P2D camera', () => {
  it('looks at its focus from the south, tilted 50 degrees', () => {
    const cam = camera();
    const center = cam.project({ x: 4000, y: 3000 });
    expect(center.x).toBeCloseTo(0, 6);
    expect(center.y).toBeCloseTo(0, 6);
    const pos = cam.camera.position;
    // South of the focus in map terms means larger map y, which is smaller world Y.
    expect(pos.y).toBeLessThan(-3000);
    expect(Math.atan2(pos.z, -3000 - pos.y) * (180 / Math.PI)).toBeCloseTo(50, 6);
  });

  it('shows 28 tiles across at default zoom on a wide screen', () => {
    const cam = camera(1600, 900);
    expect(cam.project({ x: 4000 + 14 * TS, y: 3000 }).x).toBeCloseTo(1, 3);
    expect(cam.project({ x: 4000 - 14 * TS, y: 3000 }).x).toBeCloseTo(-1, 3);
  });

  it('shows at least 16 tiles of ground depth on an ultra-wide screen', () => {
    const cam = camera(3000, 900);
    const b = cam.visibleBounds();
    expect(b.maxY - b.minY).toBeGreaterThanOrEqual(16 * TS * 0.99);
    expect(cam.project({ x: 4000 + 14 * TS, y: 3000 }).x).toBeLessThan(1);
  });

  it('picks the ground point under the cursor, at any height', () => {
    const cam = camera();
    const center = cam.pick({ x: 0, y: 0 })!;
    expect(center.x).toBeCloseTo(4000, 3);
    expect(center.y).toBeCloseTo(3000, 3);
    const target = { x: 4100, y: 2900 };
    const ndc = cam.project(target);
    const back = cam.pick(ndc)!;
    expect(back.x).toBeCloseTo(target.x, 2);
    expect(back.y).toBeCloseTo(target.y, 2);
    const raised = cam.pick(cam.project(target, 40), 40)!;
    expect(raised.x).toBeCloseTo(target.x, 2);
    expect(raised.y).toBeCloseTo(target.y, 2);
  });

  it('keeps zoom within 25 percent', () => {
    const cam = camera();
    const base = cam.distance();
    cam.zoomBy(100);
    expect(cam.zoom).toBe(1.25);
    expect(cam.distance()).toBeCloseTo(base * 1.25, 6);
    cam.zoomBy(-100);
    expect(cam.zoom).toBe(0.75);
  });

  it('follows its target smoothly', () => {
    const cam = camera();
    cam.follow({ x: 4320, y: 3000 });
    cam.update(0.05);
    expect(cam.focus.x).toBeGreaterThan(4000);
    expect(cam.focus.x).toBeLessThan(4320);
    for (let i = 0; i < 20; i++) cam.update(0.05);
    expect(cam.focus.x).toBeCloseTo(4320, 1);
  });

  it('sees more ground far away than near: a trapezoid', () => {
    const cam = camera();
    const near = cam.pick({ x: 1, y: -1 })!.x - cam.pick({ x: -1, y: -1 })!.x;
    const far = cam.pick({ x: 1, y: 1 })!.x - cam.pick({ x: -1, y: 1 })!.x;
    expect(far).toBeGreaterThan(near);
  });

  it('stops at the map edges so nothing past them shows, and centres a map smaller than the view', () => {
    // Owner, 16 November: "Camera to stop at edges, then character goes off centered when
    // getting closer to it, I don't want the Grey to show."
    const cam = new P2DCamera();
    cam.setAspect(1280, 720);
    const inside = (
      b: { minX: number; maxX: number; minY: number; maxY: number },
      w: number,
      h: number,
    ) => b.minX >= -0.5 && b.minY >= -0.5 && b.maxX <= w + 0.5 && b.maxY <= h + 0.5;
    cam.bounds = { width: 56 * 32, height: 48 * 32 };
    // Following a player at each corner and edge, and the middle.
    for (const p of [
      { x: 0, y: 0 },
      { x: 56 * 32, y: 48 * 32 },
      { x: 30, y: 800 },
      { x: 900, y: 48 * 32 - 10 },
      { x: 900, y: 760 },
    ]) {
      cam.snap(p);
      expect(inside(cam.visibleBounds(), 56 * 32, 48 * 32), JSON.stringify(p)).toBe(true);
    }
    // In the middle the camera is centred on the player as before.
    cam.snap({ x: 900, y: 760 });
    expect(cam.focus.x).toBeCloseTo(900);
    expect(cam.focus.y).toBeCloseTo(760);
    // Near an edge it stops and the player is off centre.
    cam.snap({ x: 20, y: 760 });
    expect(cam.focus.x).toBeGreaterThan(20 + 100);
    // Smoothed following stops at the edge too.
    cam.snap({ x: 900, y: 760 });
    for (let i = 0; i < 200; i++) {
      cam.follow({ x: 0, y: 48 * 32 });
      cam.update(1 / 60);
    }
    expect(inside(cam.visibleBounds(), 56 * 32, 48 * 32)).toBe(true);
    // A map smaller than the view is centred.
    cam.bounds = { width: 10 * 32, height: 8 * 32 };
    cam.snap({ x: 0, y: 0 });
    expect(cam.focus.x).toBeCloseTo(5 * 32, 0);
    // No bounds: no limit.
    cam.bounds = undefined;
    cam.snap({ x: -500, y: -500 });
    expect(cam.focus.x).toBe(-500);
  });
});
