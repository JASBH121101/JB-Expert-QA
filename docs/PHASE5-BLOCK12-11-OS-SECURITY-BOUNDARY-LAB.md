# Phase 5 — Block 12.11: Native OS security-boundary laboratory

## Purpose

This block extends the existing containment laboratory. It does not replace the Linux cgroup v2 or Windows Job Object labs. The Linux strict path now includes a per-execution Bubblewrap launcher wired into the production contained-process runner; it remains uncertified until the native adapter-integration matrix and its exact-SHA evidence pass. Windows remains fail-closed pending a real AppContainer launcher.

The dedicated workflow is `.github/workflows/os-security-boundary-lab.yml`. It runs Ubuntu 24.04 and Windows Server 2022 on Node.js 22 and 24. Reports are bound to `GITHUB_SHA` and retained as 30-day workflow artifacts. On Linux, the test runner is first placed in a dedicated manager child cgroup under the delegated root; execution scopes are created as sibling descendants. This is required by cgroup v2 delegation: an unprivileged manager may migrate processes only when it has write permission to both the destination `cgroup.procs` and the common-ancestor `cgroup.procs`. The privileged workflow helper moves only the runner shell into that manager cgroup; Node and all adapter processes execute unprivileged.

## Linux native probe

The Linux test uses Bubblewrap (`bwrap`) from the Ubuntu package repository and no npm dependency. It runs a disposable Node.js probe in distinct user, mount, PID and network namespaces, maps namespace UID/GID 0 to the unprivileged runner UID/GID, drops all namespace capabilities, and clears the inherited environment.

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

## Windows status

The Windows lane reruns the native Job Object resource/process-tree tests and the strict OS-boundary policy regression on both supported Node versions. It verifies that requesting `requireOsSecurityBoundary: true` still fails with `OS_SECURITY_BOUNDARY_UNAVAILABLE`, rather than silently falling back to an uncontained or resource-limits-only process.

**Windows AppContainer identity, filesystem and network probes are not implemented in this block.** The Windows report therefore records `hostBoundaryProbe: pending` and `adapterExecutionIntegration: pending`. The existing Job Object tests prove resource/process lifecycle behavior only; they are not presented as AppContainer or OS security isolation evidence. Strict OS-boundary policy requests continue to fail with `OS_SECURITY_BOUNDARY_UNAVAILABLE` on Windows.

## Certification interpretation

Evidence deliberately separates these states:

- Linux `hostBoundaryProbe: pass`: the native namespace/filesystem/network assertions passed on that exact Linux runner and Node runtime.
- Windows `hostBoundaryProbe: pending`: AppContainer isolation has not been exercised by this lab.
- Linux adapter integration is implemented in `createContainedLocalProcessEngineRunner` and tested by `tests/contained-process-runner-containment.integration.test.js`. It starts Bubblewrap under the existing cgroup v2 controller, attaches the process before worker initialization, verifies identity/filesystem/network/PID boundaries in the worker before adapter import, then exercises the adapter, host-loopback denial, a host-private sentinel, descendant termination, scratch cleanup and metadata-only journal.
- The Linux lane emits a separate `os-boundary-adapter-linux-node-22/24` artifact using schema `jb.expert-qa.os-security-boundary-adapter-evidence/v1`, bound to `GITHUB_SHA`. Its integration status remains PENDING until those native jobs actually pass on the exact commit.
- Windows `adapterExecutionIntegration: pending`: the real AppContainer launcher and negative tests do not yet exist.

A passing standalone Linux probe is necessary but not sufficient. Integral certification requires the real adapter-runner artifact to pass for Node 22 and 24, Windows AppContainer identity/filesystem/network and adapter integration to pass, all cleanup and negative tests to pass, and exact-SHA Threat Lab/SCCM/engine-ecosystem recertification.

Consequently:

- SCCM node `jb.threat-lab.simulation.isolation` remains **PENDING**.
- Its five dependent ancestors remain **PENDING** under the strict hierarchy gate.
- `requireOsSecurityBoundary` must remain fail-closed.
- Do not enable uncontained fallback, convert missing evidence to PASS, or close issue #359 until Linux adapter evidence and Windows AppContainer/runner evidence pass on both supported Node versions, lifecycle/cleanup checks pass, and exact-SHA recertification completes.

## Local execution

Linux requires Bubblewrap and host support for unprivileged user namespaces:

```bash
JBQA_REQUIRE_OS_BOUNDARY_LAB=1 \
JBQA_OS_SECURITY_BOUNDARY_REPORT_PATH=/tmp/jbqa-os-boundary.json \
node --test tests/os-security-boundary-lab.test.js
```

Unsupported developer hosts may skip the Linux probe. The CI Linux lane sets `JBQA_REQUIRE_OS_BOUNDARY_LAB=1`, so missing Bubblewrap or namespace support is a failure, not a skip.

Windows runs the policy regression plus existing Job Object tests:

```powershell
$env:JBQA_OS_SECURITY_BOUNDARY_REPORT_PATH = "$env:TEMP\jbqa-os-boundary.json"
node --test tests/os-security-boundary-lab.test.js
```

The Windows report remains PENDING until a real AppContainer launch and its negative filesystem/network checks are added.
