# Incremental certification

JB Expert QA supports dependency-aware selective certification during development and a full profile for integration or release milestones.

## Run

For selective certification, pass one or more repository-relative changed paths to scripts/incremental-certification.mjs using repeated --changed-file=PATH arguments. For integral local certification, use --force-full. An optional --head-sha=SHA binds evidence to a supplied exact Git commit when the runner is invoked outside a Git checkout.

## Dependency map and scope

The versioned map is config/incremental-certification-map.json. A component declares the files it owns, upstream dependencies and exact certification task IDs. When a component changes, the planner adds every downstream component that depends on it, transitively. Task order follows the canonical full-profile order.

Before selecting tasks, the runner passes both the changed paths and the Project Auditor's transitive static reverse-import dependents (impactedModules) into the component map. Every changed path and every discovered dependent must map to a reviewed component; this expands the set to include downstream component tests even when the source file belongs to a different subsystem. All changed and impacted source paths are included in each selected task's evidence fingerprint so cross-component imports cannot reuse stale results.

Selective execution is permitted only when the project scan and reverse dependency graph are complete and every changed path maps to a reviewed component. An unmapped path, incomplete import graph, dynamic import boundary, parser gap, invalid map, graph cycle, shared/global file or missing safe task mapping expands the run to the full profile.

## Evidence reuse

The append-only JSONL ledger is stored under .jb-expert-qa/incremental/evidence.jsonl. A prior PASS is reusable only when task ID, map version, source/dependency/test-file fingerprints, package manifest, lockfile, certification control-plane fingerprint and runtime fingerprint all match. TAP evidence must be complete, include at least one executed test and contain zero failures, skips, cancellations or TODO tests.

The ledger records the source commit SHA and timestamp. A later commit may reuse evidence only when all measured inputs remain byte-identical. A changed SHA alone does not make evidence stale; changed dependencies, tests, configuration, runtime or map version do. Corrupt or unreadable ledger content disables reuse instead of trusting partial records.

## Certification semantics

A selective PASS proves only the selected tasks and is reported as SELECTIVE with integralCertification=false. It is not integral engine or ecosystem certification. The --force-full mode executes every task in the full profile and reports INTEGRAL; it remains a local runtime result and does not replace cross-platform CI, release approval or ecosystem-level certification.

The existing direct runner also accepts repeated --task=TASK_ID arguments. Those reports are explicitly marked selective and non-integral.

## Safety and limits

The runner invokes only fixed npm scripts declared by the repository certification profile. It does not execute commands from the impact map, install packages, deploy services, or access production accounts. The static graph is JavaScript/TypeScript-oriented; when graph coverage is not complete, the runner falls back to the full profile.
