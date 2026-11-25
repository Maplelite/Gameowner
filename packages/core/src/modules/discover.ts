import { readdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import type { ModuleDefinition } from '@mmorpg/sdk';
import { ModuleLoadError, parseManifest } from './plan.js';

export interface ModuleSource {
  id: string;
  dir: string;
  /** Imports the module. `fresh` bypasses the import cache for hot reload. */
  load(fresh?: boolean): Promise<ModuleDefinition>;
}

const packageSchema = z.object({
  name: z.string().optional(),
  mmorpg: z.object({ entry: z.string().default('./src/index.ts') }).optional(),
});

let reloadCounter = 0;

/**
 * Finds module packages in the given folders: built-in modules/ and the third-party
 * /modules folder load the same way, through the SDK only (design 2.2). A module
 * package has an "mmorpg" field in package.json and default-exports its definition.
 */
export async function discoverModules(dirs: readonly string[]): Promise<Map<string, ModuleSource>> {
  const found = new Map<string, ModuleSource>();
  for (const root of dirs) {
    if (!existsSync(root)) continue;
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = resolve(root, entry.name);
      const pkgPath = join(dir, 'package.json');
      if (!existsSync(pkgPath)) continue;
      const pkg = packageSchema.parse(JSON.parse(await readFile(pkgPath, 'utf8')));
      if (!pkg.mmorpg) continue;
      const file = pathToFileURL(resolve(dir, pkg.mmorpg.entry)).href;
      const load = async (fresh = false) => {
        const mod = (await import(fresh ? `${file}?reload=${++reloadCounter}` : file)) as {
          default?: ModuleDefinition;
        };
        if (!mod.default?.manifest) {
          throw new ModuleLoadError(`${dir} does not default-export a module definition`);
        }
        return mod.default;
      };
      const def = await load();
      const { id } = parseManifest(def);
      const existing = found.get(id);
      if (existing)
        throw new ModuleLoadError(`module ${id} found twice: ${existing.dir} and ${dir}`, id);
      found.set(id, { id, dir, load });
    }
  }
  return found;
}

const modulesFileSchema = z.object({
  enabled: z.array(z.string()),
});

/** modules.json decides what loads for a game (design 2.2, 2.9.5). */
export async function readModulesFile(path: string): Promise<string[]> {
  const parsed = modulesFileSchema.safeParse(JSON.parse(await readFile(path, 'utf8')));
  if (!parsed.success) throw new Error(`${path}: expected { "enabled": [module ids] }`);
  return parsed.data.enabled;
}

export async function loadEnabledModules(
  sources: Map<string, ModuleSource>,
  enabled: readonly string[],
): Promise<ModuleDefinition[]> {
  const defs: ModuleDefinition[] = [];
  for (const id of enabled) {
    const source = sources.get(id);
    if (!source)
      throw new ModuleLoadError(
        `modules.json enables ${id}, but no module with that id was found`,
        id,
      );
    defs.push(await source.load());
  }
  return defs;
}
