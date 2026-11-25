import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { PNG } from 'pngjs';
import type { ArtPackCredit, MapObjectArt, ObjectAtlas, PixelRect } from '@mmorpg/shared';
import { readPack, type PackInfo } from './packs.js';

/**
 * Builds an object atlas from credited art packs (B2.13): trees, rocks, lamps and stalls
 * cut from the packs' sheets. LPC objects carry their shadow in the image, drawn in
 * translucent black: pixels below SOLID alpha are shadow and go to a flat ground image;
 * the rest is the object, standing on the lowest row it reaches.
 */
export interface ObjectRecipe {
  name: string;
  /** Atlas width in pixels; objects are packed in rows. */
  width: number;
  /** Object id to its source: a pack folder, a file in it, and a rectangle around it. */
  objects: Record<
    string,
    {
      label: string;
      kind: string;
      pack: string;
      file: string;
      x: number;
      y: number;
      w: number;
      h: number;
      flat?: boolean;
      /** The part that glows, in the source image's pixels, and how strongly (B2.17). */
      glow?: PixelRect & { strength: number };
      light?: MapObjectArt['light'];
      shaft?: MapObjectArt['shaft'];
    }
  >;
}

const SOLID = 200;
/** Space between cells, so nearest sampling never picks up a neighbour. */
const GAP = 2;

class Image {
  constructor(
    readonly width: number,
    readonly height: number,
    readonly data: Buffer = Buffer.alloc(width * height * 4),
  ) {}

  alpha(x: number, y: number): number {
    return this.data[(y * this.width + x) * 4 + 3]!;
  }

  /** A copy of a rectangle, keeping only the pixels `keep` accepts. */
  crop(r: PixelRect, keep: (alpha: number) => boolean = () => true): Image {
    const out = new Image(r.w, r.h);
    for (let y = 0; y < r.h; y++) {
      for (let x = 0; x < r.w; x++) {
        const si = ((r.y + y) * this.width + r.x + x) * 4;
        if (keep(this.data[si + 3]!)) this.data.copy(out.data, (y * r.w + x) * 4, si, si + 4);
      }
    }
    return out;
  }

  /** The smallest rectangle holding every pixel that is not fully transparent. */
  bounds(): PixelRect | undefined {
    let x0 = this.width;
    let y0 = this.height;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (this.alpha(x, y) === 0) continue;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    }
    return x1 < 0 ? undefined : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }
}

interface Cut {
  id: string;
  art: Omit<MapObjectArt, 'sprite' | 'shadow' | 'glow'>;
  sprite: Image;
  shadow?: Image;
  /** The glow, in the cut sprite's pixels. */
  glow?: PixelRect & { strength: number };
}

