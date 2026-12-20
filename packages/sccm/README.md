# JB SCCM — Sistema Central de Certificación de Motores

SCCM is the source of truth for hierarchical, evidence-backed certification across the JB Engines ecosystem. It is deliberately separate from GitHub Actions: a green workflow is evidence for a scope, not proof that every descendant module or component is certified.

## Certification hierarchy

`ecosystem → engine → branch → subbranch → module → component`

The versioned inventory at `manifests/inventory.v1.json` records stable IDs, ownership, parentage, source repository/ref, exact source commit, package version, criticality, required dependencies and optional `inScope` flag. Omitted `inScope` means `true`; explicit `false` marks a capability outside the approved project scope.

The append-only evidence ledger at `manifests/assessments.v1.json` stores each assessment's unique ID, node, version, exact commit SHA, timestamp, result, evidence URLs and unresolved findings. New assessments may include `sourceId` to bind to a newly added immutable source snapshot; legacy entries continue to resolve through the node's original source. Source snapshots are added, never rewritten, so a component can be reassessed at a new SHA without invalidating or editing its older evidence.

## Status and gating rules

- `PASS` requires reproducible HTTPS evidence for the exact source SHA, successful evidence outcomes and no unresolved findings.
- `FAIL` requires failure evidence. Any in-scope node failure propagates to every ancestor, regardless of criticality.
- `PENDING` is the default when no assessment exists, when evidence is incomplete, or when any in-scope descendant or required dependency is not `PASS`.
- `OUT_OF_SCOPE` is a calculated inventory state, not a test result. It is excluded from certification denominators and does not block ancestors. Historical assessments remain in the append-only ledger.
- Every in-scope node at all six levels must pass. A parent can never bypass a pending or failed branch, subbranch, module or component, even when that node is marked non-critical.
- `critical` is risk-priority metadata; it does not exempt an in-scope node from certification. Explicit `inScope: false` is the only way to exclude a node, and that scope decision must be documented.
- A node's own test result is reported as `ownStatus`; its effective `status` includes all in-scope descendant and dependency gates. This makes “CI passed, module still pending” explicit rather than hiding it.
- Non-critical child findings remain identified in `warnings`, but their unresolved status still blocks the parent.

## Reproducible commands

From the monorepo root:

```sh
npm run sccm:check
npm run sccm:report
```

The first command validates the registry and gate behavior. The second prints a JSON snapshot with effective statuses and counts. Both are local and dependency-free beyond the Node.js runtime already required by the monorepo.

## Extending the inventory

1. Add a node with the correct direct parent level and an existing source ID.
2. Add a new immutable source snapshot for each audited repository revision; do not rewrite an older snapshot SHA.
3. Add assessments only after the exact source revision has been tested, including its `sourceId` for new revisions.
4. Never edit or delete historical assessment entries. Append a new record with a later timestamp and a unique assessment ID.
5. Keep unfinished capabilities that remain in scope as `PENDING`; mark explicitly excluded capabilities with `inScope: false` and document the project decision. Never convert an excluded capability into a false `PASS`.
6. Record engine-to-engine dependencies explicitly so an unverified dependency blocks the consumer.

## Current baseline

The versioned inventory contains 167 registered nodes across nine engines and their registered QA branches. The approved certification scope explicitly excludes 18 Resilience A2/A3 nodes, which remain OUT_OF_SCOPE and do not contribute to the in-scope denominator.

The append-only assessment ledger now contains 604 entries. On exact tested source snapshot `77c30cbd6fe69dd5081d644934c3e222fb8b146c`, Language QA, Localization Engine, Currency Engine and Security Guard remain PASS at their registered, evidence-backed hierarchy levels. This recertification batch adds 46 direct PASS assessments for the Advisor Engine recommendation hierarchy, Expert QA Visual/Security/Database/Package/Regression branches, the Resilience A1 recovery-policy subtree, and three Threat Lab safety/coverage/evidence components. Direct latest per-node totals are 126 PASS, 1 PENDING and 0 FAIL. The effective hierarchy is 121 PASS, 6 PENDING and 0 FAIL; 18 nodes remain OUT_OF_SCOPE. A follow-up adds 15 direct PASS assessments for the Malware Engine analysis/safety branches and descendants, plus the Threat Lab simulation branch, six-tier subbranch and module. A second follow-up adds six direct PASS assessments for the Currency QA branch, subbranch, module and three components. A third follow-up adds six direct PASS assessments for the Expert QA Core branch, analysis-core subbranch, module and three components. A fourth follow-up adds a direct PASS for the Resilience Engine orchestration branch, backed by the complete four-platform/runtime package matrix and disposable Linux/Windows service-manager labs. The Malware Engine engine root now evaluates PASS because its direct engine assessment and both fully assessed branches are present. The Threat Lab disposable-isolation component remains PENDING (the lab is not an OS sandbox); the Expert QA Core hierarchy and engine root now evaluate PASS; the Resilience Engine orchestration branch and engine root now evaluate PASS within the A1 scope. The ecosystem root now has a direct PASS backed by 60 exact-SHA successful ecosystem checks; its effective status remains PENDING because the critical Threat Lab isolation component is still PENDING and blocks its ancestors. The only remaining direct PENDING node is the unsupported Threat Lab isolation component. This is not a claim that the full ecosystem is certified.

