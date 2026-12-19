# QA Precision Validation

## Purpose

This document records the deterministic regression fixtures used to check whether JB Expert QA reports a finding only when the supplied evidence crosses a documented rule boundary. It distinguishes fixture validation from a measured false-positive/false-negative rate on real repositories.

## Validation method

Each fixture defines a small source or rendered-DOM sample with an expected outcome. Positive cases assert the expected finding and its evidence. Negative cases assert that no finding is emitted. Boundary cases check the exact inclusive/exclusive threshold behavior. The suite is deterministic and does not execute the audited application source.

The fixture suite is intentionally narrow: it verifies known outcomes for specific rule behaviors. It is not a statistically representative sample of production repositories, and the number of fixture cases must not be presented as a universal precision or recall percentage.

## Coverage and expected outcomes

| Area | Positive / boundary fixture | Negative fixture |
| --- | --- | --- |
| Cyclomatic complexity | A function with one decision is reported when the configured maximum is 1. | Straight-line complexity remains at 1; a function exactly at the configured maximum is not reported. |
| Nested functions | A nested function with three decision paths is independently reported above a maximum of 2. | Its branches are not added to the containing function's complexity. |
| Maintainability | Existing fixtures verify long functions and excessive parameter counts produce review-only observations. | A function exactly 80 lines long with 5 parameters remains within the documented defaults. |
| Duplicate bodies | Existing fixtures verify identical executable tokens match despite whitespace/comment differences. | Renamed identifiers remain distinct; short bodies and test-only source files do not create duplicate findings. |
| Change impact | Existing fixtures verify direct/transitive importers and connected tests are selected; known unsupported edges produce partial coverage. | Bare external package imports and unrelated modules do not become local dependencies of the changed file. |
| Visual filter geometry | Existing browser fixtures verify comparable same-purpose filters, wrapped rows, vertical misalignment and clipping. | A 149px/100px pair remains quiet; a 150px/100px pair meets the inclusive 1.5 ratio boundary. |

## Scoring and safety invariants

- Complexity, maintainability and exact duplicate findings remain info / observation review signals.
- The score regression fixture compares the quality-gate score and pass state with and without an advisory metric finding. The two results must be identical.
- An incomplete visual collection remains inconclusive; truncation must not be treated as a clean visual result.
- Change-impact output remains recommendation-only. It does not claim to execute tests or prove a complete runtime dependency graph.
- Unsupported parser extensions, unresolved imports, dynamic loading boundaries and collection limits remain explicit coverage limitations.

## Interpretation limits

The fixtures establish deterministic behavior for the cases listed above. They do not demonstrate that every reported complexity or maintainability observation is a defect, nor that every duplicate implementation is undesirable. The maintainability value is a project-specific heuristic, not a standardized Maintainability Index. The import graph is bounded to its documented relative JavaScript module scope. Visual geometry is measured at the supplied browser viewport and cannot replace a manual review of interaction, accessibility, responsive behavior or the actual production interface.

No real-repository false-positive rate, false-negative rate, precision or recall percentage is claimed by this fixture suite. Those metrics require an independently labeled corpus of representative repositories and human-reviewed expected findings.

## Status

- Fixture implementation: completed in Phase 4.
- Verified code revision: `69a28240ca8d682f35f2fc06e5f7f28e16095a94`.
- Block 7 auditor false-positive and quality-gate workflow: passed.
- Core validation: passed on Node.js 22 and 24. Each runtime reported 2,296 tests, 2,281 passed, 0 failed and 15 skipped.
- Security QA: passed on Node.js 22 and 24.
- Language QA validation: passed.
- Security Guard multi-runtime validation: passed.
- JB Engines Certification: all 30 jobs completed successfully.
- Real-repository statistical precision/recall validation: not performed; no independently labeled representative corpus was available in this phase.
- Production UI audit: not performed; browser geometry was validated with deterministic synthetic DOM fixtures, not a live production deployment.

The results above apply to the verified code revision shown here. Documentation-only follow-up changes do not alter that tested source revision.
