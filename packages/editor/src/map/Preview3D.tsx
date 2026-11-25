import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  Atmosphere,
  atmosphereFromData,
  MapView,
  ObjectLayer,
  P2DCamera,
  type AtmosphereData,
  type Tileset,
} from '@mmorpg/render-core';
import { CHUNK_TILES, surfaceZ, type ObjectAtlas } from '@mmorpg/shared';
import type { MapDocument } from './document.js';

/** One object set's placed objects, for the preview. */
export interface PreviewObjects {
  atlas: ObjectAtlas;
  image: HTMLImageElement;
  placed: { id: string; x: number; y: number }[];
}

/**
 * The live perspective preview (design 21): the game's own map renderer on the map being
 * edited. Changed chunks and their neighbours (walls and roofs depend on them) rebuild each
 * frame. It lights the map with the map's sun (B2.18), so roofs show their slopes in light
 * and shade, with their shadows, as in the game.
 */
export function Preview3D({
  doc,
  tileset,
  tiles,
  focus,
  objects = [],
  atmosphere,
  resetSignal = 0,
  paused = false,
}: {
  doc: MapDocument;
  tileset: Tileset;
  tiles: HTMLCanvasElement;
  /** The map point the camera looks at. */
  focus: { x: number; y: number };
  objects?: PreviewObjects[];
  /** The map row's atmosphere; its sun and shadows light the preview. */
  atmosphere?: AtmosphereData;
  /** Changes when the camera should jump straight to the focus (the Reset camera button). */
  resetSignal?: number;
  /** Folded away: no frames are built or drawn until it is shown again. */
  paused?: boolean;
}) {
  // The sun only: fog, blur and particles would hide what is being edited.
  const sun = JSON.stringify(atmosphere?.sun ?? null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const target = useRef(focus);
  target.current = focus;
  const sceneRef = useRef<{ scene: THREE.Scene; pitch: number } | null>(null);
  const [ready, setReady] = useState(0);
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
    const view = new P2DCamera();
    const texture = new THREE.CanvasTexture(tiles);
    texture.flipY = true;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    const map = new MapView(doc.grid, tileset, texture);
    // A tile is a dozen pixels across here: mipmaps average its art, so a stone roof cap's
    // mortar lines do not read as a dark slab (the game draws tiles larger, without them).
    texture.minFilter = THREE.NearestMipmapNearestFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    scene.add(map.group);
    // For tests: the preview's camera, to find where a map point is drawn.
    const debug = (window as unknown as { mapEditorDebug?: Record<string, unknown> })
      .mapEditorDebug;
    if (debug) debug.preview = view;
    const light = new Atmosphere();
    scene.add(light.group);
    const sunData = JSON.parse(sun) as AtmosphereData['sun'] | null;
    light.set(atmosphereFromData(sunData ? { sun: sunData } : undefined), map);
    view.snap(target.current);
    sceneRef.current = { scene, pitch: view.settings.pitch };
    setReady((n) => n + 1);

    const dirty = new Set<string>();
    const off = doc.onChange((tx, ty) => {
      const cx = Math.floor(tx / CHUNK_TILES);
      const cy = Math.floor(ty / CHUNK_TILES);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const x = cx + dx;
          const y = cy + dy;
          if (x >= 0 && y >= 0 && x < doc.grid.chunksX && y < doc.grid.chunksY)
            dirty.add(`${x},${y}`);
        }
      }
    });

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
      for (const key of dirty) {
        const [x, y] = key.split(',').map(Number);
        map.rebuildChunk(x!, y!);
      }
      dirty.clear();
      map.setTime(now);
      if (snapNow.current) {
        snapNow.current = false;
        view.snap(target.current);
      }
      view.follow(target.current);
      view.update(dt / 1000);
      light.update(scene, view, dt);
      light.renderShadows(renderer, scene);
      renderer.render(scene, view.camera);
      // For tests: how many frames have been drawn.
      if (debug) debug.frames = ((debug.frames as number | undefined) ?? 0) + 1;
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => {
      sceneRef.current = null;
      cancelAnimationFrame(frame);
      off();
      light.dispose();
      map.dispose();
      texture.dispose();
      renderer.dispose();
    };
  }, [doc, tileset, tiles, sun]);

  // Objects stand on the ground as the game draws them; rebuilt when they change.
  useEffect(() => {
    const host = sceneRef.current;
    if (!host) return;
    const layers = objects.map((o) => {
      const texture = new THREE.Texture(o.image);
      texture.magFilter = THREE.NearestFilter;
      const layer = new ObjectLayer(o.atlas, texture, host.pitch);
      for (const p of o.placed) {
        if (o.atlas.objects[p.id]) layer.add(p.id, p.x, p.y, surfaceZ(doc.grid, p.x, p.y));
      }
      host.scene.add(layer.group);
      return layer;
    });
    return () => {
      for (const l of layers) {
        host.scene.remove(l.group);
        l.dispose();
      }
    };
  }, [objects, ready, doc]);

  return <canvas ref={canvas} className="preview-3d" aria-label="3D preview" />;
}
