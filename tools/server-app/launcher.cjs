'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- a CommonJS program for Node's single executable feature */
/*
 * The program you double-click (H1): a Node single executable application. It does nothing
 * but start the manager with the Node that sits beside it, in this console window, and keep
 * the window open if something goes wrong so the message can be read.
 *
 * Layout next to this file:   node/node(.exe)   app/   data/   backups/
 * (and, after an Update, app.previous/ node.previous/ update/). When the manager ends with exit
 * code 75 it asks for a change of those folders; launcher-core.cjs does it and starts it again.
 * This file is the one part the Update button cannot replace, so keep it small.
 */
const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { exitFor, recover, startSpec, supervise } = require('./launcher-core.cjs');

const windows = process.platform === 'win32';
const here = path.dirname(process.execPath);
const node = path.join(here, 'node', windows ? 'node.exe' : 'node');
const appDir = path.join(here, 'app');
const entry = path.join(appDir, 'packages', 'server-app', 'src', 'main.ts');

process.title = 'KichiCreator Server';

// A swap of the program folders that was cut off (power loss) is undone before anything looks for them.
try {
  recover(here);
} catch (err) {
  console.error(`Could not undo a cut-off change of program folders: ${err.message}`);
}

function pauseThenExit(code) {
  if (!process.stdin.isTTY) process.exit(code);
  console.log('');
  console.log('Press Enter to close this window.');
  process.stdin.resume();
  process.stdin.once('data', () => process.exit(code));
}

if (!existsSync(node) || !existsSync(entry)) {
  console.error('The folders "node" and "app" must stay next to this program.');
  console.error('Unzip the whole download and start the program from the unzipped folder.');
  console.error(`(Looked in ${here})`);
  pauseThenExit(1);
} else {
  let child;
  // On Windows a click on the window's close button or Ctrl+C reaches the manager directly
  // (it shares the console) and it saves everyone before it ends. Elsewhere only this
  // process gets the signal, so pass it on. This process just waits.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
    process.on(signal, () => {
      if (!windows && child) child.kill(signal === 'SIGINT' ? 'SIGINT' : 'SIGTERM');
    });
  }
  const start = () =>
    new Promise((resolve) => {
      const spec = startSpec({
        node,
        entry,
        here,
        appDir,
        argv: process.argv.slice(1),
        env: process.env,
      });
      child = spawn(spec.command, spec.args, spec.options);
      child.on('error', (err) => {
        console.error(`Could not start the server app: ${err.message}`);
        resolve({ code: 1, signal: null });
      });
      child.on('exit', (code, signal) => resolve({ code, signal }));
    });
  supervise({ here, start, log: (text) => console.log(`[launcher] ${text}`) }).then(
    ({ code, signal }) => {
      if (exitFor({ code, signal }) === 0) process.exit(0);
      console.error(`The server app stopped (${signal ?? 'code ' + code}). See the lines above.`);
      pauseThenExit(code ?? 1);
    },
  );
}
