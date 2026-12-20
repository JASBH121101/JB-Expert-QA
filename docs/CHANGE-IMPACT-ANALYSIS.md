# Change-impact analysis

The Project Auditor can calculate the likely impact of a set of changed source paths without running project code.

## Usage

Pass one or more changed paths to the Project Auditor CLI:

```bash
node src/project-cli.js ./project --changed-file=src/inventory/store.js --changed-file=src/inventory/service.js --format=json
```

The report publishes `analysisScope.changeImpact` and the advisory `CODE-IMPACT-SUMMARY` finding. The graph follows relative static imports, re-exports, literal dynamic imports and literal CommonJS `require()` edges. It traverses direct and transitive importers and recommends connected test files; it does not execute the recommended tests.

## Coverage semantics

The graph is marked partial when the scan cannot resolve a material boundary, including parse failures, unresolved relative paths, non-literal imports, common unresolved path aliases, unsupported Vue/Svelte module edges, missing changed paths, scan truncation or changed non-module files.

Bare package imports are not treated as local dependencies. The current resolver does not claim to resolve arbitrary bundler aliases, package export maps, workspace-specific resolution rules, reflection, runtime-generated imports or dynamic module loading. These boundaries appear in the report's `coverageGaps`.

A complete result means the bounded static relative-import graph was resolved for the scanned files. It does not prove runtime reachability or guarantee that the recommended tests cover the changed behavior.

## Safety and interpretation

The analysis reads the already-collected source text and never executes project code, runs tests, mutates files or submits application actions. Recommendations are informational and do not change the quality score or certify the project. Run the full regression and certification suites before release.
