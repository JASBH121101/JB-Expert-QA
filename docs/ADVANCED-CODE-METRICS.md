# Advanced Source-Code Metrics

JB Expert QA's local project auditor uses a deterministic AST profile: Acorn parses standard JavaScript and Babel's ESTree compatibility mode parses JSX and TypeScript. The analysis is read-only, does not execute project code, and does not require a paid AI service.

## Supported scope

Production `.js`, `.mjs` and `.cjs` files use Acorn first; if a `.js` file contains JSX, Babel's JSX parser is used as a syntax-specific fallback. Production `.jsx`, `.ts`, `.tsx`, `.mts` and `.cts` files use Babel's ESTree parser. Test/spec paths are excluded from production complexity, maintainability and duplicate-body signals.

Vue and Svelte single-file components, shell and PowerShell scripts (`.sh`, `.ps1`), GraphQL source (`.graphql`, `.gql`), and other language sources (`.py`, `.rb`, `.php`, `.java`, `.kt`, `.go`, `.rs`, `.cs`) remain outside this AST metrics profile. They are explicitly reported as a scope limitation rather than treated as analyzed. A parser failure or collection limit produces partial/inconclusive metrics coverage.

## Metrics

| Rule | Default review threshold | Evidence |
| --- | --- | --- |
| `code-quality.cyclomatic-complexity` | Greater than 10 | Decision-path count, branch count, cognitive complexity and function location |
| `code-quality.function-maintainability` | More than 80 lines, 5 parameters, nesting depth 4 or cognitive complexity 18 | Function size, parameters, nesting, cognitive complexity and heuristic score |
| `code-quality.duplicate-function-bodies` | At least 48 executable tokens and 6 body lines containing tokens (blank/comment-only lines do not count) | Exact normalized token fingerprint and source locations |

Cyclomatic complexity counts conditional branches, loops, catch clauses, switch alternatives, conditional expressions and logical decision operators across the supported ESTree syntax. Switch cases are counted as decision alternatives, excluding the default case.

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

The bounded collector analyzes up to 1,500 functions and 240,000 lexical tokens per source file, with a 20,000-function project-wide ceiling. These limits accommodate large application modules while retaining predictable upper bounds. Exceeding a bound is reported as partial/inconclusive coverage; it is never silently treated as complete. The report exposes the parser, supported extensions, analyzed file/function counts, parse omissions, unsupported source count, duplicate groups and coverage status under `analysisScope.codeMetrics`.

## Remaining coverage limits

This parser profile measures function ASTs, including functions declared in TSX/JSX, but it does not perform full TypeScript type checking, JSX component semantic analysis, React hook analysis, or framework-specific lifecycle analysis. Vue/Svelte component internals remain outside the profile. Unsupported syntax must never be silently counted as analyzed.

The local unused-binding and unused function/class declaration heuristics remain JavaScript-only. When JSX or TypeScript sources are present, the audit publishes `CODE-DEAD-LOCAL-TYPED-SCOPE` as a coverage warning rather than claiming those local symbols were checked.

See [QA Repository Compatibility](QA-REPOSITORY-COMPATIBILITY.md) for the source-format matrix, module-graph coverage and remaining limitations.
