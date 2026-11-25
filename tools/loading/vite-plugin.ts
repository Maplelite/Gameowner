import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/**
 * The loading screen of the game and the editor (B3.10c), the design of Painter's: the logo,
 * the name, the track with the walking mascot above a bar, one status line and the version.
 * The mascot and the logo are Kichi the tuxedo cat, cut from the credited frames in
 * assets/brand/kichi (shown whole, scaled by whole numbers, `image-rendering: pixelated`,
 * never drawn in code). The build puts the markup and the style into the app's index.html, so
 * it is on screen before any script loads, and copies the frames (and the font) to
 * `brand/` beside the bundle, with their credit in `brand/CREDITS.md`.
 */
export interface LoadingScreenOptions {
  /** The name under the logo, as HTML (a line break is `<br>`); empty until the app knows it. */
  name: string;
  /** What a screen reader hears while it shows. */
  label: string;
  /** The build number, shown as the version on a production build. */
  build: number;
  /**
   * The localStorage key of the player's own light, dark or device choice (the game keeps
   * it); read by a tiny inline script before the first paint, so the screen matches the
   * game. With no stored value the game's default (dark) applies. The editor has none.
   */
  colorModeKey?: string;
}

const FROM = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Where each file of `brand/` comes from. */
const FILES: Record<string, string> = {
  'kichi/Tuxedo-Idle.png': FROM('../../assets/brand/kichi/Tuxedo-Idle.png'),
  'kichi/Tuxedo-Run.png': FROM('../../assets/brand/kichi/Tuxedo-Run.png'),
  'font/press-start-2p-latin-400-normal.woff2': FROM(
    '../../packages/painter/assets/app/font/press-start-2p-latin-400-normal.woff2',
  ),
  'font/OFL.txt': FROM('../../packages/painter/assets/app/font/OFL.txt'),
};

export const BRAND_CREDITS = `# Loading screen art

Kichi the cat, the KichiCreator mascot: \`kichi/Tuxedo-Idle.png\` and \`kichi/Tuxedo-Run.png\` are
from **Black Tuxedo Cat Sprites with Animations** (the free version) by **Carysaurus**,
https://carysaurus.itch.io/black-tuxedo-cat-sprites, unchanged (copied by the build from
assets/brand/kichi, whose CREDITS.md has the licence). Shown only as KichiCreator's own mascot.
"Kichi the cat: Black Tuxedo Cat Sprites by Carysaurus (carysaurus.itch.io)".

The name is set in **Press Start 2P** (\`font/press-start-2p-latin-400-normal.woff2\`, from npm
\`@fontsource/press-start-2p\`), Copyright 2012 The Press Start 2P Project Authors, SIL Open Font
License 1.1 (\`font/OFL.txt\`), used unmodified.
`;

