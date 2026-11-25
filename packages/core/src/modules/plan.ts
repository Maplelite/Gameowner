import semver from 'semver';
import {
  layerRank,
  moduleManifestSchema,
  SDK_VERSION,
  type ModuleDefinition,
  type ModuleManifest,
} from '@mmorpg/sdk';

export class ModuleLoadError extends Error {
  constructor(
    message: string,
    /** The module the error is about, and the missing dependency when there is one. */
    readonly moduleId?: string,
    readonly missing?: string,
  ) {
    super(message);
  }
}

export interface PlannedModule {
  def: ModuleDefinition;
  manifest: ModuleManifest;
}

export function parseManifest(def: ModuleDefinition): ModuleManifest {
  const parsed = moduleManifestSchema.safeParse(def.manifest);
  if (!parsed.success) {
    const id = (def.manifest as { id?: unknown })?.id;
    throw new ModuleLoadError(
      `invalid manifest${typeof id === 'string' ? ` for ${id}` : ''}: ${parsed.error.issues
        .map((i) => `${i.path.join('.') || 'manifest'}: ${i.message}`)
        .join('; ')}`,
      typeof id === 'string' ? id : undefined,
    );
  }
  return parsed.data;
}

/**
 * Validates the enabled set and returns it in dependency order (design 2.2, 2.9.2,
 * 2.9.5): manifests, semver ranges, layers, meta modules with optional deps only, and
 * an acyclic graph over required and optional dependencies. A missing required
 * dependency fails fast with an error naming it.
 */
export function planModules(defs: readonly ModuleDefinition[]): PlannedModule[] {
  const byId = new Map<string, PlannedModule>();
  for (const def of defs) {
    const manifest = parseManifest(def);
    if (byId.has(manifest.id))
      throw new ModuleLoadError(`module ${manifest.id} is listed twice`, manifest.id);
    byId.set(manifest.id, { def, manifest });
  }

  for (const { manifest: m } of byId.values()) {
    if (!semver.satisfies(SDK_VERSION, m.sdk)) {
      throw new ModuleLoadError(
        `${m.id} needs SDK ${m.sdk}, but the server runs SDK ${SDK_VERSION}`,
        m.id,
      );
    }
    if (m.layer === 'meta' && Object.keys(m.requires).length > 0) {
      throw new ModuleLoadError(
        `${m.id} is a meta module, so every dependency must be optional (requires: ${Object.keys(m.requires).join(', ')})`,
        m.id,
      );
    }
    const check = (dep: string, range: string, required: boolean) => {
      const target = byId.get(dep);
      if (!target) {
        if (required) {
          throw new ModuleLoadError(
            `${m.id} requires module ${dep}, which is not enabled`,
            m.id,
            dep,
          );
        }
        return;
      }
      if (!semver.satisfies(target.manifest.version, range, { includePrerelease: true })) {
        throw new ModuleLoadError(
          `${m.id} needs ${dep} ${range}, but ${dep} ${target.manifest.version} is enabled`,
          m.id,
          dep,
        );
      }
      if (layerRank(target.manifest.layer) > layerRank(m.layer)) {
        throw new ModuleLoadError(
          `${m.id} (${m.layer}) cannot depend on ${dep} (${target.manifest.layer}): upward layer dependency`,
          m.id,
          dep,
        );
      }
    };
    for (const [dep, range] of Object.entries(m.requires)) check(dep, range, true);
    for (const [dep, range] of Object.entries(m.optional)) check(dep, range, false);
  }

  // Depth-first topological sort over every present dependency; ids sorted for a stable order.
  const order: PlannedModule[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (id: string, path: string[]) => {
    const s = state.get(id);
    if (s === 'done') return;
    if (s === 'visiting') {
      const cycle = [...path.slice(path.indexOf(id)), id];
      throw new ModuleLoadError(`dependency cycle: ${cycle.join(' -> ')}`, id);
    }
    state.set(id, 'visiting');
    const { manifest } = byId.get(id)!;
    const deps = [...Object.keys(manifest.requires), ...Object.keys(manifest.optional)]
      .filter((d) => byId.has(d))
      .sort();
    for (const dep of deps) visit(dep, [...path, id]);
    state.set(id, 'done');
    order.push(byId.get(id)!);
  };
  for (const id of [...byId.keys()].sort()) visit(id, []);
  return order;
}
