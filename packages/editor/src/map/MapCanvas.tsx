import { useEffect, useRef } from 'react';
import { COLLISION_CELL_PX, TILE_LAYERS, unpackRoof } from '@mmorpg/shared';
import { tileCell, type Tileset } from '@mmorpg/render-core';
import type { MapDocument } from './document.js';
import type { Pointer } from './tools.js';

/** The part of the map shown: its top-left in map pixels and screen pixels per map pixel. */
export interface View {
  x: number;
  y: number;
  zoom: number;
}

export interface DrawnObject {
  x: number;
  y: number;
  image: CanvasImageSource;
  sprite: { x: number; y: number; w: number; h: number };
  foot: { x: number; y: number };
  flat: boolean;
}

/** An event or an NPC placement drawn on the map (B6.9b), in map pixels. */
export interface Marker {
  kind: 'event' | 'npc';
  id: number;
  x: number;
  y: number;
  /** An event's square, or an NPC's size, in pixels. */
  size: number;
  label: string;
  selected: boolean;
  /** An event whose page shows an object: the picture, drawn under the outline. */
  object?: Omit<DrawnObject, 'x' | 'y'>;
  /** An NPC that walks a path: its points in order, drawn joined by a line with their numbers. */
  path?: { x: number; y: number }[];
  /** The path loops back to its first point (drawn closed) rather than turning round. */
  pathLoop?: boolean;
  /** The path point picked (0-based), if the Path tool has one. */
  pathPoint?: number | null;
}

export type Overlay = 'height' | 'collision' | 'region' | 'grid' | 'overhead' | 'wall' | 'roof';

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface Props {
  doc: MapDocument;
  tileset: Tileset;
  tiles: HTMLCanvasElement;
  view: View;
  onView(view: View): void;
  /** Tile layers drawn (ground0 to ground2) and overlays shown. */
  visible: ReadonlySet<string>;
  selection: Rect | null;
  portals: { x: number; y: number; radius: number }[];
  /** Monster spawn areas (B5.10), in map pixels. */
  spawners?: { x: number; y: number; width: number; height: number }[];
  /** Where Play from here starts the player (B4.8b), in map pixels. */
  start?: { x: number; y: number } | null;
  /** Placed objects, with the image of their set. */
  objects: DrawnObject[];
  /** Events and NPCs, drawn when the overlays `events` and `npcs` are on. */
  markers?: Marker[];
  brush: number;
  /** Touch: one finger moves the map instead of using the tool (the hand button). */
  hand?: boolean;
  onPointer(phase: 'down' | 'move' | 'up', at: Pointer, event: { shift: boolean }): void;
  onHover(at: Pointer | null): void;
  onDoubleClick?(at: Pointer): void;
  /**
   * Touch: whether a finger pressed here is on something placed, which a long press opens a
   * menu for. Such a press waits to see if it is a tap, a drag or a long press.
   */
  holdable?(at: Pointer): boolean;
  /** Touch: a finger held still on something placed for half a second. */
  onLongPress?(at: Pointer, screen: { x: number; y: number }): void;
}

const REGION_COLORS = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6'];

/**
 * The 2D map canvas: tiles from the tileset, overlays for height, collision and regions,
 * and the pointer for the tools. Left button paints; right or middle drags the view;
 * the wheel zooms around the pointer.
 */
