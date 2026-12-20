# Phase 5 — Block 12.11: Native OS security-boundary laboratory

## Purpose

This block validates native Linux and Windows OS security boundaries and integrates the Linux Bubblewrap and Windows AppContainer launchers into the production contained-process runner. Windows production execution is implemented but remains uncertified until the exact-head native adapter integration and its evidence pass. This block does not close the SCCM certification gate.

The dedicated workflow is `.github/workflows/os-security-boundary-lab.yml`. It runs Ubuntu 24.04 and Windows Server 2022 on Node.js 22 and 24. Reports are bound to the exact `GITHUB_SHA` and retained as 30-day workflow artifacts.

## Linux native host probe

The Linux host probe uses Bubblewrap (`bwrap`) from the Ubuntu package repository and no npm dependency. It runs a disposable Node.js probe in distinct user, mount, PID and network namespaces, maps namespace UID/GID 0 to the unprivileged runner UID/GID, drops all namespace capabilities, and clears the inherited environment.

The filesystem view exposes the runtime read-only, mounts one inert fixture read-only, and provides one separate writable scratch directory. It does not mount the host home directory or host `/etc`. The probe checks:

- user, mount and network namespace identities differ from the host;
- the UID/GID maps bind namespace root to the host's unprivileged identity;
- the fixture can be read but cannot be modified;
- host-private sentinel and `/etc/shadow` cannot be read;
- the host-private sentinel and paths outside scratch cannot be written;
- scratch is writable;
- no default network route exists and a host loopback TCP fixture cannot be reached;
- a host PID is not visible through the isolated PID namespace; and
- a synthetic host environment secret is not inherited.

All paths and the TCP listener are disposable local fixtures. No malware sample is executed, no production target is tested and no external network request is made. The workflow temporarily enables the user-namespace sysctls only on its ephemeral hosted runner, then restores the original values in an `always()` cleanup step.

## Linux production adapter launcher

The production path is now wired for Linux when the policy explicitly sets `required: true`, `allowUncontainedFallback: false`, and `requireOsSecurityBoundary: true`.

1. The launcher resolves Bubblewrap from fixed system locations, copies it to a private per-launcher directory without SUID/SGID bits, and rejects a root host UID/GID. It runs an unprivileged namespace preflight before advertising the launcher as ready.
2. The parent runner creates per-execution staging and scratch directories. The trusted worker bootstrap is staged read-only; the separate execution scratch directory is writable.
3. The parent process creates the native cgroup v2 scope and starts a trusted supervisor. It attaches that supervisor to the cgroup and verifies attachment before sending the initialization message.
4. The supervisor starts the actual Node worker through the non-setuid Bubblewrap binary. Bubblewrap creates user, mount, PID, network, UTS and IPC namespaces; maps namespace UID/GID 0 to the caller's non-root host UID/GID; drops all capabilities; and clears inherited environment variables.
5. The runtime and worker bootstrap are mounted read-only, the configured trusted adapter module tree is mounted read-only, and a dedicated `/scratch` directory is writable. The sandbox uses a non-writable temporary filesystem view and no network namespace interfaces.
6. The worker is launched as PID 1 in its PID namespace. Its Node IPC descriptor is retained using Bubblewrap `--as-pid-1` and `--sync-fd`. The adapter module is imported only after the contained worker receives the validated initialization message.
7. Timeout, cancellation, runner shutdown, protocol errors and normal completion retain bounded cleanup. The cgroup scope is closed before staging/scratch resources are removed; cleanup failures prevent successful completion from being reported.

The adapter integration test validates the actual production runner path from inside the adapter process: namespace identities, UID/GID mapping, zero effective capabilities, read-only adapter files, host sentinel denial, scratch-only writes, environment clearing, loopback denial and attach-before-adapter ordering.

The first production-runner matrix completed successfully on Ubuntu 24.04 with Node.js 22 and 24 using a resource-controller test double (workflow run `50640091993`, source commit `05fecf64b00a93671548ba2d6d16da9337a4643d`). It validated Bubblewrap isolation and attach-before-adapter ordering, but did not prove real cgroup membership.

The combined production runner plus real cgroup v2 test subsequently passed on Ubuntu 24.04 with Node.js 22 and 24. The test places the runner in a delegated parent cgroup, starts the contained runner with the real cgroup v2 controller and Bubblewrap launcher, and verifies from inside the adapter's `/proc/self/cgroup` that the adapter belongs to its per-execution `jbqa-<uuid>` cgroup. It also verifies the namespace UID/GID mapping, zero effective capabilities, PID namespace identity, lifecycle journal events, no fallback, and cleanup to zero active cgroup scopes and staging executions.

