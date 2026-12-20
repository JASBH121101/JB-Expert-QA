import {
  accessSync,
  constants,
  lstatSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync
} from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

const SANDBOX_MODE = "linux-bubblewrap/v1";
const TEMP_PREFIX = "jbqa-os-boundary-";

export class LinuxBubblewrapLauncherError extends Error {
  constructor(code, message, cause) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "LinuxBubblewrapLauncherError";
    this.code = code;
  }
}

function readRecord(value, label, allowedKeys) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new LinuxBubblewrapLauncherError("INVALID_OPTIONS", label + " must be a plain object");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new LinuxBubblewrapLauncherError("INVALID_OPTIONS", label + " must be a plain object");
  }
  const output = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !allowedKeys.has(key)) {
      throw new LinuxBubblewrapLauncherError("UNSUPPORTED_OPTION", label + " contains an unsupported field");
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, "value")) {
      throw new LinuxBubblewrapLauncherError("ACCESSOR_NOT_ALLOWED", label + " cannot contain accessors");
    }
    output[key] = descriptor.value;
  }
  return output;
}

function requireRegularFile(filePath, code, label) {
  try {
    const info = lstatSync(filePath);
    if (info.isSymbolicLink() || !info.isFile()) {
      throw new LinuxBubblewrapLauncherError(code, label + " must be a regular file");
    }
    const realPath = realpathSync(filePath);
    accessSync(realPath, constants.X_OK);
    return realPath;
  } catch (error) {
    if (error instanceof LinuxBubblewrapLauncherError) throw error;
    throw new LinuxBubblewrapLauncherError(code, label + " is unavailable or not executable", error);
  }
}

function resolveBubblewrap(configuredPath) {
  const candidates = configuredPath
    ? [configuredPath]
    : ["/usr/bin/bwrap", "/bin/bwrap"];
  for (const candidate of candidates) {
    if (typeof candidate !== "string" || !path.isAbsolute(candidate)) continue;
    try {
      const info = lstatSync(candidate);
      if (info.isSymbolicLink() || !info.isFile()) continue;
      const resolved = realpathSync(candidate);
      accessSync(resolved, constants.X_OK);
      const probe = spawnSync(resolved, ["--version"], {
        encoding: "utf8",
        timeout: 3000,
        maxBuffer: 4096,
        windowsHide: true,
        env: { PATH: "/usr/bin:/bin", LANG: "C" },
        stdio: ["ignore", "pipe", "ignore"]
      });
      if (probe.error || probe.status !== 0 ||
          typeof probe.stdout !== "string" ||
          !/^bubblewrap\s+\d/u.test(probe.stdout.trim())) {
        continue;
      }
      return resolved;
    } catch {
      // Try the next fixed, host-controlled location.
    }
  }
  throw new LinuxBubblewrapLauncherError(
    "BUBBLEWRAP_UNAVAILABLE",
    "a verified Bubblewrap executable was not found in a trusted system location"
  );
}

function addReadOnlyDirectory(args, source, target, required = false) {
  try {
    const sourceInfo = lstatSync(source);
    if (sourceInfo.isSymbolicLink() || !sourceInfo.isDirectory()) {
      if (required) throw new Error("not a regular directory");
      return false;
    }
    const resolved = realpathSync(source);
    const targetParent = path.posix.dirname(target);
    if (targetParent !== "/") args.push("--dir", targetParent);
    args.push("--dir", target, "--ro-bind", resolved, target);
    return true;
  } catch (error) {
    if (required) {
      throw new LinuxBubblewrapLauncherError(
        "RUNTIME_FILESYSTEM_UNAVAILABLE",
        "required runtime library directory is unavailable",
        error
      );
    }
    return false;
  }
}

function relativeSandboxPath(root, target) {
  const relative = path.relative(root, target);
  if (!relative || relative === "." ) return "/workspace";
  if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
    throw new LinuxBubblewrapLauncherError("SANDBOX_PATH_INVALID", "a trusted path escapes the read-only workspace");
  }
  return path.posix.join("/workspace", relative.split(path.sep).join("/"));
}

