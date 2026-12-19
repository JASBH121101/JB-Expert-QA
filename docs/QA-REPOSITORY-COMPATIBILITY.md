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
| Python / PHP / Java / Go / Rust / C# and others | Selected text formats | No AST in this profile | No | Only applicable scanners/specialists run; no generic cross-language AST claim. |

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

The change-impact graph remains recommendation-only: it selects connected test files; it does not execute them. The graph resolves extensionless paths, common JS-to-TS/TSX source extensions, and TypeScript `import = require()` declarations with literal module targets. It does not resolve arbitrary compiler aliases such as `@/`, `~/`, `#/` or `src/`, package imports, or non-literal runtime loading. Those boundaries are reported as partial where detected.

## Deliberately scoped analyses

Unused local bindings/imports and unreferenced function/class declarations still use conservative JavaScript-only lexical heuristics. They are not enabled for TypeScript/JSX just because those files now parse for metrics and module graphs. When typed sources are present, the report emits `CODE-DEAD-LOCAL-TYPED-SCOPE` with `coverage-warning` confidence and the overall assessment remains partial.

Vue and Svelte single-file components are read by the scanner but are not parsed as framework components. Their internal scripts, template bindings, generated module references and lifecycle semantics are not traversed. Their presence therefore limits module graph coverage when they contain imports/exports.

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
