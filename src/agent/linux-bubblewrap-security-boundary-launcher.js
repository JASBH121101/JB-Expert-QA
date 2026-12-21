import {
  chmodSync,
  copyFileSync,
  lstatSync,
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const WORKER_BOOTSTRAP = fileURLToPath(new URL("./execution-process-runner-child.js", import.meta.url));

export class LinuxBubblewrapSecurityBoundaryLauncherError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "LinuxBubblewrapSecurityBoundaryLauncherError";
    this.code = code;
  }
}

function resolveBubblewrap() {
  if (process.platform !== "linux") {
    throw new LinuxBubblewrapSecurityBoundaryLauncherError(
      "UNSUPPORTED_PLATFORM",
      "Bubblewrap security-boundary launch is available only on Linux"
    );
  }

  for (const candidate of ["/usr/bin/bwrap", "/bin/bwrap"]) {
    try {
      const executable = realpathSync(candidate);
      const info = lstatSync(executable);
      if (info.isSymbolicLink() || !info.isFile()) continue;
      const version = spawnSync(executable, ["--version"], {
        encoding: "utf8",
        timeout: 5000,
        maxBuffer: 4096,
        windowsHide: true,
        env: { PATH: "/usr/bin:/bin", LANG: "C" }
      });
      if (version.error || version.status !== 0 || !/^bubblewrap\s+\d+/imu.test(version.stdout ?? "")) continue;
      return executable;
    } catch {
      // Continue through the fixed, trusted system locations only.
    }
  }

  throw new LinuxBubblewrapSecurityBoundaryLauncherError(
    "BUBBLEWRAP_UNAVAILABLE",
    "a verified Bubblewrap executable was not found in a trusted system location"
  );
}

/**
 * Prepares host-owned, per-execution staging and scratch directories for the
 * Linux OS-boundary supervisor. Adapter code is copied into a read-only
 * bootstrap staging directory; only the separate work directory is writable
 * inside the Bubblewrap filesystem view.
 */
