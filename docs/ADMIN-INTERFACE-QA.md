# Admin Interface Quality Audit

## Purpose

The Playwright URL auditor includes a bounded, read-only collector for common administrative interface structures. It is framework-agnostic and does not depend on ERP-specific selectors, product schemas, routes or business terminology.

The collector measures the rendered DOM for visible forms, inputs, actions, KPI/statistic cards and data tables. Its findings are produced by the existing UI/UX specialist registry so that administrative-screen diagnostics share the same reporting and classification pipeline as the rest of the browser audit.

## What is measured

- **Forms:** visible field counts, persistent labels, accessible action names, section/group structure, field overlap, equivalent field-size outliers and action-button alignment.
- **KPI/statistic cards:** label and value presence, visible comparison/trend context, and dimensions of peer cards.
- **Data tables:** visible row and column counts, header presence, common search/filter/pagination controls, and horizontal clipping by the table/container.
- **Coverage:** total detected forms, fields, actions, KPI cards and tables, with explicit bounded-scan status.

The collector uses standard HTML elements and common ARIA roles such as `form`, `button`, `grid`, `row`, `columnheader` and `gridcell`. It also uses conservative visual class/data markers to identify candidate KPI cards. A candidate is a heuristic classification, not proof that the application uses a particular framework or data model.

## Bounded collection limits

| Metric | Default maximum |
| --- | ---: |
| Forms | 80 |
| Fields | 800 |
| Actions | 500 |
| KPI cards | 120 |
| Tables | 60 |

When a limit is reached, the collector reports `status: "truncated"`. The associated completeness rule marks the assessment inconclusive rather than treating unmeasured interface regions as clean.

## Finding classification

- Missing persistent form labels and unnamed actions are warnings. Placeholder text alone is not considered a persistent field label.
- Long forms without task-oriented grouping, missing KPI trend context, table density, and missing search/pagination are informational observations.
- Confirmed visible form-field overlap and table horizontal clipping are failures with DOM geometry evidence.
- Outlier sizing and alignment are warnings. They do not automatically imply a usability defect in every layout.
- Scan truncation is inconclusive and must not be interpreted as a passing audit.

Only findings classified as `failure` affect the existing specialist score and pass gate. Warnings and observations remain visible for review without being converted into automatic failures.

## Safety and limitations

The Admin Interface collector itself only evaluates the current page DOM and computed geometry. It does not click controls, submit forms, alter records, type into fields, change settings, or invoke application APIs. It does not log in, bypass access controls, or infer that a protected route has been fully inspected when the browser is redirected to a login screen.

The collector does not validate backend business rules, database persistence, authorization enforcement, correctness of table data, real end-to-end workflows, or the semantic accuracy of KPI calculations. These require separate tests and evidence. Report selectors retain only safe static identifiers where available; long numeric and account/user-like dynamic identifiers are omitted, and raw input values or table-cell contents are not copied into Admin Interface evidence. The wider browser audit may have independently configured accessibility and interaction exploration; those are separate capabilities and should not be conflated with this read-only collector.

The checks are generic and evidence-based, but they remain bounded heuristics. Applications that use custom web components, canvas-rendered grids, virtualized content, shadow DOM or highly bespoke selectors may expose less measurable structure. Missing measurements are not counted as positive evidence.

## Regression coverage

`tests/admin-interface-audit.test.js` covers rule classification, clean-interface fixtures, scan truncation, registration in the UI/UX specialist, form/KPI/table collection, field and action geometry, horizontal clipping, and suppression of dynamic record identifiers in report selectors. The collector is tested against local Playwright fixture pages; those tests do not connect to production applications.

The browser audit summary exposes the measured counts and scan limits under `adminInterfaceAudit`.
