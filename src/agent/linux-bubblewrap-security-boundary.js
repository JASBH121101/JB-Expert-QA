import {
  accessSync,
  constants,
  lstatSync,
  mkdtempSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

export class LinuxBubblewrapSecurityBoundaryError extends Error {
  constructor(code, message, cause) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "LinuxBubblewrapSecurityBoundaryError";
    this.code = code;
  }
}

function resolveExecutable(value) {
  if (typeof value !== "string" || !path.isAbsolute(value)) {
    throw new LinuxBubblewrapSecurityBoundaryError(
      "BUBBLEWRAP_EXECUTABLE_INVALID",
      "Bubblewrap executable must be an absolute host-controlled path"
    );
  }
  try {
    const info = lstatSync(value);
    if (info.isSymbolicLink() || !info.isFile()) {
      throw new LinuxBubblewrapSecurityBoundaryError(
        "BUBBLEWRAP_EXECUTABLE_UNSAFE",
        "Bubblewrap executable must be a regular non-symlink file"
      );
    }
    const executable = realpathSync(value);
    accessSync(executable, constants.X_OK);
    const version = spawnSync(executable, ["--version"], {
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true,
      env: { PATH: "/usr/bin:/bin" }
    });
    if (version.error || version.status !== 0 || !/^bubblewrap\s+\d+/iu.test(String(version.stdout).trim())) {
      throw new LinuxBubblewrapSecurityBoundaryError(
        "BUBBLEWRAP_EXECUTABLE_UNVERIFIED",
        "Bubblewrap did not pass its bounded version probe"
      );
    }
    return executable;
  } catch (error) {
    if (error instanceof LinuxBubblewrapSecurityBoundaryError) throw error;
    throw new LinuxBubblewrapSecurityBoundaryError(
      "BUBBLEWRAP_EXECUTABLE_UNAVAILABLE",
      "Bubblewrap executable could not be safely resolved",
      error
    );
  }
}

function requireAbsolute(value, label) {
  if (typeof value !== "string" || !path.isAbsolute(value)) {
    throw new LinuxBubblewrapSecurityBoundaryError("INVALID_EXECUTION_PATH", label + " must be absolute");
  }
  return value;
}

function namespaceId(name) {
  return readlinkSync("/proc/self/ns/" + name);
}

function mountReadOnly(args, source, destination, createdDirectories, required = false) {
  try {
    const resolved = realpathSync(source);
    const info = statSync(resolved);
    if (!info.isDirectory() && !info.isFile()) return;
    const destinationParent = path.posix.dirname(destination);
    if (destinationParent !== "/" && destinationParent !== ".") {
      const parts = destinationParent.split("/").filter(Boolean);
      let current = "";
      for (const part of parts) {
        current += "/" + part;
        if (!createdDirectories.has(current)) {
          args.push("--dir", current);
          createdDirectories.add(current);
        }
      }
    }
    args.push("--ro-bind", resolved, destination);
  } catch (error) {
    if (required) {
      throw new LinuxBubblewrapSecurityBoundaryError(
        "RUNTIME_ALLOWLIST_PATH_UNAVAILABLE",
        "a host-configured read-only runtime path is unavailable",
        error
      );
    }
    // Optional operating-system runtime paths are skipped only when absent.
  }
}

function mapWorkspacePath(root, value) {
  const relative = path.relative(root, value);
  if (relative === "" || relative === ".") return "/workspace";
  if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
    throw new LinuxBubblewrapSecurityBoundaryError(
      "EXECUTION_PATH_OUTSIDE_MODULE_ROOT",
      "execution paths must remain inside the trusted module root"
    );
  }
  return path.posix.join("/workspace", relative.split(path.sep).join("/"));
}

/**
 * Creates a per-execution Bubblewrap launch specification. The caller remains
 * responsible for attaching the returned host PID to its resource controller
 * before sending the worker initialization message.
 */
