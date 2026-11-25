import { resolve } from 'node:path';
import { AMENDMENTS, amendedGraph, DESIGN_GRAPH } from './design-graph.js';
import { checkGraph, graphIssues, lintModules } from './lint.js';

const root = resolve(import.meta.dirname, '../..');
const dirs = (process.env.MODULE_DIRS ?? resolve(root, 'modules')).split(':');
let failed = false;

// 1. The design's full module set (2.9.4).
const asWritten = graphIssues(checkGraph(DESIGN_GRAPH));
const design = checkGraph(amendedGraph());
const designIssues = graphIssues(design);
console.log(
  `design graph: ${design.modules} modules, ${design.edges} edges, ${design.upward.length} upward edges, ${design.cycles.length} cycles`,
);
if (asWritten.length > 0) {
  console.log(
    `  2.9.4 as written has ${asWritten.length} conflict(s); amendments from docs/design/REVIEW.md:`,
  );
  for (const a of AMENDMENTS) console.log(`  - ${a.issue} ${a.module}: ${a.change}. ${a.reason}`);
}
for (const i of designIssues) {
  failed = true;
  console.error(`  error: ${i.message}`);
}

// 2. The module packages in the repository.
const { issues, report } = await lintModules(dirs);
console.log(
  `module packages: ${report.modules} modules, ${report.edges} edges, ${report.upward.length} upward edges, ${report.cycles.length} cycles`,
);
for (const i of issues) {
  failed = true;
  console.error(`  error: ${i.module}${i.file ? ` (${i.file})` : ''}: ${i.message}`);
}

process.exit(failed ? 1 : 0);