/** Splits an object's image into its upright part and its shadow, and finds its foot. */
function cut(id: string, image: Image, spec: ObjectRecipe['objects'][string]): Cut {
  const { label, kind, pack, flat } = spec;
  const trimmed = image.bounds();
  if (!trimmed) throw new Error(`object ${id}: the rectangle is empty`);
  const whole = image.crop(trimmed);
  const lights = {
    ...(spec.light ? { light: spec.light } : {}),
    ...(spec.shaft ? { shaft: spec.shaft } : {}),
  };
  // The glow from the source image into the trimmed sprite's pixels.
  const glow = spec.glow && {
    x: spec.glow.x - spec.x - trimmed.x,
    y: spec.glow.y - spec.y - trimmed.y,
    w: spec.glow.w,
    h: spec.glow.h,
    strength: spec.glow.strength,
  };
  if (glow && (glow.x < 0 || glow.y < 0 || glow.x + glow.w > whole.width)) {
    throw new Error(`object ${id}: the glow is outside the object`);
  }
  if (flat) {
    const foot = { x: whole.width / 2, y: whole.height / 2 };
    if (glow && glow.y + glow.h > whole.height) {
      throw new Error(`object ${id}: the glow is outside the object`);
    }
    // A flat object keeps its glow and lights (a brazier in the floor, a glowing rug).
    return {
      id,
      art: { label, kind, pack, foot, flat: true, ...lights },
      sprite: whole,
      ...(glow ? { glow } : {}),
    };
  }
  let footY = 0;
  for (let y = 0; y < whole.height; y++) {
    for (let x = 0; x < whole.width; x++) if (whole.alpha(x, y) >= SOLID) footY = y + 1;
  }
  if (footY === 0) throw new Error(`object ${id}: no solid pixels`);
  // The foot is the middle of what touches the ground: the bottom rows of the trunk.
  let sum = 0;
  let n = 0;
  for (let y = Math.max(0, footY - 4); y < footY; y++) {
    for (let x = 0; x < whole.width; x++) {
      if (whole.alpha(x, y) >= SOLID) {
        sum += x;
        n++;
      }
    }
  }
  const foot = { x: Math.round(sum / n), y: footY };
  const all = { x: 0, y: 0, w: whole.width, h: whole.height };
  const sprite = whole.crop({ ...all, h: footY }, (a) => a >= SOLID);
  const shadow = whole.crop(all, (a) => a > 0 && a < SOLID);
  fillUnder(shadow);
  if (glow && glow.y + glow.h > footY) throw new Error(`object ${id}: the glow is below its foot`);
  return {
    id,
    art: { label, kind, pack, foot, ...lights },
    sprite,
    ...(shadow.bounds() ? { shadow } : {}),
    ...(glow ? { glow } : {}),
  };
}

/**
 * Fills the holes the object leaves in its shadow: the art draws the trunk over the
 * shadow, and laid flat the shadow no longer lines up with the trunk. Each row is filled
 * between its outermost shadow pixels, in the colour of the shadow to the left.
 */
function fillUnder(shadow: Image): void {
  const d = shadow.data;
  for (let y = 0; y < shadow.height; y++) {
    let first = -1;
    let last = -1;
    for (let x = 0; x < shadow.width; x++) {
      if (shadow.alpha(x, y) === 0) continue;
      if (first < 0) first = x;
      last = x;
    }
    for (let x = first + 1; x < last; x++) {
      const i = (y * shadow.width + x) * 4;
      if (d[i + 3] === 0) d.copy(d, i, i - 4, i);
    }
  }
}

/** Packs images into rows, tallest first; returns where each went and the atlas height. */
function packRows(images: Image[], width: number): { at: PixelRect[]; height: number } {
  const order = images.map((_, i) => i).sort((a, b) => images[b]!.height - images[a]!.height);
  const at: PixelRect[] = [];
  let x = 0;
  let y = 0;
  let rowH = 0;
  for (const i of order) {
    const img = images[i]!;
    if (img.width > width) throw new Error(`an image ${img.width} wide does not fit in ${width}`);
    if (x + img.width > width) {
      x = 0;
      y += rowH + GAP;
      rowH = 0;
    }
    at[i] = { x, y, w: img.width, h: img.height };
    x += img.width + GAP;
    rowH = Math.max(rowH, img.height);
  }
  return { at, height: y + rowH };
}

const credit = (p: PackInfo): ArtPackCredit => ({
  title: p.title,
  url: p.url,
  authors: p.authors,
  licenses: p.licenses,
  ...(p.attribution ? { attribution: p.attribution } : {}),
});