export function createLinuxBubblewrapSecurityBoundaryLauncher() {
  const systemBubblewrapPath = resolveBubblewrap();
  if (typeof process.getuid !== "function" || typeof process.getgid !== "function" ||
      process.getuid() === 0 || process.getgid() === 0) {
    throw new LinuxBubblewrapSecurityBoundaryLauncherError(
      "UNPRIVILEGED_HOST_IDENTITY_REQUIRED",
      "the Linux OS security boundary requires a non-root host uid and gid"
    );
  }
  const tempRoot = realpathSync(os.tmpdir());
  const launcherRoot = mkdtempSync(path.join(tempRoot, "jbqa-bwrap-launcher-"));
  const bwrapPath = path.join(launcherRoot, "bwrap-unprivileged");
  let namespaceProbeDiagnostic = "not-started";
  try {
    copyFileSync(systemBubblewrapPath, bwrapPath);
    chmodSync(bwrapPath, 0o700);
    const copiedInfo = lstatSync(bwrapPath);
    if (copiedInfo.isSymbolicLink() || !copiedInfo.isFile() ||
        (copiedInfo.mode & 0o6000) !== 0) {
      throw new Error("UNSAFE_BUBBLEWRAP_COPY");
    }
    const preflightArgs = [
      "--die-with-parent",
      "--as-pid-1",
      "--sync-fd", "0",
      "--unshare-user",
      "--unshare-pid",
      "--unshare-net",
      "--uid", "0",
      "--gid", "0",
      "--ro-bind", "/usr", "/usr"
    ];
    for (const systemDirectory of ["/lib", "/lib64"]) {
      try {
        const source = realpathSync(systemDirectory);
        preflightArgs.push("--dir", systemDirectory, "--ro-bind", source, systemDirectory);
      } catch {
        // The runtime may not expose one of these conventional library roots.
      }
    }
    preflightArgs.push("--proc", "/proc", "--dev", "/dev", "--", "/usr/bin/true");
    const namespaceProbe = spawnSync(bwrapPath, preflightArgs, {
      encoding: "utf8",
      timeout: 5000,
      maxBuffer: 4096,
      windowsHide: true,
      env: { PATH: "/usr/bin:/bin", LANG: "C" }
    });
    namespaceProbeDiagnostic = [
      "status=" + String(namespaceProbe.status),
      "signal=" + String(namespaceProbe.signal),
      "error=" + String(namespaceProbe.error?.code ?? "none"),
      String(namespaceProbe.stderr ?? "").slice(0, 600),
      String(namespaceProbe.stdout ?? "").slice(0, 300)
    ].join("; ").replace(/[\\x00-\\x1f\\x7f]/gu, " ").slice(0, 1200);
    if (namespaceProbe.error || namespaceProbe.status !== 0) {
      throw new Error("UNPRIVILEGED_USER_NAMESPACE_UNAVAILABLE");
    }
  } catch (error) {
    const diagnostic = namespaceProbeDiagnostic === "not-started"
      ? String(error?.code ?? error?.message ?? "preflight setup failed").slice(0, 300)
      : namespaceProbeDiagnostic;
    try { rmSync(launcherRoot, { recursive: true, force: true }); } catch {}
    throw new LinuxBubblewrapSecurityBoundaryLauncherError(
      "UNPRIVILEGED_BUBBLEWRAP_UNAVAILABLE",
      "non-setuid Bubblewrap preflight failed: " + diagnostic
    );
  }
  let closed = false;
  const activeExecutions = new Set();

  function getStatus() {
    return Object.freeze({
      platform: "linux",
      mode: "linux-bubblewrap",
      status: closed ? "closed" : "ready",
      available: !closed,
      enforcedAtLaunch: true,
      identityIsolation: true,
      filesystemIsolation: true,
      networkIsolation: true,
      bwrapPath,
      binaryMode: "non-setuid-copy",
      activeExecutions: activeExecutions.size
    });
  }

  function createExecution() {
    if (closed) {
      throw new LinuxBubblewrapSecurityBoundaryLauncherError(
        "LAUNCHER_CLOSED",
        "the Linux security-boundary launcher is closed"
      );
    }

    let root;
    try {
      root = mkdtempSync(path.join(tempRoot, "jbqa-boundary-"));
      const bootstrapDirectory = path.join(root, "bootstrap");
      const workDirectory = path.join(root, "work");
      mkdirSync(bootstrapDirectory, { mode: 0o700 });
      mkdirSync(workDirectory, { mode: 0o700 });
      const bootstrapPath = path.join(bootstrapDirectory, "execution-process-runner-child.js");
      copyFileSync(WORKER_BOOTSTRAP, bootstrapPath);
      chmodSync(bootstrapPath, 0o400);
      activeExecutions.add(root);
      let cleaned = false;
      return Object.freeze({
        mode: "linux-bubblewrap",
        bwrapPath,
        bootstrapDirectory,
        bootstrapPath,
        scratchRoot: root,
        workDirectory,
        async cleanup() {
          if (cleaned) return;
          rmSync(root, { recursive: true, force: true });
          cleaned = true;
          activeExecutions.delete(root);
        }
      });
    } catch {
      if (root) {
        try { rmSync(root, { recursive: true, force: true }); } catch {}
      }
      throw new LinuxBubblewrapSecurityBoundaryLauncherError(
        "BOUNDARY_STAGING_FAILED",
        "the per-execution read-only bootstrap and scratch area could not be prepared"
      );
    }
  }

  async function close() {
    closed = true;
    if (activeExecutions.size > 0) {
      throw new LinuxBubblewrapSecurityBoundaryLauncherError(
        "BOUNDARY_CLEANUP_PENDING",
        "one or more Linux security-boundary staging directories are still active"
      );
    }
    rmSync(launcherRoot, { recursive: true, force: true });
    return getStatus();
  }

  return Object.freeze({
    getStatus,
    createExecution,
    close
  });
}
