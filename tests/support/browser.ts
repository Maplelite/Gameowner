import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import type { Browser, BrowserType } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';

// playwright is pinned in the root package.json; CI installs its Chromium.
const require = createRequire(import.meta.url);

export async function launchBrowser(): Promise<Browser> {
  const { chromium } = require('playwright') as { chromium: BrowserType };
  // SwiftShader gives headless Chromium a software WebGL2 context.
  return chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
}

/**
 * A web app's dev server: `client-web` (the game) or `editor`. With a game server URL, its
 * API (and the client's WebSocket) go to that server.
 */
export async function startApp(
  app: 'client-web' | 'editor',
  gameServer?: string,
): Promise<{ url: string; close(): Promise<void> }> {
  const root = resolve(import.meta.dirname, `../../packages/${app}`);
  const server: ViteDevServer = await createServer({
    root,
    configFile: resolve(root, 'vite.config.ts'),
    server: {
      port: 0,
      host: '127.0.0.1',
      ...(gameServer && {
        proxy: {
          '/api': gameServer,
          // The key both apps' vite configs use, so this replaces their target; the
          // game's own art under /assets/lpc* stays local.
          '^/assets/[0-9a-f]{64}': gameServer,
          '/healthz': gameServer,
          '/ws': { target: gameServer.replace(/^http/, 'ws'), ws: true },
        },
      }),
    },
    logLevel: 'silent',
  });
  await server.listen();
  const address = server.httpServer!.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { url: `http://127.0.0.1:${port}/`, close: () => server.close() };
}

/** The game client's dev server. */
export function startClientWeb(gameServer?: string) {
  return startApp('client-web', gameServer);
}