/** The style of the loading screen; `brand` is the folder's address (with its base). */
export function loadingScreenCss(brand: string): string {
  const cat = `${brand}kichi/`;
  return `
    /* The loading screen (B3.10c), here so it shows before anything else loads. */
    @font-face { font-family: KCPixel; src: url(${brand}font/press-start-2p-latin-400-normal.woff2) format('woff2'); font-display: swap; }
    #splash { animation: kc-giveup 0s 20s forwards; position: fixed; inset: 0; z-index: 1000; display: grid; place-items: center; box-sizing: border-box; overflow: hidden; background: #1b1f2a; color: #e8e8ee; transition: opacity .35s; }
    #splash.gone { opacity: 0; pointer-events: none; }
    #splash * { box-sizing: border-box; }
    .splash-box { display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 24px; max-width: 100%; }
    .splash-logo { width: 96px; height: 96px; border-radius: 24px; image-rendering: pixelated; background: #2a3040 url(${cat}Tuxedo-Idle.png) 0 0 / 1152px 96px no-repeat; box-shadow: 0 0 0 2px #e7c35a33, 0 8px 30px #0006; }
    .splash-name { font: 14px/1.6 KCPixel, monospace; letter-spacing: 1px; text-align: center; max-width: 90vw; overflow-wrap: anywhere; min-height: 1.6em; }
    .splash-track { position: relative; width: min(320px, 80vw); height: 108px; }
    .splash-cat { position: absolute; left: 0; bottom: 20px; width: 96px; height: 96px; animation: kc-cross 3.2s ease-in-out infinite alternate; }
    .splash-cat-art { width: 100%; height: 100%; image-rendering: pixelated; background: url(${cat}Tuxedo-Run.png) 0 0 / 576px 96px no-repeat; animation: kc-walk .6s steps(6) infinite, kc-face 6.4s steps(1) infinite; }
    /* The bound of last resort, in the style alone: if no script ever runs (the bundle is gone
       or throws), the screen leaves by itself and the page shows. */
    @keyframes kc-giveup { to { visibility: hidden; pointer-events: none; } }
    @keyframes kc-walk { to { background-position-x: -576px; } }
    @keyframes kc-cross { from { left: 0; } to { left: calc(100% - 96px); } }
    @keyframes kc-face { 0% { transform: scaleX(1); } 50% { transform: scaleX(-1); } }
    @keyframes kc-fill { from { width: 8%; } to { width: 88%; } }
    .splash-bar { position: absolute; left: 0; right: 0; bottom: 0; height: 14px; border: 3px solid currentColor; image-rendering: pixelated; padding: 2px; }
    .splash-fill { height: 100%; width: 8%; background: repeating-linear-gradient(90deg, #5fd38d 0 8px, transparent 8px 10px); transition: width .3s steps(8); animation: kc-fill 8s steps(20) forwards; }
    .splash-status { font: 10px/1.6 KCPixel, monospace; opacity: .8; min-height: 1.6em; text-align: center; max-width: 90vw; }
    .splash-version { font: 11px system-ui, sans-serif; opacity: .45; min-height: 1.4em; }
    @media (prefers-color-scheme: light) { html:not([data-splash-theme]) #splash { background: #e6e7ec; color: #1d1e26; } html:not([data-splash-theme]) .splash-logo { background-color: #d3d6df; } }
    html[data-splash-theme="light"] #splash { background: #e6e7ec; color: #1d1e26; }
    html[data-splash-theme="light"] .splash-logo { background-color: #d3d6df; }
    /* A short screen (a phone on its side): the same parts at the frames' own size. */
    @media (max-height: 520px) {
      .splash-box { gap: 8px; padding: 12px; }
      .splash-logo { width: 48px; height: 48px; border-radius: 12px; background-size: 576px 48px; }
      .splash-name { font-size: 11px; }
      .splash-track { height: 64px; }
      .splash-cat { width: 48px; height: 48px; bottom: 17px; }
      .splash-cat-art { background-size: 288px 48px; animation-name: kc-walk1, kc-face; }
      @keyframes kc-walk1 { to { background-position-x: -288px; } }
      @keyframes kc-cross { from { left: 0; } to { left: calc(100% - 48px); } }
      .splash-status { font-size: 9px; }
    }
    @media (prefers-reduced-motion: reduce) {
      #splash { transition: none; }
      .splash-cat { animation: none; left: calc(50% - 48px); }
      .splash-cat-art { animation: none; }
      .splash-fill { animation: none; transition: none; }
    }
    @media (prefers-reduced-motion: reduce) and (max-height: 520px) {
      .splash-cat { left: calc(50% - 24px); }
    }
  `;
}

/** The inline script that follows the player's own light or dark choice (the game's). */
export function colorModeScript(key: string): string {
  return `try{var m=localStorage.getItem(${JSON.stringify(key)});if(m===null)m='dark';if(m==='light'||m==='dark')document.documentElement.setAttribute('data-splash-theme',m)}catch(e){}`;
}

/** The markup of the loading screen: it needs no script to show. */
export function loadingScreenHtml(options: LoadingScreenOptions, dev: boolean): string {
  return `<div id="splash" role="status" aria-live="polite" aria-label="${options.label}">
      <div class="splash-box">
        <div class="splash-logo" aria-hidden="true"></div>
        <div class="splash-name">${options.name}</div>
        <div class="splash-track" aria-hidden="true">
          <div class="splash-cat"><div class="splash-cat-art"></div></div>
          <div class="splash-bar"><div class="splash-fill"></div></div>
        </div>
        <div class="splash-status">Loading…</div>
        <div class="splash-version">${dev ? '' : `Build ${options.build}`}</div>
      </div>
    </div>`;
}

/** Vite plugin: the loading screen in index.html, and its files beside the bundle. */
export function loadingScreenPlugin(options: LoadingScreenOptions): Plugin {
  let base = '/';
  let dev = true;
  return {
    name: 'loading-screen',
    configResolved(config) {
      base = config.base.endsWith('/') ? config.base : `${config.base}/`;
      dev = config.command === 'serve';
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const script = options.colorModeKey
          ? `<script>${colorModeScript(options.colorModeKey)}</script>\n  `
          : '';
        const style = `${script}<style>${loadingScreenCss(`${base}brand/`)}</style>`;
        const markup = loadingScreenHtml(options, dev);
        return html
          .replace(/<\/head>/i, () => `${style}\n  </head>`)
          .replace(/<body[^>]*>/i, (m) => `${m}\n    ${markup}`);
      },
    },
    configureServer(server) {
      server.middlewares.use(`${base}brand/`, (req, res, next) => {
        const name = decodeURIComponent((req.url ?? '').split('?')[0]!.replace(/^\//, ''));
        const file = FILES[name];
        if (!file) return next();
        res.setHeader('content-type', name.endsWith('.png') ? 'image/png' : 'font/woff2');
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const [name, file] of Object.entries(FILES)) {
        this.emitFile({ type: 'asset', fileName: `brand/${name}`, source: readFileSync(file) });
      }
      this.emitFile({ type: 'asset', fileName: 'brand/CREDITS.md', source: BRAND_CREDITS });
    },
  };
}
