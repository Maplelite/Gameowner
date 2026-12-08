import { createServer } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Game } from './game';
import { loadCharacters, saveCharacters } from './persistence';

const PORT = Number(process.env.PORT ?? 3001);
const here = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(here, '../../client/dist');

let saveTimer: ReturnType<typeof setTimeout> | null = null;

const game = new Game(loadCharacters(), () => {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveCharacters(game.serialize());
  }, 400);
});

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

function sendJson(res: import('node:http').ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(payload);
}

function serveStatic(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse): void {
  if (!fs.existsSync(distDir)) {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Game server is running. The client is not built yet — use `npm run dev` for the Vite client, or `npm run build` then reload.');
    return;
  }

  let pathname = '/';
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
  } catch {
    pathname = '/';
  }

  let filePath = path.resolve(distDir, `.${pathname === '/' ? '/index.html' : pathname}`);
  if (filePath !== distDir && !filePath.startsWith(distDir + path.sep)) {
    res.writeHead(403, { 'content-type': 'text/plain' });
    res.end('Forbidden');
    return;
  }
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }
  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  res.writeHead(200, {
    'content-type': MIME[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream',
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = createServer((req, res) => {
  const url = req.url ?? '/';
  if (url === '/healthz') {
    sendJson(res, 200, { ok: true, players: game.playerCount, uptime: Math.round(process.uptime()) });
    return;
  }
  if (url === '/ws') {
    res.writeHead(426, { 'content-type': 'text/plain' });
    res.end('Upgrade required');
    return;
  }
  serveStatic(req, res);
});

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  let pathname = '/';
  try {
    pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
  } catch {
    pathname = '/';
  }
  if (pathname !== '/ws') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

wss.on('connection', (ws) => {
  const conn = game.addConn(
    (msg) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    },
    () => ws.close(),
  );

  ws.on('message', (data) => {
    game.handleMessage(conn, data.toString());
  });
  ws.on('close', () => {
    game.removeConn(conn);
  });
  ws.on('error', () => {
    game.removeConn(conn);
  });
});

setInterval(() => {
  game.tick(1 / 30);
}, 1000 / 30);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[server] listening on http://0.0.0.0:${PORT} (ws: /ws)`);
  console.log(`[server] static client: ${fs.existsSync(distDir) ? distDir : '(not built)'}`);
});

function shutdown(): void {
  saveCharacters(game.serialize());
  console.log('[server] characters saved, shutting down');
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
