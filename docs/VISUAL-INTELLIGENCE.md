# Visual Intelligence Audit

JB Expert QA's visual audit is deterministic and local-first. The default visual pipeline does not call an AI provider and does not upload page screenshots or source code to an AI service.

## Core checks

- Interactive overlap and hit-test obstruction checks using DOM geometry, elementsFromPoint, and stacking information.
- Text clipping inside controls, headings, paragraphs, and visible generic containers that own direct text nodes; ancestor clipping remains separately measured.
- Page-level horizontal overflow and fixed-width elements on small screens, with bounded offender selectors and explicit exclusion of content inside intentional horizontal scrollers such as carousels.
- Container width measurements and a conservative warning for unusually constrained primary desktop content.
- Light/dark theme contrast, theme token inspection, and optional theme round-trip stability checks. Text contrast is resolved through solid card/container backgrounds; visible button fills are sampled separately from their borders. A low-contrast fill remains advisory when a visible control boundary independently meets 3:1; without a passing boundary, the fill can still produce a WCAG 1.4.11 failure. Card/panel-to-parent surface separation remains a low-severity advisory, not a WCAG conformance failure.
- Visible UI localization checks for high-confidence opposite-language phrases, including text, aria-label, aria-description, title, placeholder, image alt, data-tooltip, and submit/button input values.
- Visibility checks account for ancestor-level display/content-visibility and cumulative opacity, so text inside fully or effectively transparent panels is not treated as visible UI.
- Axe accessibility checks and optional interaction-state exploration.
- Nested vertical-gap detection inside flex-column and single-column grid groups, in addition to page-level section spacing. Gap candidates are paired by rendered horizontal alignment and nearest preceding position, so controls in separate columns are not compared as adjacent siblings.
- Adjacent form/catalogue control groups use a dedicated 96px default spacing threshold, including nested wrappers using block flow; general page-level empty-space detection retains its 160px threshold.
- Browser audit evidence reports how many vertical gaps and adjacent control gaps were measured, with bounded selector/height samples so a missing finding can be distinguished from missing measurement.
- Screenshot evidence and visual regression comparisons when a baseline is supplied.
- A bounded visual-readiness wait for visible in-viewport images and web fonts before layout measurement and screenshot capture. Broken visible image resources are reported as failures; stretched intrinsic aspect ratios are advisory warnings; unresolved assets make the result inconclusive.
- Image readiness evidence contains selectors and dimensions only, not source URLs. Offscreen lazy-loaded images are excluded from the in-viewport asset gate, and inspection is capped at 120 images per viewport with an 1.8-second readiness budget.
- Document-level horizontal overflow is measured against the active viewport. The audit reports the excess width and a bounded list of likely source elements; elements inside explicit horizontal scroll regions and `[data-qa-overflow-ignore]` regions are excluded. Findings remain warnings because intentional edge-to-edge layouts and decorative positioning require contextual review.

- Semantic responsive typography thresholds are measured in the rendered browser for headings, body copy, controls and supporting labels; below-threshold visible copy produces explicit findings.
- Long unbroken tokens are checked for actual multi-line fragmentation when CSS forces word-break: break-all or overflow-wrap: anywhere/break-word; icon-only buttons are excluded from text-label diagnostics.
- Visible button and role=button labels are checked for available content width, rendered line count, horizontal clipping and forced word splitting. Findings carry measured width, font size and viewport evidence; ordinary two-line labels remain warnings where appropriate.
- Marked media/copy layout pairs are measured for desktop column order, mobile stack order, width ratio and alignment; a layout with missing, overlapping or badly unbalanced sides is not certified.
- Unannotated full-width section/article media-and-copy sibling pairs are inferred from rendered DOM geometry. The conservative heuristic warns about materially overlapping regions and cramped mobile copy columns without requiring `data-qa-*` attributes; inferred issues remain warnings until explicitly verified.
- Marked carousels are measured by actual rendered geometry, not only the hidden attribute. Hidden slides that remain in layout, and slides left visible but marked inert/aria-hidden, produce a high-severity finding.
- Visual evidence includes measured typography counts, composition-pair metrics, and active/hidden slide counts so a missing audit surface is distinguishable from a successful empty result.

