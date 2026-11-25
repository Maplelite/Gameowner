import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  ANIMATIONS,
  animationOf,
  animationsOf,
  keyOf,
  layerOf,
  originalPath,
  parseSpriteFrames,
  type PartEntry,
  type SpriteFrame,
} from './catalog.js';

/**
 * `pnpm heroes:build`: the ripped Pixel Heroes pack becomes what the client loads —
 * `packages/client-web/public/assets/pixelheroes/<layer>/<name>.png` and a `heroes.json`
 * that says the frame size, the animations and which parts sit on which layer.
 *
 * The pack is read, never modified. Only the part images (64 px frames on the paper-doll
 * layers) are taken; the demo scenes, prefabs, scripts and the pack's own animation clips
 * are not needed.
 */

const root = resolve(import.meta.dirname, '../..');
const PACK = join(root, 'Pixel Hero Maker');
const OUT = join(root, 'packages', 'client-web', 'public', 'assets', 'pixelheroes');

interface ManifestPart {
  key: string;
  file: string;
  /**
   * Each animation's frames as `[x, y, w, h]` in sheet order, straight from the pack's
   * metadata. They are not a grid: the pack's own rects are off by a pixel in places
   * (`Slash_2` sits at x 129, not 128), so a computed grid would shear the sprite.
   */
  frames: Record<string, [number, number, number, number][]>;
}

interface Manifest {
  version: 1;
  source: string;
  frameSize: number;
  /** Right is drawn as it is; left is the same frame flipped. */
  directions: string[];
  /** Each animation's frame count, as the pack names them. */
  animations: Record<string, number>;
  /** Paper-doll layer to the parts that may be worn on it. */
  layers: Record<string, ManifestPart[]>;
}

function parts(): { entries: PartEntry[]; skipped: string[] } {
  const entries: PartEntry[] = [];
  const skipped: string[] = [];
  if (!existsSync(PACK)) return { entries, skipped };
  for (const dir of readdirSync(PACK)) {
    if (!statSync(join(PACK, dir)).isDirectory()) continue;
    const pathname = join(PACK, dir, 'pathname');
    const meta = join(PACK, dir, 'asset.meta');
    const asset = join(PACK, dir, 'asset');
    if (!existsSync(pathname) || !existsSync(meta) || !existsSync(asset)) continue;
    const path = originalPath(readFileSync(pathname, 'utf8'));
    const layer = layerOf(path);
    if (layer === null) {
      if (/\/Sprites\//.test(path)) skipped.push(path);
      continue;
    }
    // Only PNG bytes are part art; a meta-only folder has nothing to copy.
    const bytes = readFileSync(asset);
    if (bytes[0] !== 0x89 || bytes.subarray(1, 4).toString() !== 'PNG') continue;
    const frames = parseSpriteFrames(readFileSync(meta, 'utf8'));
    if (frames.length === 0) continue;
    entries.push({
      dir,
      path,
      key: keyOf(path),
      layer,
      category: /\/Sprites\/([^/]+)\//.exec(path)?.[1] ?? '',
      frames,
    });
  }
  return { entries, skipped };
}

/**
 * A part's rects per animation, in frame order (an out-of-order frame lands in its place),
 * with Unity's bottom-up y turned into the image's own top-down y. Unity measures a sprite
 * rect from the bottom of the texture, so a sheet read as a PNG needs `height - y - h`;
 * without it every row lands on the wrong pose and the last ones land on nothing.
 */
function framesByAnimation(
  frames: readonly SpriteFrame[],
  sheetHeight: number,
): Record<string, [number, number, number, number][]> {
  const out: Record<string, [number, number, number, number][]> = {};
  for (const frame of frames) {
    const { animation, index } = animationOf(frame.name);
    (out[animation] ??= [])[index] = [frame.x, sheetHeight - frame.y - frame.h, frame.w, frame.h];
  }
  return out;
}

/** The height of a PNG, read from its IHDR chunk (what the pixels will be laid out by). */
function pngHeight(bytes: Buffer): number {
  return bytes.readUInt32BE(20);
}

function main(): void {
  const { entries, skipped } = parts();
  if (entries.length === 0) {
    console.error(`no part sheets found under "${PACK}"`);
    process.exit(1);
  }
  mkdirSync(OUT, { recursive: true });

  const manifest: Manifest = {
    version: 1,
    source: 'Pixel Heroes (Hippo Games) — unity package extract',
    frameSize: 64,
    directions: ['right', 'left'],
    animations: {},
    layers: {},
  };
  const counts: Record<string, number> = {};
  for (const entry of entries) {
    const dir = join(OUT, entry.layer);
    mkdirSync(dir, { recursive: true });
    const file = `${entry.layer}/${entry.key}.png`;
    copyFileSync(join(PACK, entry.dir, 'asset'), join(OUT, file));
    (manifest.layers[entry.layer] ??= []).push({
      key: entry.key,
      file,
      frames: framesByAnimation(
        entry.frames,
        pngHeight(readFileSync(join(PACK, entry.dir, 'asset'))),
      ),
    });
    for (const [animation, count] of Object.entries(animationsOf(entry.frames))) {
      counts[animation] = Math.max(counts[animation] ?? 0, count);
    }
  }
  // The pack's own order, and only animations it actually holds.
  for (const animation of ANIMATIONS) {
    if (counts[animation] !== undefined) manifest.animations[animation] = counts[animation]!;
  }
  for (const layer of Object.keys(manifest.layers)) {
    manifest.layers[layer]!.sort((a, b) => a.key.localeCompare(b.key));
  }

  writeFileSync(join(OUT, 'heroes.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(
    join(OUT, 'CREDITS.md'),
    [
      '# Pixel Heroes',
      '',
      'Character art from **Pixel Heroes** by Hippo Games (pixel-fantasy.com), used through the',
      '`Pixel Hero Maker` Unity package in this repository.',
      '',
      'Generated by `pnpm heroes:build` from `tools/pixelheroes`: do not edit these files by hand.',
      '',
    ].join('\n'),
  );

  const layers = Object.entries(manifest.layers)
    .map(([layer, list]) => `${layer} ${list.length}`)
    .join(', ');
  console.log(`${entries.length} part sheets → ${relative(process.cwd(), OUT)}`);
  console.log(`layers: ${layers}`);
  console.log(
    `animations: ${Object.entries(manifest.animations)
      .map(([a, n]) => `${a}(${n})`)
      .join(' ')}`,
  );
  if (skipped.length > 0)
    console.log(`skipped ${skipped.length} sprites outside the paper-doll layers`);
}

main();
