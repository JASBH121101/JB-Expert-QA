# JB Expert QA — Local Certification Runner

## Purpose

The Local Certification Runner provides a repository-owned way to run selected JB Expert QA regression and engine-contract checks without GitHub Actions. GitHub remains the source repository; GitHub Actions is not the execution host for this runner.

This is the first decoupling step. Existing GitHub Actions workflows are deliberately retained as the previous certification path until the replacement has completed broader validation in later project blocks.

## Requirements

- Node.js 22 or newer.
- npm dependencies already installed.
- Run commands from the JB-Expert-QA repository root.

Install dependencies once, when network access is available:

    npm install --ignore-scripts --no-audit --no-fund --no-package-lock

The repository currently has no npm lockfile, so `npm ci` cannot be used until a lockfile is added. The install command above avoids creating an untracked lockfile. The runner itself does not install packages, fetch code, call GitHub APIs, call Cloudflare APIs, access production services, or deploy anything.

## Run

Quick focused development profile:

    npm run qa:local:quick

Core local profile:

    npm run qa:local

Expanded local profile:

    npm run qa:local:full

Equivalent direct invocation:

    node scripts/local-certification.mjs --profile=quick
    node scripts/local-certification.mjs --profile=core
    node scripts/local-certification.mjs --profile=full --report-dir=.jb-expert-qa/certification

Optional timeout override:

    node scripts/local-certification.mjs --profile=core --timeout-ms=900000

The timeout override applies to each selected check and accepts values from 1,000 to 3,600,000 milliseconds.

## Profiles

### quick

Runs a focused development smoke profile:

1. Visual QA adapter, engine orchestration, benchmark-report and CLI-profile contract tests.
2. Standalone Expert QA package rebuild and public API smoke test.

This profile shortens the feedback loop for changes to visual QA and certification plumbing. It is not an integral certification and does not replace `core`, `full`, GitHub Actions or cross-platform browser validation.

### core

Runs these repository-owned npm scripts sequentially:

1. check — syntax validation and the root regression suite.
2. test:package-distributions — independently installable package boundaries.
3. test:engine-contracts — shared engine contract tests.
4. test:autonomous-execution — policy-bounded action authorization, approval gates, execution limits and audit ledger.
5. test:threat-lab — safe Threat Lab integration tests.

### full

Runs all core checks and adds:

1. test:security-guard.
2. test:resilience-engine.
3. test:internationalization.
4. test:dead-code.

The profile is an allowlist of fixed scripts in this repository. User input cannot supply an arbitrary command or shell fragment.

## Runner contract and preflight

Before launching any check, the runner validates the three declared profiles:

- Only `quick`, `core` and `full` are accepted in the profile registry.
- Every task must declare exactly an ID, title, npm script name, bounded timeout and evidence mode (`tap` or `exit-code`).
- Task IDs and npm script references must be unique within each profile.
- The `full` profile must contain every `core` task with identical task metadata, including evidence mode.
- Every selected task must resolve to a non-empty script in the repository's `package.json`.

A broken profile contract or missing npm script stops the run during preflight, before the first task is launched. This prevents a typo, duplicate entry or removed npm script from being mistaken for a completed certification run.

## Reports and exit codes

Each completed run writes a JSON report and a Markdown summary under `.jb-expert-qa/certification` by default. The report records the profile, Node.js version, operating system, duration, command-level outcome, evidence mode, TAP counters, exit code, timeout state, and a bounded redacted output tail. The TAP summary collector tracks counters from the complete process streams independently of the bounded display tail.

Task evidence modes are explicit:

- `tap` — the task must emit one or more complete Node.js TAP summary blocks. Each block must include test, pass, fail, cancelled, skipped and TODO counters, and the counters must account for every test. A TAP task with no summary, a malformed summary, zero executed tests, failed tests, skipped tests or cancelled tests cannot be reported as PASS.
- `exit-code` — the task validates a bounded repository command that is not itself a Node.js test suite. Its result is based on the process outcome. The package-distribution verifier is the current example.

Statuses:

- PASS — the process exited successfully and all evidence required by that task's declared mode is complete.
- PARTIAL — execution succeeded, but required TAP evidence is missing/incomplete, no tests were executed, or tests were skipped/cancelled. This blocks a full profile pass.
- FAIL — the process could not be started, exited non-zero, or its test evidence reports failures.
- TIMEOUT — the process exceeded its time limit and was terminated.
- SKIPPED — reserved for a future profile that explicitly records a task as skipped; skipped tasks are not counted as passing.

Exit codes: 0 means the selected profile passed with complete required evidence; 1 means one or more checks failed, timed out, or were partial; 2 means invalid arguments or a preflight/runner error.

## Safety and scope boundaries

- Tasks run sequentially; there is no parallel load on the host.
- Child processes receive a fixed npm script from the runner allowlist.
- Shell execution is disabled except for the fixed npm.cmd compatibility fallback on Windows.
- Child output is retained only as a bounded tail and redacted before it is shown or written to reports. TAP counters are collected separately without retaining full test output.
- No source is uploaded to an AI provider.
- No repository changes, Git operations, deployments, live-target scans, external accounts, or infrastructure mutations are performed by this runner.

## Known limitations in v1

- A run checks only the current host operating system and installed Node.js version. It does not reproduce a multi-OS or multi-Node CI matrix.
- Tasks marked `tap` require the Node.js TAP summary format. Other reporters are intentionally treated as incomplete evidence instead of being assumed to have executed every required test.
- TAP summary counters are collected from process streams independently of the 6,000-character redacted output tail. The collector has a bounded summary-line limit; exceeding it makes the evidence incomplete and prevents PASS.
- The `exit-code` mode is appropriate only for explicitly documented command-level verifiers. It must not be used to bypass missing TAP evidence for a test suite.
- Browser binaries are not provisioned by this runner. Install the required Playwright browser separately before executing browser-dependent tests.
- The quick profile is intentionally focused and does not certify the complete engine. The core profile intentionally does not execute the additional suites in the full profile. Reports list omitted checks.
- This runner replaces the execution entry point for local use; it does not yet replace package publishing, cross-platform certification, browser provisioning, or every specialized workflow.

A green report is evidence that the selected commands passed on the recorded local environment. It is not an independent security certification or proof of production readiness.
