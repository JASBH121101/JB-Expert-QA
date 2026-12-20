# Visual QA Engine Adapter — Phase 4 Block 10

## Purpose

Expose the canonical visual/layout browser audit through the versioned JB QA engine registry and the policy-bounded execution orchestrator. The adapter reuses `auditViewports`, the existing responsive/UI/UX/accessibility/theme context and PNG comparison implementation. It does not create a parallel visual rule engine.

## Execution modes

- `matrix: "default"` uses the canonical mobile, tablet and desktop viewport matrix.
- `matrix: "full"` uses the canonical sixteen-viewport matrix.
- `themes: ["light"]` is the default; `["light", "dark"]` compares both themes. The matrix is capped at 32 captures (16 viewport widths × 2 themes).
- Each browser navigation is capped at 30 seconds and each viewport uses the canonical 32-megapixel viewport ceiling.
- Screenshots are written to an ephemeral temporary directory and removed after the result has been summarized.
- The default run performs a capped interaction-state exploration (four controls per viewport by default, up to eight when explicitly requested) and an axe-core scan. Both can be explicitly disabled for a snapshot-only run; the report records whether the requested coverage completed.
- Full-page screenshots and AI-provider calls remain disabled by this adapter.

## Responsive visual gates

The full matrix includes small phones, phones, 650px and 651px breakpoint edges, tablets, laptops, desktops and wide monitors. Browser evidence measures semantic text sizes, paired media/copy composition and carousel visibility. Unannotated full-width media/copy sections are also inferred from DOM structure and geometry; low-confidence heuristics remain warnings, not certification failures. An inactive slide that remains rendered is a high-severity failure; a composition that uses the wrong layout direction or materially unbalanced columns is not treated as an acceptable responsive result.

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
- `--profile=full`: all sixteen canonical viewport widths, light and dark themes, axe scan and bounded interaction exploration enabled.

Profiles are opt-in; legacy `--matrix` and `--full-matrix` flags retain their existing behavior. A profile cannot be combined with `--mobile`, `--matrix` or `--full-matrix`. The `--themes` and `--explore-interactions` flags can still expand profile coverage.

A matrix run launches Chromium once and creates a fresh browser context for each viewport/theme pair. Contexts are closed sequentially to avoid state leakage, while the shared browser process avoids repeated cold launches. The generated report exposes `execution.browserLaunches`, `execution.browserContextsCreated` and the execution strategy so the optimization can be measured. The full profile remains the integral visual gate; quick and standard are scoped feedback profiles, not substitutes for full certification.



## Five-level visual certification

Every summarized browser report now includes `visualCertification`, produced by the deterministic `jb.visual-qa-five-levels/v1` assessment:

1. **Visual Structure QA** — reports structural measurement coverage and classifies measured layout, spacing, overlap, form, toolbar, KPI and table findings.
2. **Visual Responsive QA** — requires completed viewport, overflow and visible-asset readiness evidence before it can pass.
3. **Visual Regression QA** — requires a supplied read-only baseline and completed comparison for every requested viewport/theme. No baseline is always `PENDING`, never `PASS`.
4. **Visual Experience QA** — requires a complete viewport matrix, completed interaction exploration, and completed axe scans with a valid violation count. Any reported axe violation fails this level; a quick or standard run that omits interaction exploration cannot pass it.
5. **Visual Design Intelligence** — compares measured brand tokens, typography, photography source quality and layout-composition evidence against an approved design profile. It remains `PENDING` until the profile is approved and a human reviewer signs off the exact target audit. Measured contradictions fail the level; incomplete browser evidence remains pending.

Each level returns an independent `PASS`, `FAIL` or `PENDING`, a bounded reason and the evidence counters used. The aggregate is `FAIL` if any level fails, `PASS` only when all five pass, and otherwise `PENDING`. A completed browser run is therefore not equivalent to full visual certification.

The assessment is local and deterministic. It does not call AI providers, upload screenshots or modify baseline images. The design profile is separate from the read-only PNG baseline directory: neither one can silently create or promote the other.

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


## Visual Design Intelligence profile

The adapter accepts two optional inputs: `designProfile` (the approved brand design system) and `designReview` (the human decision for this exact audit result). If either is missing, Visual Design Intelligence cannot return PASS.