All engine certifications remain bounded by their documented test matrices and adapters. A PASS for a test scope is not a guarantee of penetration-test coverage, external provider availability, live exchange-rate feeds, production deployment or operational performance outside the tested environment.

SCCM does not deploy software, access production services, perform recovery actions, call external translation services or require paid providers.

Security QA was re-certified after PR #184 on merged main commit `0c3bef31e9f31d5fb859a23b96ed609940dd1234`. The updated `jb-expert-qa-main-0c3bef31` source snapshot and append-only assessments cover the Security QA branch, static-analysis subbranch, module and rule-integrity component. Exact-main evidence: Security QA 2/2 jobs, Core validation 2/2 jobs and integrated JB Engines Certification 30/30 jobs passed.


Language QA was re-assessed after PR #192 on exact merged main snapshot `9907c3949602c31753e59ee948ef565d197e7a1e`. The Language QA branch, Translation integrity subbranch, Language QA module and Human review state component have new PASS assessments bound to that immutable source snapshot. Evidence includes the dedicated Language QA regression run, Core validation on Node.js 22/24, Security QA and the full 30-job integrated engine certification. The review-state assessment now covers SHA-256 content-bound approval, deterministic translation fingerprints, structural-gate precedence, stale-approval invalidation and accessor-safe approval records.


## Language QA linguistic-signals closeout — 2026-11-19

The deterministic linguistic review signals are registered as component `jb.expert-qa.language.linguistic-signals` and assessed PASS on the exact PR #208 head `ab6072e3d2404c30b39381e378a029fb22847f20`. Evidence: [Language QA validation](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/44625540682) and [integrated JB Engines Certification](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/44625540437). Signals remain advisory: repeated common words, unfinished markers and mojibake require human review; they do not translate or auto-approve copy.


## Final engine closeout — 2026-11-19

The final closeout source `refs/pull/222/head` (`f58fbe43935a1417e29658c321368b10c05bbe66`) is recorded in inventory v1.2.5. New exact-SHA PASS assessments cover the ecosystem root, all eight engines, and Language QA branch/module/glossary/linguistic-signals nodes. Evidence includes the 30/30 integrated engine matrix, Node.js 22/24 core validation, Security QA, Security Guard multi-runtime, Language QA regression and glossary comparative benchmark. The effective SCCM report evaluates 124 in-scope nodes: 124 PASS, 0 PENDING, 0 FAIL; 18 nodes are OUT_OF_SCOPE, including the approved Resilience A2/A3 subtrees. A2/A3 are not implemented or technically certified.


## Language QA closeout update — 2026-11-20

PR #224 added deterministic regional-style review signals and PR #225 added contextual Spanish register signals. Both changes are present in the tested PR #225 head `65e8b19eecd42145b90e5f627bccd5f2c76d9499` and were merged to `main` through PR #225 (merge commit `18ec756c76ec7bf4ac7bdc35387d56ac2e0bc06b`).

The inventory now registers separate critical components for regional-style and contextual-register review signals. Exact-SHA PASS assessments cover the two components, Language QA module/subbranch/branch, ecosystem root and all eight engines. Evidence on the tested PR #225 head:
- [JB Engines Certification — 30/30 jobs](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/44677978092)
- [Language QA validation](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/44677978187)
- [Core validation — Node.js 22/24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/44677978112)
- [Security QA — Node.js 22/24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/44677978122)
- [Security Guard multi-runtime — 4/4 jobs](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/44677978054)
- [Text encoding integrity](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/44677978181)

The current report evaluates 126 in-scope nodes: 126 PASS, 0 PENDING, 0 FAIL; 18 nodes remain OUT_OF_SCOPE. The 18 excluded Resilience A2/A3 nodes remain unimplemented and uncertified.


## Exact-main closeout — 25e70b589909999401160b6d85354a44d8374dba (2026-12-19 UTC)

The post-merge source snapshot is pinned as `jb-expert-qa-main-25e70b5`; the inventory is now v1.2.10. Fourteen append-only assessments were added against this exact SHA. The batch refreshes the ecosystem root, JB Expert QA root, Visual QA branch/subbranch/module and its layout/typography-integrity component, plus the Threat Lab engine and its six-tier safety/coverage/evidence hierarchy. The Threat Lab disposable-isolation component is deliberately re-assessed as **PENDING**, not PASS.

### Exact-SHA evidence