function hostBoundaryContext() {
  try {
    if (typeof process.getuid !== "function" || typeof process.getgid !== "function") {
      throw new Error("UID/GID APIs unavailable");
    }
    return Object.freeze({
      mode: SANDBOX_MODE,
      hostUid: process.getuid(),
      hostGid: process.getgid(),
      hostNamespaces: Object.freeze({
        user: realpathSync("/proc/self/ns/user") + ":" + readNamespace("/proc/self/ns/user"),
        mount: readNamespace("/proc/self/ns/mnt"),
        pid: readNamespace("/proc/self/ns/pid"),
        network: readNamespace("/proc/self/ns/net")
      })
    });
  } catch (error) {
    throw new LinuxBubblewrapLauncherError(
      "HOST_NAMESPACE_CONTEXT_UNAVAILABLE",
      "the host namespace identity could not be captured for worker verification",
      error
    );
  }
}

function readNamespace(filePath) {
  const value = (awaitlessReadlink(filePath));
  if (typeof value !== "string" || !/^\w+\:\[[0-9]+\]$/u.test(value)) {
    throw new Error("namespace identity has an invalid format");
  }
  return value;
}

function awaitlessReadlink(filePath) {
  // Kept as a local helper to make the namespace source explicit and bounded.
  return requireReadlink(filePath);
}

import { readlinkSync as requireReadlink } from "node:fs";

function buildArguments({
  nodePath,
  workerPath,
  moduleRoot,
  modulePath,
  cwd,
  scratchPath
}) {
  const args = [
    "--die-with-parent",
    "--new-session",
    "--unshare-user",
    "--unshare-pid",
    "--unshare-net",
    "--unshare-uts",
    "--unshare-ipc",
    "--uid", "0",
    "--gid", "0",
    "--cap-drop", "ALL",
    "--dir", "/usr"
  ];

  addReadOnlyDirectory(args, "/usr/lib", "/usr/lib", true);
  addReadOnlyDirectory(args, "/lib", "/lib", true);
  addReadOnlyDirectory(args, "/lib64", "/lib64", false);

  args.push(
    "--dev", "/dev",
    "--proc", "/proc",
    "--dir", "/runtime",
    "--ro-bind", nodePath, "/runtime/node",
    "--ro-bind", workerPath, "/runtime/worker.mjs",
    "--dir", "/workspace",
    "--ro-bind", moduleRoot, "/workspace",
    "--dir", "/scratch",
    "--bind", scratchPath, "/scratch",
    "--dir", "/tmp",
    "--chmod", "555", "/tmp",
    "--chdir", relativeSandboxPath(moduleRoot, cwd),
    "--clearenv",
    "--setenv", "PATH", "/runtime",
    "--setenv", "HOME", "/scratch",
    "--setenv", "TMPDIR", "/scratch",
    "--setenv", "TEMP", "/scratch",
    "--setenv", "LANG", "C",
    "--setenv", "JBQA_WORKER_IPC_FD", "3",
    "--setenv", "JBQA_OS_BOUNDARY_MODE", SANDBOX_MODE,
    "--preserve-fds", "1",
    "--",
    "/runtime/node",
    "/runtime/worker.mjs"
  );

  // Keep the worker itself and adapter tree read-only. The only writable mount
  // exposed to adapter code is the per-execution scratch directory.
  return args;
}

/**
 * Creates a fail-closed Linux Bubblewrap launcher.
 *
 * The launcher creates the worker inside user, mount, PID and network
 * namespaces. It exposes the runtime/bootstrap and adapter workspace read-only
 * and a disposable scratch directory as the sole writable host-backed mount.
 * The process runner must attach the returned host PID to its required cgroup
 * before sending the worker's initialize message.
 */
