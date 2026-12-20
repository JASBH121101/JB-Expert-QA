# Phase 5 — Block 12.11: Native OS security-boundary laboratory

## Purpose

This block extends the existing containment laboratory. It does not replace the Linux cgroup v2 or Windows Job Object labs, and it does not claim that the production contained-process runner is already isolated at the operating-system security boundary.

The dedicated workflow is `.github/workflows/os-security-boundary-lab.yml`. It runs Ubuntu 24.04 and Windows Server 2022 on Node.js 22 and 24. Reports are bound to `GITHUB_SHA` and retained as 30-day workflow artifacts.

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

## Windows native AppContainer probe

The Windows lane creates a uniquely named disposable AppContainer profile and launches a child PowerShell process with `PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES` and an empty capability list. The test grants that package SID only traversal to a temporary root, read/execute access to one inert fixture directory, and modify access to a separate scratch directory. The child receives a deliberately reduced environment block.

The worker verifies its token's AppContainer flag and package SID, reads the allowlisted marker, cannot write to the read-only fixture, cannot read or write a host-private sentinel directory, can write only in scratch, cannot reach a host loopback TCP fixture without network capabilities, and does not inherit a synthetic host environment secret. The profile is deleted during cleanup. This tests the native Windows boundary; it does not reinterpret Job Object resource limits as security isolation.

The Windows lane also reruns Job Object process-tree/resource regressions and checks that `requireOsSecurityBoundary: true` still fails closed with `OS_SECURITY_BOUNDARY_UNAVAILABLE` until a production controller is wired.

## Production runner architecture audit

The production path was traced on the PR branch at the time of this review. The findings below are implementation facts, not a certification result:

1. `createLocalProcessEngineRunner()` starts `execution-process-runner-child.js` with Node's `fork()`. The worker process therefore starts before a native security boundary has been established.
2. On the child's `spawn` event, the runner awaits `resourceScope.attachProcess(child.pid)` and only then sends the `initialize` IPC message. The child imports the configured adapter module during handling of that message. This correctly delays adapter import until resource attachment, but it does not retroactively change the already-running worker's OS identity, mount/filesystem view or network namespace.
3. `createContainmentControllerDispatcher()` currently selects Linux cgroup v2 or Windows Job Object resource controllers. The dispatcher explicitly reports identity, filesystem and network isolation as false.
4. The resource-scope contract exposes process attachment, tree termination, usage and cleanup. It does not expose a native create-suspended/launch-inside-boundary operation.
5. `requireOsSecurityBoundary: true` is rejected before native resource-controller initialization with `OS_SECURITY_BOUNDARY_UNAVAILABLE`. This fail-closed behavior is intentional and must remain in place until a production launcher is verified.

The existing OS-boundary probes and production execution path are therefore separate. The probes validate native host capabilities; they do not prove that the production runner's adapter process is launched inside those boundaries.

## Required production launcher contract

Production integration must introduce a trusted platform launcher that owns process creation, rather than treating a post-spawn resource attachment as a security boundary.

### Linux

- Launch the worker itself through Bubblewrap, not as a normal host child followed by a later namespace operation.
- Create distinct user, mount, PID and network namespaces; drop all capabilities; clear the inherited environment; and deny network access by default.
- Expose only the required Node runtime and trusted worker/adapter files as read-only mounts, inert fixtures as read-only, and one dedicated scratch area as writable.
- Apply the configured cgroup resource scope to the contained process tree before adapter initialization. Any launcher/supervisor handshake must fail closed if resource attachment or boundary verification fails.
- Terminate the full contained process tree and remove the disposable mount/scratch/cgroup resources on success, failure, timeout, cancellation and runner shutdown.

### Windows

- Use native `CreateProcess` with `PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES`, an AppContainer profile SID and an empty capability list; do not run the adapter under the unrestricted PowerShell probe host.
- Create the worker suspended, verify `TokenIsAppContainer` and the exact expected package SID, assign it to the configured Job Object, and only then resume its primary thread.
- Grant the AppContainer SID only the traversal/read/execute ACLs required for the Node runtime, worker bootstrap and trusted adapter tree, plus write access to a dedicated scratch directory. Do not grant access to host-private paths or credentials.
- Use a reduced explicit environment and a narrowly scoped inherited-handle list. Fail closed if identity verification, ACL setup, Job Object assignment or cleanup fails.

