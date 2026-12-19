# SCCM current-main recertification — 2026-12-19

## Snapshot identity

- Repository: `JASBH121101/JB-Expert-QA`
- Ref at capture: `main`
- Exact source commit: `77c30cbd6fe69dd5081d644934c3e222fb8b146c`
- Inventory schema: `jb.sccm.inventory/v1`
- Inventory version: `1.2.9`
- Current source ID: `jb-expert-qa-main-77c30cb`

This snapshot supersedes the 2026-12-18 baseline for current-main direct engine evidence. The earlier snapshot and its assessments remain in the append-only ledger unchanged.

## Scope

- 145 registered hierarchy nodes.
- 127 in-scope nodes, including all nine registered engines.
- 18 explicitly out-of-scope Resilience A2/A3 nodes.
- Nine engine-level nodes and 117 in-scope descendants across branch, subbranch, module and component levels.

The approved Resilience A2/A3 exclusions remain scope decisions, not test results or certification claims.

## Exact-SHA execution evidence

All listed workflows ran on the exact source commit above:

- [JB Engines Certification — 46/46 jobs](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747)
- [Internationalization Engines Validation — 4/4 jobs](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326772)
- [Security QA](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326782)
- [Core validation](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326740)
- [Database PostgreSQL integration](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326744)
- [Language QA validation](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326836)
- [SCCM hierarchical certification registry](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326851)

The integrated certification matrix includes engine-specific suites across Ubuntu/Windows and Node.js 22/24, plus the Security Guard PHP and Python adapters and live Linux/Windows service-manager labs. The internationalization matrix executes localization and currency tests across the same OS/runtime combinations.

## Direct assessment at initial baseline (before Language QA hierarchy recertification)

The first append-only mapping pass on this snapshot recorded:
- **9 engine-level ownStatus PASS**, each backed by successful exact-SHA workflow job evidence.
- **118 other in-scope nodes PENDING**: the ecosystem root and 117 branch, subbranch, module and component nodes.
- **0 FAIL**.

At that initial point, the effective hierarchical report was 1 PASS (API Testing Engine, which has no registered descendants), 126 PENDING and 0 FAIL; 18 nodes were OUT_OF_SCOPE. The Language QA recertification below supersedes that initial result for its branch and descendants.

No node was promoted solely from broad engine-level evidence. Historical PASS records remain immutable and do not substitute for exact-SHA evidence on this snapshot.

## Remaining certification work after Language QA closeout

1. Map the remaining 102 in-scope descendant nodes to their owning test suites and successful exact-SHA jobs; the Language QA branch and its descendants are closed at this snapshot.
2. Map remaining modules and components to dedicated tests, adding missing tests where no independent coverage exists.
3. Include security, regression, compatibility and edge-case evidence for each relevant component.
4. Append new PASS/FAIL/PENDING assessments without rewriting previous records.
5. Decompose API Testing Engine only where supported by actual source and tests.
6. Keep Resilience A2/A3 OUT_OF_SCOPE until the capabilities and required controls are implemented and independently available.

CI green remains evidence for the scopes actually executed; it is not a substitute for hierarchical certification.


## Language QA hierarchy recertification — 2026-12-19

The following 15 hierarchy nodes have new direct PASS assessments on the same exact source snapshot `77c30cbd6fe69dd5081d644934c3e222fb8b146c`: Language QA branch, Translation integrity subbranch, Language QA module, and all 12 registered Language QA components (locale normalization, catalog parser, placeholder parity, glossary, translation memory, CLDR catalog audit, semantic integrity, filesystem adapter, review state, linguistic signals, regional-style signals and register signals).

Evidence is based on four successful Language QA regression jobs from the exact snapshot:
- [Windows / Node.js 22](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555163758)
- [Ubuntu / Node.js 22](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555164018)
- [Windows / Node.js 24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555164074)
- [Ubuntu / Node.js 24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555164190)

Each job passed source syntax checks, the complete Language QA regression suite (`npm run test:language-qa`) and the deterministic Language QA performance baseline. The suite explicitly runs seven test files covering locale and catalog behavior, ICU placeholders, glossary matching, translation-memory snapshots and suggestions, linguistic/regional/register signals, and semantic corruption signals.