export function createLinuxBubblewrapLauncher(options = {}) {
  const config = readRecord(options, "options", new Set(["bwrapPath", "nodePath", "workerPath"]));
  if (process.platform !== "linux") {
    throw new LinuxBubblewrapLauncherError(
      "UNSUPPORTED_PLATFORM",
      "the Bubblewrap security-boundary launcher is supported only on Linux"
    );
  }

  const bwrapPath = resolveBubblewrap(config.bwrapPath);
  let nodePath;
  let workerPath;
  try {
    nodePath = realpathSync(config.nodePath ?? process.execPath);
    const nodeInfo = statSync(nodePath);
    if (!nodeInfo.isFile()) throw new Error("Node runtime is not a regular file");
    workerPath = realpathSync(config.workerPath ?? new URL("./execution-process-runner-child.js", import.meta.url).pathname);
    const workerInfo = statSync(workerPath);
    if (!workerInfo.isFile()) throw new Error("worker bootstrap is not a regular file");
  } catch (error) {
    throw new LinuxBubblewrapLauncherError(
      "RUNTIME_PATH_INVALID",
      "the Node runtime or trusted worker bootstrap could not be resolved",
      error
    );
  }

  const boundaryContext = hostBoundaryContext();
  let closed = false;
  let activeLaunches = 0;

  function getStatus() {
    return Object.freeze({
      platform: "linux",
      mode: "linux-bubblewrap",
      available: !closed,
      accepting: !closed,
      activeLaunches,
      verifiedExecutable: true,
      sandboxMode: SANDBOX_MODE,
      filesystemPolicy: "read-only-runtime-and-workspace-with-dedicated-scratch",
      networkPolicy: "unshared-network-namespace",
      identityPolicy: "mapped-user-namespace-root-with-all-capabilities-dropped"
    });
  }

  function launch(paths) {
    if (closed) {
      throw new LinuxBubblewrapLauncherError("LAUNCHER_CLOSED", "Bubblewrap launcher is closed");
    }
    const input = readRecord(paths, "launch paths", new Set(["moduleRoot", "modulePath", "cwd"]));
    for (const [name, value] of Object.entries(input)) {
      if (typeof value !== "string" || !path.isAbsolute(value)) {
        throw new LinuxBubblewrapLauncherError("INVALID_LAUNCH_PATH", name + " must be an absolute path");
      }
    }

    let scratchPath;
    try {
      const moduleRoot = realpathSync(input.moduleRoot);
      const modulePath = realpathSync(input.modulePath);
      const cwd = realpathSync(input.cwd);
      const rootInfo = statSync(moduleRoot);
      if (!rootInfo.isDirectory() || !modulePath.startsWith(moduleRoot + path.sep) ||
          (cwd !== moduleRoot && !cwd.startsWith(moduleRoot + path.sep))) {
        throw new Error("trusted paths escape moduleRoot");
      }
      const tempRoot = realpathSync(os.tmpdir());
      scratchPath = mkdtempSync(path.join(tempRoot, TEMP_PREFIX));
      const scratchInfo = lstatSync(scratchPath);
      if (scratchInfo.isSymbolicLink() || !scratchInfo.isDirectory() ||
          (scratchPath === moduleRoot || scratchPath.startsWith(moduleRoot + path.sep))) {
        throw new Error("scratch path is not a separate regular directory");
      }
      const args = buildArguments({
        nodePath,
        workerPath,
        moduleRoot,
        modulePath,
        cwd,
        scratchPath
      });
      const child = spawn(bwrapPath, args, {
        cwd: "/",
        env: {},
        stdio: ["ignore", "pipe", "pipe", "pipe"],
        windowsHide: true,
        detached: false
      });
      activeLaunches += 1;
      let cleaned = false;
      return Object.freeze({
        child,
        boundaryContext,
        ipc: child.stdio[3],
        cleanup() {
          if (cleaned) return;
          cleaned = true;
          try {
            rmSync(scratchPath, { recursive: true, force: false, maxRetries: 2, retryDelay: 20 });
            activeLaunches = Math.max(0, activeLaunches - 1);
          } catch (error) {
            activeLaunches = Math.max(0, activeLaunches - 1);
            throw new LinuxBubblewrapLauncherError(
              "SANDBOX_SCRATCH_CLEANUP_FAILED",
              "the per-execution scratch directory could not be removed",
              error
            );
          }
        }
      });
    } catch (error) {
      if (scratchPath) {
        try { rmSync(scratchPath, { recursive: true, force: true }); } catch {}
      }
      if (error instanceof LinuxBubblewrapLauncherError) throw error;
      throw new LinuxBubblewrapLauncherError(
        "SANDBOX_LAUNCH_FAILED",
        "a fail-closed Bubblewrap worker process could not be created",
        error
      );
    }
  }

  function close() {
    closed = true;
    if (activeLaunches !== 0) {
      throw new LinuxBubblewrapLauncherError(
        "SANDBOX_LAUNCHES_ACTIVE",
        "Bubblewrap launcher cannot close while execution scratch scopes remain active"
      );
    }
    return getStatus();
  }

  return Object.freeze({
    getStatus,
    launch,
    close
  });
}