### Shared runner protocol and lifecycle

- Preserve bounded input/output, exact message schemas, request correlation, adapter readiness, failure normalization, timeout, abort, forced termination and cleanup semantics.
- The launcher-to-worker control channel must be framed, bounded and separate from adapter stdout/stderr. It must not allow adapter-controlled text to become protocol messages.
- Keep executable paths, module paths, mount/ACL policy and OS controller selection host-controlled. Job input must never choose a process, command, path, mount or permission.
- Record only fixed lifecycle metadata in the event journal. Do not log input/output payloads, credentials, PIDs, unrestricted paths or raw adapter errors.
- Do not add an uncontained fallback when the requested OS security boundary is unavailable.

## Required production integration tests

The certification lane must execute the actual production runner and a trusted synthetic adapter through the native launcher on Ubuntu 24.04 and Windows Server 2022, under Node.js 22 and 24. The adapter itself must report and verify, from inside its own process:

- the expected isolated identity/namespaces and the expected cgroup/Job Object membership;
- read access to the allowlisted runtime and fixture, denied writes to read-only files;
- denied reads/writes to host-private sentinels and paths outside the scratch area;
- successful scratch writes and no inherited synthetic host secret;
- default-deny network behavior, including denial of the host loopback fixture;
- correct child/descendant containment and termination on timeout, cancellation and shutdown; and
- successful resource, profile, mount, scratch and controller cleanup with no active scopes remaining.

Tests must include negative startup cases: missing Bubblewrap or namespace support, missing AppContainer support, invalid ACLs, failed token verification, failed cgroup/Job Object assignment and launcher protocol corruption. Each must fail closed before adapter import. Evidence must identify the exact source commit and runtime for every matrix lane.

## Certification interpretation

Evidence deliberately separates these states:

- Linux `hostBoundaryProbe: pass`: native namespace/filesystem/network assertions passed on that exact Linux runner and Node runtime.
- Windows `hostBoundaryProbe: pass`: native AppContainer identity/filesystem/network assertions passed on that exact Windows runner and Node runtime.
- Linux production-launch path: implemented in draft PR #392. The contained runner can request Bubblewrap, the runner attaches the namespace child PID to its resource scope before releasing the startup gate, and the worker/host use a bounded private Unix-socket protocol. The direct runner integration regression currently uses a deterministic test resource controller; it does **not** prove the real delegated cgroup v2 path.
- Linux `adapterExecutionIntegration: pending`: do not mark PASS until the same runner/adapter test executes with a real delegated cgroup v2 scope and demonstrates limits, descendant termination and complete cleanup on the exact CI SHA.
- Windows `adapterExecutionIntegration: pending`: only the native AppContainer host probe and Job Object resource tests exist. A production CreateProcess/AppContainer launcher is not implemented; the Windows production path remains fail-closed.

The Bubblewrap launcher implementation is not integral certification. The direct integration regression validates PID ordering, private control-channel separation and the OS boundary contract with a fake resource controller. Real cgroup v2 integration, process-tree lifecycle/cleanup evidence, Windows production AppContainer launch, cross-platform negative tests and exact-SHA recertification remain required.

Consequently:

- SCCM node `jb.threat-lab.simulation.isolation` remains **PENDING**.
- Its five dependent ancestors remain **PENDING** under the strict hierarchy gate.
- `requireOsSecurityBoundary` must remain fail-closed.
- Do not enable uncontained fallback, convert missing evidence to PASS, or close issue #359 until real delegated cgroup integration on Linux, production AppContainer launch on Windows, cross-platform negative tests, lifecycle/cleanup evidence and exact-SHA recertification have all passed.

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

The native Windows AppContainer probe is implemented in this block. The remaining PENDING item is production adapter execution inside the AppContainer boundary; the probe alone does not certify the production runner.
