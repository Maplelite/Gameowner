'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS, bundled into the launcher */
/*
 * What the launcher does besides starting the manager (H4): when the manager ends with exit
 * code 75 it moves the game's folders as update/plan.json says and starts the manager again.
 * The manager cannot do it itself: it runs from `app` and `node`, and Windows will not rename a
 * folder with a running program in it. The other side of this contract is
 * packages/server-app/src/update.ts.
 *
 *   update       app and node become app.previous and node.previous (a previous version that
 *                is there is set aside first); update/next/app and node move in
 *   exchange     app and node swap places with app.previous and node.previous
 *   undo-update  app and node (the new version) are set aside; app.previous and node.previous
 *                move back
 *
 * Every rename is written to update/journal.json first, so a launcher that was killed in the
 * middle puts the folders back the next time it starts (recover). data/ and backups/ are never
 * touched. This file is the part of the launcher that cannot be updated by the Update button
 * (the .exe is outside `app`), so it stays small and keeps its protocol: PROTOCOL says what
 * it can do, and the manager is told in KICHI_LAUNCHER.
 */
const fs = require('node:fs');
const path = require('node:path');

const EXIT_FOR_SWAP = 75;
const PROTOCOL = 2;
const ACTIONS = ['update', 'exchange', 'undo-update'];

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};
/** Folder metadata to disk too (not possible on Windows, where it is skipped). */
const syncFolder = (dir) => {
  try {
    const fd = fs.openSync(dir, 'r');
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // Windows cannot open a folder this way; NTFS journals the rename itself.
  }
};
/** Writes a file so that, after a power cut, it is either the old one or the whole new one. */
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const fd = fs.openSync(`${file}.tmp`, 'w');
  try {
    fs.writeSync(fd, JSON.stringify(value, null, 2));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(`${file}.tmp`, file);
  syncFolder(path.dirname(file));
};
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** A rename that waits a little when Windows (a virus scanner, a search indexer) holds a file. */
function renameFolder(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      const busy = ['EBUSY', 'EPERM', 'EACCES'].includes(err.code);
      if (!busy || attempt >= 8) throw err;
      sleep(500);
    }
  }
}

/** Puts back every rename of a journal that was done (those whose target exists and source does not). */
function undoSteps(steps) {
  for (const [from, to] of [...steps].reverse()) {
    if (!fs.existsSync(from) && fs.existsSync(to)) renameFolder(to, from);
  }
}

/** Does the renames one by one, all or none. */
function moves(here, steps) {
  const journal = path.join(here, 'update', 'journal.json');
  writeJson(journal, { steps });
  try {
    for (const [from, to] of steps) renameFolder(from, to);
  } catch (err) {
    try {
      undoSteps(steps);
    } catch (again) {
      throw new Error(`${err.message}; and putting the folders back failed: ${again.message}`);
    }
    fs.rmSync(journal, { force: true });
    throw err;
  }
  fs.rmSync(journal, { force: true });
}

/** A launcher that was killed in the middle of a swap: put the folders back. */
function recover(here) {
  const journal = path.join(here, 'update', 'journal.json');
  const found = readJson(journal);
  if (!found || !Array.isArray(found.steps)) {
    // No journal one can read (it was empty or half written when the power went), and a
    // program folder is missing: finish or undo by a fixed rule so that a startable pair is back.
    const restored = restoreMissing(here);
    if (restored) fs.rmSync(journal, { force: true });
    return restored;
  }
  undoSteps(found.steps);
  fs.rmSync(journal, { force: true });
  return true;
}

/**
 * Without a journal: for each of app and node that is missing, take the new copy waiting in
 * update/next (the update was almost done), else the previous one. Returns whether it moved any.
 */
function restoreMissing(here) {
  const j = (...p) => path.join(here, ...p);
  const missing = ['app', 'node'].filter((n) => !fs.existsSync(j(n)));
  if (missing.length === 0) return false;
  let moved = false;
  const waiting = (n) => fs.existsSync(j('update', 'next', n));
  // Decided before anything moves. Finish the update only when the new pair is still whole or
  // the other half is already in; never a new app with an old node.
  const useNexts = new Map(
    missing.map((n) => {
      const other = n === 'app' ? 'node' : 'app';
      return [n, waiting(n) && (missing.length === 2 ? waiting(other) : !waiting(other))];
    }),
  );
  for (const n of missing) {
    const useNext = useNexts.get(n);
    const from = useNext ? j('update', 'next', n) : j(`${n}.previous`);
    if (!fs.existsSync(from)) continue;
    renameFolder(from, j(n));
    moved = true;
  }
  return moved;
}

