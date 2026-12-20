# Local project audits

JB Expert QA can inspect a local source tree without executing the project or sending its files to an external service.

## Run

~~~bash
npm run audit:project -- .
npm run audit:project -- ../ERP-Perfume --format=markdown
npm run audit:project -- ../Cat-logo --format=html --output=reports/project-audit.html
npm run audit:project -- ../ERP-Perfume --config=../ERP-Perfume/jb-expert-qa.config.json --format=markdown
~~~

## Project-specific profiles

The project auditor accepts a JSON policy file through `--config=PATH`. This keeps engine code shared while letting each repository set its own profile, scoring weights, severity penalties, score threshold, source-size threshold, and scanner limits.

Example:

~~~bash
npm run audit:project -- . --config=./jb-expert-qa.config.json
npm run audit:project -- . --config=./jb-expert-qa.config.json --format=markdown --output=reports/qa.md
~~~

The `scan` section supports `maxFiles`, `maxFileBytes`, `maxTotalBytes`, and `maxDepth`. Omitted values use the safe engine defaults. Invalid values and unknown scanner options stop the audit instead of silently falling back. Config files contain policy only; do not put API keys, credentials, or customer information in them.

A repository may keep its own `jb-expert-qa.config.json` and pass it to CI. The shared engine's default profile remains unchanged for projects without a custom file.

The scanner reads supported text files, skips dependency/build/VCS folders, never follows symbolic links, enforces file-count and size limits, and does not open local environment or credential files such as environment files, package-manager auth files, private keys, or certificate containers. Environment filenames are matched case-insensitively. It reports the presence of skipped sensitive files without including their contents.

An audit is marked incomplete and cannot pass when the scan reaches its file/depth limit, skips oversized files, or cannot read supported files. Increase the scan limits or resolve the access errors, then rerun the audit.

## Exit status and coverage gate

The CLI returns exit code `0` only when the numerical scoring policy passes **and** the report has sufficient, complete coverage. A raw score at or above the configured minimum is not enough when the report status is partial, the source scan is incomplete, or a requested change-impact analysis has unresolved coverage boundaries. Such reports are still written in the selected JSON, Markdown or HTML format, but the process returns a non-zero exit code so CI cannot interpret a review-required report as a clean pass.

This is deliberate for typed and framework repositories: TypeScript/JSX syntax and module references can be parsed, while the unused-local-symbol heuristics remain explicitly partial. A reviewer can inspect the report and decide whether to resolve the unsupported scope or provide project-specific validation. The CLI does not silently convert partial source analysis into a pass.

The same end-to-end contract is exercised by `npm run test:project-audit-e2e`, including clean-project recovery (exit 0), partial typed-source coverage (exit 1 even when the numerical score passes), scan-limit failure, secret exclusion, report output errors and recovery after a rule error.

## Online dependency advisories (optional)

The project auditor can query OSV.dev for known vulnerabilities in exact npm package versions. This is disabled by default in the shared engine and is enabled only when a project profile explicitly sets `advisories.enabled: true`.

Example profile section:

~~~json
{
  "advisories": {
    "enabled": true,
    "required": false,
    "provider": "osv",
    "maxPackages": 1000,
    "batchSize": 100,
    "maxVulnerabilities": 200,
    "timeoutMs": 8000
  }
}
~~~

The scanner prefers resolved versions from npm `package-lock.json` or `npm-shrinkwrap.json`. If no supported lockfile exists, it may check exact versions from the root `package.json`, but labels that result **partial** because transitive dependencies are not covered. Ranged versions such as `^4.0.0`, `latest`, Git URLs and workspace references are not guessed.

Only npm package names and exact versions are sent to the fixed OSV.dev API endpoint. Project source, environment files, credentials, repository contents, and customer data are not sent. The lookup uses bounded batches, response-size limits, request timeouts, package/vulnerability caps, and no API key. It does not install packages or run package lifecycle scripts.

When `required` is false, an unavailable or partial online lookup is reported but does not by itself block the audit. When `required` is true, incomplete advisory coverage becomes a critical finding and blocks a passing result. Known advisories are assigned severity using the OSV record's severity fields or CVSS score; records without usable severity default to medium for manual review.

OSV.dev is an external advisory source, not a guarantee that every vulnerability is known or that a package is safe. A clean result means no matching advisories were returned for the versions queried at that time.

## AST metrics and change-impact analysis

The Project Auditor includes a bounded Acorn/Babel AST profile for JavaScript, JSX and TypeScript. It reports cyclomatic/cognitive complexity, function maintainability signals and duplicate function-body fingerprints as informational observations; these signals do not reduce the project score and never trigger automatic refactoring.

When changed files are supplied, the auditor can build a bounded static reverse-dependency graph and recommend related test files:

~~~bash
npm run audit:project -- . --changed-file=src/catalog.js --changed-file=src/inventory.js
~~~

Change-impact results are recommendation-only. They do not execute the recommended tests. Dynamic imports, unresolved aliases/paths, unsupported module formats and scan gaps remain explicit coverage boundaries. The extended AST parser does not replace the legacy JavaScript-only dead-code analysis, whose separate coverage warnings remain in the report.

See [Advanced Code Metrics](ADVANCED-CODE-METRICS.md) and [QA Repository Compatibility](QA-REPOSITORY-COMPATIBILITY.md) for supported syntax and analysis limitations.

## Current static specialists

