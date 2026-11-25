// Profiles a running game process for 20 seconds and prints the functions that used the most
// CPU (21 November: the live server's busy start). Run on the server as root:
//   node profile-live.mjs <pid>
// It turns on the process's inspector (SIGUSR1, on 127.0.0.1 only), records, and prints a table.
import { setTimeout as sleep } from 'node:timers/promises';

const pid = Number(process.argv[2]);
if (!pid) throw new Error('usage: node profile-live.mjs <pid>');
process.kill(pid, 'SIGUSR1');
await sleep(1500);
const [target] = await (await fetch('http://127.0.0.1:9229/json/list')).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
let id = 0;
const waiting = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) waiting.get(m.id)(m.result);
};
const call = (method, params = {}) =>
  new Promise((r) => {
    waiting.set(++id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });
await call('Profiler.enable');
await call('Profiler.setSamplingInterval', { interval: 1000 });
await call('Profiler.start');
console.log('Recording 20 seconds...');
await sleep(20_000);
const { profile } = await call('Profiler.stop');
const self = new Map();
const dt = new Map();
profile.samples.forEach((s, i) => dt.set(s, (dt.get(s) ?? 0) + (profile.timeDeltas[i] ?? 0)));
let total = 0;
for (const n of profile.nodes) {
  const t = dt.get(n.id) ?? 0;
  total += t;
  const f = n.callFrame;
  const where = `${f.functionName || '(anonymous)'} ${f.url.replace(/^.*\/app\//, '')}:${f.lineNumber + 1}`;
  self.set(where, (self.get(where) ?? 0) + t);
}
console.log(`Total ${(total / 1000).toFixed(0)} ms sampled.`);
for (const [where, t] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 25)) {
  console.log(`${((100 * t) / total).toFixed(1).padStart(5)}%  ${where}`);
}
ws.close();
process.exit(0);