The baseline exact-SHA matrix is workflow run `50641696613` on source commit `881d060b0eed2432a010c5477050240a319f2929`. The expanded lifecycle matrix passed on source commit `50060e97af6c6ad04ddd75c935ebaa5993084bdd` in workflow run `50642362501` (push) and run `50642367563` (pull request). The timeout-extended matrix then passed on exact source commit `81e79c92a5b7cc4d4e5470c93ebff1e20913c117` in workflow run `50642735874` (push) and run `50642741782` (pull request); all four jobs completed successfully in both events. Each Linux lane passed 35/37 tests with 0 failures (two platform-specific skips); each Windows lane passed 36/37 tests with 0 failures (one Linux-specific skip). The combined Linux integration verifies a real adapter and descendant in the per-execution cgroup, cancellation cleanup, runner-shutdown cleanup, and timeout cleanup with the cgroup scope removed and no active boundary staging. The latest runs are https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50642735874 (push) and https://github.com/JASBH121101/JB-Expert-QA/actions/runs/50642741782 (pull request).

A previous production-launcher baseline was exact source commit `8b4f9166e244d779e4a3826f86b82c160de593bc`, validated by pull-request workflow run `50642963425`. All four jobs passed on that exact SHA: Linux Node.js 22 and 24 each passed 35/37 tests (0 failed, 2 platform-specific skips); Windows Node.js 22 and 24 each passed 36/37 tests (0 failed, 1 Linux-specific skip). The Linux tests include the production adapter + real delegated cgroup v2 integration and descendant cancellation/shutdown/timeout cleanup. Windows jobs in this run validate the native AppContainer host probe, Job Object regressions and fail-closed policy only; they do **not** launch the production adapter inside AppContainer. Exact-SHA evidence artifacts: Linux Node 22 `17372513800`, Linux Node 24 `17372568186`, Windows Node 22 `17373440318`, Windows Node 24 `17372892315`.

## Windows native AppContainer probe

The Windows lane creates a uniquely named disposable AppContainer profile and launches a child PowerShell process with `PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES` and an empty capability list. The test grants that package SID only traversal to a temporary root, read/execute access to one inert fixture directory, and modify access to a separate scratch directory. The child receives a deliberately reduced environment block.

The worker verifies its token's AppContainer flag and package SID, reads the allowlisted marker, cannot write to the read-only fixture, cannot read or write a host-private sentinel directory, can write only in scratch, cannot reach a host loopback TCP fixture without network capabilities, and does not inherit a synthetic host environment secret. The profile is deleted during cleanup. This tests the native Windows boundary; it does not reinterpret Job Object resource limits as security isolation.

Windows production AppContainer launch is wired through the production contained-process runner and remains strict fail-closed: failed bootstrap, token/identity attestation, process attachment or cleanup must reject execution without an uncontained fallback. The Windows native host probe and Job Object regressions are independent of the production adapter integration test; they do not substitute for it.

## Shared runner protocol and lifecycle

- The launcher, module paths, mount/ACL policy and OS controller selection are host-controlled. Job input cannot choose a process, command, path, mount or permission.
- Input/output JSON remains bounded; messages retain exact schemas and request correlation.
- Launcher/worker protocol errors, timeout, cancellation and shutdown terminate the contained process tree and propagate controlled error codes.
- The event journal records fixed lifecycle metadata only. It must not include input/output payloads, credentials, PIDs, unrestricted paths or raw adapter errors.
- No uncontained fallback is permitted when a strict OS security boundary is requested.

## Required remaining production tests

Before the Threat Lab isolation node can be certified, the following evidence is still required:

- negative-startup tests for missing Bubblewrap, unavailable user namespaces, failed cgroup attachment, malformed supervisor/worker protocol and cleanup failure; and
- Windows production AppContainer launcher integration using native suspended process creation, token/AppContainer SID verification, Job Object assignment before resume, explicit ACLs, reduced environment and default-deny network.

The Windows implementation must create the worker suspended with `CreateProcess` and `PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES`, verify `TokenIsAppContainer` and the exact expected package SID, assign the process to its configured Job Object, and only then resume the primary thread. It must grant only the runtime/bootstrap/adapter read access and dedicated scratch write access. A probe process launched separately from the production runner does not satisfy this criterion.

## Certification interpretation

Evidence is separated by platform and by execution path:

