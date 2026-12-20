# Visual Design Audit

JB Expert QA includes a deterministic browser-side design audit in the existing UI/UX specialist. It measures rendered DOM geometry with Playwright and evaluates rules locally; it does not require an AI model, paid API, external analysis service, or design-system vendor.

## What it checks

| Finding | Meaning | Classification |
| --- | --- | --- |
| `UIUX-022` | A field or button differs substantially in width or height from comparable controls in the same group. | Warning |
| `UIUX-023` | A control is vertically offset from peers in a visually aligned row. | Warning |
| `UIUX-024` | A visible button or field is unusually tall relative to the viewport. | Warning |
| `UIUX-025` | The bounded design scan reached a collection limit. | Inconclusive |
| `UIUX-026` | Fields intended to share a vertical column have inconsistent left alignment. | Warning |
| `UIUX-027` | An open menu is unusually large or extends beyond the visible viewport. | Warning / failure |

The audit complements existing checks for clipping, horizontal overflow, contrast, typography, layout balance, broken images, interactive overlap, and responsive viewport behavior.

## Run the audit

Install Chromium once:

```bash
npx jb-qa setup --browser chromium
```

Run a browser audit:

```bash
npx jb-qa-url https://your-authorized-preview.example
```

Run the responsive matrix with both themes:

```bash
npx jb-qa-url https://your-authorized-preview.example --matrix --themes=light,dark --format=json --output=.jb-expert-qa/visual-report.json
```

Use `--allow-private-network` only when auditing a local development target that you own or are authorized to test. Existing URL safety and request-boundary checks remain in force.

## Group related controls

The collector uses semantic elements and conservative container inference. For more reliable comparisons, annotate controls that belong to the same design group:

```html
<div data-qa-design-group="catalog-filters">
  <input type="search" aria-label="Search">
  <select aria-label="Brand"></select>
  <select aria-label="Category"></select>
</div>
```

For custom interactive components, use `data-qa-design-component`:

```html
<div data-qa-design-group="catalog-actions">
  <div data-qa-design-component role="button" tabindex="0">Export</div>
  <button type="button">Create product</button>
  <button type="button">Refresh</button>
</div>
```

Mark an intentional one-off exception with `data-qa-design-ignore` on that component or one of its ancestors:

```html
<button data-qa-design-ignore class="hero-primary-action">Explore collection</button>
```

Do not use the ignore attribute to hide a whole page section or silence unrelated defects. Semantic controls are measured automatically; annotations are optional and help when the grouping cannot be inferred unambiguously.

## How findings are classified

- **Failure:** the measured menu geometry extends beyond the viewport. The report includes the affected edge and measured dimensions.
- **Warning:** dimensions, alignment, or menu size differ from the heuristic expected range. This is a review recommendation, not proof that a deliberate design choice is defective.
- **Inconclusive:** the bounded scan could not measure all candidates. The report identifies the limit reached and must not be interpreted as a clean pass.

Comparisons are made among at least three comparable controls inside one group. Width and height outliers are compared against the group's median dimensions, not a universal fixed-size design template. Horizontal alignment checks compare fields in a repeated vertical column; row alignment is evaluated only when the group geometry appears to form one row. An open modal/dialog scopes control measurement to the active foreground overlay so dimmed background controls are not treated as the active form.

Menus and listboxes use their semantic roles (`role="menu"` and `role="listbox"`), native `<dialog>`, or the explicit `data-qa-design-overlay="menu"` annotation. Oversized menu detection is advisory. Full-screen dialogs are not automatically classified as oversized menus.

## Bounded collection

The current collection limits are:

- 2,400 interactive/custom component candidates.
- 900 measured controls.
- 160 comparison groups.
- 80 recorded overlay panels and oversized controls.

When a limit prevents complete measurement, the scan reports `truncated` and generates an inconclusive finding. Increase limits only after profiling representative pages; avoid unbounded DOM scans.

## Report evidence

A finding includes a stable rule code, severity, classification, affected selector, measured values, comparison values or viewport bounds, and a corrective recommendation. The URL audit also returns a compact `visualDesignAudit` evidence summary containing candidate counts, measured controls, comparison groups, oversized controls, menu panels, dimensional outliers, alignment outliers, and scan limits.

The audit does not alter the target website, rewrite CSS, update visual baselines, or submit forms. It measures the rendered page and reports observations. Review warnings against the intended product design before changing the interface.

## Use in five-level Visual Design Intelligence

The existing browser collectors expose bounded evidence used by Visual Design Intelligence:
- Theme context records CSS custom-property values and bounded computed typography samples.
- Visual readiness records intrinsic/rendered image dimensions, `object-fit`, aspect-ratio distortion and load state; it does not expose image URLs.
- Existing layout-pair measurements and UI/UX findings provide composition evidence. No duplicate layout geometry collector is introduced.

A reviewed `designProfile` compares exact CSS custom-property values, allowed font families/weights and minimum body/heading sizes, plus image resolution/upscaling rules. Profile tokens may be scoped to `light` or `dark`. A target-specific `designReview` records the human decision after inspecting the report.

The automated checks cannot assess photographic artistry, product styling, luxury feel, or aesthetic coherence from DOM geometry alone. Those remain human-review judgments. Missing profiles, absent token/font/image/composition coverage or absent review evidence produce `PENDING`; measured contradictions produce `FAIL`. A reviewer approval never overrides an automated failure.

See `docs/VISUAL-QA-ADAPTER.md` for the input schema and certification behavior.
