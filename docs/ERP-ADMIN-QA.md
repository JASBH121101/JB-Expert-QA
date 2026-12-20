# ERP & Administration Quality Audit

JB Expert QA includes a deterministic ERP/admin structure scan that complements the existing UI/UX, accessibility, responsive and functional specialists. It uses Playwright DOM inspection and local rules; it does not require a paid AI model or an external API.

## Coverage

| Rule | Purpose | Result type |
| --- | --- | --- |
| `UIERP-001` | Persistent labels missing from form fields | Warning |
| `UIERP-002` | Long form with little section structure | Improvement opportunity |
| `UIERP-003` | Visible form action without a clear name | Warning |
| `UIERP-004` | KPI card missing a label or value | Warning |
| `UIERP-005` | KPI cards have no visible period/trend context | Improvement opportunity |
| `UIERP-006` | Large table without detected search or pagination | Improvement opportunity |
| `UIERP-007` | High column density in an administrative table | Improvement opportunity |
| `UIERP-008` | Collection limit reached | Inconclusive |

Improvement opportunities use severity `info` and classification `observation`; they do not automatically lower the quality score. Warnings are evidence-based findings. The audit does not infer business policy, rewrite forms or submit data.

## Run profiles

Fast smoke/design check (one desktop viewport, light theme, no axe scan or interaction exploration, and a capped 1.2-second network-idle readiness wait):

```bash
npm run audit -- https://your-authorized-preview.example --profile=fast
```

Quick responsive check (mobile and desktop):

```bash
npm run audit -- https://your-authorized-preview.example --profile=quick
```

Standard and full profiles retain their broader coverage. Fast is intended for rapid feedback, not final certification.

## Interpretation

The scanner only reports elements it can identify in the rendered DOM. KPI and metric card discovery uses semantic markers and conservative class-name hints. If a dashboard uses custom components, add clear accessible names and semantic markup. A lack of detected search/pagination is an opportunity to review, not proof that a table is unusable; controls outside the nearby table region may not be associated.

The scanner is read-only. It does not change the target application, click destructive actions, create records, submit forms, or expose field values in the report. It records selectors and structural measurements, not the contents entered by users.

## Collection limits and completeness

The DOM collector uses explicit bounds: 80 forms, 800 fields, 500 actions, 120 KPI cards, 60 tables, 80 geometry candidates per form, 20 reported overlap pairs per form, 500 rows per table, and 80 columns per table. Unlabeled field/action detail arrays are samples, while their corresponding issue counts cover all fields/actions included within the field/action collection limits.

If the collector observes more geometry candidates, overlap pairs, table rows, or table columns than it can report, it sets status to `truncated`. The same applies when any top-level form, field, action, KPI or table collection limit is exceeded. The UIERP-008 inconclusive finding then prevents the partial measurements from being interpreted as a clean scan. The report includes observed and measured totals for geometry and table dimensions so reviewers can see which boundary was reached.


## Filter toolbar geometry checks

The visual-design collector measures complete filter bars (including two-control groups) in addition to the existing same-group component checks. It groups fields by semantic purpose so that search, date, select and numeric filters are not treated as interchangeable peers. It records control dimensions, row alignment, toolbar overflow and clipping at the audited viewport.

- `UIUX-028`: same-purpose filter controls with materially different measured dimensions (warning).
- `UIUX-029`: controls in a single filter row with a measured vertical-center offset (warning).
- `UIUX-030`: filter toolbar content clipped by horizontal overflow constraints (failure).

Width comparisons are made only between same-purpose controls on the same rendered row; height comparisons use same-purpose peers across the toolbar. The deterministic review thresholds flag width differences of at least 40px and a 1.5× ratio, or height differences of at least 8px and a 1.25× ratio. Search, date, numeric, text and select controls remain separate semantic groups. Responsive wrapping is measured as a row count and is not automatically treated as a defect.

The collector exposes its filter-toolbar candidate, toolbar and per-toolbar control limits. Reaching any limit marks the visual-design scan as truncated and emits the inconclusive UIUX-025 result; partial collection must not be interpreted as a complete pass. These thresholds are conservative review signals, not universal design-system rules, and intentional exceptions still require human review. The audit remains DOM/CSSOM-based and does not replace human review of visual hierarchy or intentional design decisions.


## Form, dashboard and table geometry

- `UIERP-009` detects materially overlapping form controls from their rendered rectangles (failure).
- `UIERP-010` compares sibling KPI card dimensions within the same dashboard container (warning).
- `UIERP-011` detects administrative tables clipped by a container using hidden or clipped horizontal overflow (failure).

These rules use bounded DOM/CSSOM measurements. KPI card differences are warnings requiring design review; field overlap and hidden table content are treated as defects because they can obscure required controls or information.


- `UIERP-012` compares the dimensions of equivalent controls inside each form. Native field types are grouped separately, textarea is excluded from peer sizing, and width comparison is limited to fields on the same row (warning).


- `UIERP-013` checks the rendered height and same-row vertical alignment of action buttons within forms. It reports measured inconsistencies as warnings so intentionally emphasized primary actions can be reviewed rather than automatically failed.
