import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/**
 * The service worker and the offline page of a web app (B9.3), written into the build's
 * folder when `vite build` ends: `sw.js` (tools/pwa/service-worker.js with the build's
 * number and the list of the shell's files filled in) and `offline.html`. The shell is the
 * bundle's scripts and styles (`bundle/`), the fonts (`fonts/`) and the loading screen's art (`brand/`); nothing else is kept.
 */
export interface ServiceWorkerOptions {
  /** `game` or `editor`: the cache names start with it. */
  app: 'game' | 'editor';
  /** Where the app is served: `/` or `/editor/`. */
  scope: string;
  /** The build number: a new one makes a new cache. */
  build: number;
  /** Paths (under the scope) of other apps served inside it, which this one leaves alone. */
  leave?: string[];
}

/** `brand/` is the loading screen's art (tools/loading): it shows at once, offline too. */
export const SHELL_FOLDERS = ['bundle/', 'fonts/', 'brand/'];

const TEMPLATE = fileURLToPath(new URL('./service-worker.js', import.meta.url));

/** The sw.js text for a build. Exported for the tests, which run it. */
export function serviceWorkerSource(options: ServiceWorkerOptions, shell: string[]): string {
  const config = {
    app: options.app,
    scope: options.scope,
    build: String(options.build),
    shell: [...shell].sort(),
    folders: SHELL_FOLDERS,
    leave: options.leave ?? [],
  };
  return readFileSync(TEMPLATE, 'utf8').replace(
    /^const CONFIG = __PWA_CONFIG__;$/m,
    () => `const CONFIG = ${JSON.stringify(config)};`,
  );
}

export function offlinePage(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="dark light" />
    <title>Offline</title>
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 24px;
        box-sizing: border-box;
        font: 16px/1.5 system-ui, sans-serif;
        color: #e8ebf2;
        background: #0e1016;
        text-align: center;
      }
      @media (prefers-color-scheme: light) {
        body {
          color: #23201a;
          background: #f7f2e6;
        }
      }
      button {
        margin-top: 12px;
        min-height: 44px;
        padding: 8px 20px;
        font: inherit;
        border-radius: 6px;
        border: 1px solid currentColor;
        background: transparent;
        color: inherit;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>Cannot reach the server</h1>
      <p>Check your connection, then try again.</p>
      <button type="button" onclick="location.href = location.pathname.replace(/offline\\.html$/, '')">Try again</button>
    </main>
  </body>
</html>
`;
}

function listFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) listFiles(full, out);
    else if (!name.endsWith('.map')) out.push(full);
  }
  return out;
}

/** Vite plugin: writes sw.js and offline.html once the build's files are all in place. */
export function serviceWorkerPlugin(options: ServiceWorkerOptions): Plugin {
  let outDir = '';
  return {
    name: 'service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const shell = SHELL_FOLDERS.flatMap((folder) => listFiles(join(outDir, folder))).map(
        (file) => options.scope + relative(outDir, file).split(sep).join('/'),
      );
      writeFileSync(join(outDir, 'offline.html'), offlinePage());
      writeFileSync(join(outDir, 'sw.js'), serviceWorkerSource(options, shell));
    },
  };
}
