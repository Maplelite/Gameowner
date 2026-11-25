// A stand-in for the game (the agent tests do not need the real one): answers /healthz, tells
// what it was given (/report), tries to read a file (/read?path=...) and stops when asked.
import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';

// What the agent's Keys page sent through the door (/local-admin): the bearer tokens it used.
const doorCalls = [];

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const json = (body) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(body));
  };
  if (url.pathname === '/healthz') return json({ status: 'ok', connections: 0 });
  // The install also starts the hub (SERVER_MODE=hub) from the same program; it answers here.
  if (url.pathname === '/hub/healthz') return json({ status: 'ok' });
  if (url.pathname === '/report') {
    return json({
      env: process.env,
      uid: process.getuid(),
      gid: process.getgid(),
      cwd: process.cwd(),
    });
  }
  if (url.pathname.startsWith('/local-admin/')) {
    doorCalls.push(req.headers.authorization ?? '');
    return json({ available: true, fields: [] });
  }
  if (url.pathname === '/door-calls') return json({ calls: doorCalls });
  if (url.pathname === '/read') {
    const path = url.searchParams.get('path');
    try {
      if (url.searchParams.get('dir')) return json({ ok: true, names: readdirSync(path) });
      return json({ ok: true, text: readFileSync(path, 'utf8').slice(0, 200) });
    } catch (err) {
      return json({ ok: false, code: err.code });
    }
  }
  res.statusCode = 404;
  res.end();
});
server.listen(Number(process.env.PORT), '127.0.0.1');
process.on('message', (m) => {
  if (m === 'mmorpg:shutdown') server.close(() => process.exit(0));
});