- Linux `hostBoundaryProbe: pass`: native namespace/filesystem/network assertions passed on that exact Linux runner and Node runtime.
- Linux `adapterExecutionIntegration: pass`: the production runner launched and executed the adapter inside Bubblewrap; this result is recorded for the host's real Node 22/24 integration matrix.
- Linux `realCgroupAdapterIntegration: pass`: the production adapter's membership in its actual per-execution cgroup v2 scope was verified on Ubuntu 24.04 with Node.js 22 and 24 at the exact SHA and workflow run above.
- Windows `hostBoundaryProbe: pass`: native AppContainer identity/filesystem/network assertions passed on that exact Windows runner and Node runtime.
- Windows `adapterExecutionIntegration: pending`: the production launcher is wired, but it is not promoted to PASS until the synthetic adapter completes inside AppContainer with token, filesystem, network, Job Object and cleanup evidence on the same exact SHA.

Consequently:

- SCCM node `jb.threat-lab.simulation.isolation` remains **PENDING** because Windows production AppContainer execution and additional negative-startup evidence are still incomplete.
- Its five dependent ancestors remain **PENDING** under the strict hierarchy gate.
- Windows `requireOsSecurityBoundary` must remain fail-closed.
- Do not close issue #359, weaken required policy, or convert unverified evidence to PASS.
- CI success is necessary evidence, not integral certification. Exact-SHA recertification across all hierarchy levels remains required after all platform and lifecycle blockers are resolved.

## Local execution

Linux requires Bubblewrap, a non-root host user, support for unprivileged user namespaces, and a host-prepared delegated cgroup v2 child directory for the real-cgroup integration:

```bash
JBQA_REQUIRE_OS_BOUNDARY_LAB=1 \
JBQA_CGROUP_V2_TEST_ROOT=/sys/fs/cgroup/<delegated-child> \
JBQA_OS_SECURITY_BOUNDARY_REPORT_PATH=/tmp/jbqa-os-boundary.json \
node --test \
  tests/os-security-boundary-lab.test.js \
  tests/contained-process-runner-os-boundary.integration.test.js \
  tests/contained-process-runner-real-cgroup-os-boundary.integration.test.js
```

Unsupported developer hosts may skip host-native probes only when the required CI environment flag is not set. The CI matrix treats unavailable required Bubblewrap, namespaces or delegated cgroup controllers as a failure.

Windows runs the native AppContainer host probe, the production adapter integration test, Job Object resource regressions and strict fail-closed policy checks. A successful host probe or Job Object test alone does not certify production adapter execution.


## Current consolidation checkpoint — 2026-12-20

The canonical production Linux implementation is PR #390. The competing alternate launcher PR #392 was closed as superseded; no code was merged and `main` was not changed.

Current PR #390 source commit `5d837adab67e0cec05c3c429dbd5c34208c4ab28` completed all four jobs in the native OS-boundary matrix (workflow run `50650391560`):
- Ubuntu 24.04 / Node.js 22: PASS.
- Ubuntu 24.04 / Node.js 24: PASS.
- Windows Server 2022 / Node.js 22: PASS.
- Windows Server 2022 / Node.js 24: PASS.

Both Linux jobs prepared a delegated cgroup v2 subtree and completed the native boundary, production runner, real-cgroup adapter integration and lifecycle tests, followed by cgroup cleanup and runner namespace restoration. The evidence verifies the Linux adapter's actual per-execution cgroup membership and cleanup paths. This is exact-SHA CI evidence, not the final SCCM/Threat Lab hierarchy certification.

The Windows dispatcher selects the production AppContainer launcher when strict OS-boundary execution is required. The Windows native host probe and Job Object regressions have passed independently, but the production adapter integration must also complete on the same exact SHA. Keep Windows `adapterExecutionIntegration` **PENDING** until its artifact proves the token, zero-capability profile, filesystem and network isolation, adapter plus descendant containment in the Job Object, and complete cleanup. Never treat a host-probe PASS as a production-adapter PASS.

The current PR #390 branch is three commits behind the current `feat/threat-lab-appcontainer-native-probe-pr383` base branch. Synchronize/rebase it and rerun exact-SHA and merge-ref validation before merge. Required negative-startup tests also remain open: missing Bubblewrap, unavailable namespaces, failed cgroup attachment, malformed supervisor/worker protocol and cleanup failure.

Consequently, SCCM node `jb.threat-lab.simulation.isolation` remains **PENDING**. Do not close issue #359, merge to `main`, enable an uncontained fallback, or treat this native matrix as integral motor/ecosystem certification.