function stepsFor(here, action) {
  const u = path.join(here, 'update');
  const j = (...p) => path.join(here, ...p);
  const stamp = String(Date.now());
  const exists = (p) => fs.existsSync(p);
  const need = (...ps) => {
    for (const p of ps) if (!exists(p)) throw new Error(`${path.relative(here, p)} is missing.`);
  };
  if (action === 'update') {
    need(j('update', 'next', 'app'), j('update', 'next', 'node'), j('app'), j('node'));
    const steps = [];
    const aside = path.join(u, 'discard', stamp);
    fs.mkdirSync(aside, { recursive: true });
    if (exists(j('app.previous'))) steps.push([j('app.previous'), path.join(aside, 'app')]);
    if (exists(j('node.previous'))) steps.push([j('node.previous'), path.join(aside, 'node')]);
    steps.push([j('app'), j('app.previous')], [j('node'), j('node.previous')]);
    steps.push([j('update', 'next', 'app'), j('app')], [j('update', 'next', 'node'), j('node')]);
    return steps;
  }
  need(j('app'), j('node'), j('app.previous'), j('node.previous'));
  if (action === 'exchange') {
    const tmp = path.join(u, 'swap-tmp', stamp);
    fs.mkdirSync(tmp, { recursive: true });
    return ['app', 'node'].flatMap((n) => [
      [j(n), path.join(tmp, n)],
      [j(`${n}.previous`), j(n)],
      [path.join(tmp, n), j(`${n}.previous`)],
    ]);
  }
  // undo-update: the new version is set aside for good, the old one moves back
  const aside = path.join(u, 'discard', stamp);
  fs.mkdirSync(aside, { recursive: true });
  return [
    [j('app'), path.join(aside, 'app')],
    [j('node'), path.join(aside, 'node')],
    [j('app.previous'), j('app')],
    [j('node.previous'), j('node')],
  ];
}

function setState(here, change) {
  const file = path.join(here, 'update', 'state.json');
  const state = readJson(file);
  if (state) writeJson(file, { ...state, ...change });
}

/** Does update/plan.json. Returns { ok, error }; the state file says how it went. */
function applyPlan(here) {
  const planFile = path.join(here, 'update', 'plan.json');
  const plan = readJson(planFile);
  fs.rmSync(planFile, { force: true });
  try {
    if (
      !plan ||
      !ACTIONS.includes(plan.action) ||
      !['swapped', 'rolledback'].includes(plan.after)
    ) {
      throw new Error('There is no valid plan.');
    }
    moves(here, stepsFor(here, plan.action));
  } catch (err) {
    setState(here, {
      stage: 'failed',
      reason: `The folders could not be changed: ${err.message} (a program started from the app folder, such as a browser, may hold it open; close it and try again).`,
    });
    return { ok: false, error: err.message };
  }
  setState(here, { stage: plan.after });
  return { ok: true };
}

/**
 * The new version's manager ended badly while the update was still being checked: put the
 * old version back. Only for a state that is "swapped"; a later crash is not an update's.
 */
function rollbackAfterCrash(here, code) {
  const state = readJson(path.join(here, 'update', 'state.json'));
  if (!state || state.stage !== 'swapped') return false;
  try {
    moves(here, stepsFor(here, state.kind === 'update' ? 'undo-update' : 'exchange'));
  } catch (err) {
    setState(here, { stage: 'failed', reason: `The folders could not be changed: ${err.message}` });
    return false;
  }
  setState(here, {
    stage: 'rolledback',
    restore: false,
    reason: `The new version's program stopped while starting (${code === null ? 'it was ended' : 'code ' + code}).`,
  });
  return true;
}

/**
 * Runs the manager until it ends for good. `start()` runs it once and resolves
 * { code, signal }. Returns the last run's result.
 */
async function supervise({ here, start, log }) {
  try {
    if (recover(here)) log('A change of program folders was cut off; it was undone.');
  } catch (err) {
    log(`Could not undo a cut-off change of program folders: ${err.message}`);
  }
  for (;;) {
    const result = await start();
    if (result.code === EXIT_FOR_SWAP) {
      const done = applyPlan(here);
      if (done.ok) log('The program folders were changed. Starting again...');
      else log(`The program folders could not be changed (${done.error}). Starting as before...`);
      continue;
    }
    const failed = result.code !== 0 && result.signal !== 'SIGTERM' && result.signal !== 'SIGINT';
    if (failed && rollbackAfterCrash(here, result.code)) {
      log('The new version did not start. Going back to the previous version...');
      continue;
    }
    return result;
  }
}

/** How the launcher starts the manager: the program, its arguments and its options (shared with the tests). */
function startSpec({ node, entry, here, appDir, argv, env, loaderArgs = ['--import', 'tsx'] }) {
  return {
    command: node,
    args: [...loaderArgs, entry, '--home', here, '--app', appDir, ...argv],
    options: {
      cwd: appDir,
      stdio: 'inherit',
      windowsHide: false,
      // Tells the manager that this launcher can change the program folders (an Update).
      env: { ...env, KICHI_LAUNCHER: String(PROTOCOL) },
    },
  };
}

/** What the launcher does when the manager has ended for good: the process exit code, or null for a failure to report. */
function exitFor({ code, signal }) {
  return code === 0 || signal === 'SIGTERM' || signal === 'SIGINT' ? 0 : null;
}

module.exports = {
  PROTOCOL,
  EXIT_FOR_SWAP,
  applyPlan,
  recover,
  rollbackAfterCrash,
  supervise,
  startSpec,
  exitFor,
};
