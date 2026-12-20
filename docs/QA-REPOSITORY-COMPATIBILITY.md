# QA Repository Compatibility

## Purpose

This document defines which file formats the local scanner can read, which source formats have AST/module-graph support, and which analyses deliberately remain scoped. Reading a file is not the same as parsing its language, resolving every dependency, or proving application behavior.

## Compatibility matrix

| Format | Scanner reads | AST / module graph | Complexity and maintainability | Remaining boundary |
| --- | --- | --- | --- | --- |
| JavaScript: `.js`, `.mjs`, `.cjs` | Yes | Acorn; Babel JSX fallback when JSX appears in `.js` | Yes | Runtime-computed imports and custom aliases remain partial. |
| JSX: `.jsx` | Yes | Babel ESTree | Yes | JSX/component semantics are not fully type-checked. |
| TypeScript: `.ts`, `.mts`, `.cts` | Yes | Babel ESTree | Yes | No TypeScript compiler/type-checker or full type-symbol analysis. |
| React TSX: `.tsx` | Yes | Babel ESTree | Yes | No React hooks, component lifecycle or render-behavior analysis. |
| Vue: `.vue` | Yes | Not parsed as a single-file component | No | Module imports inside component blocks are an explicit coverage boundary. |
| Svelte: `.svelte` | Yes | Not parsed as a single-file component | No | Component scripts/templates require a dedicated Svelte adapter. |
| HTML / CSS / SCSS / Sass / Less | Yes | No shared JS AST | No | Existing language, CSS selector and visual specialists cover their documented checks only. |
| SQL / Prisma | Yes | No shared JS AST | No | Existing database rules inspect supported text patterns; they do not inspect a live schema. |
| Shell / PowerShell / GraphQL: `.sh`, `.ps1`, `.graphql`, `.gql` | Yes | No AST in this profile | No | Counted as source outside the AST metrics profile; no function or module-graph coverage is claimed. |
| Python / Ruby / PHP / Java / Kotlin / Go / Rust / C# and others | Selected text formats | No AST in this profile | No | Only applicable scanners/specialists run; no generic cross-language AST claim. |

## Parser architecture

- Acorn parses `.js`, `.mjs` and `.cjs`.
- Babel parser in ESTree compatibility mode parses `.jsx`, `.ts`, `.tsx`, `.mts` and `.cts`.
- The parser adapter returns ASTs and bounded executable-token metadata. It never evaluates application code.
- JSX/TSX syntax can be traversed for function metrics and statically declared module references. This does not make the engine a React compiler or a TypeScript type checker.

## Analyses that now cover JavaScript, JSX and TypeScript

The extended parser is used by:
- AST complexity, function maintainability and exact normalized duplicate-body metrics.
- Static relative import/re-export graph analysis used by change-impact test recommendations.
- Unused-export reachability, unresolved relative import checks and circular module graph analysis.

The change-impact graph remains recommendation-only: it selects connected test files; it does not execute them. The graph resolves extensionless paths, common JS-to-TS/TSX source extensions, TypeScript `import = require()` and `import("...")` type references, literal `require.resolve()` references, and `new URL("./module", import.meta.url)` references. Query and hash suffixes are removed for local path matching. It uses scanned `package.json` dependency declarations to distinguish known external packages from bare imports that may be custom aliases or virtual modules; undeclared non-relative imports are reported as partial rather than silently ignored. It does not resolve arbitrary compiler/bundler alias maps, package `imports` mappings, or bundler glob expansion such as `import.meta.glob()`. Non-literal runtime loading and unresolved aliases remain coverage boundaries.

## Deliberately scoped analyses

Unused local bindings/imports and unreferenced function/class declarations still use conservative JavaScript-only lexical heuristics. They are not enabled for TypeScript/JSX just because those files now parse for metrics and module graphs. When typed sources are present, the report emits `CODE-DEAD-LOCAL-TYPED-SCOPE` with `coverage-warning` confidence and the overall assessment remains partial.

Vue and Svelte single-file components are read by the scanner but are not parsed as framework components. Their internal scripts, template bindings, generated module references and lifecycle semantics are not traversed. Their presence therefore limits module graph coverage when they contain imports/exports.

Shell/PowerShell scripts (`.sh`, `.ps1`) and GraphQL source (`.graphql`, `.gql`) are readable text inputs but are outside the AST function-metrics and JavaScript/TypeScript dependency-graph profiles. The metrics report counts them as unsupported source scope rather than implying that their functions or references were analyzed.

## Frameworks and repository archetypes

**Supported for static syntax and dependency coverage:** plain JavaScript, TypeScript libraries, JSX projects, React with TSX, mixed JS/TS workspaces, and monorepos whose relative imports resolve to scanned files.

**Not certified by this scope:** Next.js runtime/build conventions, React Server Components semantics, Vite/Webpack alias resolution, Angular/Svelte/Vue single-file component compilation, framework dependency injection, runtime route discovery, or bundler-generated modules. The scanner may read files from these projects, but only the checks described in this matrix are claimed.

## Validation fixtures

The Phase 5 regression suite includes:
- Acorn and Babel parser fixtures for JS, JSX, TS and TSX source.
- React TSX function metrics and exact TypeScript duplicate-body token checks.
- Type-only imports and TS export references in the dead-code module graph.
- Mixed TS/TSX imports and TSX test selection in the change-impact graph.
- Vue single-file components remaining explicit unsupported module-graph boundaries.
- End-to-end report assertions for supported extensions and partial local-symbol coverage.

Fixture pass results are not a statistical precision/recall measurement and do not replace tests against a representative, human-reviewed real-repository corpus.
## Phase 5 verification record

- Implementation revision verified by CI: `7fffd37f3a91e0385356ccf87d760872fbdc6e06`.
- Block 7 false-positive and full-project auditor gate: passed.
- Core validation: Node.js 22 and 24 both passed. Each runtime reported 2,311 tests, 2,296 passed, 0 failed and 15 skipped.
- NPM package distribution validation: both Node.js 22 and 24 jobs passed; all seven engine packages were packed, installed and smoke-tested.
- JB Engines Certification: all 30 individual jobs completed successfully.
- Security QA, Security Guard, Language QA, internationalization, PostgreSQL integration, JBAE Worker bundle, engine integration contracts, SCCM evidence gates and ecosystem benchmark: passed.

This phase validates parser behavior and bounded static-analysis paths with deterministic source fixtures, plus the full auditor against the JB Expert QA repository itself. It does **not** claim a live audit of an external customer repository, a Next.js/Vue/Svelte production build, React runtime semantics, or a human-labeled statistical precision/recall study. Those require separately selected repositories, their native build/test commands, and reviewed expected findings.

The document-only commit that records this verification does not alter the tested implementation revision above.
