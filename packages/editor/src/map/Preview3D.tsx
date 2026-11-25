import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import {
  Atmosphere,
  atmosphereFromData,
  PlatformerCamera,
  SideMapView,
  type AtmosphereData,
} from '@mmorpg/render-core';
import type { SideMapArt } from '@mmorpg/render-core';
import type { MapDocument } from './document.js';

/** A layer of the map's sky, as the map row keeps it. */
export interface PreviewSkyLayer {
  color: string;
  parallax: number;
  distance: number;
}

/** The depth the preview camera looks from: the middle of the 64 px walkway. */
const LANE_MID = 32;

/**
 * The live side-view preview (design 21): the game's own renderer on the lane being edited.
 * The camera is the game's platformer camera, so the preview shows the ground low in the
 * frame at the same scale a player sees it, and the lane is rebuilt whenever a foothold or a
 * rope changes. It lights the lane with the map's sun (B2.18), so the shadows fall as in the
 * game.
 */
export function Preview3D({
  doc,
  focus,
  atmosphere,
  art = null,
  sky,
  resetSignal = 0,
  paused = false,
}: {
  doc: MapDocument;
  /** The lane's tile art; the side view draws flat without it. */
  art?: SideMapArt | null;
  /** The map's sky, furthest layer first. */
  sky?: readonly PreviewSkyLayer[];
  /** The lane point the camera looks at: x along the level, z up it. */
  focus: { x: number; z: number };
  /** The map row's atmosphere; its sun and shadows light the preview. */
  atmosphere?: AtmosphereData;
  /** Changes when the camera should jump straight to the focus (the Reset camera button). */
  resetSignal?: number;
  /** Folded away: no frames are drawn until it is shown again. */
  paused?: boolean;
}) {
  // The sun only: fog, blur and particles would hide what is being edited.
  const sun = JSON.stringify(atmosphere?.sun ?? null);
  const skyJson = JSON.stringify(sky ?? []);
  const canvas = useRef<HTMLCanvasElement>(null);
  const target = useRef(focus);
  target.current = focus;
  const snapNow = useRef(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  useEffect(() => {
    if (resetSignal) snapNow.current = true;
  }, [resetSignal]);

  useEffect(() => {
    const el = canvas.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: el, antialias: false });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x14161c);
    const view = new PlatformerCamera();
    const layers = () => {
      const from = JSON.parse(skyJson) as PreviewSkyLayer[];
      if (from.length === 0) return undefined;
      return from.map((l) => ({
        color: Number.parseInt(l.color.replace('#', ''), 16) || 0x8fb8d8,
        parallax: l.parallax,
        distance: l.distance,
      }));
    };
    let lane = new SideMapView(doc.level.map, art, { background: layers() });
    scene.add(lane.group);
    // For tests: the preview's camera, to find where a lane point is drawn.
    const debug = (window as unknown as { mapEditorDebug?: Record<string, unknown> })
      .mapEditorDebug;
    if (debug) debug.preview = view;
    const light = new Atmosphere();
    scene.add(light.group);
    const sunData = JSON.parse(sun) as AtmosphereData['sun'] | null;
    light.set(atmosphereFromData(sunData ? { sun: sunData } : undefined));
    const look = () => target.current;
    view.snapToBody({ x: look().x, y: LANE_MID }, look().z);

    // The lane is drawn from the document, so every edit shows at once.
    const rebuild = () => {
      scene.remove(lane.group);
      lane.dispose();
      lane = new SideMapView(doc.level.map, art, { background: layers() });
      scene.add(lane.group);
    };
    const off = doc.level.onChange(rebuild);

    let frame = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = now - last;
      last = now;
      if (pausedRef.current) {
        frame = requestAnimationFrame(loop);
        return;
      }
      const box = el.getBoundingClientRect();
      const w = Math.max(1, Math.round(box.width));
      const h = Math.max(1, Math.round(box.height));
      const size = renderer.getSize(new THREE.Vector2());
      if (size.x !== w || size.y !== h) {
        renderer.setSize(w, h, false);
        view.setAspect(w, h);
      }
      const feet = { x: look().x, y: LANE_MID };
      if (snapNow.current) {
        snapNow.current = false;
        view.snapToBody(feet, look().z);
      } else {
        view.followBody(feet, look().z);
      }
      view.update(dt / 1000);
      lane.update(view.focus.x, view.focus.z);
      light.update(scene, view, dt);
      light.renderShadows(renderer, scene);
      renderer.render(scene, view.camera);
      // For tests: how many frames have been drawn.
      if (debug) debug.frames = ((debug.frames as number | undefined) ?? 0) + 1;
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      off();
      light.dispose();
      lane.dispose();
      renderer.dispose();
    };
  }, [doc, sun, art, skyJson]);

  // The label the editor's layout tests and panels know the view by.
  return <canvas ref={canvas} className="preview-3d" aria-label="3D preview" />;
}
