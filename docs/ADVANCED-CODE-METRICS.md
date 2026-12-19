# Advanced Source-Code Metrics

JB Expert QA's local project auditor now includes an Acorn-based AST metrics profile for production JavaScript. It is deterministic, runs locally, does not execute project code, and does not require a paid AI service.

## Supported scope

The initial parser profile analyzes production `.js`, `.mjs` and `.cjs` files. Test/spec directories are excluded from these maintainability signals so fixture code does not distort production metrics.

JSX, TypeScript, framework component files (`.jsx`, `.ts`, `.tsx`, `.mts`, `.cts`, `.vue`, `.svelte`) and other language source files (`.py`, `.rb`, `.php`, `.java`, `.kt`, `.go`, `.rs`, `.cs`) are reported as outside this parser profile rather than treated as successfully analyzed. This is a declared scope limitation, not a failed JavaScript parse; the report marks the metric status as `scoped` and leaves other languages to their applicable specialists. A JavaScript parse failure or a collection limit marks the JavaScript metric scan as `partial` and produces an inconclusive coverage finding.

## Metrics

| Rule | Default review threshold | Evidence |
| --- | --- | --- |
| `code-quality.cyclomatic-complexity` | Greater than 10 | Decision-path count, branch count, cognitive complexity and function location |
| `code-quality.function-maintainability` | More than 80 lines, 5 parameters, nesting depth 4 or cognitive complexity 18 | Function size, parameters, nesting, cognitive complexity and heuristic score |
| `code-quality.duplicate-function-bodies` | At least 48 executable tokens and 6 body lines containing tokens (blank/comment-only lines do not count) | Exact normalized token fingerprint and source locations |

Cyclomatic complexity counts conditional branches, loops, catch clauses, switch alternatives, conditional expressions and logical decision operators. Switch cases are counted as decision alternatives, excluding the default case.

The maintainability score is a bounded internal heuristic for prioritizing review. It is **not** the standardized Maintainability Index and should not be compared directly with scores from other tools.

Duplicate detection compares function-body token sequences. Whitespace and comments are ignored; identifier names and executable token values are preserved. Renamed copies may therefore not match, while an exact repeated implementation is surfaced for review.

## Interpretation and safety

All three metric findings are advisory observations with review-only confidence. They do not lower the project score, fail the build by themselves, delete code, or trigger automatic refactoring. A duplicate may be intentional, and a complex function may have a valid domain reason to retain its structure.

Tune thresholds through the project audit configuration's `thresholds` object:

- `maxCyclomaticComplexity`
- `maxFunctionLines`
- `maxFunctionParameters`
- `maxNestingDepth`
- `maxCognitiveComplexity`

The report exposes the parser, supported extensions, analyzed file/function counts, parse omissions, unsupported source count, duplicate groups and coverage status under `analysisScope.codeMetrics`.

## Next coverage extension

A parser adapter for TypeScript and JSX is a separate future task. It should be added only with parser-specific regression fixtures and explicit coverage accounting; unsupported syntax must never be silently counted as analyzed.