Example shape (replace every illustrative value with the exact values from the approved brand system and the audited site's CSS custom properties):

```json
{
  "designProfile": {
    "id": "maison-jb-approved-v1",
    "brandName": "MAISON JB",
    "referenceId": "maison-jb-design-reference-v1",
    "referenceApproved": true,
    "referenceApprovedBy": "approved-reviewer",
    "referenceApprovedAt": "2026-12-20T12:00:00.000Z",
    "colorTokens": [
      { "name": "--brand-background", "value": "<exact-approved-css-token-value>", "theme": "dark" },
      { "name": "--brand-accent", "value": "<exact-approved-css-token-value>", "theme": "dark" }
    ],
    "typography": {
      "fontFamilies": ["<approved-font-family>"],
      "minimumBodyFontPx": 14,
      "minimumCaptionFontPx": 12,
      "minimumHeadingFontPx": 22,
      "minimumSubheadingFontPx": 16,
      "allowedWeights": [400, 500, 600, 700]
    },
    "photography": {
      "minimumNaturalWidth": 900,
      "minimumNaturalHeight": 700,
      "maximumUpscaleRatio": 1.5
    }
  },
  "designReview": {
    "reviewId": "maison-jb-audit-review-001",
    "reviewer": "approved-reviewer",
    "reviewedAt": "2026-12-20T13:00:00.000Z",
    "approved": true,
    "checklist": {
      "brandIdentity": true,
      "photographyArtDirection": true,
      "composition": true,
      "aestheticCoherence": true
    }
  }
}
```

- `colorTokens` accepts 2–12 CSS custom properties. Values are compared exactly after whitespace/case normalization; use the `theme` field when light and dark themes have different approved values. These values must come from the approved reference, not guesses.
- `typography` checks the first computed font family, measured body size, caption/eyebrow size, h1/h2 heading size, h3–h6 subheading size and used font weights. Distinct caption and heading floors prevent labels and small card headings from being compared with paragraph or hero-title thresholds. It is a deterministic consistency check, not a substitute for full accessibility conformance.
- `photography` checks visible image source dimensions, actual rendered-to-source upscaling and aspect-ratio distortion. Missing upscale measurements remain pending. It does not determine whether a perfume photograph is beautiful, on-brand or art-directed correctly.
- `composition` uses the existing media/copy layout measurements and their findings. It does not create a second geometry engine.
- `designReview.checklist` requires explicit contextual sign-off for brand identity, photography art direction, composition and aesthetic coherence. An approved review is rejected unless every item is true.
- `designReview` is a reviewer attestation for the exact audit result, not a cryptographic identity proof. A previously approved brand guide alone is not approval of every published page.

For MAISON JB, the provisional profile uses the measured body-scoped Dark Luxury tokens and live computed typefaces (Avenir Next, Bodoni MT and the Georgia fallback used by the occasion carousel). It also records the variable-font weights measured in the storefront. The font and palette list remains provisional until the brand owner approves it. The current charcoal value `#121212` can be recorded; the exact burgundy/gold values and font families must be taken from the approved source files rather than inferred.

The public report includes bounded token matches/mismatches, font samples and mismatches, image measurements, composition coverage and reviewer metadata. It omits source image URLs, screenshot paths, baseline paths and unrestricted browser evidence. Human approval does not suppress measured FAIL results.


## General structural and responsive evidence

Visual Structure QA accepts generic page evidence in addition to ERP-specific measurements: visible containers, text, interactive elements, form controls, headings, cards, explicit and inferred media/copy pairs, and carousel groups. It no longer depends on ERP forms/KPIs or filter toolbars being present.

Visual Responsive QA requires non-empty computed typography samples for each requested viewport/theme, in addition to overflow and settled visual-asset evidence. A truncated or missing typography sample set cannot silently become a responsive PASS.

Visual readiness also performs a bounded vertical sampling pass (up to twelve scroll checkpoints) to trigger native lazy-loaded product images below the initial fold. It restores the original scroll coordinates before the primary screenshot, does not click commerce controls, and records image count, loaded/broken/pending status, natural dimensions, rendered dimensions, upscaling, and aspect-ratio distortion. It classifies main product photography separately from brand marks, UI assets and small product thumbnails, so resolution floors apply only to actual photography. If a page is too tall for the checkpoint budget or the image cap, the collector marks coverage incomplete rather than returning a false PASS.


The repository includes a source-grounded but explicitly unapproved starting profile at `examples/visual-design-profiles/maison-jb.provisional.json`. Its color values and font families were copied from the referenced MAISON JB stylesheet blob; it is intentionally marked `referenceApproved: false`. It is for the first comparison run only. A brand owner must approve the final design reference, confirm theme-specific overrides and photography floors, and record the contextual review before Visual Design Intelligence can become PASS.


## Reproducible CLI run and screenshot candidates

The MAISON JB workflow now keeps two distinct inputs:
- `captureDir`: screenshots from the current audit.
- `baselineDir`: a separate, read-only candidate or approved reference set.

The candidate baseline manifest is `examples/visual-baselines/maison-jb-candidate-manifest.json`. It records the first-pass capture run, source commit, capture timestamp and explicit `approved: false` state. CI downloads that immutable artifact and compares all 32 current screenshots against it. Pixel comparisons are reported as candidate evidence, but the Visual Regression QA level remains `PENDING` until the manifest includes a real reviewer and canonical `approvedAt` value.

The baseline approval manifest schema is:

```json
{
  "baselineApproval": {
    "approved": false,
    "referenceId": "maison-jb-public-storefront-candidate-2026-12-20",
    "sourceRunId": 50663951697,
    "sourceCommit": "42f819a08e21151d4dd899e8a17c74f5ec26dc2d",
    "capturedAt": "2026-12-20T18:44:28.454Z"
  }
}
```

When the owner approves the exact screenshot set, the manifest must be updated with `approved: true`, `reviewer` and canonical ISO-8601 `approvedAt`. A reviewer attestation without a stable source run/commit and timestamp is rejected. The adapter never writes or promotes the baseline directory.


The standalone package exposes `jb-qa-visual`. A full MAISON JB candidate audit can be started against the public storefront without credentials, database writes or a deployment:

```bash
jb-qa-visual https://perfumeria-jb.pages.dev/ \
  --profile=full \
  --design-profile=examples/visual-design-profiles/maison-jb.provisional.json \
  --capture-dir=.jb-expert-qa/visual-candidates/maison-jb-2026-12-20 \
  --output=.jb-expert-qa/reports/maison-jb-visual-qa.json
```

The full profile requests 16 viewport widths in light and dark themes (32 captures), axe scanning and bounded interaction exploration. The capture destination must be new; its parent directories may be created automatically. The adapter copies the top-level viewport PNG screenshots to this folder before deleting its ephemeral work directory. Interaction-state screenshots remain ephemeral.

Candidate screenshots are **not approved baselines**. The CLI never writes the baseline directory. Use `--baseline-dir=ABSOLUTE_PATH` with `--baseline-approval=JSON_PATH` to compare the live result against read-only PNG files. Even when every pixel comparison passes, the regression level remains PENDING until the approval manifest confirms that the exact reference set was reviewed.

Example with an already approved baseline set:

```bash
jb-qa-visual https://perfumeria-jb.pages.dev/ \
  --profile=full \
  --baseline-dir=/absolute/path/to/approved-maison-jb-baselines \
  --baseline-approval=/absolute/path/to/approved-baseline-manifest.json \
  --design-profile=/absolute/path/to/approved-maison-jb-profile.json \
  --design-review=/absolute/path/to/target-audit-review.json \
  --output=.jb-expert-qa/reports/maison-jb-visual-certification.json \
  --require-pass
```

A pending level is recorded in the JSON report. The process exits with code 2 only when `--require-pass` is supplied and aggregate certification is still `PENDING`; a measured `FAIL` exits 1. `--capture-dir` and `--baseline-dir` must be separate, non-overlapping paths. Existing capture directories are never overwritten.

The checked-in MAISON JB profile is intentionally provisional. It records measured body-scoped tokens, the live computed fonts/weights and provisional photography floors from the referenced public stylesheets. It has `referenceApproved: false`; the report may expose provisional component candidate statuses, but Visual Design Intelligence cannot report PASS until the brand owner approves the final profile and supplies the contextual review checklist for the exact target audit.


## Finding calibration and evidence boundaries

- Card-action consistency compares equivalent actionable controls grouped by semantic signature (tag, role and action classes). Whole-card navigation buttons and image-preview controls are excluded from CTA-height comparisons; legacy contexts without semantic metrics retain the prior fallback.
- A browser request blocked by the page's own Content Security Policy is reported as a **warning** with its resource type. The report recommends checking whether the resource is required before changing the site's policy. Other failed requests remain functional failures. This prevents an intentionally restrictive CSP from being treated as a confirmed application defect without context.
- Level-specific finding counts are aggregated before the bounded 100-finding detail list is truncated. Truncating returned descriptions no longer forces otherwise complete Structure, Responsive or Experience evidence into PENDING. Any measured failure still produces FAIL; missing evidence and inconclusive checks remain PENDING.
- A provisional design profile can surface measured differences for review, but those differences do not become certified FAILs or PASSes until the profile itself is approved. The provisional MAISON JB profile is deliberately not an approval record.
