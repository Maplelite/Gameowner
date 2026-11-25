import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AMENDMENTS, amendedGraph, DESIGN_GRAPH } from './design-graph.js';
import { checkGraph, importsOf, lintModules, stripComments } from './lint.js';

describe('design graph (2.9.4)', () => {
  it('covers every module from the layer table', () => {
    expect(Object.keys(DESIGN_GRAPH)).toHaveLength(42);
  });

  it('has zero upward edges and zero cycles once amended', () => {
    const report = checkGraph(amendedGraph());
    expect(report).toMatchObject({ upward: [], cycles: [], missing: [], metaRequired: [] });
  });

  it('records why each amendment is needed', () => {
    const asWritten = checkGraph(DESIGN_GRAPH);
    expect([...asWritten.cycles].sort()).toEqual(['admin <-> editor', 'loot <-> mobs <-> pets']);
    expect(asWritten.metaRequired).toEqual([
      'calendar (meta) requires core-world',
      'fx (meta) requires core-world',
    ]);
    expect(AMENDMENTS.map((a) => a.issue)).toEqual([
      'D1',
      'D2',
      'D2',
      'D3',
      'D4',
      'D9',
      'D28',
      'D29',
      'D30',
      'D31',
      'D32',
      'D34',
      'D37',
      'D38',
      'D39',
      'D41',
      'D42',
      'D43',
      'D44',
      'D45',
      'D46',
      'D47',
      'D48',
      'D49',
      'D50',
      'D51',
      'D52',
      'D53',
      'D54',
      'D55',
      'D56',
      'D57',
      'D58',
      'D65',
      'D61',
      'D63',
      'D76',
      'D77',
      'D62',
      'D73',
      'D82',
      'D83',
      'D84',
      'D85',
      'D86',
      'D87',
      'D88',
      'D89',
    ]);
  });
});

describe('module lint', () => {
  it('finds imports in every form', () => {
    expect(
      importsOf(
        `import a from 'x'; import type { B } from "y"; export * from './z.js'; await import('w'); import 'side';`,
      ),
    ).toEqual(['x', 'y', './z.js', 'w', 'side']);
  });

  it('ignores comments but keeps strings when looking for table names', () => {
    expect(
      stripComments("const a = 'x // y'; // core_audit_log\n/* i18n_strings */ const b = `z`;"),
    ).toBe("const a = 'x // y'; \n const b = `z`;");
  });

  it('counts a table as used only where SQL names it', async () => {
    const { issues } = await lintModules([
      resolve(import.meta.dirname, '../../tests/fixtures/lint-modules'),
    ]);
    // beta/src/index.ts mentions alpha_things in a message, which is not a use.
    expect(issues.filter((i) => i.file === 'src/index.ts')).toEqual([]);
  });

  it('reports every rule violation in the fixtures', async () => {
    const { issues, report } = await lintModules([
      resolve(import.meta.dirname, '../../tests/fixtures/lint-modules'),
    ]);
    const lines = issues
      .map((i) => `${i.module}${i.file ? ` ${i.file}` : ''}: ${i.message}`)
      .sort();
    expect(report.upward).toEqual(['gamma (foundation) -> beta (gameplay)']);
    expect(lines).toEqual(
      [
        'gamma: upward edge: gamma (foundation) -> beta (gameplay)',
        "beta src/bad.ts: import '@mmorpg/module-alpha/src/util' reaches into the internals of alpha",
        "beta src/bad.ts: import '@mmorpg/auth-kit': modules reach the engine only through @mmorpg/sdk",
        "beta src/bad.ts: import '@mmorpg/core': modules reach the engine only through @mmorpg/sdk",
        "beta src/bad.ts: import '@mmorpg/sdk/src/module': use the SDK root only",
        "beta src/bad.ts: import 'lodash' is not a dependency in package.json",
        "beta src/bad.ts: import '../../alpha/src/util.js' reaches outside the module package",
        'beta src/bad.ts: imports gamma without a manifest entry',
        'beta src/bad.ts: uses table alpha_things, owned by alpha; use its API',
        'beta src/bad.ts: uses table character_sessions, owned by core; use its API',
      ].sort(),
    );
  });
});
