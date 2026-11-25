/**
 * The fonts a theme can pick (B4.10): the system's own, and the open-licence fonts the game
 * ships, credited in `packages/client-web/public/fonts/<folder>/CREDITS.md`. Each file is a
 * `@font-face` the page declares, so a font downloads only when a theme uses it.
 */
export interface FontFile {
  /** The file under `/fonts/<folder>/`. */
  file: string;
  format: 'woff2' | 'truetype';
  /** `400`, `700` or a range such as `400 700`. */
  weight: string;
}

export interface Font {
  id: string;
  name: string;
  /** The CSS family name the file declares; absent for the system font. */
  family?: string;
  /** The folder under `/fonts/`. */
  folder?: string;
  files: FontFile[];
  /** CSS stack after the family. */
  fallback: string;
}

export const FONTS: readonly Font[] = [
  {
    id: 'system',
    name: 'System',
    files: [],
    fallback: 'system-ui, sans-serif',
  },
  {
    id: 'pixelify-sans',
    name: 'Pixelify Sans',
    family: 'Pixelify Sans',
    folder: 'pixelify-sans',
    files: [{ file: 'PixelifySans.ttf', format: 'truetype', weight: '400 700' }],
    fallback: 'system-ui, sans-serif',
  },
  {
    id: 'press-start-2p',
    name: 'Press Start 2P',
    family: 'Press Start 2P',
    folder: 'press-start-2p',
    files: [{ file: 'press-start-2p-latin-400-normal.woff2', format: 'woff2', weight: '400' }],
    fallback: 'monospace',
  },
  {
    id: 'silkscreen',
    name: 'Silkscreen',
    family: 'Silkscreen',
    folder: 'silkscreen',
    files: [
      { file: 'silkscreen-latin-400-normal.woff2', format: 'woff2', weight: '400' },
      { file: 'silkscreen-latin-700-normal.woff2', format: 'woff2', weight: '700' },
    ],
    fallback: 'monospace',
  },
  {
    id: 'atkinson-hyperlegible',
    name: 'Atkinson Hyperlegible',
    family: 'Atkinson Hyperlegible',
    folder: 'atkinson-hyperlegible',
    files: [
      { file: 'atkinson-hyperlegible-latin-400-normal.woff2', format: 'woff2', weight: '400' },
      { file: 'atkinson-hyperlegible-latin-700-normal.woff2', format: 'woff2', weight: '700' },
    ],
    fallback: 'system-ui, sans-serif',
  },
  {
    id: 'lora',
    name: 'Lora',
    family: 'Lora',
    folder: 'lora',
    files: [{ file: 'lora-latin-wght-normal.woff2', format: 'woff2', weight: '400 700' }],
    fallback: 'Georgia, serif',
  },
];

export const FONT_IDS = FONTS.map((f) => f.id);
export const DEFAULT_TITLE_FONT = 'pixelify-sans';
export const DEFAULT_READ_FONT = 'system';

export function fontOf(id: string, fallback: string): Font {
  return FONTS.find((f) => f.id === id) ?? FONTS.find((f) => f.id === fallback)!;
}

/** The CSS `font-family` value for a font. */
export function familyOf(font: Font): string {
  return font.family ? `'${font.family}', ${font.fallback}` : font.fallback;
}

/**
 * The `@font-face` rules for every shipped font; `urlOf` says where a page serves a font's
 * file (the game from `/fonts/`, the editor from its own bundle).
 */
export function fontFaceCss(urlOf: (font: Font, file: FontFile) => string): string {
  return FONTS.flatMap((f) =>
    f.files.map(
      (file) =>
        `@font-face { font-family: '${f.family}'; src: url('${urlOf(f, file)}') format('${file.format}'); font-weight: ${file.weight}; font-display: swap; }`,
    ),
  ).join('\n');
}
