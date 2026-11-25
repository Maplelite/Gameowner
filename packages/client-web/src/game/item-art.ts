import {
  createPixelHeroesLibrary,
  lookIcon,
  partLayer,
  PIXEL_HEROES_PRESET,
  type Look,
  type PixelHeroesLibrary,
} from '@mmorpg/render-core';

const ART = `${import.meta.env.BASE_URL}assets/pixelheroes/`;

let rig: Promise<PixelHeroesLibrary | null> | undefined;

/** The character rig, loaded once for the pictures of what items wear. */
function library(): Promise<PixelHeroesLibrary | null> {
  rig ??= fetch(`${ART}heroes.json`)
    .then((res) => (res.ok ? res.json() : null))
    .then((data) =>
      data ? createPixelHeroesLibrary(data, PIXEL_HEROES_PRESET, { baseUrl: ART }) : null,
    )
    .catch(() => null);
  return rig;
}

/** A picture of what an item wears, and the square it sits in. */
export interface ItemPicture {
  url: string;
  side: number;
}

const pictures = new Map<string, Promise<ItemPicture | null>>();

/**
 * An item's picture, drawn from the art itself: the part an item wears, composed on the rig
 * and cut to the pixels it draws, so a sword's icon is that sword and not a body's frame.
 * Nothing is drawn in code; the pack's own block is taken. Null for a look the rig has no
 * art for (an item with no look, or one naming another pack).
 */
export function itemPicture(part: string): Promise<ItemPicture | null> {
  let picture = pictures.get(part);
  if (!picture) {
    pictures.set(part, (picture = draw(part)));
    // A part that failed (its sheet is missing) is asked for again next time.
    void picture.then((p) => p ?? pictures.delete(part));
  }
  return picture;
}

async function draw(part: string): Promise<ItemPicture | null> {
  if (!part) return null;
  const rig = await library();
  if (!rig) return null;
  const layer = partLayer(part, rig);
  if (!layer) return null;
  const look: Look = { [layer]: { part } };
  await rig.prepare(look);
  const icon = lookIcon(look, rig, PIXEL_HEROES_PRESET);
  if (!icon) return null;
  const side = Math.max(icon.width, icon.height);
  const art = document.createElement('canvas');
  art.width = icon.width;
  art.height = icon.height;
  const artCtx = art.getContext('2d');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext('2d');
  if (!artCtx || !ctx) return null;
  const image = artCtx.createImageData(icon.width, icon.height);
  image.data.set(icon.pixels);
  artCtx.putImageData(image, 0, 0);
  ctx.drawImage(art, Math.floor((side - icon.width) / 2), Math.floor((side - icon.height) / 2));
  return { url: canvas.toDataURL(), side };
}
