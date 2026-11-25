import { useEffect, useMemo, useRef } from 'react';
import { tileCell, type Tileset } from '@mmorpg/render-core';
import { tileRef } from '@mmorpg/shared';
import type { MapDocument } from './document.js';
import type { View } from './MapCanvas.js';

/** The average colour of every tile in the tileset, for one pixel per tile. */
function tileColors(
  tiles: HTMLCanvasElement,
  tileset: Tileset,
): Map<number, [number, number, number]> {
  const out = new Map<number, [number, number, number]>();
  const ctx = tiles.getContext('2d');
  if (!ctx) return out;
  const c = tileset.cellPx;
  const ids: number[] = [];
  const parts = tileset.parts ?? [{ columns: tileset.columns, rows: tileset.rows }];
  parts.forEach((part, set) => {
    for (let cell = 1; cell <= part.columns * part.rows; cell++) ids.push(tileRef(set, cell));
  });
  for (const id of ids) {
    const at = tileCell(tileset, id);
    if (!at) continue;
    const data = ctx.getImageData(at.col * c, at.row * c, c, c).data;
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    for (let p = 0; p < data.length; p += 4) {
      if (data[p + 3]! < 128) continue;
      r += data[p]!;
      g += data[p + 1]!;
      b += data[p + 2]!;
      n++;
    }
    if (n) out.set(id, [r / n, g / n, b / n]);
  }
  return out;
}

/**
 * The whole map at one pixel per tile, shaded by height, with the visible area marked.
 * A click centres the main view there.
 */
export function Minimap({
  doc,
  tileset,
  tiles,
  view,
  viewSize,
  onCenter,
}: {
  doc: MapDocument;
  tileset: Tileset;
  tiles: HTMLCanvasElement;
  view: View;
  /** The main canvas size in screen pixels. */
  viewSize: { width: number; height: number };
  onCenter(x: number, y: number): void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const colors = useMemo(() => tileColors(tiles, tileset), [tiles, tileset]);
  const g = doc.grid;

  useEffect(() => {
    let pending = 0;
    const draw = () => {
      pending = 0;
      const el = canvas.current;
      if (!el) return;
      el.width = g.size.width;
      el.height = g.size.height;
      const ctx = el.getContext('2d')!;
      const img = ctx.createImageData(g.size.width, g.size.height);
      for (let y = 0; y < g.size.height; y++) {
        for (let x = 0; x < g.size.width; x++) {
          const id = g.tile('ground1', x, y) || g.tile('ground0', x, y);
          const [r, gr, b] = colors.get(id) ?? [42, 46, 56];
          const shade = 0.75 + Math.min(0.5, g.heightAt(x, y) / 200);
          const o = (y * g.size.width + x) * 4;
          img.data[o] = Math.min(255, r * shade);
          img.data[o + 1] = Math.min(255, gr * shade);
          img.data[o + 2] = Math.min(255, b * shade);
          img.data[o + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    };
    draw();
    const off = doc.onChange(() => {
      if (!pending) pending = requestAnimationFrame(draw);
    });
    return () => {
      off();
      cancelAnimationFrame(pending);
    };
  }, [doc, colors, g]);

  const ts = g.size.tileSize;
  const scale = 160 / Math.max(g.size.width, g.size.height);
  const box = {
    left: (view.x / ts) * scale,
    top: (view.y / ts) * scale,
    width: (viewSize.width / view.zoom / ts) * scale,
    height: (viewSize.height / view.zoom / ts) * scale,
  };
  return (
    <div className="minimap" style={{ width: g.size.width * scale, height: g.size.height * scale }}>
      <canvas
        ref={canvas}
        aria-label="Minimap"
        style={{ width: '100%', height: '100%' }}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          onCenter(((e.clientX - r.left) / scale) * ts, ((e.clientY - r.top) / scale) * ts);
        }}
      />
      <div className="minimap-view" style={box} />
    </div>
  );
}