export function createLinuxBubblewrapSecurityBoundary(options = {}) {
  if (process.platform !== "linux") {
    throw new LinuxBubblewrapSecurityBoundaryError(
      "UNSUPPORTED_PLATFORM",
      "Bubblewrap security isolation is available only on Linux"
    );
  }
  if (typeof process.getuid !== "function" || typeof process.getgid !== "function" ||
      process.getuid() === 0 || process.getgid() === 0) {
    throw new LinuxBubblewrapSecurityBoundaryError(
      "UNPRIVILEGED_HOST_IDENTITY_REQUIRED",
      "strict Linux isolation requires a non-root host service identity"
    );
  }
  const executable = resolveExecutable(options.executablePath ?? "/usr/bin/bwrap");
  const runtimeReadOnlyPaths = options.runtimeReadOnlyPaths ?? [];
  if (!Array.isArray(runtimeReadOnlyPaths) || runtimeReadOnlyPaths.length > 32 ||
      runtimeReadOnlyPaths.some((value) => typeof value !== "string" ||
        !path.isAbsolute(value) || value === "/" || value.includes("\0") ||
        value.split(path.sep).includes(".."))) {
    throw new LinuxBubblewrapSecurityBoundaryError(
      "INVALID_RUNTIME_ALLOWLIST",
      "runtime read-only paths must be a bounded list of explicit absolute paths"
    );
  }
  let closed = false;
  let activeExecutions = 0;
  let attestedExecutions = 0;
  let failedExecutions = 0;
  let lastExecutionStatus = "not-run";

  function createExecution(input) {
    if (closed) {
      throw new LinuxBubblewrapSecurityBoundaryError("BOUNDARY_CLOSED", "security boundary is closed");
    }
    const moduleRoot = requireAbsolute(input?.moduleRoot, "moduleRoot");
    const modulePath = requireAbsolute(input?.modulePath, "modulePath");
    const cwd = requireAbsolute(input?.cwd, "cwd");
    const bootstrapPath = requireAbsolute(input?.bootstrapPath, "bootstrapPath");
    const nodeExecutable = requireAbsolute(input?.nodeExecutable, "nodeExecutable");
    const root = realpathSync(moduleRoot);
    const module = realpathSync(modulePath);
    const workingDirectory = realpathSync(cwd);
    const bootstrap = realpathSync(bootstrapPath);
    const node = realpathSync(nodeExecutable);
    const nodeRuntimeRoot = realpathSync(path.dirname(path.dirname(node)));
    const nodeRuntimeInfo = lstatSync(nodeRuntimeRoot);
    if (nodeRuntimeInfo.isSymbolicLink() || !nodeRuntimeInfo.isDirectory() ||
        nodeRuntimeRoot === path.parse(nodeRuntimeRoot).root) {
      throw new LinuxBubblewrapSecurityBoundaryError(
        "NODE_RUNTIME_ROOT_UNSAFE",
        "the Node runtime root must be a bounded regular directory"
      );
    }
    const mappedModulePath = mapWorkspacePath(root, module);
    const mappedWorkingDirectory = mapWorkspacePath(root, workingDirectory);
    const overlaps = (left, right) => {
      const relative = path.relative(left, right);
      return relative === "" || (relative !== ".." &&
        !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative));
    };
    if (overlaps(root, nodeRuntimeRoot) || overlaps(nodeRuntimeRoot, root)) {
      throw new LinuxBubblewrapSecurityBoundaryError(
        "NODE_RUNTIME_OVERLAPS_MODULE_ROOT",
        "the Node runtime distribution and adapter workspace must be separate paths"
      );
    }

    const scratchRoot = mkdtempSync(path.join(os.tmpdir(), "jbqa-os-boundary-"));
    try {
      const scratchInfo = lstatSync(scratchRoot);
      if (scratchInfo.isSymbolicLink() || !scratchInfo.isDirectory()) {
        throw new LinuxBubblewrapSecurityBoundaryError(
          "SCRATCH_DIRECTORY_UNSAFE",
          "disposable scratch directory is not a regular directory"
        );
      }

      const expected = Object.freeze({
        schemaVersion: 1,
        platform: "linux",
        hostUserNamespace: namespaceId("user"),
        hostMountNamespace: namespaceId("mnt"),
        hostPidNamespace: namespaceId("pid"),
        hostNetworkNamespace: namespaceId("net"),
        hostUid: process.getuid(),
        hostGid: process.getgid(),
        hostPid: process.pid,
        moduleRoot: "/workspace",
        scratchRoot: "/scratch"
      });

      const args = [
        "--die-with-parent",
        "--new-session",
        "--unshare-user",
        // Hold namespace initialization until the host runner has moved this
        // process into its per-execution cgroup. Bubblewrap requires --info-fd
        // when --userns-block-fd is used.
        "--userns-block-fd", "4",
        "--info-fd", "5",
        "--unshare-pid",
        "--unshare-net",
        "--unshare-uts",
        "--unshare-ipc",
        "--uid", "0",
        "--gid", "0",
        "--cap-drop", "ALL"
      ];

      const createdDirectories = new Set();
      mountReadOnly(args, nodeRuntimeRoot, nodeRuntimeRoot, createdDirectories, true);
      mountReadOnly(args, "/usr/lib", "/usr/lib", createdDirectories);
      mountReadOnly(args, "/usr/lib64", "/usr/lib64", createdDirectories);
      mountReadOnly(args, "/usr/share/zoneinfo", "/usr/share/zoneinfo", createdDirectories);
      mountReadOnly(args, "/lib", "/lib", createdDirectories);
      mountReadOnly(args, "/lib64", "/lib64", createdDirectories);
      mountReadOnly(args, "/etc/ssl/certs", "/etc/ssl/certs", createdDirectories);
      for (const runtimePath of runtimeReadOnlyPaths) {
        const resolvedRuntimePath = realpathSync(runtimePath);
        if (overlaps(resolvedRuntimePath, root) || overlaps(root, resolvedRuntimePath) ||
            overlaps(resolvedRuntimePath, nodeRuntimeRoot) || overlaps(nodeRuntimeRoot, resolvedRuntimePath)) {
          throw new LinuxBubblewrapSecurityBoundaryError(
            "RUNTIME_ALLOWLIST_OVERLAP",
            "runtime allowlist paths cannot overlap the adapter workspace or Node runtime root"
          );
        }
        mountReadOnly(args, resolvedRuntimePath, runtimePath, createdDirectories, true);
      }

      args.push(
        "--dev", "/dev",
        "--proc", "/proc",
        "--dir", "/tmp",
        "--chmod", "555", "/tmp",
        "--dir", "/runtime",
        "--ro-bind", bootstrap, "/runtime/worker.js",
        "--dir", "/workspace",
        "--ro-bind", root, "/workspace",
        "--dir", "/scratch",
        "--bind", scratchRoot, "/scratch",
        "--remount-ro", "/",
        "--remount-ro", "/proc",
        "--chdir", mappedWorkingDirectory,
        // Bubblewrap 0.9+ inherits non-close-on-exec descriptors into the
        // sandbox command. The IPC descriptor is preserved by that process
        // path; --preserve-fds is not a Bubblewrap option.
        "--",
        "/runtime/node"
      );

      activeExecutions += 1;
      let cleaned = false;
      return Object.freeze({
        execPath: executable,
        userNamespaceGate: true,
        execArgv: Object.freeze([
          ...args.slice(0, -2),
          "--",
          node,
          "/runtime/worker.js"
        ]),
        moduleRoot: "/workspace",
        modulePath: mappedModulePath,
        expectation: expected,
        environment: Object.freeze({
          HOME: "/scratch",
          TMPDIR: "/scratch",
          TMP: "/scratch",
          TEMP: "/scratch",
          USER: "jbqa",
          LOGNAME: "jbqa",
          PATH: [
            path.join(nodeRuntimeRoot, "bin"),
            ...runtimeReadOnlyPaths.map((value) => {
              try { return statSync(value).isDirectory() ? value : path.dirname(value); }
              catch { return path.dirname(value); }
            })
          ].join(":")
        }),
        cleanup() {
          if (cleaned) return;
          cleaned = true;
          try {
            const current = lstatSync(scratchRoot);
            if (current.isSymbolicLink() || !current.isDirectory()) {
              throw new LinuxBubblewrapSecurityBoundaryError(
                "SCRATCH_CLEANUP_UNSAFE",
                "scratch path changed type before cleanup"
              );
            }
            rmSync(scratchRoot, { recursive: true, force: false });
          } catch (error) {
            if (error?.code !== "ENOENT") {
              throw new LinuxBubblewrapSecurityBoundaryError(
                "SCRATCH_CLEANUP_FAILED",
                "disposable scratch directory could not be removed",
                error
              );
            }
          } finally {
            activeExecutions = Math.max(0, activeExecutions - 1);
          }
        }
      });
    } catch (error) {
      try { rmSync(scratchRoot, { recursive: true, force: true }); } catch {}
      throw error;
    }
  }

  function recordAttestation(report) {
    const passed = report && report.schemaVersion === 1 &&
      report.platform === "linux" &&
      report.identityIsolation === true &&
      report.filesystemIsolation === true &&
      report.networkIsolation === true &&
      report.processIsolation === true;
    if (passed) {
      attestedExecutions += 1;
      lastExecutionStatus = "pass";
      return true;
    }
    failedExecutions += 1;
    lastExecutionStatus = "fail";
    return false;
  }

  function recordFailure() {
    failedExecutions += 1;
    lastExecutionStatus = "fail";
  }

  function getStatus() {
    return Object.freeze({
      schemaVersion: 1,
      platform: "linux",
      mode: "linux-bubblewrap",
      configured: true,
      accepting: !closed,
      activeExecutions,
      attestedExecutions,
      failedExecutions,
      lastExecutionStatus
    });
  }

  function close() {
    closed = true;
    if (activeExecutions !== 0) {
      throw new LinuxBubblewrapSecurityBoundaryError(
        "ACTIVE_BOUNDARY_EXECUTIONS",
        "security boundary cannot close while executions remain active"
      );
    }
    return getStatus();
  }

  return Object.freeze({
    createExecution,
    recordAttestation,
    recordFailure,
    getStatus,
    close
  });
}
