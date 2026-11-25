import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';

/**
 * What the slow server app tests (the ones that start the real game) need before they start
 * anything, and how they wait for the game (T1). A missing build or a game that does not
 * start fails in seconds with a plain message, never on a multi-minute timeout.
 */

/** What is missing for a real game to start, one plain line each (empty when all is there). */
export function missingPieces(root: string, options: { postgres?: boolean } = {}): string[] {
  const missing: string[] = [];
  for (const [name, dir] of [
    ['the game client', 'client-web'],
    ['the editor', 'editor'],
  ] as const) {
    if (!existsSync(join(root, 'packages', dir, 'dist', 'index.html'))) {
      missing.push(`${name} is not built: run  pnpm --filter @mmorpg/${dir} build`);
    }
  }
  if (options.postgres === false) return missing;
  try {
    const platform = `@embedded-postgres/${process.platform === 'win32' ? 'windows' : process.platform}-${process.arch}`;
    const agentFile = createRequire(import.meta.url).resolve('@mmorpg/agent');
    const epFile = createRequire(agentFile).resolve('embedded-postgres');
    const entry = createRequire(epFile).resolve(platform);
    const bin = join(dirname(entry), '..', 'native', 'bin');
    if (!existsSync(bin)) throw new Error('no bin folder');
  } catch {
    missing.push('the Postgres files of the app are not installed: run  pnpm install');
  }
  return missing;
}

/** Throws at once, naming the command to run, when something a real game needs is missing. */
export function requireBuilt(root: string, options: { postgres?: boolean } = {}): void {
  const missing = missingPieces(root, options);
  if (missing.length > 0) {
    throw new Error(`Build first. ${missing.join('; ')}.`);
  }
}

/** A port nothing listens on, handed out by the system, so two test workers never share one. */
export function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createServer();
    probe.once('error', fail);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => done(port));
    });
  });
}

/** A start that keeps logging may take this many stall budgets in all. */
export const START_CEILING = 4;

/** How long a test lets the game start (30 s; TEST_GAME_START_SECONDS widens it), in ms. */
export const startBudgetMs = (): number =>
  (Number(process.env.TEST_GAME_START_SECONDS) || 30) * 1000;

/**
 * A slow test's own time limit: the rest of what it does plus `waits` start ceilings, so a
 * widened TEST_GAME_START_SECONDS is never cut short by vitest's bare "timed out" (the
 * game's log tail is in the failure of the wait itself).
 */
export const testLimit = (restMs: number, waits = 1): number =>
  restMs + waits * startBudgetMs() * START_CEILING;

const lastLines = (text: string, n = 40) => text.split('\n').slice(-n).join('\n');

/**
 * Polls the game's own /healthz every 250 ms until it says ok. A start that is making
 * progress is never cut off: the wait fails when the process has exited, or when the log has
 * not grown for the stall budget (30 s; TEST_GAME_START_SECONDS widens it), or at the overall
 * ceiling (four stall budgets). The failure carries the last lines of the log.
 */
export async function waitForHealth(
  base: string,
  options: { log: () => string; child?: ChildProcess; timeoutMs?: number; ceilingMs?: number },
): Promise<void> {
  const stall = options.timeoutMs ?? startBudgetMs();
  const ceiling = options.ceilingMs ?? stall * START_CEILING;
  const start = performance.now();
  let lastLength = options.log().length;
  let lastGrowth = start;
  for (;;) {
    const exit = options.child?.exitCode ?? options.child?.signalCode ?? null;
    if (exit !== null) {
      throw new Error(
        `The game exited with code ${exit} before it answered /healthz.\n${lastLines(options.log())}`,
      );
    }
    const ok = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(1000) }).then(
      async (r) => r.ok && ((await r.json()) as { status?: string }).status === 'ok',
      () => false,
    );
    if (ok) return;
    const now = performance.now();
    const length = options.log().length;
    if (length !== lastLength) {
      lastLength = length;
      lastGrowth = now;
    }
    if (now - lastGrowth > stall) {
      throw new Error(
        `The game did not answer /healthz and its log has been silent for ${stall / 1000} s.\n${lastLines(options.log())}`,
      );
    }
    if (now - start > ceiling) {
      throw new Error(
        `The game did not answer /healthz within ${ceiling / 1000} s.\n${lastLines(options.log())}`,
      );
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** A wait that must stop at once (the app said it failed): `pollUntil` does not poll past it. */
export class FatalWait extends Error {}

/**
 * Polls `fn` every 250 ms until it gives a value. Fails with the last lines of the log when
 * the budget is spent or the process has exited, and at once when `fn` throws a FatalWait
 * (any other throw is a not-yet and keeps polling).
 */
export async function pollUntil<T>(
  what: string,
  fn: () => Promise<T | undefined | false>,
  options: { log: () => string; child?: ChildProcess; timeoutMs?: number },
): Promise<T> {
  const end = Date.now() + (options.timeoutMs ?? startBudgetMs());
  for (;;) {
    const exit = options.child?.exitCode ?? options.child?.signalCode ?? null;
    if (exit !== null) {
      throw new Error(
        `the app exited (${exit}) while waiting for ${what}\n${lastLines(options.log())}`,
      );
    }
    const v = await fn().catch((e) => {
      if (e instanceof FatalWait) throw e;
      return undefined;
    });
    if (v) return v;
    if (Date.now() > end) {
      throw new Error(`timed out waiting for ${what}\n${lastLines(options.log())}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Polls the log until it holds `text`; fails with the last lines after `timeoutMs` (10 s). */
export async function waitForLog(
  text: string,
  options: { log: () => string; child?: ChildProcess; timeoutMs?: number },
): Promise<void> {
  const budget = options.timeoutMs ?? 10_000;
  const start = performance.now();
  while (!options.log().includes(text)) {
    const exit = options.child?.exitCode ?? options.child?.signalCode ?? null;
    if (exit !== null) {
      throw new Error(
        `Exited with code ${exit} before the log said "${text}".\n${lastLines(options.log())}`,
      );
    }
    if (performance.now() - start > budget) {
      throw new Error(
        `The log did not say "${text}" within ${budget / 1000} s.\n${lastLines(options.log())}`,
      );
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}
