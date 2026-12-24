# Visual QA Engine Adapter — Phase 4 Block 10

## Purpose

Expose the canonical visual/layout browser audit through the versioned JB QA engine registry and the policy-bounded execution orchestrator. The adapter reuses `auditViewports`, the existing responsive/UI/UX/accessibility/theme context and PNG comparison implementation. It does not create a parallel visual rule engine.

## Execution modes

- `matrix: "default"` uses the canonical mobile, tablet and desktop viewport matrix.
- `matrix: "full"` uses the canonical eighteen-viewport matrix.
- `themes: ["light"]` is the default; `["light", "dark"]` compares both themes. The matrix is capped at 36 captures (18 viewport widths × 2 themes).
- Each browser navigation is capped at 30 seconds and each viewport uses the canonical 32-megapixel viewport ceiling.
- Screenshots are written to an ephemeral temporary directory and removed after the result has been summarized.
- The default run performs a capped interaction-state exploration (four controls per viewport by default, up to eight when explicitly requested) and an axe-core scan. Both can be explicitly disabled for a snapshot-only run; the report records whether the requested coverage completed.
- Full-page screenshots and AI-provider calls remain disabled by this adapter.

## Responsive visual gates

The full matrix includes small phones, phones, 650px and 651px breakpoint edges, tablets, laptops, desktops, 1440px displays, 1920px wide monitors and 2560px ultrawide displays. Browser evidence measures semantic text sizes, paired media/copy composition and carousel visibility. Unannotated full-width media/copy sections are also inferred from DOM structure and geometry; low-confidence heuristics remain warnings, not certification failures. An inactive slide that remains rendered is a high-severity failure; a composition that uses the wrong layout direction or materially unbalanced columns is not treated as an acceptable responsive result.

## Text-flow and button-label coverage

The visual collector adds bounded generic text-container discovery, rendered long-token wrapping measurements, and button-label compression evidence. The adapter summary reports `directTextElementsInspected` and `directTextScanTruncated` separately from `textNodesInspected` and `scanTruncated`; it also exposes broken-word wrapping and narrow interactive-label counts without returning raw page text or selectors. The full matrix now covers 18 widths and up to 36 viewport/theme captures.

## Baseline policy

An optional absolute `baselineDir` enables read-only PNG comparisons. Missing baselines, pixel mismatches or incomplete comparison evidence cannot be reported as a passing visual result. Baseline writes are explicitly rejected; the adapter always passes `updateBaselines: false`. Diff-image output is disabled, and the public result omits actual/baseline/diff file paths.

This engine does not create approved baselines. Baseline creation or promotion must remain a separate, reviewed workflow outside routine certification.

## Output and privacy

The report contains bounded viewport summaries, pixel-difference metrics, interaction candidate/action/state/overlap counts, axe violation counts and up to 100 sanitized findings. It omits target URLs, CSS selectors, raw evidence objects, screenshot paths and baseline paths. A report is marked inconclusive when the requested viewport, screenshot, interaction or axe evidence is incomplete.

AI screenshot review remains a separate optional capability in the existing visual-review module. This adapter does not call an AI provider and does not imply that AI review or human sign-off has occurred. The dedicated Accessibility QA engine remains responsible for the full accessibility assessment; Visual QA records axe coverage as an additional visual-quality signal.

## Orchestration

`registerVisualQaEngine(registry)` adds metadata only and performs no navigation or screenshot capture. The adapter uses the existing `jb.qa-engine-adapter/v1` contract. When the registry is sealed and connected to `createQaEngineOrchestrator()`, execution still requires the exact action policy, `qa:engine-execute` permission and an external approval receipt.

## Verification

Focused tests:

```bash
node --test tests/visual-qa-adapter.test.js
```

Standalone package validation:

```bash
node scripts/build-expert-qa-package.js
node --test packages/expert-qa/package-tests/complete-engine.spec.js
```


## Matrix execution profiles and browser reuse

The CLI exposes three explicit profiles:

- `--profile=quick`: two representative viewports (mobile and desktop), light theme, axe scan enabled, interaction exploration disabled.
- `--profile=standard`: the canonical mobile/tablet/desktop matrix, light theme, axe scan enabled, interaction exploration disabled.
- `--profile=full`: all eighteen canonical viewport widths, light and dark themes, axe scan and bounded interaction exploration enabled.

Profiles are opt-in; legacy `--matrix` and `--full-matrix` flags retain their existing behavior. A profile cannot be combined with `--mobile`, `--matrix` or `--full-matrix`. The `--themes` and `--explore-interactions` flags can still expand profile coverage.

A matrix run launches Chromium once and creates a fresh browser context for each viewport/theme pair. Contexts are closed sequentially to avoid state leakage, while the shared browser process avoids repeated cold launches. The generated report exposes `execution.browserLaunches`, `execution.browserContextsCreated` and the execution strategy so the optimization can be measured. The full profile remains the integral visual gate; quick and standard are scoped feedback profiles, not substitutes for full certification.


## Responsive typography legibility

Visual QA records CSS-computed and estimated effective rendered font sizes. The
effective value accounts for cumulative ancestor CSS `zoom` and 2D transform
scaling (bounded to 20 ancestors); translation and rotation alone do not affect
the measured size.

Advisory thresholds use CSS viewport width:
- Narrow phones (up to 480px): body 14px, controls 13px, secondary 12px.
- Tablet widths (481–1024px): body 15px, controls 14px, secondary 13px.
- Wider desktop (>1024px): body 16px, controls 14px, secondary 13px.
- Headings retain semantic responsive thresholds.

Findings remain warnings, not automatic failures. Evidence includes declared size,
effective size, scale factor, threshold and viewport. These are readability
heuristics, not a claim of WCAG conformance; device-pixel ratio is not treated
as a CSS font-size change.
