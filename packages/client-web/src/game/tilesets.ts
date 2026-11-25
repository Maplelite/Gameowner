import { mergeTilesets, type AtlasPlace, type Tileset } from '@mmorpg/render-core';
import type { MapPayload } from './content.js';

/** The tilesets a map payload lists, in order; null is the starter tileset. */
export function payloadTilesets(payload: MapPayload): NonNullable<MapPayload['tilesets']> {
  return payload.tilesets ?? [payload.tileset ?? null];
}

/** What draws an image onto the shared atlas; the canvas's own context fits. */
export interface AtlasContext {
  imageSmoothingEnabled: boolean;
  drawImage(
    image: CanvasImageSource,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ): void;
}

/** Draws each tileset's image where the shared atlas keeps it (pixels stay square). */
export function drawAtlas(
  ctx: AtlasContext,
  images: { image: CanvasImageSource; width: number; height: number }[],
  places: AtlasPlace[],
): void {
  ctx.imageSmoothingEnabled = false;
  images.forEach((img, i) => {
    const at = places[i]!;
    ctx.drawImage(img.image, 0, 0, img.width, img.height, at.x, at.y, at.width, at.height);
  });
}

/** One atlas image for a map's tilesets and the tileset that reads it. */
export function composeAtlas(
  sets: Tileset[],
  images: { image: CanvasImageSource; width: number; height: number }[],
): { tileset: Tileset; canvas: HTMLCanvasElement } {
  const merged = mergeTilesets(sets);
  const canvas = document.createElement('canvas');
  canvas.width = merged.tileset.columns * merged.tileset.cellPx;
  canvas.height = merged.tileset.rows * merged.tileset.cellPx;
  drawAtlas(canvas.getContext('2d')!, images, merged.places);
  return { tileset: merged.tileset, canvas };
}