export async function buildObjects(
  recipe: ObjectRecipe,
  packsDir: string,
  outDir: string,
): Promise<ObjectAtlas> {
  const packs: Record<string, PackInfo> = {};
  const images = new Map<string, Image>();
  const cuts: Cut[] = [];
  for (const [id, spec] of Object.entries(recipe.objects)) {
    packs[spec.pack] ??= await readPack(join(packsDir, spec.pack));
    if (!packs[spec.pack]!.files.includes(spec.file)) {
      throw new Error(`object ${id}: ${spec.file} is not listed in ${spec.pack}/pack.json`);
    }
    const key = `${spec.pack}/${spec.file}`;
    let source = images.get(key);
    if (!source) {
      const png = PNG.sync.read(await readFile(join(packsDir, spec.pack, spec.file)));
      source = new Image(png.width, png.height, png.data);
      images.set(key, source);
    }
    if (spec.x + spec.w > source.width || spec.y + spec.h > source.height) {
      throw new Error(`object ${id}: ${spec.x},${spec.y} ${spec.w}x${spec.h} is outside ${key}`);
    }
    cuts.push(cut(id, source.crop(spec), spec));
  }
  const cells = cuts.flatMap((c) => (c.shadow ? [c.sprite, c.shadow] : [c.sprite]));
  const { at, height } = packRows(cells, recipe.width);
  const atlasPng = new PNG({ width: recipe.width, height });
  const objects: Record<string, MapObjectArt> = {};
  let cell = 0;
  for (const c of cuts) {
    const place = (img: Image): PixelRect => {
      const r = at[cell++]!;
      for (let y = 0; y < img.height; y++) {
        img.data.copy(
          atlasPng.data,
          ((r.y + y) * recipe.width + r.x) * 4,
          y * img.width * 4,
          (y + 1) * img.width * 4,
        );
      }
      return r;
    };
    const sprite = place(c.sprite);
    objects[c.id] = {
      ...c.art,
      sprite,
      ...(c.shadow ? { shadow: place(c.shadow) } : {}),
      ...(c.glow ? { glow: { ...c.glow, x: sprite.x + c.glow.x, y: sprite.y + c.glow.y } } : {}),
    };
  }
  const atlas: ObjectAtlas = {
    version: 1,
    name: recipe.name,
    width: recipe.width,
    height,
    objects,
    packs: Object.fromEntries(Object.entries(packs).map(([slug, p]) => [slug, credit(p)])),
  };
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, `${recipe.name}.png`), PNG.sync.write(atlasPng));
  await writeFile(join(outDir, `${recipe.name}.json`), `${JSON.stringify(atlas, null, 2)}\n`);
  // The packs' own credit files travel with the art built from them.
  const creditFiles: string[] = [];
  for (const [slug, p] of Object.entries(packs)) {
    for (const f of p.creditFiles ?? []) {
      const to = join('credits', slug, f);
      await mkdir(dirname(join(outDir, to)), { recursive: true });
      await copyFile(join(packsDir, slug, f), join(outDir, to));
      creditFiles.push(to);
    }
  }
  await writeFile(join(outDir, 'CREDITS.md'), objectCredits(atlas, creditFiles));
  return atlas;
}

/** The artists, licenses and sources of every pack the atlas uses, object by object. */
export function objectCredits(atlas: ObjectAtlas, creditFiles: string[] = []): string {
  const lines = [
    `# Object credits: ${atlas.name}`,
    '',
    'Built by `tools/lpc/objects.ts` from the packs below; each object names its pack in',
    `\`${atlas.name}.json\`. The art keeps its licenses; changed art stays under the same license.`,
    'Do not edit this file by hand.',
    '',
  ];
  for (const [slug, p] of Object.entries(atlas.packs).sort(([a], [b]) => a.localeCompare(b))) {
    const used = Object.values(atlas.objects)
      .filter((o) => o.pack === slug)
      .map((o) => o.label);
    lines.push(`## ${p.title}`, '');
    lines.push(`- **${p.authors.join(', ')}** (${p.licenses.join(', ')})`);
    lines.push(`  - ${p.url}`);
    if (p.attribution) lines.push(`  - ${p.attribution}`);
    const files = creditFiles.filter((f) => f.startsWith(`credits/${slug}/`));
    if (files.length > 0)
      lines.push(`  - Credit files: ${files.map((f) => `\`${f}\``).join(', ')}`);
    lines.push(`  - Used for: ${[...new Set(used)].join(', ')}`, '');
  }
  return lines.join('\n');
}
