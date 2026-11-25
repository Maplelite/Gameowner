import { readdir, readFile } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import { join, relative, resolve, sep } from 'node:path';
import { layerRank, type Layer } from '@mmorpg/sdk';
import { coreMigrations, discoverModules } from '@mmorpg/core';
import { parseManifest } from '../../packages/core/src/modules/plan.js';
import type { DesignModule } from './design-graph.js';

export interface LintIssue {
  module: string;
  file?: string;
  message: string;
}

export interface GraphReport {
  modules: number;
  edges: number;
  upward: string[];
  cycles: string[];
  missing: string[];
  metaRequired: string[];
}

/** Checks a dependency graph against the layer rules (2.9.2) and acyclicity (2.9.5). */
export function checkGraph(graph: Record<string, DesignModule>): GraphReport {
  const report: GraphReport = {
    modules: 0,
    edges: 0,
    upward: [],
    cycles: [],
    missing: [],
    metaRequired: [],
  };
  const ids = Object.keys(graph).sort();
  report.modules = ids.length;
  const adj = new Map<string, string[]>();
  for (const id of ids) {
    const m = graph[id]!;
    if (m.layer === 'meta' && m.requires.length > 0) {
      report.metaRequired.push(`${id} (meta) requires ${m.requires.join(', ')}`);
    }
    const deps = [...m.requires, ...m.optional];
    adj.set(
      id,
      deps.filter((d) => graph[d]),
    );
    for (const dep of deps) {
      report.edges++;
      const target = graph[dep];
      if (!target) {
        report.missing.push(`${id} -> ${dep}`);
        continue;
      }
      if (layerRank(target.layer) > layerRank(m.layer)) {
        report.upward.push(`${id} (${m.layer}) -> ${dep} (${target.layer})`);
      }
    }
  }
  // Tarjan's strongly connected components: any component with more than one module is a cycle.
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const strong = (v: string) => {
    idx.set(v, index);
    low.set(v, index++);
    stack.push(v);
    onStack.add(v);
    for (const w of adj.get(v)!) {
      if (!idx.has(w)) {
        strong(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, idx.get(w)!));
      }
    }
    if (low.get(v) === idx.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1) report.cycles.push(comp.sort().join(' <-> '));
    }
  };
  for (const id of ids) if (!idx.has(id)) strong(id);
  return report;
}

/** Every graph entry starts with the id of the module it is about. */
export function graphIssues(report: GraphReport): LintIssue[] {
  const about = (entry: string) => entry.split(' ')[0]!;
  return [
    ...report.upward.map((e) => ({ module: about(e), message: `upward edge: ${e}` })),
    ...report.cycles.map((c) => ({ module: about(c), message: `cycle: ${c}` })),
    ...report.missing.map((e) => ({ module: about(e), message: `unknown module: ${e}` })),
    ...report.metaRequired.map((e) => ({
      module: about(e),
      message: `meta dependency must be optional: ${e}`,
    })),
  ];
}

/** A table named after a SQL keyword that reads or writes it. */
function sqlUse(table: string): RegExp {
  return new RegExp(
    `\\b(?:from|join|into|update|table|references|truncate)\\s+(?:only\\s+)?"?${table}\\b`,
    'i',
  );
}

/** Removes line and block comments, leaving strings (where SQL lives) alone. */
export function stripComments(source: string): string {
  return source.replace(
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (m, str: string | undefined) => str ?? '',
  );
}

async function sourceFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      // Tests may use test helpers and client-core; the rules apply to shipped code.
      if (!['node_modules', 'dist', 'test'].includes(entry.name))
        out.push(...(await sourceFiles(path)));
    } else if (/\.(ts|tsx|js|mjs)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(path);
    }
  }
  return out;
}

const IMPORT_RE =
  /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]|require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

export function importsOf(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(IMPORT_RE)) out.push((m[1] ?? m[2] ?? m[3] ?? m[4])!);
  return out;
}

/** Kernel tables no module may touch directly, read from the kernel's own migrations. */
const CORE_TABLES = [
  'core_migrations',
  ...coreMigrations.flatMap((m) =>
    [...m.sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?([a-z_][a-z0-9_]*)/g)].map((x) => x[1]!),
  ),
];

const PUBLIC_PACKAGES = new Set(['@mmorpg/sdk']);
const FORBIDDEN_PACKAGES = new Set([
  '@mmorpg/core',
  '@mmorpg/shared',
  '@mmorpg/client-core',
  '@mmorpg/auth-kit',
]);

