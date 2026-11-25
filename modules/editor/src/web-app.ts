import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';

/**
 * The game and the editor as apps a phone installs from its browser (B9.3): the web app
 * manifest of each, built from the game's settings, and the app icons, made from one square
 * picture the owner picks in the asset library. Plain functions, so tests call them
 * directly; the routes that serve them are in index.ts.
 */

import {
  FALLBACK_COLOURS,
  ICON_PROBLEMS,
  MASKABLE_SCALE,
  MAX_ICON_SIDE,
  MIN_ICON_SIDE,
  iconProblem,
  shortNameOf,
  type AppColours,
} from './app-icon-rules.js';

export {
  FALLBACK_COLOURS,
  ICON_PROBLEMS,
  MASKABLE_SCALE,
  MAX_ICON_SIDE,
  MIN_ICON_SIDE,
  iconProblem,
  shortNameOf,
};
export type { AppColours };

export type AppKind = 'game' | 'editor';

/** The sizes the stores and phones ask for, by file name. */
export const ICON_FILES = {
  '192.png': { size: 192, purpose: 'any' },
  '512.png': { size: 512, purpose: 'any' },
  'maskable-512.png': { size: 512, purpose: 'maskable' },
  // iPhone and iPad take no manifest icon: the page links this one (apple-touch-icon).
  'apple-touch-icon.png': { size: 180, purpose: 'apple' },
} as const;
export type IconFile = keyof typeof ICON_FILES;
export const isIconFile = (name: string): name is IconFile => Object.hasOwn(ICON_FILES, name);

/** What the settings hold about the apps (editor settings, `app*`). */
export interface AppSettings {
  appName: string;
  appShortName: string;
  appIcon: string;
  appThemeColour: string;
  appBackgroundColour: string;
}

export const FALLBACK_NAME = 'KichiCreator';
const MAX_NAME = 45;

const ROOTS: Record<AppKind, string> = { game: '/', editor: '/editor/' };
/** Where the game is when the website is at `/` (W0w): the app starts and is scoped there. */
export const GAME_ROOT_WITH_WEBSITE = '/play/';

/** The colours to use: the ones set, else the theme's, else Classic's. */
export function coloursOf(settings: AppSettings, theme: AppColours | undefined): AppColours {
  const base = theme ?? FALLBACK_COLOURS;
  return {
    themeColour: settings.appThemeColour || base.themeColour,
    backgroundColour: settings.appBackgroundColour || base.backgroundColour,
  };
}

/** Changes when the engine makes icons differently or the default picture is replaced. */
export const ICON_VERSION = 'r1';

/** What changes when the icon does, so a URL that carries it never shows a stale icon. */
export function iconKey(settings: AppSettings, colours: AppColours): string {
  const picture = settings.appIcon ? settings.appIcon.slice(0, 12) : 'default';
  return `${picture}-${colours.backgroundColour.slice(1)}-${ICON_VERSION}`;
}

export const ICON_PATH = '/api/editor/app/icon/';
export const MANIFEST_PATH = '/api/editor/app/';

export interface Manifest {
  id: string;
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  display_override: string[];
  orientation?: string;
  theme_color: string;
  background_color: string;
  categories: string[];
  icons: { src: string; sizes: string; type: string; purpose: string }[];
}

/**
 * The manifest of the game (full screen, sideways: it is played that way) or the editor
 * (standalone, any way up). Names come from the settings, else the game's name; the editor
 * is "<game> Editor", short "Editor".
 */
export function buildManifest(input: {
  kind: AppKind;
  settings: AppSettings;
  gameName: string;
  theme?: AppColours;
  /** The website is at the front of the address, so the game is at /play/ (W0w; /client/ before 13 November). */
  website?: boolean;
}): Manifest {
  const { kind, settings } = input;
  const colours = coloursOf(settings, input.theme);
  const base = (settings.appName || input.gameName || FALLBACK_NAME).trim();
  const key = iconKey(settings, colours);
  const icon = (file: IconFile) => ({
    src: `${ICON_PATH}${file}?v=${key}`,
    sizes: `${ICON_FILES[file].size}x${ICON_FILES[file].size}`,
    type: 'image/png',
    purpose: ICON_FILES[file].purpose === 'maskable' ? 'maskable' : 'any',
  });
  const root = kind === 'game' && input.website ? GAME_ROOT_WITH_WEBSITE : ROOTS[kind];
  const game = kind === 'game';
  return {
    // The app's identity stays the same when the website moves the game to /play/, so a
    // phone's installed app takes the new start address instead of staying on the old one.
    id: ROOTS[kind],
    name: (game ? base : `${base} Editor`).slice(0, MAX_NAME),
    short_name: game ? settings.appShortName || shortNameOf(base) : 'Editor',
    start_url: root,
    scope: root,
    display: game ? 'fullscreen' : 'standalone',
    display_override: game ? ['fullscreen', 'standalone'] : ['standalone'],
    ...(game && { orientation: 'landscape' }),
    theme_color: colours.themeColour,
    background_color: colours.backgroundColour,
    categories: game ? ['games'] : ['productivity'],
    icons: [icon('192.png'), icon('512.png'), icon('maskable-512.png')],
  };
}