- **Code quality:** scan completeness, unusually large source files, and absence of recognizable test files.
- **Security:** likely hardcoded credentials (redacted from output), dynamic code execution, raw HTML sinks, disabled TLS verification, and local sensitive files.
- **Dependencies:** floating package versions, missing root lockfiles, malformed package manifests, and risky install lifecycle scripts.
- **Database:** destructive SQL operations, PostgreSQL SECURITY DEFINER functions without an explicit per-function search_path, unsafe Prisma raw-query APIs, Prisma and SQL foreign-key fields that may lack a supporting leading index, broad grants to `PUBLIC`, elevated PostgreSQL role attributes, and `CREATE INDEX CONCURRENTLY` inside explicit transactions.

## HTML sink classification

HTML-producing assignments are classified rather than all receiving the same penalty:

- Static markup with no dynamic interpolation is not reported as an injection finding.
- Dynamic markup using a recognized escaping helper (for example, `esc()` or `escapeHtml()`) or a local renderer that calls one is retained as an informational review item. The analyzer does not prove that every interpolation is escaped in the correct HTML text, attribute, or URL context.
- Common untrusted-input sources reaching a sink without a recognized escaping call are high severity.
- Dynamic sinks whose data flow cannot be resolved remain medium severity and require manual review.

The source checks are intentionally heuristic. A helper name is not proof that the implementation is correct, and untrusted input that passes through an unrecognized variable or wrapper may not be classified as high severity. Prefer `textContent` and DOM node APIs where practical, and review all dynamic HTML generation before release.

## Important limits

This is deterministic static analysis, not a generative AI review or a complete security scanner. Pattern matching can miss vulnerabilities and can report false positives. Review each item in context.

The project auditor does not execute source files, install packages, access a database, resolve dependency CVEs, or query an online advisory service. It cannot certify that dependencies are safe or current. Database checks are limited to visible SQL and recognized source patterns; they do not inspect a live database schema or migration history.

All scanning is read-only. Findings are recommendations for a human reviewer; the engine does not repair project files.

## Main-branch file-size baselines

Large source files remain findings. A repository may provide a reviewed fileSizeBaseline map in its project profile, keyed by exact repository-relative path and containing the recorded line count from the selected base branch.

~~~json
{
  "thresholds": {
    "minimumScore": 80,
    "failOnCritical": true,
    "maxFileLines": 700
  },
  "fileSizeBaseline": {
    "src/legacy-module.js": 1840
  }
}
~~~

The configured maxFileLines threshold is not changed by a baseline. A file already above the threshold but no larger than its recorded baseline remains visible as an informational baselineDebt diagnostic. Its original medium severity is retained in absoluteScoring, so the absolute project-health score still reflects the debt. The main scoring result is baseline-adjusted and is suitable for a pull-request regression gate.

Any growth above the recorded line count returns to medium severity, and a new file that exceeds the limit is medium from its first audit. Baseline paths and counts are validated; absolute paths, traversal segments, and invalid counts are rejected. Keep the baseline pinned to an identified base commit and refresh it only as an explicit architecture-maintenance decision, never to conceal growth.

Reports expose:
- scoring: baseline-adjusted score used by the PR gate.
- absoluteScoring: score with accepted inherited file-size findings restored to their original severity.
- baselineAssessment: threshold, baseline entry count, and the exact inherited files accepted for delta scoring.

An absolute score below the configured minimum remains visible and must be addressed as project-wide architectural debt. The baseline mechanism does not waive critical findings, incomplete scans, execution errors, dependency findings, security findings, or database findings.

## Change impact and recommended regression tests

For a pull request or a focused local review, pass every changed repository-relative path with a repeated `--changed-file` option:

~~~bash
npm run audit:project -- . --changed-file=src/inventory.js --changed-file=src/admin/products.js --format=markdown
~~~

The report exposes `analysisScope.changeImpact`: changed paths found in the current scan, direct and transitive dependents, and test files selected through the reverse import graph. Test files are recognized by common `tests`, `__tests__`, and `spec` directories or `.test.*` / `.spec.*` names. The graph supports static relative imports and re-exports, literal dynamic imports, literal CommonJS `require()`, extensionless JavaScript imports, and `index.js`-style resolution.

This is a **test recommendation**, not test execution. It does not submit forms, run project code, or alter files. Run the recommended test files and then the full certification suite before release. No statically connected test file does not mean no tests are needed.

The graph supports relative `.js`, `.mjs`, `.cjs`, `.jsx`, `.ts`, `.tsx`, `.mts` and `.cts` modules using Acorn plus Babel ESTree parsing. A common `.js` import specifier can resolve to a scanned `.ts`, `.tsx` or `.jsx` source when appropriate. Changes to CSS, JSON, SQL, other assets or configuration files are reported as partial because their runtime dependencies are not modeled; known JavaScript/TypeScript importers of such files can still be included. Common source aliases such as `@/`, `~/`, `#/` and `src/` are reported as unresolved graph boundaries, while custom aliases and bare package specifiers are not resolved. Non-literal dynamic loading, parse failures, unresolved relative imports, Vue/Svelte component imports and scan omissions are exposed as coverage gaps and change the status to `partial`. Deleted or otherwise absent changed paths appear under `unresolvedChangedFiles`; without the previous file contents or a base-branch graph, dependents of a deleted module cannot be reconstructed. No recommendation is represented as a complete dependency proof.

The scanner reads Vue and Svelte files as text, but their single-file component blocks are not yet parsed into a module graph. Local unused-binding and function/class reference heuristics also remain JavaScript-only; when JSX or TypeScript source is present, the report emits `CODE-DEAD-LOCAL-TYPED-SCOPE` rather than claiming local symbol coverage. See [QA Repository Compatibility](QA-REPOSITORY-COMPATIBILITY.md) for the full format matrix and remaining scope boundaries.