The new ledger records retain one evidence set per assessed node; no historic assessment was rewritten. On this snapshot the direct assessment counts are 24 PASS, 103 PENDING and 0 FAIL. The effective hierarchical report is 16 PASS, 111 PENDING and 0 FAIL (18 OUT_OF_SCOPE). JB Expert QA remains effectively PENDING because its other critical branches have not yet been independently recertified.


## Localization Engine dependency closeout — 2026-12-19

The Language QA CLDR catalog audit component depends on `jb.localization-engine.runtime.plurals`. Its own test suite had passed, but SCCM correctly kept that dependent component and its Language QA ancestors PENDING while the dependency lacked an exact-SHA assessment. This follow-up appends seven Localization Engine assessments on the same source snapshot `77c30cbd6fe69dd5081d644934c3e222fb8b146c`: runtime branch, Intl subbranch, module and all four runtime components (canonicalization, fallback, plurals and date/number/RTL formatting).

Evidence comes from four successful exact-SHA jobs that ran localization tests, currency tests and workspace checks:
- [Ubuntu / Node.js 22](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326772/job/155555163727)
- [Ubuntu / Node.js 24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326772/job/155555163678)
- [Windows / Node.js 22](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326772/job/155555163834)
- [Windows / Node.js 24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326772/job/155555163825)

This closes the required CLDR dependency, allowing the previously assessed Language QA branch, subbranch, module and CLDR component to pass their effective dependency gates. The resulting latest direct per-node totals on snapshot 77c30cb are 31 PASS, 96 PENDING and 0 FAIL. The effective hierarchy is 24 PASS, 103 PENDING and 0 FAIL, with 18 OUT_OF_SCOPE nodes excluded.


## Currency Engine hierarchy recertification — 2026-12-19

The Currency Engine branch, precision/conversion subbranch, runtime module and all four registered components now have direct PASS assessments on source snapshot `77c30cbd6fe69dd5081d644934c3e222fb8b146c`: ISO 4217 registry, minor-unit arithmetic and precision, FX rates/conversion policy, and locale-aware formatting.

The four exact-SHA internationalization jobs listed in the Localization Engine section above also ran `packages/currency-engine/tests/currency-engine.test.js` on Ubuntu and Windows with Node.js 22 and 24. They verify canonical currency identifiers and registry metadata, exact integer minor units and BigInt arithmetic, FX source provenance and stale/expired/malformed rate rejection, bounded timeout behavior, explicit rounding modes and locale-sensitive formatting. No live external FX provider is certified by these tests.

With this subtree closed, the latest direct per-node totals are 38 PASS, 89 PENDING and 0 FAIL; the effective hierarchy is 32 PASS, 95 PENDING and 0 FAIL, with 18 OUT_OF_SCOPE nodes excluded.


## Security Guard hierarchy recertification — 2026-12-19

The Security Guard engine now has direct PASS evidence for both in-scope branches and their descendants: runtime protection / request defense / request inspection module (four components), and runtime adapters / PHP-Python adapters / cross-runtime adapter module (three components).

Evidence for the four runtime components is the successful Node.js Security Guard suite across Windows/Ubuntu and Node.js 22/24:
- [Windows / Node.js 22](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555163849)
- [Windows / Node.js 24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555163732)
- [Ubuntu / Node.js 22](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555164047)
- [Ubuntu / Node.js 24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555163968)

These jobs execute the dedicated authentication, distributed rate-limit, CSRF/origin, and upload inspection/quarantine regression files. The cross-runtime branch is additionally supported by:
- [PHP 8.2 shared HMAC and adapter tests](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555163478)
- [Python 3.11 shared HMAC, API client and ASGI middleware tests](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555163947)

PHP and Python tests include shared contract/conformance vectors and adapter upload inspection. All evidence references are successful and bound to exact source snapshot `77c30cbd6fe69dd5081d644934c3e222fb8b146c`.

With both Security Guard branches now closed, the latest direct per-node totals are 51 PASS, 76 PENDING and 0 FAIL; the effective hierarchy is 46 PASS, 81 PENDING and 0 FAIL (18 OUT_OF_SCOPE). The ecosystem remains PENDING because other critical engines and branches have not yet been independently recertified.


## Threat Lab hierarchy recertification — 2026-12-19

Six registered descendants of Threat Lab now have direct PASS assessments on source snapshot `77c30cbd6fe69dd5081d644934c3e222fb8b146c`: simulation branch, six-tier subbranch, module and three components for safety policy, coverage and evidence. The disposable isolation component remains PENDING because the lab does not provide an operating-system sandbox.