// ------------------------------------------------------------------------------- pictures

export interface Picture {
  width: number;
  height: number;
  /** RGBA, 8 bits each, straight (not premultiplied) alpha. */
  data: Uint8Array;
}

/** Reads a PNG; undefined when it is not one that decodes. */
export function readPicture(bytes: Uint8Array): Picture | undefined {
  try {
    const png = PNG.sync.read(Buffer.from(bytes));
    return { width: png.width, height: png.height, data: png.data };
  } catch {
    return undefined;
  }
}

/** `#rrggbb` as bytes; the fallback's background when it is not one. */
export function rgbOf(hex: string): [number, number, number] {
  const m =
    /^#([0-9a-f]{6})$/i.exec(hex) ?? /^#([0-9a-f]{6})$/i.exec(FALLBACK_COLOURS.backgroundColour)!;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * The picture at `size` by `size` pixels, averaging the covered source pixels (area
 * weights, alpha-weighted so a see-through edge keeps its colour). It is only ever made
 * smaller or the same: pictures are at least as big as the biggest icon.
 */
export function scalePicture(src: Picture, size: number): Picture {
  const out = new Uint8Array(size * size * 4);
  const ratioX = src.width / size;
  const ratioY = src.height / size;
  for (let y = 0; y < size; y++) {
    const y0 = y * ratioY;
    const y1 = y0 + ratioY;
    for (let x = 0; x < size; x++) {
      const x0 = x * ratioX;
      const x1 = x0 + ratioX;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let weight = 0;
      for (let sy = Math.floor(y0); sy < Math.min(src.height, Math.ceil(y1)); sy++) {
        const wy = Math.min(y1, sy + 1) - Math.max(y0, sy);
        for (let sx = Math.floor(x0); sx < Math.min(src.width, Math.ceil(x1)); sx++) {
          const w = wy * (Math.min(x1, sx + 1) - Math.max(x0, sx));
          const i = (sy * src.width + sx) * 4;
          const alpha = src.data[i + 3]! / 255;
          r += src.data[i]! * alpha * w;
          g += src.data[i + 1]! * alpha * w;
          b += src.data[i + 2]! * alpha * w;
          a += alpha * w;
          weight += w;
        }
      }
      const o = (y * size + x) * 4;
      if (a > 0) {
        out[o] = Math.round(r / a);
        out[o + 1] = Math.round(g / a);
        out[o + 2] = Math.round(b / a);
      }
      out[o + 3] = Math.round((a / weight) * 255);
    }
  }
  return { width: size, height: size, data: out };
}

/** Lays `top`, centred, over a `size` square of one colour. */
function onColour(top: Picture, size: number, rgb: [number, number, number]): Picture {
  const out = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    out[i * 4] = rgb[0];
    out[i * 4 + 1] = rgb[1];
    out[i * 4 + 2] = rgb[2];
    out[i * 4 + 3] = 255;
  }
  const inset = Math.floor((size - top.width) / 2);
  for (let y = 0; y < top.height; y++) {
    for (let x = 0; x < top.width; x++) {
      const from = (y * top.width + x) * 4;
      const to = ((y + inset) * size + x + inset) * 4;
      const a = top.data[from + 3]! / 255;
      for (let c = 0; c < 3; c++) {
        out[to + c] = Math.round(top.data[from + c]! * a + out[to + c]! * (1 - a));
      }
    }
  }
  return { width: size, height: size, data: out };
}

/**
 * One icon file from the picked picture. The plain icons keep the picture's see-through
 * parts. The maskable one has the picture at `MASKABLE_SCALE` in the middle of the
 * background colour, so any mask a phone cuts (circle, squircle) leaves it whole. The
 * apple one is opaque (an iPhone fills see-through parts with black) and full size.
 */
export function renderIcon(src: Picture, file: IconFile, background: string): Buffer {
  const { size, purpose } = ICON_FILES[file];
  let icon: Picture;
  if (purpose === 'any') icon = scalePicture(src, size);
  else if (purpose === 'apple') icon = onColour(scalePicture(src, size), size, rgbOf(background));
  else {
    const inner = Math.round(size * MASKABLE_SCALE) & ~1;
    icon = onColour(scalePicture(src, inner), size, rgbOf(background));
  }
  const png = new PNG({ width: size, height: size });
  png.data = Buffer.from(icon.data);
  return PNG.sync.write(png);
}

/** The picture a game has until its owner picks one (credited in assets/CREDITS.md). */
export function defaultIconBytes(): Buffer {
  return readFileSync(resolve(import.meta.dirname, '../assets/default-app-icon.png'));
}
