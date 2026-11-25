/**
 * The Pixel Heroes pack as data (Hippo Games, Unity): a ripped package is one folder per
 * asset GUID holding `pathname` (where it lived in the Unity project), `asset` (the file
 * itself, no extension) and `asset.meta` (Unity's metadata, which lists every sprite's name
 * and rect).
 *
 * Characters are layered: the same 48-frame layout for hair, armour, weapon and the rest,
 * 64 px frames, one direction (left is a flip). The meta is the source of truth for the
 * frame grid — the images are 576x928, which is not a whole number of 64 px rows, so a
 * computed grid would be wrong.
 */

/** One sprite in a sheet: Unity's name for it and its rect in the image. */
export interface SpriteFrame {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A part sheet: what it is, where it came from and the frames it holds. */
export interface PartEntry {
  /** The image's file name inside the pack (its GUID folder). */
  dir: string;
  /** The path it had in the Unity project, e.g. `Assets/.../Sprites/Hair/Hair9.png`. */
  path: string;
  /** The name a character wears it by, e.g. `Hair9`. */
  key: string;
  /** The paper-doll layer it is drawn on, e.g. `hair_front`. */
  layer: string;
  /** The category folder it came from, e.g. `Hair`. */
  category: string;
  frames: SpriteFrame[];
}

/**
 * The animations every part sheet holds, with the frame count the pack uses. Order matters:
 * a frame's index is `animation start + its number`, so these are read off the pack's own
 * names rather than assumed (see `animationOf`).
 */
export const ANIMATIONS = [
  'Idle',
  'Ready',
  'Run',
  'Crawl',
  'Climb',
  'Jump',
  'Push',
  'Jab',
  'Slash',
  'Shot',
  'Fire',
  'Block',
  'Death',
  'Roll',
  'Icon',
] as const;

export type AnimationName = (typeof ANIMATIONS)[number];

/**
 * Which paper-doll layer a pack category is drawn on. `PAPERDOLL_LAYERS` fixes the engine's
 * names; this is where the pack's folders meet them. Unknown categories are skipped rather
 * than guessed at.
 */
const LAYERS: Readonly<Record<string, string>> = {
  Body: 'body',
  Head: 'head',
  Hair: 'hair_front',
  Helmet: 'hat',
  Armor: 'torso',
  Bracers: 'hands',
  Gloves: 'hands',
  Boots: 'feet',
  Shoes: 'feet',
  Cape: 'cape_back',
  Shield: 'shield',
  Weapon: 'weapon_main',
  Accessory: 'accessory',
  Wings: 'wings',
  Tail: 'tail',
};

/** The path a `pathname` file holds: its first line, without the trailing marker line. */
export function originalPath(raw: string): string {
  const first = raw.split('\n')[0] ?? '';
  return first.replace(/\r/g, '').trim();
}

/**
 * Every sprite rect in a Unity `.meta`, in the order Unity lists them (the sheet's own
 * order). Matches the `name:` line with its `rect:` block that follows it; other keys
 * between them are skipped.
 */
const SPRITE =
  /name: (\S+)(?:\r?\n|.){0,120}?rect:\s*\r?\n\s*serializedVersion: \d+\s*\r?\n\s*x: (-?\d+)\s*\r?\n\s*y: (-?\d+)\s*\r?\n\s*width: (\d+)\s*\r?\n\s*height: (\d+)/g;

export function parseSpriteFrames(meta: string): SpriteFrame[] {
  const out: SpriteFrame[] = [];
  for (const m of meta.matchAll(SPRITE)) {
    out.push({ name: m[1]!, x: Number(m[2]), y: Number(m[3]), w: Number(m[4]), h: Number(m[5]) });
  }
  return out;
}

/** `Run_3` becomes `{ animation: 'Run', index: 3 }`; a name without a number is frame 0. */
export function animationOf(name: string): { animation: string; index: number } {
  const m = /^(.*?)_(\d+)$/.exec(name);
  return m ? { animation: m[1]!, index: Number(m[2]) } : { animation: name, index: 0 };
}

/** The frames of each animation in a sheet, by name, in index order. */
export function animationsOf(frames: readonly SpriteFrame[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const frame of frames) {
    const { animation, index } = animationOf(frame.name);
    out[animation] = Math.max(out[animation] ?? 0, index + 1);
  }
  return out;
}

/** The category folder a part came from (`Sprites/Hair/Hair9.png` is `Hair`). */
export function categoryOf(path: string): string | null {
  const m = /\/Sprites\/([^/]+)\//.exec(path);
  return m ? m[1]! : null;
}

/** The paper-doll layer for a part's path, or null when the pack holds something else. */
export function layerOf(path: string): string | null {
  const category = categoryOf(path);
  return category === null ? null : (LAYERS[category] ?? null);
}

/** The name a part is worn by: its file name without the extension. */
export function keyOf(path: string): string {
  const file = path.split('/').pop() ?? path;
  return file.replace(/\.[a-z0-9]+$/i, '');
}