interface ModuleInfo {
  id: string;
  dir: string;
  packageName: string;
  layer: Layer;
  requires: string[];
  optional: string[];
  tables: string[];
  dependencies: Set<string>;
}

/**
 * Lints module packages (design 2.2, 2.9.5, 2.9.6): manifests, layers and cycles over
 * the real module set, imports (SDK only, no internals, no undeclared modules, no
 * escaping the package) and direct use of tables owned by another module or the core.
 */
export async function lintModules(
  dirs: readonly string[],
): Promise<{ issues: LintIssue[]; report: GraphReport }> {
  const issues: LintIssue[] = [];
  const sources = await discoverModules(dirs);
  const modules: ModuleInfo[] = [];
  for (const source of sources.values()) {
    const manifest = parseManifest(await source.load());
    const pkg = JSON.parse(await readFile(join(source.dir, 'package.json'), 'utf8')) as {
      name?: string;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    modules.push({
      id: manifest.id,
      dir: source.dir,
      packageName: pkg.name ?? '',
      layer: manifest.layer,
      requires: Object.keys(manifest.requires),
      optional: Object.keys(manifest.optional),
      tables: manifest.tables,
      dependencies: new Set([
        ...Object.keys(pkg.dependencies ?? {}),
        ...Object.keys(pkg.devDependencies ?? {}),
      ]),
    });
  }

  const graph: Record<string, DesignModule> = {};
  for (const m of modules)
    graph[m.id] = { layer: m.layer, requires: m.requires, optional: m.optional };
  const report = checkGraph(graph);
  issues.push(...graphIssues(report));

  const tableOwner = new Map<string, string>(CORE_TABLES.map((t) => [t, 'core']));
  for (const m of modules) {
    for (const t of m.tables) {
      const owner = tableOwner.get(t);
      if (owner) issues.push({ module: m.id, message: `table ${t} is already owned by ${owner}` });
      else tableOwner.set(t, m.id);
    }
  }
  const byPackage = new Map(modules.map((m) => [m.packageName, m]));

  for (const m of modules) {
    const declared = new Set([...m.requires, ...m.optional]);
    for (const file of await sourceFiles(m.dir)) {
      const rel = relative(m.dir, file);
      const text = await readFile(file, 'utf8');
      for (const spec of importsOf(text)) {
        if (spec.startsWith('.')) {
          const target = resolve(file, '..', spec);
          if (!target.startsWith(m.dir + sep)) {
            issues.push({
              module: m.id,
              file: rel,
              message: `import '${spec}' reaches outside the module package`,
            });
          }
          continue;
        }
        if (spec.startsWith('node:') || builtinModules.includes(spec)) continue;
        const pkgName = spec.startsWith('@')
          ? spec.split('/').slice(0, 2).join('/')
          : spec.split('/')[0]!;
        if (PUBLIC_PACKAGES.has(pkgName)) {
          if (spec !== pkgName)
            issues.push({
              module: m.id,
              file: rel,
              message: `import '${spec}': use the SDK root only`,
            });
          continue;
        }
        if (FORBIDDEN_PACKAGES.has(pkgName)) {
          issues.push({
            module: m.id,
            file: rel,
            message: `import '${spec}': modules reach the engine only through @mmorpg/sdk`,
          });
          continue;
        }
        const other = byPackage.get(pkgName);
        if (other) {
          if (spec !== pkgName) {
            issues.push({
              module: m.id,
              file: rel,
              message: `import '${spec}' reaches into the internals of ${other.id}`,
            });
          } else if (!declared.has(other.id)) {
            issues.push({
              module: m.id,
              file: rel,
              message: `imports ${other.id} without a manifest entry`,
            });
          }
          continue;
        }
        if (!m.dependencies.has(pkgName)) {
          issues.push({
            module: m.id,
            file: rel,
            message: `import '${spec}' is not a dependency in package.json`,
          });
        }
      }
      // Table names in comments are documentation, not access. A table is used where SQL
      // names one, so a word such as "characters" in a message is not a use.
      const code = stripComments(text);
      for (const [table, owner] of tableOwner) {
        if (owner === m.id) continue;
        if (sqlUse(table).test(code)) {
          issues.push({
            module: m.id,
            file: rel,
            message: `uses table ${table}, owned by ${owner}; use its API`,
          });
        }
      }
    }
  }
  return { issues, report };
}
