import { useEffect, useRef, useState } from 'react';
import type { Foothold, Rope } from '@mmorpg/shared';
import type { MapDocument } from './document.js';
import { tileSource, type LaneSheet } from './lane-art.js';
import type { LanePoint } from './level.js';
import {
  fitLane,
  LANE_TOOLS,
  LaneBrush,
  laneToScreen,
  screenToLane,
  type LaneTool,
  type LaneView,
} from './lane-view.js';

/**
 * The lane editor: the side view of the map being edited, where its ground is drawn. x runs
 * across, z up; a drag with Floor, Plate, Wall, Rope or Ladder writes a foothold or a climb
 * into the map's lane (the same document the 3D preview and the server read), Erase takes one
 * out, and the wheel zooms. Everything snaps to half a tile, so what is drawn here is exactly
 * what a body stands on.
 */
export function LaneEditor({
  doc,
  readOnly = false,
  sheet = null,
  sky,
  onFocus,
}: {
  doc: MapDocument;
  readOnly?: boolean;
  /** The tile sheet the lane is drawn with; flat colours without it. */
  sheet?: LaneSheet | null;
  /** The map's sky: its furthest layer is the view's backdrop, so the lane sits in its sky. */
  sky?: readonly { color: string; parallax: number; distance: number }[];
  /** Where the view is looking, reported when it moves, so the 3D preview can follow it. */
  onFocus?(point: LanePoint): void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [tool, setTool] = useState<LaneTool>('floor');
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const [view, setView] = useState<LaneView | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const [counts, setCounts] = useState({ footholds: 0, ropes: 0 });
  /** The focus last reported to the editor, so it is told only when the view really moved. */
  const reported = useRef('');
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const dirty = useRef(true);

  // The lane tells the panel when it changed: counts, undo buttons, and a redraw.
  useEffect(() => {
    const sync = () => {
      setCounts({ footholds: doc.level.footholdCount, ropes: doc.level.ropeCount });
      setCanUndo(doc.level.canUndo);
      setCanRedo(doc.level.canRedo);
      dirty.current = true;
    };
    sync();
    return doc.level.onChange(sync);
  }, [doc]);

  // One brush at a time, swapped when the tool changes: the pointer and the redraw share it.
  const brush = useRef<LaneBrush>(new LaneBrush(doc.level, tool));
  if (brush.current.toolName !== tool || brush.current.document !== doc.level) {
    brush.current = new LaneBrush(doc.level, tool);
  }

  useEffect(() => {
    const el = canvas.current!;
    let frame = 0;
    const loop = () => {
      const parent = box.current!;
      const rect = parent.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (el.width !== w || el.height !== h) {
        el.width = w;
        el.height = h;
        dirty.current = true;
      }
      if (!viewRef.current && rect.width > 0) {
        const fitted = fitLane(doc.level.width, doc.level.height, rect.width, rect.height);
        viewRef.current = fitted;
        setView(fitted);
      }
      // The middle of what is shown: the 3D preview looks where the lane view looks.
      const shown = viewRef.current;
      if (onFocus && shown) {
        const key = `${shown.x},${shown.z},${shown.zoom},${rect.width},${rect.height}`;
        if (key !== reported.current) {
          reported.current = key;
          onFocus({
            x: shown.x + rect.width / 2 / shown.zoom,
            z: shown.z - rect.height / 2 / shown.zoom,
          });
        }
      }
      if (dirty.current && viewRef.current) {
        dirty.current = false;
        draw(
          el,
          viewRef.current,
          doc.level.map.footholds,
          doc.level.map.ropes,
          brush.current,
          sheet,
          sky,
          dpr,
        );
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [doc, tool, sheet, sky, onFocus]);

  const brushFor = () => brush.current;

  const at = (e: { clientX: number; clientY: number }): LanePoint => {
    const rect = box.current!.getBoundingClientRect();
    return screenToLane(viewRef.current!, e.clientX - rect.left, e.clientY - rect.top);
  };

  const drag = useRef<{ x: number; y: number; view: LaneView } | null>(null);
  const drawing = useRef(false);
  const moved = useRef(false);

  return (
    <div
      className="lane-editor"
      ref={box}
      role="application"
      aria-label="Lane editor: the side view of the map's ground"
      data-footholds={counts.footholds}
      data-ropes={counts.ropes}
    >
      <canvas
        ref={canvas}
        className="lane-canvas"
        data-testid="lane-canvas"
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (e.button !== 0 || readOnly) {
            drag.current = { x: e.clientX, y: e.clientY, view: viewRef.current! };
            return;
          }
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // A pointer the browser no longer knows.
          }
          drawing.current = true;
          moved.current = false;
          brushFor().down(at(e));
          dirty.current = true;
        }}
        onPointerMove={(e) => {
          if (drawing.current) {
            moved.current = true;
            brushFor().move(at(e));
            dirty.current = true;
            return;
          }
          if (drag.current) {
            const d = drag.current;
            setView({
              ...d.view,
              x: d.view.x - (e.clientX - d.x) / d.view.zoom,
              z: d.view.z + (e.clientY - d.y) / d.view.zoom,
            });
          }
        }}
        onPointerUp={(e) => {
          if (drawing.current) {
            drawing.current = false;
            const brush = brushFor();
            if (moved.current) brush.up(at(e));
            else brush.tap(at(e));
            dirty.current = true;
          }
          drag.current = null;
        }}
        onPointerCancel={() => {
          drawing.current = false;
          drag.current = null;
        }}
        onWheel={(e) => {
          const v = viewRef.current;
          if (!v) return;
          // The page must not scroll under the hand that is zooming the lane.
          e.preventDefault();
          const rect = box.current!.getBoundingClientRect();
          const sx = e.clientX - rect.left;
          const sy = e.clientY - rect.top;
          const zoom = Math.min(4, Math.max(0.1, v.zoom * (e.deltaY < 0 ? 1.25 : 0.8)));
          const under = screenToLane(v, sx, sy);
          // A new view is a new picture: the loop only draws when something changed.
          dirty.current = true;
          setView({
            zoom,
            x: under.x - sx / zoom,
            z: under.z + sy / zoom,
          });
        }}
      />
      <div className="lane-toolbar" role="toolbar" aria-label="Lane tools">
        {LANE_TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={tool === t.id}
            title={t.hint}
            disabled={readOnly}
            onClick={() => setTool(t.id)}
          >
            {t.label}
          </button>
        ))}
        <span className="lane-sep" aria-hidden="true" />
        <button
          type="button"
          disabled={readOnly || !canUndo}
          title="Undo the last change to the lane"
          onClick={() => doc.level.undo()}
        >
          Undo
        </button>
        <button
          type="button"
          disabled={readOnly || !canRedo}
          title="Redo the change undone last"
          onClick={() => doc.level.redo()}
        >
          Redo
        </button>
        <button
          type="button"
          title="Show the whole lane"
          onClick={() => {
            const rect = box.current!.getBoundingClientRect();
            setView(fitLane(doc.level.width, doc.level.height, rect.width, rect.height));
          }}
        >
          Fit
        </button>
      </div>
      <p className="lane-hint" role="status">
        {counts.footholds === 0
          ? 'This map has no ground yet: drag a Floor across it — a body falls without one.'
          : `${counts.footholds} footholds · ${counts.ropes} climbs · the map's lane is what a body stands on`}
      </p>
    </div>
  );
}