export function MapCanvas(props: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const dirty = useRef(true);
  const hover = useRef<Pointer | null>(null);

  // Redraw on the next frame after any change.
  useEffect(() => {
    dirty.current = true;
  });
  useEffect(() => props.doc.onChange(() => (dirty.current = true)), [props.doc]);

  useEffect(() => {
    const el = canvas.current!;
    let frame = 0;
    const loop = () => {
      const box = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.round(box.width * dpr));
      const h = Math.max(1, Math.round(box.height * dpr));
      if (el.width !== w || el.height !== h) {
        el.width = w;
        el.height = h;
        dirty.current = true;
      }
      if (dirty.current) {
        dirty.current = false;
        draw(el, latest.current, hover.current, dpr);
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, []);

  const pointerAt = (e: { clientX: number; clientY: number }): Pointer => {
    const box = canvas.current!.getBoundingClientRect();
    const { view, doc } = latest.current;
    const px = view.x + (e.clientX - box.left) / view.zoom;
    const py = view.y + (e.clientY - box.top) / view.zoom;
    const ts = doc.grid.size.tileSize;
    return {
      px,
      py,
      tx: Math.floor(px / ts),
      ty: Math.floor(py / ts),
      cx: Math.floor(px / COLLISION_CELL_PX),
      cy: Math.floor(py / COLLISION_CELL_PX),
    };
  };

  const drag = useRef<{ x: number; y: number; view: View } | null>(null);
  const painting = useRef(false);
  /** The fingers on the canvas, by pointer id (touch screens). */
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  /** Two fingers: where the pinch started, to zoom and move the map from. */
  const pinch = useRef<{ dist: number; mx: number; my: number; view: View } | null>(null);
  /**
   * One finger down, not yet painting: a stroke starts once the finger moves or holds still for
   * a moment, so a second finger that follows at once pinches instead of painting a dot.
   */
  const pending = useRef<{
    id: number;
    x: number;
    y: number;
    shift: boolean;
    timer: number;
    /** On something placed: the long press's timer instead of a quick start. */
    hold?: number;
  } | null>(null);

  /** The last single-finger tap, for a double tap (Safari sends no double click from one). */
  const lastTap = useRef<{ x: number; y: number; at: number } | null>(null);

  const startPending = () => {
    const p = pending.current;
    if (!p) return;
    window.clearTimeout(p.timer);
    window.clearTimeout(p.hold);
    pending.current = null;
    painting.current = true;
    latest.current.onPointer('down', pointerAt({ clientX: p.x, clientY: p.y }), { shift: p.shift });
  };
  const dropPending = () => {
    if (pending.current) {
      window.clearTimeout(pending.current.timer);
      window.clearTimeout(pending.current.hold);
    }
    pending.current = null;
  };
  const pinchState = () => {
    const [a, b] = [...fingers.current.values()] as [
      { x: number; y: number },
      { x: number; y: number },
    ];
    const box = canvas.current!.getBoundingClientRect();
    return {
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      mx: (a.x + b.x) / 2 - box.left,
      my: (a.y + b.y) / 2 - box.top,
    };
  };

  return (
    <canvas
      ref={canvas}
      className="map-canvas"
      data-testid="map-canvas"
      onContextMenu={(e) => e.preventDefault()}
      onDoubleClick={(e) => props.onDoubleClick?.(pointerAt(e))}
      data-zoom={props.view.zoom}
      onPointerDown={(e) => {
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // A pointer the browser no longer knows: nothing to capture.
        }
        if (e.pointerType === 'touch') {
          fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (fingers.current.size === 2) {
            // A second finger: pinch. A stroke that already began ends where it is.
            dropPending();
            if (painting.current) {
              props.onPointer('up', pointerAt(e), { shift: false });
              painting.current = false;
            }
            drag.current = null;
            pinch.current = { ...pinchState(), view: latest.current.view };
          } else if (fingers.current.size === 1) {
            if (props.hand) {
              drag.current = { x: e.clientX, y: e.clientY, view: latest.current.view };
            } else {
              const at = pointerAt(e);
              const x = e.clientX;
              const y = e.clientY;
              const held = props.holdable?.(at) === true;
              pending.current = {
                id: e.pointerId,
                x,
                y,
                shift: e.shiftKey,
                // On something placed, wait: a move drags it, a lift taps it, a hold opens its menu.
                timer: held ? 0 : window.setTimeout(startPending, 120),
                hold: held
                  ? window.setTimeout(() => {
                      dropPending();
                      latest.current.onLongPress?.(at, { x, y });
                    }, 500)
                  : undefined,
              };
            }
          }
          return;
        }
        if (e.button === 0) {
          painting.current = true;
          props.onPointer('down', pointerAt(e), { shift: e.shiftKey });
        } else {
          drag.current = { x: e.clientX, y: e.clientY, view: latest.current.view };
        }
      }}
      onPointerMove={(e) => {
        if (e.pointerType === 'touch' && fingers.current.has(e.pointerId)) {
          fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (pinch.current && fingers.current.size >= 2) {
            const p = pinch.current;
            const now = pinchState();
            const zoom = Math.min(4, Math.max(0.25, (p.view.zoom * now.dist) / p.dist));
            // The map point under the fingers' first midpoint follows the midpoint.
            props.onView({
              zoom,
              x: p.view.x + p.mx / p.view.zoom - now.mx / zoom,
              y: p.view.y + p.my / p.view.zoom - now.my / zoom,
            });
            return;
          }
          const p = pending.current;
          if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 6) startPending();
        }
        const at = pointerAt(e);
        const was = hover.current;
        if (!was || was.tx !== at.tx || was.ty !== at.ty || was.cx !== at.cx || was.cy !== at.cy) {
          hover.current = at;
          dirty.current = true;
          props.onHover(at);
          if (painting.current) props.onPointer('move', at, { shift: e.shiftKey });
        }
        if (drag.current) {
          const d = drag.current;
          props.onView({
            ...d.view,
            x: d.view.x - (e.clientX - d.x) / d.view.zoom,
            y: d.view.y - (e.clientY - d.y) / d.view.zoom,
          });
        }
      }}
      onPointerUp={(e) => {
        if (e.pointerType === 'touch') {
          fingers.current.delete(e.pointerId);
          if (pending.current?.id === e.pointerId) {
            startPending(); // a tap paints one spot
            const t = lastTap.current;
            const now = e.timeStamp;
            if (t && now - t.at < 350 && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 24) {
              lastTap.current = null;
              if (painting.current) props.onPointer('up', pointerAt(e), { shift: e.shiftKey });
              painting.current = false;
              props.onDoubleClick?.(pointerAt(e));
              return;
            }
            lastTap.current = { x: e.clientX, y: e.clientY, at: now };
          }
          if (fingers.current.size < 2) pinch.current = null;
          if (fingers.current.size > 0) return; // the other finger lifts later
        }
        if (painting.current) props.onPointer('up', pointerAt(e), { shift: e.shiftKey });
        painting.current = false;
        drag.current = null;
      }}
      onPointerCancel={(e) => {
        fingers.current.delete(e.pointerId);
        dropPending();
        if (fingers.current.size < 2) pinch.current = null;
        if (painting.current) props.onPointer('up', pointerAt(e), { shift: false });
        painting.current = false;
        drag.current = null;
      }}
      onPointerLeave={() => {
        hover.current = null;
        dirty.current = true;
        props.onHover(null);
      }}
      onWheel={(e) => {
        const box = canvas.current!.getBoundingClientRect();
        const { view } = latest.current;
        const zoom = Math.min(4, Math.max(0.25, view.zoom * (e.deltaY < 0 ? 1.25 : 0.8)));
        const sx = e.clientX - box.left;
        const sy = e.clientY - box.top;
        // Keep the map point under the pointer where it is.
        props.onView({
          zoom,
          x: view.x + sx / view.zoom - sx / zoom,
          y: view.y + sy / view.zoom - sy / zoom,
        });
      }}
    />
  );
}

