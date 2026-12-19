import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

export class WindowsAppContainerSecurityBoundaryError extends Error {
  constructor(code, message, cause) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "WindowsAppContainerSecurityBoundaryError";
    this.code = code;
  }
}

function requireAbsolute(value, label) {
  if (typeof value !== "string" || !path.isAbsolute(value) || value.includes("\0")) {
    throw new WindowsAppContainerSecurityBoundaryError("INVALID_PATH", label + " must be an absolute path");
  }
  return value;
}

function isWithin(root, target) {
  const relative = path.relative(root, target);
  return relative === "" || (relative !== ".." &&
    !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative));
}

function copyReadOnlyWorkspace(sourceRoot, targetRoot) {
  let files = 0;
  let bytes = 0;
  const maxFiles = 20000;
  const maxBytes = 512 * 1024 * 1024;
  function visit(source, target) {
    const info = lstatSync(source);
    if (info.isSymbolicLink() || (!info.isDirectory() && !info.isFile())) {
      throw new WindowsAppContainerSecurityBoundaryError(
        "WORKSPACE_REPARSE_POINT_REJECTED",
        "the AppContainer workspace cannot contain links or special files"
      );
    }
    if (info.isDirectory()) {
      mkdirSync(target);
      const entries = readdirSync(source, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (entry.name === "." || entry.name === ".." || entry.name.includes("\0")) {
          throw new WindowsAppContainerSecurityBoundaryError("WORKSPACE_ENTRY_INVALID", "workspace contains an invalid entry");
        }
        visit(path.join(source, entry.name), path.join(target, entry.name));
      }
      return;
    }
    files += 1;
    bytes += info.size;
    if (files > maxFiles || bytes > maxBytes) {
      throw new WindowsAppContainerSecurityBoundaryError("WORKSPACE_SNAPSHOT_LIMIT", "the AppContainer workspace exceeds the bounded snapshot limits");
    }
    copyFileSync(source, target);
  }
  visit(sourceRoot, targetRoot);
  return Object.freeze({ files, bytes });
}

function copyNodeRuntime(sourceRoot, targetRoot, nodeExecutable) {
  mkdirSync(targetRoot);
  const entries = readdirSync(sourceRoot, { withFileTypes: true });
  let bytes = 0;
  let files = 0;
  for (const entry of entries) {
    if (entry.isDirectory()) continue;
    const source = path.join(sourceRoot, entry.name);
    const info = lstatSync(source);
    if (info.isSymbolicLink() || !info.isFile()) {
      throw new WindowsAppContainerSecurityBoundaryError(
        "NODE_RUNTIME_ENTRY_REJECTED",
        "the Node runtime contains an unsupported filesystem entry"
      );
    }
    bytes += info.size;
    files += 1;
    if (bytes > 256 * 1024 * 1024 || files > 128) {
      throw new WindowsAppContainerSecurityBoundaryError(
        "NODE_RUNTIME_SNAPSHOT_LIMIT",
        "the Node runtime exceeds the bounded snapshot limits"
      );
    }
    copyFileSync(source, path.join(targetRoot, entry.name));
  }
  const targetExecutable = path.join(targetRoot, path.basename(nodeExecutable));
  if (!lstatSync(targetExecutable).isFile()) {
    throw new WindowsAppContainerSecurityBoundaryError(
      "NODE_RUNTIME_SNAPSHOT_INCOMPLETE",
      "the copied Node executable is missing"
    );
  }
  return Object.freeze({ root: targetRoot, executable: targetExecutable, files, bytes });
}

function validateProbePort(value) {
  if (value === undefined || value === null) return null;
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new WindowsAppContainerSecurityBoundaryError("INVALID_NETWORK_PROBE_PORT", "networkProbePort must be a TCP port");
  }
  return value;
}

function deleteProfile(profileName) {
  const systemRoot = process.env.SystemRoot ?? process.env.WINDIR;
  if (!systemRoot) throw new WindowsAppContainerSecurityBoundaryError("SYSTEM_ROOT_UNAVAILABLE", "Windows system root is unavailable");
  const powershell = path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const encoded = Buffer.from("$ErrorActionPreference = 'Stop'\n$source = 'using System; using System.Runtime.InteropServices; public static class JBQAProfileCleanup { [DllImport(\"userenv.dll\", CharSet=CharSet.Unicode)] public static extern int DeleteAppContainerProfile(string name); }'\nAdd-Type -TypeDefinition $source -Language CSharp -ErrorAction Stop\n$hr = [JBQAProfileCleanup]::DeleteAppContainerProfile($env:JBQA_PROFILE_NAME)\nif ($hr -lt 0 -and $hr -ne [int]0x80070002 -and $hr -ne [int]0x80070490) { exit 1 }\n", "utf16le").toString("base64");
  try {
    execFileSync(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {
      windowsHide: true,
      stdio: "ignore",
      timeout: 20000,
      env: { SystemRoot: systemRoot, WINDIR: systemRoot, JBQA_PROFILE_NAME: profileName }
    });
  } catch (error) {
    throw new WindowsAppContainerSecurityBoundaryError("APPCONTAINER_PROFILE_CLEANUP_FAILED", "the per-execution AppContainer profile could not be removed", error);
  }
}

