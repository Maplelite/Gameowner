import { defineConfig } from 'vitest/config';

/**
 * Test files run in parallel, each worker with its own database (tests/support/db.ts) and
 * ports from the system (a port 0 listener or tests/support's free ports), so no two files
 * share state. The workers are capped for a 4-core machine: 3 by default, TEST_WORKERS
 * changes it (for example `TEST_WORKERS=6 pnpm vitest run` on a bigger machine).
 */
export function workerCap(env: Record<string, string | undefined> = process.env): number {
  const asked = Number(env.TEST_WORKERS);
  return Number.isInteger(asked) && asked > 0 ? asked : 3;
}

/**
 * The serial group: files that run one at a time, beside nothing else that shares what they
 * use, with the reason for each. Everything not listed here runs in parallel.
 */
export const SERIAL_FILES: Record<string, string> = {
  'packages/agent/test/agent.test.ts':
    'starts real Postgres servers on the first free ports from 5432 and writes lock files in /tmp/.s.PGSQL.*',
  'packages/server-app/test/app.test.ts':
    'the real app with its own Postgres on the first free port from 5432 (see agent.test.ts)',
  'packages/server-app/test/app-signal.test.ts':
    'the real app with its own Postgres on the first free port from 5432 (see agent.test.ts)',
  'packages/server-app/test/hub-lifecycle.test.ts':
    'launches a real Postgres through the agent (see agent.test.ts)',
  'packages/server-app/test/update-flow.test.ts':
    'launches a real Postgres through the agent (see agent.test.ts)',
  'tests/e2e/site-server-whole.test.ts':
    'runs the real server app, website and game on the production builds (see agent.test.ts)',
  'packages/server-app/test/game-exit.test.ts':
    'needs packages/client-web/dist and packages/editor/dist whole, which the e2e files below rebuild',
  'tests/e2e/website.test.ts':
    'rebuilds packages/client-web/dist and packages/editor/dist, which other files serve',
  'tests/e2e/site.test.ts':
    'rebuilds packages/client-web/dist and packages/editor/dist, which other files serve',
  'tests/e2e/creator-hub.test.ts':
    'rebuilds packages/client-web/dist and packages/editor/dist, which other files serve',
  'tests/e2e/web-apps.test.ts':
    'rebuilds packages/client-web/dist and packages/editor/dist and rewrites dist/sw.js in a test',
  'tests/e2e/web-update.test.ts':
    'rebuilds packages/client-web/dist and packages/editor/dist, which other files serve',
  'tests/e2e/deploy.test.ts':
    'runs the Dockerfile build steps into packages/client-web/dist and packages/editor/dist',
  'tests/e2e/pc-admin.test.ts':
    'runs the Dockerfile build steps into packages/client-web/dist and packages/editor/dist',
  'packages/editor/test/part-picker.test.ts':
    'asserts a wall-clock budget per operation (150 ms): another worker busy beside it would fail it',
  'modules/editor/test/sheet.test.ts':
    'asserts a wall-clock budget (2 s) for a big sheet: another worker busy beside it would fail it',
  'tests/e2e/frame-rate.test.ts':
    'measures CPU time per frame against a budget: another worker busy beside it would fail it',
  'tests/e2e/atmosphere.test.ts':
    'measures CPU time per frame against a budget: another worker busy beside it would fail it',
  'tests/e2e/combat-screen.test.ts':
    'measures CPU time per frame against a budget: another worker busy beside it would fail it',
};

/** The three slow server app tests: they start a real game (about 35 s each when they pass). */
export const SLOW_FILES = [
  'packages/server-app/test/app.test.ts',
  'packages/server-app/test/app-signal.test.ts',
  'packages/server-app/test/game-exit.test.ts',
];

const E2E = 'tests/e2e/**/*.test.ts';
const everything = [
  'packages/*/test/**/*.test.ts',
  'modules/*/test/**/*.test.ts',
  'tools/**/*.test.ts',
  'tests/**/*.test.ts',
  'site/**/*.test.ts',
];

/**
 * TEST_SCOPE picks what a run covers (pnpm test:release sets it for each part): `unit` (no
 * browser files and none of the slow ones), `slow` (the three slow server app tests), `e2e`
 * (tests/e2e, 1 worker by default: E2E_WORKERS changes it; at 2 on this 4-core machine files failed that pass alone: Chromium ERR_INSUFFICIENT_RESOURCES and timeouts, see A0 in docs/PLAN.md). Unset (plain `pnpm test`), a run covers
 * everything in one 3-worker pool, e2e files among the unit ones; that is not what a release
 * checks, so `pnpm test` and `pnpm test:release` set a scope for each part (2 e2e files at a
 * time, apart from the unit tests) and a bare `pnpm vitest run` is for a few files by hand.
 */
export function scopeOf(env: Record<string, string | undefined> = process.env) {
  const scope = env.TEST_SCOPE ?? 'all';
  const isE2e = (f: string) => f.startsWith('tests/e2e/');
  const serial = Object.keys(SERIAL_FILES);
  switch (scope) {
    case 'unit':
      return {
        workers: workerCap(env),
        parallel: everything,
        parallelExclude: [E2E, ...serial, ...SLOW_FILES],
        serial: serial.filter((f) => !isE2e(f) && !SLOW_FILES.includes(f)),
      };
    case 'slow':
      return {
        workers: workerCap(env),
        parallel: SLOW_FILES.filter((f) => !serial.includes(f)),
        parallelExclude: [],
        serial: SLOW_FILES.filter((f) => serial.includes(f)),
      };
    case 'e2e': {
      const asked = Number(env.E2E_WORKERS);
      return {
        workers: Number.isInteger(asked) && asked > 0 ? asked : 1,
        parallel: [E2E],
        parallelExclude: serial,
        serial: serial.filter(isE2e),
      };
    }
    default:
      return { workers: workerCap(env), parallel: everything, parallelExclude: serial, serial };
  }
}

/**
 * TEST_PART=parallel or serial keeps one half of the scope: a release run takes the two
 * halves as two runs, so a worker that dies under load cannot silently skip the other half.
 */
export function partOf(env: Record<string, string | undefined> = process.env) {
  const scope = scopeOf(env);
  if (env.TEST_PART === 'parallel') return { ...scope, serial: [] as string[] };
  if (env.TEST_PART === 'serial') return { ...scope, parallel: [] as string[] };
  return scope;
}

const scope = partOf();

export default defineConfig({
  test: {
    // Each worker's own database is made on first use (tests/support/setup-db.ts).
    setupFiles: ['tests/support/setup-db.ts'],
    maxWorkers: scope.workers,
    fileParallelism: true,
    testTimeout: 20_000,
    projects: [
      scope.parallel.length > 0 && {
        extends: true as const,
        test: {
          name: 'parallel',
          include: scope.parallel,
          exclude: ['**/node_modules/**', ...scope.parallelExclude],
        },
      },
      scope.serial.length > 0 && {
        extends: true as const,
        // One file at a time, after the parallel ones, in one process with a database of its
        // own (the reasons are in SERIAL_FILES).
        test: {
          name: 'serial',
          include: scope.serial,
          pool: 'forks',
          poolOptions: { forks: { singleFork: true } },
          env: { TEST_DB_SUFFIX: 'serial' },
        },
      },
    ].filter((p) => p !== false),
  },
});
