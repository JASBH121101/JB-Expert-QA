# SCCM current-main recertification baseline — 2026-12-18

## Snapshot identity

- Repository: `JASBH121101/JB-Expert-QA`
- Ref at capture: `main`
- Exact source commit: `77352d6fb1758678cb87aa5005ce4d3823cf35aa`
- Inventory schema: `jb.sccm.inventory/v1`
- Inventory version: `1.2.8`
- Current source ID: `jb-expert-qa-main-77352d6`

This record captures the repository state inspected before this certification-only PR. The PR changes SCCM metadata, documentation and tests; it does not modify engine runtime implementation.

## Scope

- 145 registered hierarchy nodes.
- 127 in-scope nodes, including the newly registered JB API Testing Engine.
- 18 explicitly out-of-scope Resilience Engine A2/A3 nodes.
- Nine registered engine-level nodes.

JB API Testing Engine is registered as a critical engine at version 0.1.0. Its current source is the exact main snapshot above. Its branch/module/component decomposition has not yet been independently established, so no descendants are invented in this baseline.

## Certification decision

All 127 in-scope nodes first received an append-only `PENDING` assessment bound to the exact source commit. A subsequent evidence-mapping pass appended seven engine-level `PASS` assessments (Expert QA, Security Guard, Malware Engine, Resilience Engine, Threat Lab, Advisor Engine and API Testing Engine), each backed by successful workflow-job URLs whose commit SHA exactly matches the source snapshot. All remaining 120 nodes retain `PENDING` assessments because component-level evidence has not yet been mapped and verified. Localization Engine and Currency Engine also remain `PENDING` because their dedicated internationalization workflow was not part of this snapshot run.

The historical PASS records are preserved unchanged. They continue to document the commits on which they were earned; they are not silently promoted to current-main certification.

Therefore:
- Historical certification evidence remains available and immutable.
- Current snapshot direct assessments: **7 engine PASS / 2 engine PENDING / 118 lower-level PENDING / 0 FAIL**.
- Hierarchical SCCM result: **PENDING: 1 node PASS / 126 nodes PENDING / 0 FAIL**. The single fully passing node is API Testing Engine, which has no child hierarchy registered yet. The other six passing engine assessments remain hierarchically PENDING because their critical descendants have not been recertified.
- No node is marked PASS merely because an older snapshot passed.
- A future PASS requires successful evidence URLs and evidence commit SHAs that exactly match the assessed source snapshot.
- A future FAIL requires explicit failure evidence; missing evidence remains PENDING.

## Version reconciliation

The inventory's engine versions remain unchanged in this baseline so historical assessment records continue to validate against their original node versions. Known package-version mismatches (Expert QA and Advisor Engine) are tracked for a separate, evidence-backed version-history/schema change. They are not silently rewritten here.

## Next recertification work

1. Map the 120 remaining in-scope branch, subbranch, module and component nodes to their owning tests and workflow jobs.
2. Run the dedicated internationalization workflow to collect exact-SHA evidence for Localization Engine and Currency Engine.
3. Generate or collect exact-SHA evidence for every remaining node.
4. Append new PASS/FAIL/PENDING assessments without editing historical entries.
5. Decompose API Testing Engine only where source and tests support the hierarchy.
6. Keep A2/A3 excluded until their capabilities and required external controls are independently available.
