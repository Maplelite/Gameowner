import { ModuleLoadError, Server, type ServerConfigInput } from '@mmorpg/core';
import type { ModuleDefinition } from '@mmorpg/sdk';

export interface DisableResult {
  disabled: string | null;
  outcome: 'booted' | 'refused' | 'failed';
  detail: string;
}

function idOf(def: ModuleDefinition): string {
  return def.manifest.id;
}

async function tryBoot(
  defs: ModuleDefinition[],
  config: ServerConfigInput,
): Promise<{ ok: true } | { ok: false; err: unknown }> {
  const server = new Server({
    config: { host: '127.0.0.1', port: 0, autoTick: false, logLevel: 'silent', ...config },
    modules: defs,
  });
  try {
    await server.start();
    server.runTick();
    const res = await fetch(server.url('/healthz'));
    if (res.status !== 200) throw new Error(`health check returned ${res.status}`);
    return { ok: true };
  } catch (err) {
    return { ok: false, err };
  } finally {
    await server.stop().catch(() => {});
  }
}

/**
 * Boots the full set, then once per module with that module disabled (design 2.9.5).
 * Each boot must either succeed (dependents degrade) or fail fast with an error that
 * names the disabled module. Anything else is a failure.
 */
export async function runDisableTest(
  defs: ModuleDefinition[],
  config: ServerConfigInput,
): Promise<DisableResult[]> {
  const results: DisableResult[] = [];
  const full = await tryBoot(defs, config);
  results.push(
    full.ok
      ? { disabled: null, outcome: 'booted', detail: `${defs.length} modules` }
      : { disabled: null, outcome: 'failed', detail: String((full as { err: unknown }).err) },
  );
  for (const def of defs) {
    const id = idOf(def);
    const r = await tryBoot(
      defs.filter((d) => d !== def),
      config,
    );
    if (r.ok) {
      results.push({ disabled: id, outcome: 'booted', detail: 'dependents degraded' });
    } else if (r.err instanceof ModuleLoadError && r.err.missing === id) {
      results.push({ disabled: id, outcome: 'refused', detail: r.err.message });
    } else {
      results.push({ disabled: id, outcome: 'failed', detail: String(r.err) });
    }
  }
  return results;
}