export function createWindowsAppContainerSecurityBoundary(options = {}) {
  if (process.platform !== "win32") throw new WindowsAppContainerSecurityBoundaryError("UNSUPPORTED_PLATFORM", "AppContainer is available only on Windows");
  const systemRoot = process.env.SystemRoot ?? process.env.WINDIR;
  if (typeof systemRoot !== "string" || !path.isAbsolute(systemRoot)) {
    throw new WindowsAppContainerSecurityBoundaryError("SYSTEM_ROOT_UNAVAILABLE", "Windows system root is unavailable");
  }
  const networkProbePort = validateProbePort(options.networkProbePort);
  let closed = false;
  let activeExecutions = 0;
  let attestedExecutions = 0;
  let failedExecutions = 0;
  let lastExecutionStatus = "not-run";

  function createExecution(input) {
    if (closed) throw new WindowsAppContainerSecurityBoundaryError("BOUNDARY_CLOSED", "security boundary is closed");
    const originalRoot = realpathSync(requireAbsolute(input?.moduleRoot, "moduleRoot"));
    const originalModule = realpathSync(requireAbsolute(input?.modulePath, "modulePath"));
    const originalCwd = realpathSync(requireAbsolute(input?.cwd, "cwd"));
    const workerScriptSource = realpathSync(requireAbsolute(input?.bootstrapPath, "bootstrapPath"));
    const brokerScriptSource = realpathSync(fileURLToPath(new URL("./windows-appcontainer-process-broker.js", import.meta.url)));
    const launcherScriptSource = realpathSync(fileURLToPath(new URL("./windows-appcontainer-launcher.ps1", import.meta.url)));
    const nodeExecutableSource = realpathSync(requireAbsolute(input?.nodeExecutable, "nodeExecutable"));
    for (const [value, label] of [[originalRoot,"moduleRoot"],[originalModule,"modulePath"],[originalCwd,"cwd"],[workerScriptSource,"bootstrapPath"],[brokerScriptSource,"brokerPath"],[launcherScriptSource,"launcherScriptPath"],[nodeExecutableSource,"nodeExecutable"]]) {
      if (lstatSync(value).isSymbolicLink()) throw new WindowsAppContainerSecurityBoundaryError("REPARSE_PATH_REJECTED", label + " cannot be a symbolic link");
    }
    if (!lstatSync(originalRoot).isDirectory() || !lstatSync(originalModule).isFile() ||
        !lstatSync(originalCwd).isDirectory() || !lstatSync(workerScriptSource).isFile() || !lstatSync(brokerScriptSource).isFile() ||
        !lstatSync(launcherScriptSource).isFile() || !lstatSync(nodeExecutableSource).isFile() || !isWithin(originalRoot, originalModule) ||
        !isWithin(originalRoot, originalCwd) || !/\.(?:mjs|cjs|js)$/u.test(originalModule)) {
      throw new WindowsAppContainerSecurityBoundaryError("UNTRUSTED_EXECUTION_PATH", "execution paths are not a trusted module workspace");
    }

    const executionRoot = mkdtempSync(path.join(os.tmpdir(), "jbqa-appcontainer-"));
    const workspaceRoot = path.join(executionRoot, "workspace");
    const nodeRoot = path.join(executionRoot, "runtime");
    const bootstrapRoot = path.join(executionRoot, "bootstrap");
    const scratchRoot = path.join(executionRoot, "scratch");
    try {
      mkdirSync(scratchRoot);
      const snapshot = copyReadOnlyWorkspace(originalRoot, workspaceRoot);
      const runtime = copyNodeRuntime(path.dirname(nodeExecutableSource), nodeRoot, nodeExecutableSource);
      mkdirSync(bootstrapRoot);
      const workerScript = path.join(bootstrapRoot, "execution-process-runner-child.mjs");
      const brokerScript = path.join(bootstrapRoot, "windows-appcontainer-process-broker.mjs");
      const launcherScript = path.join(bootstrapRoot, "windows-appcontainer-launcher.ps1");
      copyFileSync(workerScriptSource, workerScript);
      copyFileSync(brokerScriptSource, brokerScript);
      copyFileSync(launcherScriptSource, launcherScript);
      const modulePath = path.join(workspaceRoot, path.relative(originalRoot, originalModule));
      const workspaceCwd = path.join(workspaceRoot, path.relative(originalRoot, originalCwd));
      const profileName = "JBQA-" + randomUUID().replaceAll("-", "");
      const nodeExecutable = runtime.executable;
      const config = {
        profileName, nodeExecutable, workerScript, launcherScript, workspaceRoot, workspaceCwd,
        executionRoot, scratchRoot, nodeRoot, bootstrapRoot, originalModuleRoot: originalRoot,
        originalModulePath: originalModule, hostPid: process.pid,
        networkProbePort: networkProbePort ?? 0,
        snapshotFiles: snapshot.files, snapshotBytes: snapshot.bytes,
        runtimeFiles: runtime.files, runtimeBytes: runtime.bytes
      };
      const configBase64 = Buffer.from(JSON.stringify(config), "utf8").toString("base64");
      activeExecutions += 1;
      let cleaned = false;
      return Object.freeze({
        launchMode: "windows-appcontainer",
        execPath: nodeExecutable,
        bootstrapPath: workerScript,
        execArgv: Object.freeze([]),
        moduleRoot: workspaceRoot,
        modulePath,
        expectation: Object.freeze({
          schemaVersion: 1,
          platform: "win32",
          hostPid: process.pid,
          workspaceRoot,
          originalModuleRoot: originalRoot,
          originalModulePath: originalModule,
          scratchRoot,
          appContainerProfile: profileName,
          networkProbePort
        }),
        environment: Object.freeze({
          SystemRoot: systemRoot,
          WINDIR: systemRoot,
          PATH: [nodeRoot, path.join(systemRoot, "System32")].join(path.delimiter),
          TEMP: scratchRoot,
          TMP: scratchRoot,
          JBQA_WINDOWS_APPCONTAINER_BROKER: "1",
          JBQA_APPCONTAINER_CONFIG_B64: configBase64
        }),
        cleanup() {
          if (cleaned) return;
          cleaned = true;
          const failures = [];
          try {
            deleteProfile(profileName);
          } catch (error) {
            failures.push(error);
          }
          try {
            const info = lstatSync(executionRoot);
            if (info.isSymbolicLink() || !info.isDirectory()) {
              throw new WindowsAppContainerSecurityBoundaryError("SCRATCH_CLEANUP_UNSAFE", "AppContainer execution root changed type");
            }
            rmSync(executionRoot, { recursive: true, force: false });
          } catch (error) {
            failures.push(error);
          } finally {
            activeExecutions = Math.max(0, activeExecutions - 1);
          }
          if (failures.length) {
            throw new WindowsAppContainerSecurityBoundaryError(
              "APPCONTAINER_CLEANUP_FAILED",
              "AppContainer profile or scratch resources could not be fully removed",
              failures.length === 1 ? failures[0] : new AggregateError(failures)
            );
          }
        }
      });
    } catch (error) {
      try { rmSync(executionRoot, { recursive: true, force: true }); } catch {}
      throw error;
    }
  }

  function recordAttestation(report) {
    const passed = report && report.schemaVersion === 1 && report.platform === "win32" &&
      report.identityIsolation === true && report.filesystemIsolation === true &&
      report.networkIsolation === true && report.processIsolation === true;
    if (passed) { attestedExecutions += 1; lastExecutionStatus = "pass"; return true; }
    failedExecutions += 1; lastExecutionStatus = "fail"; return false;
  }
  function recordFailure() { failedExecutions += 1; lastExecutionStatus = "fail"; }
  function getStatus() {
    return Object.freeze({
      schemaVersion: 1, platform: "win32", mode: "windows-appcontainer",
      configured: true, accepting: !closed, activeExecutions,
      attestedExecutions, failedExecutions, lastExecutionStatus
    });
  }
  function close() {
    closed = true;
    if (activeExecutions !== 0) throw new WindowsAppContainerSecurityBoundaryError("ACTIVE_BOUNDARY_EXECUTIONS", "security boundary cannot close while executions remain active");
    return getStatus();
  }
  return Object.freeze({ createExecution, recordAttestation, recordFailure, getStatus, close });
}
