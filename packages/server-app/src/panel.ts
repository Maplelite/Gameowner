import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Install } from '@mmorpg/agent';
import { panelPage } from './page.js';

/**
 * The control panel (H1): a web page the manager serves on this computer only
 * (127.0.0.1). Three guards, because any page you browse can send requests to localhost:
 *  - it listens on 127.0.0.1 only;
 *  - it answers only a Host of localhost, 127.0.0.1 or [::1] with its own port (a name that
 *    points at 127.0.0.1 from the internet, "DNS rebinding", is refused);
 *  - every call needs the token that only the panel's own page is given (a header another
 *    site cannot add without the browser asking first, and the panel never allows that).
 */

export const PANEL_PORT = 7777;
/** Answered at /ping, so a second copy of the app can tell this one is already open. */
export const PANEL_APP_ID = 'kichicreator-server-app';

/**
 * The only routes the website may call with its own token (W0s1, moved from the game to the
 * website process in W0s2): what the website's Server page does, for the game's owner, including
 * Launch and Stop of the game (not of the app). Nothing else: no settings, keys, tokens, saving to GitHub, the
 * game zip, the app's own launch and shutdown, or quit.
 */
export const HUB_ROUTES: ReadonlySet<string> = new Set([
  'GET /api/status',
  'GET /api/logs',
  'GET /api/backups',
  'POST /api/backups',
  'POST /api/restore',
  'POST /api/versions/check',
  'POST /api/update',
  'POST /api/go-back',
  'POST /api/site/check',
  'POST /api/site/update',
  'POST /api/site/go-back',
  'POST /api/restart',
  'POST /api/announce',
  'POST /api/game/launch',
  'POST /api/game/stop',
]);

export interface Panel {
  server: Server;
  port: number;
  url: string;
  token: string;
  close(): Promise<void>;
}

function sameToken(given: string, token: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 64_000) throw new Error('That request is too big.');
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  // Not JSON.parse's own message: it quotes the start of the text, which may be a key.
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new Error('That request could not be read.');
  }
}

/**
 * The panel as the app runs it: started, and then given to the game the manager starts (its
 * address and a token of its own, W0s1). One call so the two can not be separated.
 */
export async function startPanelForGame(
  manager: Install & { attachControlPanel(port: number): void },
  options: PanelOptions = {},
): Promise<Panel> {
  const panel = await startPanel(manager, options);
  manager.attachControlPanel(panel.port);
  return panel;
}

export interface PanelOptions {
  port?: number;
  onQuit?: () => void;
}

