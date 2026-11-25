import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { loadingScreenPlugin } from '../../tools/loading/vite-plugin.js';
import { serviceWorkerPlugin } from '../../tools/pwa/vite-plugin.js';
import { buildNumber } from './build-number.js';

const server = process.env.MMORPG_SERVER ?? 'http://localhost:3000';

export default defineConfig(({ command }) => {
  const build = buildNumber(command);
  return {
    // A GitHub Pages project site is served under /<repo>/; a user site at the root.
    base: process.env.VITE_BASE ?? '/',
    plugins: [
      react(),
      // The loading screen is in index.html, Kichi walking over the bar (B3.10c); the game's
      // name is added once the server's manifest says it.
      loadingScreenPlugin({
        name: '',
        label: 'Loading',
        build,
        // The player's own light or dark choice (settings.ts keeps it under this key).
        colorModeKey: 'mmorpg:ui.color_mode',
      }),
      // The service worker keeps only the shell (B9.3); VITE_SERVICE_WORKER=off leaves it out.
      ...(process.env.VITE_SERVICE_WORKER === 'off'
        ? []
        : [serviceWorkerPlugin({ app: 'game', scope: '/', build, leave: ['/editor/'] })]),
      {
        // The number goes beside the bundle, for whoever raises the oldest build allowed.
        name: 'client-build',
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'build.json',
            source: JSON.stringify({ build }),
          });
        },
      },
    ],
    define: { 'import.meta.env.VITE_CLIENT_BUILD': JSON.stringify(String(build)) },
    // main.tsx awaits the art manifest at the top level. The bundle goes in bundle/, not
    // assets/: the server answers /assets/<name> from its content assets (B9.0b), and the
    // game's own art keeps public/assets/lpc*.
    build: { target: 'es2022', assetsDir: 'bundle' },
    server: {
      port: 5173,
      proxy: {
        '/api': server,
        // Server assets by content hash; the client's own art (public/assets/lpc*) stays local.
        '^/assets/[0-9a-f]{64}': server,
        '/healthz': server,
        '/ws': { target: server.replace(/^http/, 'ws'), ws: true },
      },
    },
  };
});
