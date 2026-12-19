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

## Direct assessment

The append-only ledger now contains one new assessment per in-scope node for this snapshot:

- **9 engine-level ownStatus PASS**, each supported by successful exact-SHA workflow job evidence.
- **117 lower-level PENDING**, because individual branch, subbranch, module and component evidence has not yet been mapped and independently verified for this commit.
- **1 ecosystem-root PENDING**, because the root is gated by its critical descendants.
- **0 FAIL**.

A direct engine PASS does not bypass the hierarchy. The effective SCCM report is therefore expected to show:

- **1 effective PASS**: JB API Testing Engine, which currently has no child hierarchy registered.
- **126 effective PENDING**: the ecosystem root, the other eight engines and all lower-level nodes whose critical descendants remain pending.
- **18 OUT_OF_SCOPE**, excluded from the denominator.

No lower-level node is promoted based only on a broad engine workflow. Historical PASS records remain immutable and do not substitute for exact-SHA evidence on this snapshot.

## Remaining certification work

1. Map each in-scope branch and subbranch to its owning test suite and successful exact-SHA jobs.
2. Map modules and components to dedicated tests or add missing tests where no independent coverage exists.
3. Include security, regression, compatibility and edge-case evidence for each relevant component.
4. Append new PASS/FAIL/PENDING assessments without rewriting previous records.
5. Decompose API Testing Engine only when supported by actual source and tests.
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
