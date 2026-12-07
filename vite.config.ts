import { defineConfig } from 'vite';

// Exact hostnames allowed to load the dev server, supplied at launch time
// (comma separated). Used for this VM's preview hostname; no wildcards.
const previewHosts = (process.env.PREVIEW_HOSTS ?? '')
  .split(',')
  .map((host) => host.trim())
  .filter(Boolean);

export default defineConfig({
  root: 'client',
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    allowedHosts: ['localhost', '127.0.0.1', ...previewHosts],
    fs: { allow: ['..'] },
    proxy: {
      '/ws': { target: 'http://127.0.0.1:3001', ws: true, changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
  },
});
