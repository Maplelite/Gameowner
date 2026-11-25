import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { loadingScreenPlugin } from '../../tools/loading/vite-plugin.js';
import { serviceWorkerPlugin } from '../../tools/pwa/vite-plugin.js';
import { buildNumber } from '../client-web/build-number.js';

const server = process.env.MMORPG_SERVER ?? 'http://localhost:3000';

// One number for the worker, the loading screen, the page and build.json.
const build = buildNumber('build');

export default defineConfig(({ command }) => ({
  plugins: [
    react(),
    loadingScreenPlugin({
      name: 'KichiCreator<br>Editor',
      label: 'Loading KichiCreator Editor',
      build,
    }),
    // The service worker keeps only the shell (B9.3); VITE_SERVICE_WORKER=off leaves it out.
    ...(process.env.VITE_SERVICE_WORKER === 'off'
      ? []
      : [serviceWorkerPlugin({ app: 'editor', scope: '/editor/', build })]),
    {
      // The number goes beside the bundle, as the game's does: the page reads it fresh at its
      // start (B3.10c).
      name: 'editor-build',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'build.json', source: JSON.stringify({ build }) });
      },
    },
  ],
  define: { 'import.meta.env.VITE_CLIENT_BUILD': JSON.stringify(String(build)) },
  // Built, the editor is served at /editor/ beside the game, which serves the art the
  // editor asks for at /assets/lpc* (B9.0b); the bundle goes in bundle/, as the game's does.
  base: command === 'build' ? '/editor/' : '/',
  publicDir: command === 'build' ? false : '../client-web/public',
  build: { assetsDir: 'bundle' },
  // Bundled at startup, so the first page load is not reloaded when they are discovered.
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react/jsx-runtime',
      'react/jsx-dev-runtime',
      'three',
    ],
  },
  server: {
    port: 5174,
    // Server assets by content hash; the game's own art (client-web public/assets/lpc*) is
    // served from its folder so the previewer draws with it.
    proxy: { '/api': server, '^/assets/[0-9a-f]{64}': server },
  },
}));
