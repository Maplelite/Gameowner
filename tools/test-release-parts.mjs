import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The parts of pnpm test:release (tools/test-release.mjs) and the shell line of each (T1).

// A part's two halves (the files that run in parallel, then the serial group) are two runs in
// one part: a worker that dies under load cannot then skip the other half without the summary
// showing fewer tests. A part with a lock takes it once for both halves.
const vitest = (scope, halves) => ({
  scope,
  halves,
});

/**
 * The lock the e2e part runs under: TEST_E2E_LOCK, else `.e2e.lock` beside the checkout when
 * that file exists (several checkouts on one machine share it), else none.
 */
export function lockFor(root, env = process.env, exists = existsSync) {
  if (env.TEST_E2E_LOCK) return env.TEST_E2E_LOCK;
  const shared = resolve(root, '..', '.e2e.lock');
  return exists(shared) ? shared : undefined;
}

export const PARTS = [
  { name: 'typecheck', command: 'pnpm typecheck', together: true },
  { name: 'lint', command: 'pnpm lint', together: true },
  { name: 'format:check', command: 'pnpm format:check', together: true },
  { name: 'unit', ...vitest('unit', ['parallel', 'serial']) },
  // The production builds the slow tests and the e2e files serve (TEST_RELEASE_BUILT tells the
  // e2e files not to build again).
  {
    name: 'build',
    command:
      'export NODE_ENV=production; pnpm --filter @mmorpg/client-web build && pnpm --filter @mmorpg/editor build',
  },
  { name: 'slow', ...vitest('slow', [undefined]) },
  {
    name: 'e2e',
    ...vitest('e2e', ['parallel', 'serial']),
    lock: lockFor(resolve(dirname(fileURLToPath(import.meta.url)), '..')),
  },
];

/** The program and arguments that run a part: under `flock <file>` when the part has a lock. */
export function spawnOf(part) {
  const line = commandOf(part);
  return part.lock ? ['flock', [part.lock, 'sh', '-c', line]] : ['sh', ['-c', line]];
}

/** The shell line of a part: each half is one `pnpm vitest run`; the part fails if any does. */
export function commandOf(part) {
  if (part.command) return part.command;
  const runs = part.halves.map(
    (half) =>
      `TEST_SCOPE=${part.scope}${half ? ` TEST_PART=${half}` : ''} pnpm vitest run; r=$((r || $?))`,
  );
  return `r=0; ${runs.join('; ')}; exit $r`;
}
