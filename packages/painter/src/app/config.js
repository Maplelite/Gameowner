// Deployment settings. A site that hosts KichiCreator Painter can put a
// `pixel-studio.config.json` beside index.html (see docs/embedding.md):
//
// {
//   "server": { "url": "/api/pixel-studio", "label": "My game" },
//   "embed":  { "allowedOrigins": ["https://editor.example.com"] },
//   "github": true
// }
//
// The page address can also name a server on the same site: ?server=/api/art&serverLabel=My%20game
export const config = {
  server: null, // { url, label }
  kichicreator: null, // { api: '/api', assets: '/assets', lpc: '/assets/lpc', editor: '/editor/', label }
  embed: { allowedOrigins: [] },
  github: true,
};

export async function loadConfig(fetchImpl = fetch, location = window.location) {
  try {
    const res = await fetchImpl(new URL('pixel-studio.config.json', location.href), { cache: 'no-cache' });
    if (res.ok) applyConfig(await res.json());
  } catch { /* no config file: defaults */ }
  const q = new URL(location.href).searchParams;
  // ?kc=/api names a KichiCreator server on this same site.
  const kcApi = q.get('kc');
  if (kcApi) {
    const u = new URL(kcApi, location.href);
    if (u.origin === location.origin) applyConfig({ kichicreator: { ...(config.kichicreator || {}), api: u.pathname, label: q.get('kcLabel') || config.kichicreator?.label } });
  }
  const server = q.get('server');
  if (server) {
    // Only a server on this same site can be named in the address, so a link cannot
    // send someone's saves to another site.
    const u = new URL(server, location.href);
    if (u.origin === location.origin) config.server = { url: u.pathname.replace(/\/+$/, ''), label: q.get('serverLabel') || 'Game server' };
  }
  return config;
}

export function applyConfig(c) {
  if (!c || typeof c !== 'object') return;
  if (c.server && typeof c.server.url === 'string' && c.server.url) {
    config.server = { url: c.server.url.replace(/\/+$/, ''), label: String(c.server.label || 'Game server') };
  }
  if (c.embed && Array.isArray(c.embed.allowedOrigins)) {
    config.embed.allowedOrigins = c.embed.allowedOrigins.filter((o) => typeof o === 'string' && /^https?:\/\/[^/]+$/.test(o));
  }
  if (c.github === false) config.github = false;
  if (c.kichicreator && typeof c.kichicreator === 'object') {
    const k = c.kichicreator;
    config.kichicreator = { api: String(k.api || '/api'), assets: String(k.assets || '/assets'), lpc: String(k.lpc || '/assets/lpc'), editor: String(k.editor || '/'), label: String(k.label || 'KichiCreator') };
  }
}