## Suggested runs

Standard responsive matrix, both themes, Spanish interface:

    npx jb-qa-url https://example.com --matrix --language=es --format=html --output=qa-report.html

Full 18-viewport matrix (320px through 2560px, including the 650/651px layout breakpoint, 1440px desktop and ultrawide), both themes (36 results), and interaction exploration:

    npx jb-qa-url https://example.com --full-matrix --language=es --format=json --output=qa-full.json

English interface:

    npx jb-qa-url https://example.com --matrix --language=en

Preserve project-specific technical terms:

    npx jb-qa-url https://example.com --matrix --language=es --preserve-term=landing\ page

Optional emergency AI review (not used by default):

    npx jb-qa-url https://example.com --matrix --screenshots=.jb-expert-qa/evidence --ai-visual-fallback

## Localization behavior

The audit uses the document's html[lang] by default. Pass --language=es or --language=en when auditing a specific language version. High-confidence phrase markers are used to avoid classifying every English-looking word as a translation defect. The default glossary preserves established terms such as landing page; add project-specific terms with repeated --preserve-term options. Ambiguous wording is reported for human review rather than rewritten automatically.

## Theme behavior

--matrix checks light and dark themes across mobile, tablet, and desktop viewports. --full-matrix expands the viewport set to small phones, phones, tablets, laptops, desktops, and wide monitors. Theme overrides can be configured with --theme-attribute and --theme-storage-key when a project uses a custom theme switch.

## Limits

Browser automation simulates viewport sizes; it does not certify every physical device or browser. Complex gradients, images, canvas content, shadow DOM, cross-origin frames, and dynamic text may require manual review. The localization scanner is deterministic and phrase-based; it reports likely untranslated strings but does not judge all linguistic nuance or automatically translate content. A missing baseline is not a passing visual-regression result.

## Post-merge integration and certification record — 2026-12-10

This record closes the nested vertical-gap detection change set. The implementation certified below is the exact `main` snapshot `91135815e980df62b4e205cbb7a4c7a4bb895637`.

### Merged pull requests

- PR #312 — `fix(visual): inspect nested control groups beyond flex and grid`
  - Merge commit: `38f9190d784b7c5f1b9074264a3a87ca84dab8fc`
  - Adds nested control-group inspection for normal block-flow wrappers, retaining the dedicated 96px adjacent-control threshold and the 160px general page-space threshold. It also preserves bounded measurement evidence and the block-flow regression fixture.
- PR #313 — `test(visual): certify nested vertical gap detection`
  - Merge commit / certified `main` SHA: `91135815e980df62b4e205cbb7a4c7a4bb895637`
  - Adds the Playwright regression proving that a 220px vertical gap between nested flex-column controls is reported as `UIUX-002`, including the expected selector and layout evidence.

Both pull requests were merged into `main`. The post-merge workflows below all ran against the same certified SHA.

### Post-merge CI evidence

| Workflow | Run | Result |
| --- | --- | ---: |
| Core validation | [48439624050](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/48439624050) | 2/2 jobs passed |
| Regression QA matrix | [48439624094](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/48439624094) | 4/4 jobs passed |
| JB Engines Certification | [48439624026](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/48439624026) | 46/46 jobs passed |
| Security QA | [48439624084](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/48439624084) | 2/2 jobs passed |
| Security Guard multi-runtime validation | [48439624061](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/48439624061) | 4/4 jobs passed |

**Aggregate result: 58/58 jobs passed; zero failed or unfinished jobs.**

This is the post-merge automated validation record for the merged implementation snapshot above. It does not expand the device/browser coverage claims or override the limitations stated in this document.