export async function startPanel(manager: Install, options: PanelOptions = {}): Promise<Panel> {
  const token = randomBytes(24).toString('hex');
  let port = 0;
  const hostOk = (host: string | undefined) =>
    host !== undefined &&
    [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`].includes(host.toLowerCase());

  const send = (res: ServerResponse, status: number, body: unknown, type = 'application/json') => {
    res.writeHead(status, {
      'content-type': `${type}; charset=utf-8`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'content-security-policy':
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };

  const fail = (res: ServerResponse, err: unknown, status = 400) =>
    send(res, status, { error: (err as Error).message });

  const server = createServer((req, res) => {
    void (async () => {
      try {
        if (!hostOk(req.headers.host)) return send(res, 403, { error: 'wrong host' });
        const url = new URL(req.url ?? '/', `http://localhost:${port}`);
        if (req.method === 'GET' && url.pathname === '/ping') {
          return send(res, 200, { app: PANEL_APP_ID });
        }
        if (req.method === 'GET' && url.pathname === '/') {
          return send(res, 200, panelPage(token), 'text/html');
        }
        if (!url.pathname.startsWith('/api/')) return send(res, 404, { error: 'not found' });
        const given = String(req.headers['x-panel-token'] ?? '');
        // The page's token does everything; the website's own token only the closed list.
        const pageToken = sameToken(given, token);
        const gameToken = !pageToken && given !== '' && manager.isHubToken(given);
        if (!pageToken && !gameToken) {
          return send(res, 403, { error: 'wrong token' });
        }
        // A page of another site sends an Origin that is not ours.
        const origin = req.headers.origin;
        if (origin && !hostOk(origin.replace(/^https?:\/\//, ''))) {
          return send(res, 403, { error: 'wrong origin' });
        }
        const route = `${req.method} ${url.pathname}`;
        if (gameToken && !HUB_ROUTES.has(route)) return send(res, 403, { error: 'not allowed' });
        switch (route) {
          case 'GET /api/status': {
            const info = await manager.info();
            if (pageToken) return send(res, 200, info);
            // The website gets the state of the server, not the settings or the addresses.
            const { settings: _s, addresses: _a, ...shown } = info;
            return send(res, 200, shown);
          }
          case 'GET /api/logs':
            return send(res, 200, {
              lines: manager.logsSince(Number(url.searchParams.get('since')) || 0),
            });
          case 'GET /api/backups':
            return send(res, 200, { backups: await manager.listBackups() });
          case 'GET /api/sign-in':
            return send(res, 200, await manager.keys.signIn());
          case 'GET /api/keys':
            return send(res, 200, await manager.keys.list());
        }
        if (req.method !== 'POST') return send(res, 404, { error: 'not found' });
        const body = (await readJson(req)) as Record<string, unknown>;
        // The long ones answer at once: the panel watches the status.
        const background = (name: string, run: () => Promise<unknown>) => {
          void run().catch((e: Error) => manager.reportFailure(name, e));
          return send(res, 202, { ok: true });
        };
        // But a busy manager says so now rather than in the log.
        const busy = (await manager.info()).busy;
        const guarded = (name: string, run: () => Promise<unknown>) =>
          busy
            ? fail(res, new Error(`Please wait: ${busy.toLowerCase()} is in progress.`), 409)
            : background(name, run);
        switch (route) {
          case 'POST /api/launch':
            return guarded('Launch', () => manager.launch());
          case 'POST /api/restart':
            return guarded('Restart', () => manager.restart());
          case 'POST /api/game/launch':
            return guarded('Launch', () => manager.launchGame());
          case 'POST /api/game/stop':
            return guarded('Stop', () => manager.stopGameOnly(String(body.message ?? '')));
          case 'POST /api/shutdown':
            return guarded('Shutdown', () => manager.shutdown());
          case 'POST /api/restore':
            return guarded('Restore', () => manager.restore(String(body.name ?? '')));
          case 'POST /api/backups': {
            if (busy)
              return fail(
                res,
                new Error(`Please wait: ${busy.toLowerCase()} is in progress.`),
                409,
              );
            return send(res, 200, await manager.backupNow());
          }
          case 'POST /api/versions/check':
            await manager.checkForUpdates();
            return send(res, 200, { ok: true });
          case 'POST /api/update':
            return guarded('Update', () => manager.update(String(body.tag ?? '')));
          case 'POST /api/go-back':
            return guarded('Going back', () => manager.goBack());
          // The website's own version, apart from the game's (owner, 16 November).
          case 'POST /api/site/check':
            await manager.checkSiteUpdates();
            return send(res, 200, { ok: true });
          case 'POST /api/site/update':
            return guarded('Website update', () => manager.updateSite(String(body.tag ?? '')));
          case 'POST /api/site/go-back':
            return guarded('Going back', () => manager.goBackSite());
          case 'POST /api/announce':
            await manager.announce(String(body.text ?? ''));
            return send(res, 200, { ok: true });
          case 'POST /api/save-game':
            return send(res, 200, await manager.saveGame(body.message));
          case 'POST /api/game-zip': {
            const { name, data } = await manager.gameZip();
            res.writeHead(200, {
              'content-type': 'application/zip',
              'content-disposition': `attachment; filename="${name.replace(/[^\w.-]/g, '_')}"`,
              'cache-control': 'no-store',
              'x-content-type-options': 'nosniff',
            });
            res.end(data);
            return;
          }
          case 'POST /api/settings':
            await manager.saveSettings(body);
            return send(res, 200, { ok: true });
          case 'POST /api/sign-in/settings':
            return send(res, 200, await manager.keys.saveSignIn(body));
          case 'POST /api/keys/set':
            await manager.keys.set(String(body.id ?? ''), body.value);
            return send(res, 200, await manager.keys.list());
          case 'POST /api/keys/clear':
            await manager.keys.clear(String(body.id ?? ''));
            return send(res, 200, await manager.keys.list());
          case 'POST /api/keys/test':
            return send(res, 200, await manager.keys.test(String(body.id ?? '')));
          case 'POST /api/quit':
            send(res, 202, { ok: true });
            options.onQuit?.();
            return;
        }
        return send(res, 404, { error: 'not found' });
      } catch (err) {
        return fail(res, err, 400);
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ port: options.port ?? PANEL_PORT, host: '127.0.0.1' }, resolve);
  });
  port = (server.address() as AddressInfo).port;
  return {
    server,
    port,
    token,
    url: `http://127.0.0.1:${port}/`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
