import { fontFaceCss } from '@mmorpg/module-themes/client';

/** The game's font files, from the game's own folder, bundled with the editor. */
const FILES = import.meta.glob('../../../client-web/public/fonts/*/*.{woff2,ttf}', {
  query: '?url',
  import: 'default',
  eager: true,
}) as Record<string, string>;

let declared = false;

/** Declares the game's fonts on this page, once, so the preview can set text in them. */
export function declareFonts(): void {
  if (declared) return;
  declared = true;
  const style = document.createElement('style');
  style.textContent = fontFaceCss((font, file) => {
    const url = FILES[`../../../client-web/public/fonts/${font.folder}/${file.file}`];
    return url ?? '';
  });
  document.head.append(style);
}