Evidence is from the complete safe-local Threat Lab matrix and unified certification report generation on Windows/Ubuntu × Node.js 22/24:
- [Windows / Node.js 22](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555163952)
- [Windows / Node.js 24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555163883)
- [Ubuntu / Node.js 22](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555164034)
- [Ubuntu / Node.js 24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555164033)

The mapped suites cover explicit offline/non-destructive scenario requirements, independent target isolation, fixture-only inputs, six-tier difficulty completeness, missing/failed/skip handling, unified report schema checks and atomic bounded report persistence. CI is not being interpreted as production attack simulation.

## Advisor Engine hierarchy recertification — 2026-12-19

All seven registered descendants of Advisor Engine now have direct PASS assessments on the same exact source SHA: recommendation branch, fragrance subbranch, module and four components for product identity, ranking, customer explanation and domain adapters.

Evidence is from the four full Advisor Engine package-check matrix jobs (Windows/Ubuntu × Node.js 22/24):
- [Windows / Node.js 22](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555163877)
- [Windows / Node.js 24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555164050)
- [Ubuntu / Node.js 22](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555163938)
- [Ubuntu / Node.js 24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555163967)

The mapped suites verify model/variant identity, barcode validity, evidence-aware ranking and hard exclusions, explanations constrained to sourced performance ranges, abstention when evidence is missing and separation of fragrance/technology domains.

## Malware Engine partial hierarchy recertification — 2026-12-19

Eleven descendant nodes receive direct PASS assessments on the exact source SHA:
- The full analysis branch, static-inspection subbranch, module, archive component, pattern/heuristics component and calibration component.
- The safety branch, resource-bounds subbranch and safety module receive direct PASS assessments; size-limits and object/parser-safety components also receive direct PASS assessments.

Evidence is from the four complete Malware Engine package-check jobs on Windows/Ubuntu × Node.js 22/24:
- [Windows / Node.js 22](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555164338)
- [Windows / Node.js 24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555164044)
- [Ubuntu / Node.js 22](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555164082)
- [Ubuntu / Node.js 24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50416326747/job/155555164240)

The mapped tests cover archive integrity and traversal, threat classification and heuristic false-positive controls, inert calibration corpus behavior, bounded scans and parser budgets, and malformed-input robustness across PE/ZIP/OLE/PDF/RTF/LNK/ISO formats.

**The temporary-file lifecycle component remains PENDING.** The inspected tests confirm bounded calibration refuses oversized data before creating temporary files, but that alone does not prove temporary-file cleanup and lifecycle behavior comprehensively. Consequently, the Malware Engine safety module's effective status remains PENDING, as do the safety branch and the full Malware Engine. No parent status is promoted past that unresolved critical component.


## Malware Engine temporary-file lifecycle closeout — 2026-12-19

The final Malware Engine safety component `jb.malware-engine.safety.temp-files` is now PASS. Its source and regression coverage demonstrate the lifecycle, not merely the existence of temporary-file APIs:

- `src/calibration.js` creates a scoped temporary root with `mkdtemp`, writes only within that root, and removes the entire tree in a `finally` block.
- `tests/calibration-runner.test.js` verifies the supplied temporary directory remains empty following successful calibration and following early rejection of an oversized payload.
- `tests/download-inspector.test.js` creates isolated fixture directories and removes them in `finally` after unsupported, suspicious/unknown, mismatched and over-limit file-inspection cases.
- `tests/windows-handoff.test.js` similarly cleans its fixture directory in `finally`.
- `tests/engine.test.js` registers recursive temporary fixture cleanup with the test runner's `t.after` hook.

The existing four-platform/runtime full-suite evidence is referenced on the new exact-SHA assessment. This closes Malware Engine's final critical child gate, so its analysis and safety branches and the engine itself now evaluate PASS.

Current exact-snapshot totals are 76 direct PASS, 51 direct PENDING and 0 FAIL; effective hierarchy totals are 70 PASS, 57 PENDING and 0 FAIL, with 18 OUT_OF_SCOPE excluded. Remaining PENDING nodes include the Threat Lab disposable-isolation component and its ancestors, JB Expert QA and Resilience Engine's in-scope A1 branch.