function draw(el: HTMLCanvasElement, p: Props, hover: Pointer | null, dpr: number): void {
  const ctx = el.getContext('2d')!;
  const { doc, view, visible, tileset, tiles } = p;
  const g = doc.grid;
  const ts = g.size.tileSize;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#20232b';
  ctx.fillRect(0, 0, el.width, el.height);
  const scale = view.zoom * dpr;
  ctx.setTransform(scale, 0, 0, scale, -view.x * scale, -view.y * scale);
  ctx.imageSmoothingEnabled = false;
  const tx0 = Math.max(0, Math.floor(view.x / ts));
  const ty0 = Math.max(0, Math.floor(view.y / ts));
  const tx1 = Math.min(g.size.width - 1, Math.floor((view.x + el.width / scale) / ts));
  const ty1 = Math.min(g.size.height - 1, Math.floor((view.y + el.height / scale) / ts));
  const cell = tileset.cellPx;
  const drawTile = (id: number, x: number, y: number) => {
    const at = tileCell(tileset, id);
    if (!at) return;
    ctx.drawImage(tiles, at.col * cell, at.row * cell, cell, cell, x * ts, y * ts, ts, ts);
  };

  ctx.fillStyle = '#2a2e38';
  ctx.fillRect(0, 0, g.pixelWidth, g.pixelHeight);
  for (const layer of TILE_LAYERS) {
    if (layer === 'overhead' || !visible.has(layer)) continue;
    for (let y = ty0; y <= ty1; y++) {
      for (let x = tx0; x <= tx1; x++) {
        const id = g.tile(layer, x, y);
        if (id) drawTile(id, x, y);
      }
    }
  }
  if (visible.has('height')) {
    for (let y = ty0; y <= ty1; y++) {
      for (let x = tx0; x <= tx1; x++) {
        const h = g.heightAt(x, y);
        // Higher ground is lighter; ramps get diagonal hatching.
        if (h > 0) {
          ctx.fillStyle = `rgba(255,255,255,${Math.min(0.55, h / 300)})`;
          ctx.fillRect(x * ts, y * ts, ts, ts);
        }
        if (g.isRamp(x, y)) {
          ctx.strokeStyle = 'rgba(255,230,120,0.8)';
          ctx.lineWidth = 1.5 / view.zoom;
          ctx.beginPath();
          for (let k = 0; k < ts; k += 8) {
            ctx.moveTo(x * ts + k, y * ts);
            ctx.lineTo(x * ts, y * ts + k);
          }
          ctx.stroke();
        }
      }
    }
  }
  if (visible.has('overhead')) {
    ctx.globalAlpha = 0.6;
    for (let y = ty0; y <= ty1; y++) {
      for (let x = tx0; x <= tx1; x++) {
        const id = g.tile('overhead', x, y);
        if (id) drawTile(id, x, y);
      }
    }
    ctx.globalAlpha = 1;
  }
  if (visible.has('roof')) {
    // Roofs (B2.18): shaded by how high they climb, outlined where they end.
    for (let y = ty0; y <= ty1; y++) {
      for (let x = tx0; x <= tx1; x++) {
        const r = unpackRoof(g.roofAt(x, y));
        if (!r) continue;
        ctx.fillStyle = `rgba(255,170,80,${0.15 + Math.min(0.4, r.rise / 160)})`;
        ctx.fillRect(x * ts, y * ts, ts, ts);
        ctx.strokeStyle = '#ffb050';
        ctx.lineWidth = 2 / view.zoom;
        ctx.beginPath();
        for (const [dx, dy, ax, ay, bx, by] of [
          [0, -1, 0, 0, 1, 0],
          [0, 1, 0, 1, 1, 1],
          [-1, 0, 0, 0, 0, 1],
          [1, 0, 1, 0, 1, 1],
        ] as const) {
          if (g.roofAt(x + dx, y + dy) !== 0) continue;
          ctx.moveTo((x + ax) * ts, (y + ay) * ts);
          ctx.lineTo((x + bx) * ts, (y + by) * ts);
        }
        ctx.stroke();
      }
    }
  }
  if (visible.has('wall')) {
    // Doors and windows at the foot of walls: their tile along the tile's south edge.
    for (let y = ty0; y <= ty1; y++) {
      for (let x = tx0; x <= tx1; x++) {
        const id = g.wallAt(x, y);
        if (!id) continue;
        const at = tileCell(tileset, id);
        if (!at) continue;
        ctx.drawImage(
          tiles,
          at.col * cell,
          at.row * cell,
          cell,
          cell,
          x * ts + ts / 4,
          y * ts + ts / 2,
          ts / 2,
          ts / 2,
        );
      }
    }
  }
  if (visible.has('region')) {
    for (let y = ty0; y <= ty1; y++) {
      for (let x = tx0; x <= tx1; x++) {
        const r = g.regionAt(x, y);
        if (!r) continue;
        ctx.fillStyle = `${REGION_COLORS[r % REGION_COLORS.length]}55`;
        ctx.fillRect(x * ts, y * ts, ts, ts);
      }
    }
  }
  if (visible.has('collision')) {
    const k = g.cellsPerTile;
    ctx.fillStyle = 'rgba(230,40,40,0.45)';
    for (let cy = ty0 * k; cy < (ty1 + 1) * k; cy++) {
      for (let cx = tx0 * k; cx < (tx1 + 1) * k; cx++) {
        if (g.solidCell(cx, cy))
          ctx.fillRect(
            cx * COLLISION_CELL_PX,
            cy * COLLISION_CELL_PX,
            COLLISION_CELL_PX,
            COLLISION_CELL_PX,
          );
      }
    }
  }
  if (visible.has('grid') && view.zoom >= 0.5) {
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1 / scale;
    ctx.beginPath();
    for (let x = tx0; x <= tx1 + 1; x++) {
      ctx.moveTo(x * ts, ty0 * ts);
      ctx.lineTo(x * ts, (ty1 + 1) * ts);
    }
    for (let y = ty0; y <= ty1 + 1; y++) {
      ctx.moveTo(tx0 * ts, y * ts);
      ctx.lineTo((tx1 + 1) * ts, y * ts);
    }
    ctx.stroke();
  }
  if (visible.has('objects')) {
    // Seen from above: each object's picture with its foot on its position.
    for (const o of [...p.objects].sort((a, b) => a.y - b.y)) {
      const { sprite: s, foot } = o;
      const x = o.flat ? o.x - s.w / 2 : o.x - foot.x;
      const y = o.flat ? o.y - s.h / 2 : o.y - Math.min(foot.y, s.h);
      ctx.drawImage(o.image, s.x, s.y, s.w, s.h, x, y, s.w, s.h);
    }
  }
  drawMarkers(ctx, p, view.zoom);
  ctx.lineWidth = 2 / view.zoom;
  for (const portal of p.portals) {
    ctx.strokeStyle = '#b48cff';
    ctx.beginPath();
    ctx.arc(portal.x, portal.y, portal.radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (const s of p.spawners ?? []) {
    ctx.setLineDash([4 / view.zoom, 3 / view.zoom]);
    ctx.strokeStyle = '#ff7a59';
    ctx.strokeRect(s.x, s.y, s.width, s.height);
    ctx.setLineDash([]);
  }
  if (p.start) {
    // A plain cross in a ring: where Play from here starts.
    const { x, y } = p.start;
    const r = 10 / view.zoom;
    ctx.strokeStyle = '#4ee6a0';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.moveTo(x - r * 1.5, y);
    ctx.lineTo(x + r * 1.5, y);
    ctx.moveTo(x, y - r * 1.5);
    ctx.lineTo(x, y + r * 1.5);
    ctx.stroke();
  }
  ctx.strokeStyle = '#ffffff';
  ctx.strokeRect(0, 0, g.pixelWidth, g.pixelHeight);
  if (p.selection) {
    const s = p.selection;
    ctx.setLineDash([6 / view.zoom, 4 / view.zoom]);
    ctx.strokeStyle = '#ffd34d';
    ctx.strokeRect(
      Math.min(s.x0, s.x1) * ts,
      Math.min(s.y0, s.y1) * ts,
      (Math.abs(s.x1 - s.x0) + 1) * ts,
      (Math.abs(s.y1 - s.y0) + 1) * ts,
    );
    ctx.setLineDash([]);
  }
  if (hover) {
    const r0 = Math.floor((p.brush - 1) / 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.strokeRect((hover.tx - r0) * ts, (hover.ty - r0) * ts, p.brush * ts, p.brush * ts);
  }
}

/**
 * Events and NPCs (B6.9b) as plain shapes, no art of their own: an event is a square with
 * its number, an NPC a ring with its number, and the name under it. An event whose page shows
 * an object is drawn with that object's picture under the square.
 */
function drawMarkers(ctx: CanvasRenderingContext2D, p: Props, zoom: number): void {
  if (!p.markers) return;
  const font = 11 / zoom;
  ctx.font = `${font}px sans-serif`;
  ctx.textAlign = 'center';
  for (const m of p.markers) {
    if (!p.visible.has(m.kind === 'event' ? 'events' : 'npcs')) continue;
    if (m.object) {
      const { sprite: s, foot } = m.object;
      const x = m.object.flat ? m.x - s.w / 2 : m.x - foot.x;
      const y = m.object.flat ? m.y - s.h / 2 : m.y - Math.min(foot.y, s.h);
      ctx.drawImage(m.object.image, s.x, s.y, s.w, s.h, x, y, s.w, s.h);
    }
    if (m.path && m.path.length > 0) drawPath(ctx, m, zoom, font);
    const half = m.size / 2;
    ctx.lineWidth = (m.selected ? 3 : 2) / zoom;
    if (m.kind === 'event') {
      ctx.strokeStyle = m.selected ? '#ffffff' : '#5ab0ff';
      ctx.fillStyle = 'rgba(90,176,255,0.18)';
      ctx.fillRect(m.x - half, m.y - half, m.size, m.size);
      ctx.strokeRect(m.x - half, m.y - half, m.size, m.size);
    } else {
      ctx.strokeStyle = m.selected ? '#ffffff' : '#ffb050';
      ctx.fillStyle = 'rgba(255,176,80,0.2)';
      ctx.beginPath();
      ctx.arc(m.x, m.y, half, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillText(String(m.id), m.x, m.y + font / 3);
    if (m.label) {
      ctx.fillStyle = m.kind === 'event' ? '#bfe0ff' : '#ffd9a8';
      ctx.fillText(m.label, m.x, m.y + half + font + 2 / zoom);
    }
  }
  ctx.textAlign = 'start';
}

/** Radius of a path point on the canvas, in screen pixels. */
export const PATH_POINT_PX = 8;

/**
 * An NPC's path: a line through the points in order (closed when it loops), each point a dot
 * with its number. The picked point is white.
 */
function drawPath(ctx: CanvasRenderingContext2D, m: Marker, zoom: number, font: number): void {
  const path = m.path!;
  ctx.save();
  ctx.lineWidth = (m.selected ? 3 : 2) / zoom;
  ctx.strokeStyle = m.selected ? '#ffe45c' : 'rgba(255,228,92,0.55)';
  ctx.beginPath();
  ctx.moveTo(m.x, m.y);
  ctx.setLineDash([4 / zoom, 4 / zoom]);
  ctx.lineTo(path[0]!.x, path[0]!.y);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  path.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.stroke();
  if (m.pathLoop && path.length > 2) {
    ctx.setLineDash([6 / zoom, 5 / zoom]);
    ctx.beginPath();
    ctx.moveTo(path[path.length - 1]!.x, path[path.length - 1]!.y);
    ctx.lineTo(path[0]!.x, path[0]!.y);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  const r = PATH_POINT_PX / zoom;
  ctx.textAlign = 'center';
  path.forEach((p, i) => {
    ctx.fillStyle = m.pathPoint === i ? '#ffffff' : '#ffe45c';
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#20232b';
    ctx.fillText(String(i + 1), p.x, p.y + font / 3);
  });
  ctx.restore();
}
