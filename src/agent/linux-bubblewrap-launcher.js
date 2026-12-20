import {
  accessSync,
  constants,
  lstatSync,
  mkdtempSync,
  readlinkSync,
  realpathSync,
  unlinkSync,
  rmSync,
  statSync
} from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SANDBOX_MODE = "linux-bubblewrap/v1";
const TEMP_PREFIX = "jbqa-os-boundary-";
const IPC_SOCKET_NAME = ".jbqa-control.sock";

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

function ensureSandboxDirectory(args, directory, createdDirectories) {
  const normalized = path.posix.normalize(directory);
  if (normalized === "/" || createdDirectories.has(normalized)) return;
  const parent = path.posix.dirname(normalized);
  ensureSandboxDirectory(args, parent, createdDirectories);
  args.push("--dir", normalized);
  createdDirectories.add(normalized);
}

function addReadOnlyDirectory(args, source, target, createdDirectories, required = false) {
  try {
    const sourceInfo = statSync(source);
    if (!sourceInfo.isDirectory()) {
      if (required) throw new Error("not a directory");
      return false;
    }
    const resolved = realpathSync(source);
    ensureSandboxDirectory(args, target, createdDirectories);
    args.push("--ro-bind", resolved, target);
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
        user: readNamespace("/proc/self/ns/user"),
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
  const value = readlinkSync(filePath);
  if (typeof value !== "string" || !/^\w+:\[[0-9]+\]$/u.test(value)) {
    throw new Error("namespace identity has an invalid format");
  }
  return value;
}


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
    "--info-fd", "4",
    "--userns-block-fd", "5"
  ];
  const createdDirectories = new Set(["/"]);

  addReadOnlyDirectory(args, "/usr/lib", "/usr/lib", createdDirectories, true);
  addReadOnlyDirectory(args, "/lib", "/lib", createdDirectories, true);
  addReadOnlyDirectory(args, "/lib64", "/lib64", createdDirectories, false);

  ensureSandboxDirectory(args, "/runtime", createdDirectories);
  ensureSandboxDirectory(args, "/workspace", createdDirectories);
  ensureSandboxDirectory(args, "/scratch", createdDirectories);
  ensureSandboxDirectory(args, "/tmp", createdDirectories);
  args.push(
    "--dev", "/dev",
    "--proc", "/proc",
    "--ro-bind", nodePath, "/runtime/node",
    "--ro-bind", workerPath, "/runtime/worker.mjs",
    "--ro-bind", moduleRoot, "/workspace",
    "--bind", scratchPath, "/scratch",
    "--chmod", "555", "/tmp",
    "--chdir", relativeSandboxPath(moduleRoot, cwd),
    "--clearenv",
    "--setenv", "PATH", "/runtime",
    "--setenv", "HOME", "/scratch",
    "--setenv", "TMPDIR", "/scratch",
    "--setenv", "TEMP", "/scratch",
    "--setenv", "LANG", "C",
    "--setenv", "JBQA_WORKER_IPC_SOCKET", "/scratch/" + IPC_SOCKET_NAME,
    "--setenv", "JBQA_OS_BOUNDARY_MODE", SANDBOX_MODE,
    "--chmod", "555", "/",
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
    workerPath = realpathSync(config.workerPath ?? fileURLToPath(new URL("./execution-process-runner-child.js", import.meta.url)));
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

  async function launch(paths) {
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
    let socketPath = null;
    let ipcServer = null;
    let acceptedSocket = null;
    let child = null;
    try {
      const moduleRoot = realpathSync(input.moduleRoot);
      const modulePath = realpathSync(input.modulePath);
      const cwd = realpathSync(input.cwd);
      const rootInfo = statSync(moduleRoot);
      const moduleInfo = statSync(modulePath);
      const cwdInfo = statSync(cwd);
      if (!rootInfo.isDirectory() || !moduleInfo.isFile() || !cwdInfo.isDirectory() ||
          moduleRoot === path.parse(moduleRoot).root ||
          !modulePath.startsWith(moduleRoot + path.sep) ||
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
      socketPath = path.join(scratchPath, IPC_SOCKET_NAME);
      ipcServer = createServer();
      ipcServer.maxConnections = 1;
      let ipcSettled = false;
      let resolveIpc;
      let rejectIpc;
      const ipcReady = new Promise((resolve, reject) => {
        resolveIpc = resolve;
        rejectIpc = reject;
      });
      // The launcher can fail before the runner begins awaiting this channel.
      // Mark the original promise handled without changing its rejection result.
      ipcReady.catch(() => undefined);
      const settleIpc = (error, socket) => {
        if (ipcSettled) {
          socket?.destroy();
          return;
        }
        ipcSettled = true;
        if (error) rejectIpc(error);
        else {
          acceptedSocket = socket;
          resolveIpc(socket);
        }
      };
      ipcServer.on("connection", (socket) => {
        socket.on("error", () => undefined);
        if (acceptedSocket) {
          socket.destroy();
          return;
        }
        try { unlinkSync(socketPath); } catch {}
        ipcServer.close();
        settleIpc(null, socket);
      });
      const serverReady = new Promise((resolve, reject) => {
        ipcServer.once("listening", resolve);
        ipcServer.once("error", (error) => {
          const wrapped = new LinuxBubblewrapLauncherError(
            "BUBBLEWRAP_IPC_SOCKET_FAILED",
            "the private one-shot local control socket could not be created",
            error
          );
          settleIpc(wrapped);
          reject(wrapped);
        });
      });
      ipcServer.listen(socketPath);
      await serverReady;

      child = spawn(bwrapPath, args, {
        cwd: "/",
        env: {},
        stdio: ["ignore", "pipe", "pipe", "ignore", "pipe", "pipe"],
        windowsHide: true,
        detached: false
      });
      activeLaunches += 1;
      let cleaned = false;
      let resumed = false;
      let infoBuffer = "";
      let infoSettled = false;
      let resolveReady;
      let rejectReady;
      const ready = new Promise((resolve, reject) => {
        resolveReady = resolve;
        rejectReady = reject;
      });
      ready.catch(() => undefined);
      const infoStream = child.stdio[4];
      const gateStream = child.stdio[5];
      let startupStderr = "";
      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", (chunk) => {
        if (startupStderr.length < 4096) startupStderr += chunk.slice(0, 4096 - startupStderr.length);
      });

      const settleInfo = (error, value) => {
        if (infoSettled) return;
        infoSettled = true;
        if (error) rejectReady(error);
        else resolveReady(value);
      };
      infoStream.setEncoding("utf8");
      infoStream.on("data", (chunk) => {
        infoBuffer += chunk;
        if (Buffer.byteLength(infoBuffer, "utf8") > 8192) {
          settleInfo(new LinuxBubblewrapLauncherError(
            "BUBBLEWRAP_INFO_INVALID",
            "Bubblewrap process identity report exceeded its limit"
          ));
        }
      });
      infoStream.once("end", () => {
        if (infoSettled) return;
        try {
          const report = JSON.parse(infoBuffer);
          if (report === null || typeof report !== "object" ||
              !Number.isSafeInteger(report["child-pid"]) || report["child-pid"] < 1 ||
              Object.entries(report).some(([key, value]) => key.endsWith("-namespace") &&
                (!Number.isSafeInteger(value) || value < 1)) ||
              Object.keys(report).some((key) => !new Set([
                "child-pid", "ipc-namespace", "mnt-namespace", "net-namespace",
                "pid-namespace", "uts-namespace", "user-namespace"
              ]).has(key))) {
            throw new Error("invalid Bubblewrap process identity report");
          }
          settleInfo(null, Object.freeze({ pid: report["child-pid"] }));
        } catch (error) {
          settleInfo(new LinuxBubblewrapLauncherError(
            "BUBBLEWRAP_INFO_INVALID",
            "Bubblewrap did not report a valid host PID for the sandbox process; diagnostic: " +
              (startupStderr.trim().slice(0, 1000) || "empty info-fd response"),
            error
          ));
        }
      });
      infoStream.once("error", (error) => settleInfo(new LinuxBubblewrapLauncherError(
        "BUBBLEWRAP_INFO_FAILED",
        "Bubblewrap process identity could not be read",
        error
      )));
      child.once("error", (error) => settleInfo(new LinuxBubblewrapLauncherError(
        "BUBBLEWRAP_START_FAILED",
        "Bubblewrap failed before reporting the sandbox process",
        error
      )));
      child.once("close", (code) => {
        const closedError = new LinuxBubblewrapLauncherError(
          "BUBBLEWRAP_START_FAILED",
          "Bubblewrap exited before its startup handshake completed (code " + code + ")"
        );
        if (!ipcSettled) settleIpc(closedError);
        if (!infoSettled) settleInfo(closedError);
      });

      return Object.freeze({
        child,
        boundaryContext,
        ipcReady,
        ready,
        resume() {
          if (resumed) {
            throw new LinuxBubblewrapLauncherError("BUBBLEWRAP_ALREADY_RESUMED", "sandbox setup gate was already released");
          }
          if (!infoSettled) {
            throw new LinuxBubblewrapLauncherError("BUBBLEWRAP_NOT_READY", "sandbox process identity has not been verified");
          }
          if (!gateStream || gateStream.destroyed || gateStream.writableEnded) {
            throw new LinuxBubblewrapLauncherError("BUBBLEWRAP_GATE_CLOSED", "Bubblewrap startup gate is unavailable");
          }
          resumed = true;
          gateStream.end(Buffer.from([1]));
        },
        cleanup() {
          if (cleaned) return;
          cleaned = true;
          try {
            try { ipcServer?.close(); } catch {}
            try { acceptedSocket?.destroy(); } catch {}
            try { if (socketPath) unlinkSync(socketPath); } catch {}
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
      try { ipcServer?.close(); } catch {}
      try { acceptedSocket?.destroy(); } catch {}
      try { if (socketPath) unlinkSync(socketPath); } catch {}
      if (child && child.exitCode === null && child.signalCode === null) {
        try { child.kill("SIGKILL"); } catch {}
      }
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