/** Draws the lane: the map's bounds, a tile grid, the footholds, the climbs and the drag in progress. */
function draw(
  canvas: HTMLCanvasElement,
  view: LaneView,
  footholds: readonly Foothold[],
  ropes: readonly Rope[],
  brush: LaneBrush,
  sheet: LaneSheet | null,
  sky: readonly { color: string; parallax: number; distance: number }[] | undefined,
  dpr: number,
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const cw = w / dpr;
  const ch = h / dpr;
  ctx.clearRect(0, 0, cw, ch);
  // The sky the map stands in: its furthest layer, so the lane is seen the way the game sees it.
  ctx.fillStyle = sky && sky.length > 0 ? (sky[0]?.color ?? '#14161c') : '#14161c';
  ctx.fillRect(0, 0, cw, ch);

  // The tile grid, faint, so a foothold can be placed against the map's own scale.
  ctx.strokeStyle = '#20242e';
  ctx.lineWidth = 1;
  const tile = 32;
  for (let x = Math.floor(-view.x / tile) * tile; x < view.x + cw / view.zoom + tile; x += tile) {
    const sx = Math.round((x - view.x) * view.zoom) + 0.5;
    if (sx < 0 || sx > cw) continue;
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, ch);
    ctx.stroke();
  }
  for (let z = Math.floor(view.z / tile) * tile; z > view.z - ch / view.zoom - tile; z -= tile) {
    const sy = Math.round((view.z - z) * view.zoom) + 0.5;
    if (sy < 0 || sy > ch) continue;
    ctx.beginPath();
    ctx.moveTo(0, sy);
    ctx.lineTo(cw, sy);
    ctx.stroke();
  }
  // Climbable lines first, behind the ground.
  for (const rope of ropes) {
    const a = laneToScreen(view, { x: rope.x, z: rope.z1 });
    const b = laneToScreen(view, { x: rope.x, z: rope.z2 });
    ctx.strokeStyle = rope.kind === 'ladder' ? '#b98b4a' : '#8a7f5c';
    ctx.lineWidth = Math.max(2, 3 * view.zoom);
    ctx.setLineDash(rope.kind === 'ladder' ? [] : [4, 4]);
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy);
    ctx.lineTo(b.sx, b.sy);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // The sheet's cells: the surface a tile tall, the earth under it, the plate and the wall.
  const cell = (id: number, x: number, z: number, w: number, h: number, shade = 1): void => {
    if (!sheet) return;
    const at = laneToScreen(view, { x, z: z + h });
    const source = tileSource(sheet, id, 32);
    ctx.globalAlpha = shade;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      sheet.image,
      source.sx,
      source.sy,
      source.size,
      source.size,
      at.sx,
      at.sy,
      Math.max(1, w * view.zoom),
      Math.max(1, h * view.zoom),
    );
    ctx.globalAlpha = 1;
  };

  for (const f of footholds) {
    const a = laneToScreen(view, { x: f.x1, z: f.z1 });
    const b = laneToScreen(view, { x: f.x2, z: f.z2 });
    const wall = f.x1 === f.x2;
    if (sheet) {
      // The lane's own tiles: one cell across, the surface's cell one tile tall and the
      // earth's under it, so what is drawn here is what the game draws.
      if (wall) {
        const top = Math.max(f.z1, f.z2);
        const low = Math.min(f.z1, f.z2);
        for (let z = top; z > low; z -= 32) {
          cell(sheet.cells.wall, f.x1 - 16, Math.max(low, z - 32), 32, Math.min(32, z - low), 0.95);
        }
        continue;
      }
      const lo = Math.min(f.x1, f.x2);
      const hi = Math.max(f.x1, f.x2);
      for (let x = lo; x < hi; x += 32) {
        const w = Math.min(32, hi - x);
        const z = f.z1 + ((f.z2 - f.z1) * (x - f.x1)) / (f.x2 - f.x1 || 1);
        cell(f.oneWay ? sheet.cells.plate : sheet.cells.surface, x, z, w, 32);
        cell(sheet.cells.under, x, z - 32, w, 32, 0.9);
      }
      continue;
    }
    ctx.strokeStyle = wall ? '#d4634a' : f.oneWay ? '#5fb0d4' : '#79c07a';
    ctx.lineWidth = Math.max(2, (wall ? 4 : 3) * view.zoom);
    ctx.setLineDash(f.oneWay ? [6, 5] : []);
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy);
    ctx.lineTo(b.sx, b.sy);
    ctx.stroke();
    ctx.setLineDash([]);
    // A wall shows which way is up with a small tick at its top.
    if (wall) {
      ctx.fillStyle = '#d4634a';
      const high = f.z1 > f.z2 ? a : b;
      ctx.fillRect(high.sx - 3, high.sy - 3, 6, 6);
    }
  }

  const rubber = brush.rubber;
  if (rubber) {
    const a = laneToScreen(view, rubber.from);
    const b = laneToScreen(view, rubber.to);
    ctx.strokeStyle = '#f0c000';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy);
    ctx.lineTo(b.sx, b.sy);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}