- [JB Engines Certification — 30/30 jobs](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50449065566).
- [Core validation — Node.js 22/24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50449065546).
- [Security QA — Node.js 22/24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50449065568).
- [Expert QA regression / Node.js 22](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50449065566/job/155662831395) and [Node.js 24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50449065566/job/155662831736). Both jobs installed Chromium and passed the full deterministic regression suite. The browser integration assertion confirms that transform-scaled text contributes to the effective below-minimum typography counter.
- Threat Lab six-tier matrix: [Windows / Node 22](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50449065566/job/155662831799), [Windows / Node 24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50449065566/job/155662831896), [Ubuntu / Node 22](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50449065566/job/155662831934), and [Ubuntu / Node 24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50449065566/job/155662831712).

The unified Threat Lab report for this SHA records 36 passed scenario-target checks, zero failures, all six difficulty tiers covered, and 40 structural target-scope skips. It records zero sample executions, zero network requests and no production targets tested. These results certify only the registered safe local scenarios; they do not certify a malware sandbox or production target.

### Final SCCM state

The exact-SHA update leaves the effective hierarchy at **121 PASS, 6 PENDING, 0 FAIL**, with **18 OUT_OF_SCOPE** nodes excluded (127 in-scope nodes). The six pending statuses are the Threat Lab isolation component and the ancestors it blocks: its module, six-tier subbranch, simulation branch, Threat Lab engine and ecosystem root. There is no fabricated PASS and no gate bypass.

The remaining blocker is technical, not a missing CI run: the Threat Lab README states that its metadata safety gate and process/resource containment do not establish OS identity, filesystem or network-permission isolation. Full ecosystem certification remains PENDING until an actual OS sandbox is implemented and independently tested.
## Project Audit hierarchy certification — 2026-12-19

The inventory is now version **1.2.11** with 167 registered nodes. A dedicated Project Audit branch has been added under JB Expert QA: one branch, three subbranches, six modules and twelve components. All 22 nodes have direct PASS assessments bound to immutable source snapshot `jb-expert-qa-pr378-phase6`, exact code SHA `7978abc6d1e95bc36ed81d106d0d15dda1704536`, recorded as `refs/pull/378/head`.

The certified scope covers the Acorn/Babel parser adapter and JS/JSX/TS/TSX fixtures; static dependency resolution and change-impact recommendations; JSON/Markdown/HTML CLI reporting; coverage-aware exit policy; explicit errors and redacted diagnostics; error recovery; sensitive-file exclusion; non-mutation invariants; scan bounds; and partial-coverage handling.

Exact-SHA CI evidence:
- [Block 7 — end-to-end Project Audit and full repository gate](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50548555906).
- [Core validation — Node.js 22/24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50548555933).
- [NPM package distribution — Node.js 22/24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50548555943).
- [JB Engines integration contracts — 4/4 jobs](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50548556001).
- [JB Engines Certification — 30/30 jobs](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50548555892).
- [SCCM evidence registry check — Node.js 22/24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50548555935).

The 22 Project Audit assessments are PASS on that exact SHA. The whole ecosystem report remains **PENDING**, with 143 PASS, 6 PENDING, 0 FAIL and 18 OUT_OF_SCOPE after the additional branch. The remaining pending statuses are the pre-existing Threat Lab disposable-isolation component and the ancestors it blocks. This batch does not certify an OS sandbox, external customer repository, live production deployment or untested framework runtime.

The final manifest and test revision `67abc380715c36d0daf6936eaa6dd60e27ed0bf4` passed the [SCCM hierarchy/evidence gate on Node.js 22 and 24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50549617204). Both runtime artifacts report 149 in-scope nodes: 143 PASS, 6 PENDING, 0 FAIL and 18 OUT_OF_SCOPE. The 22 Project Audit nodes evaluate PASS at branch, subbranch, module and component levels.


## Project Audit exact-SHA recertification — 2026-12-20

Inventory **1.2.12** adds immutable source snapshot `jb-expert-qa-pr378-recert-54c42c7` for exact tested revision `54c42c73ad54de2e91b0404418de6ab7d1c9ff2f`. The append-only assessment ledger now includes 22 new direct PASS assessments for the Project Audit branch, three subbranches, six modules and twelve components. Previous Project Audit assessments and older source snapshots remain unchanged.

Exact-SHA evidence: [Block 7 Project Auditor gate](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50566198324), [Core validation Node.js 22/24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50566198323), [SCCM registry Node.js 22/24](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50566198352), [JB Engines integration contracts](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50566198428), and [JB Engines Certification](https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50566198357). All 13 PR workflows completed successfully on this SHA.

The effective hierarchy remains **143 PASS, 6 PENDING, 0 FAIL and 18 OUT_OF_SCOPE**. The six pending statuses remain the Threat Lab disposable-isolation component and its five ancestors; the 18 Resilience A2/A3 nodes remain explicitly out of scope. The new Project Audit PASS assessments do not override either boundary.
