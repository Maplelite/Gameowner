// The bridge to a page that shows KichiCreator Painter in a frame (an <iframe>), such as a
// game editor. Messages are plain objects with `pixelStudio: 1`; see docs/embedding.md.
//
// host -> KichiCreator Painter:  { pixelStudio: 1, type: 'open', id, name, bytes }
//                        { pixelStudio: 1, type: 'configure', server: { url, label } }
//                        { pixelStudio: 1, type: 'saved', requestId, ok, id?, error? }
// KichiCreator Painter -> host:  { pixelStudio: 1, type: 'ready', version }
//                        { pixelStudio: 1, type: 'opened', id, ok, error? }
//                        { pixelStudio: 1, type: 'save', requestId, id, name, bytes }
import { config, applyConfig } from './config.js';

export const VERSION = 1;
const pending = new Map();
let hostOrigin = null; // the origin of the host page, once it has spoken
let nextRequest = 1;
let openHandler = null;

export const isEmbedded = () => window.parent && window.parent !== window;
export const hostConnected = () => isEmbedded() && !!hostOrigin;

function allowed(origin) {
  return origin === window.location.origin || config.embed.allowedOrigins.includes(origin);
}

function post(msg, origin = hostOrigin) {
  window.parent.postMessage({ pixelStudio: VERSION, ...msg }, origin);
}

/** onOpen(name, bytes, id) -> Promise; called when the host sends a file. */
export function initHost({ onOpen, onConfigure }) {
  if (!isEmbedded()) return;
  openHandler = onOpen;
  window.addEventListener('message', async (e) => {
    const m = e.data;
    if (e.source !== window.parent || !m || m.pixelStudio !== VERSION || !allowed(e.origin)) return;
    hostOrigin = e.origin;
    if (m.type === 'hello') {
      post({ type: 'ready', version: VERSION });
    } else if (m.type === 'open') {
      try {
        const bytes = m.bytes instanceof Uint8Array ? m.bytes : new Uint8Array(m.bytes);
        await openHandler(String(m.name || 'sprite.aseprite'), bytes, m.id ?? null);
        post({ type: 'opened', id: m.id ?? null, ok: true });
      } catch (err) {
        post({ type: 'opened', id: m.id ?? null, ok: false, error: err.message || String(err) });
      }
    } else if (m.type === 'configure') {
      applyConfig({ server: m.server, kichicreator: m.kichicreator });
      onConfigure?.();
    } else if (m.type === 'saved') {
      const p = pending.get(m.requestId);
      if (!p) return;
      pending.delete(m.requestId);
      clearTimeout(p.timer);
      if (m.ok) p.resolve({ id: m.id ?? p.id });
      else p.reject(new Error(m.error || 'The page refused to save the file.'));
    }
  });
  // Say hello to every origin we would accept; only the real parent's origin receives it.
  for (const origin of new Set([window.location.origin, ...config.embed.allowedOrigins])) {
    try { post({ type: 'ready', version: VERSION }, origin); } catch { /* ignore */ }
  }
}

/** Ask the host page to save. Resolves with { id } when it answers ok. */
export function saveToHost(id, name, bytes, timeoutMs = 60000) {
  if (!hostConnected()) return Promise.reject(new Error('The page around KichiCreator Painter is not connected.'));
  const requestId = nextRequest++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(requestId); reject(new Error('The page around KichiCreator Painter did not answer.')); }, timeoutMs);
    pending.set(requestId, { resolve, reject, timer, id });
    const copy = bytes.slice();
    window.parent.postMessage({ pixelStudio: VERSION, type: 'save', requestId, id, name, bytes: copy.buffer }, hostOrigin, [copy.buffer]);
  });
}
