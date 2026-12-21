import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync
} from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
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

export function parseWindowsAppContainerProfileRecord(decoded) {
  if (typeof decoded !== "string") {
    throw new WindowsAppContainerSecurityBoundaryError("APPCONTAINER_PROFILE_RECORD_INVALID", "profile bootstrap returned an invalid record");
  }
  const separator = decoded.indexOf("\n");
  if (separator < 1) {
    throw new WindowsAppContainerSecurityBoundaryError("APPCONTAINER_PROFILE_RECORD_INVALID", "profile bootstrap returned an invalid record");
  }
  const sid = decoded.slice(0, separator);
  // The native record contains one LF separator; preserve the first path character.
  const profileRoot = decoded.slice(separator + 1);
  if (!/^S-1-15-2-(?:[0-9]+-)*[0-9]+$/u.test(sid) ||
      !path.win32.isAbsolute(profileRoot) || profileRoot.includes("\0")) {
    throw new WindowsAppContainerSecurityBoundaryError("APPCONTAINER_PROFILE_RECORD_INVALID", "profile bootstrap returned an invalid identity or folder path");
  }
  return Object.freeze({ sid, profileRoot });
}

function createProfileAndResolveFolder(profileName) {
  const systemRoot = process.env.SystemRoot ?? process.env.WINDIR;
  if (!systemRoot) throw new WindowsAppContainerSecurityBoundaryError("SYSTEM_ROOT_UNAVAILABLE", "Windows system root is unavailable");
  const powershell = path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const source = String.raw`using System;
using System.Runtime.InteropServices;
using System.Text;
public static class JBQAProfileBootstrap {
  [DllImport("userenv.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
  static extern int CreateAppContainerProfile(string name,string display,string description,IntPtr capabilities,uint count,out IntPtr sid);
  [DllImport("userenv.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
  static extern int DeriveAppContainerSidFromAppContainerName(string name,out IntPtr sid);
  [DllImport("userenv.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
  static extern int GetAppContainerFolderPath(string sid,out IntPtr folder);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool ConvertSidToStringSid(IntPtr sid,out IntPtr text);
  [DllImport("advapi32.dll", ExactSpelling=true, SetLastError=true)]
  static extern IntPtr FreeSid(IntPtr sid);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern IntPtr LocalFree(IntPtr value);
  [DllImport("ole32.dll", ExactSpelling=true)]
  static extern void CoTaskMemFree(IntPtr value);
  static string SidToText(IntPtr sid) {
    IntPtr text;
    if(!ConvertSidToStringSid(sid,out text)) throw new InvalidOperationException("APPCONTAINER_SID_TEXT_FAILED");
    try { return Marshal.PtrToStringUni(text); }
    finally { LocalFree(text); }
  }
  public static string CreateAndResolve(string name) {
    IntPtr sid=IntPtr.Zero, folder=IntPtr.Zero;
    Console.Error.WriteLine("JBQA_PROFILE_PHASE_CREATE_START");
    int hr=CreateAppContainerProfile(name,name,name,IntPtr.Zero,0,out sid);
    Console.Error.WriteLine("JBQA_PROFILE_PHASE_CREATE_DONE");
    if(hr==unchecked((int)0x800700B7)) hr=DeriveAppContainerSidFromAppContainerName(name,out sid);
    if(hr<0 || sid==IntPtr.Zero) throw new InvalidOperationException("CREATE_APPCONTAINER_PROFILE_FAILED");
    try {
      string sidText=SidToText(sid);
      Console.Error.WriteLine("JBQA_PROFILE_PHASE_FOLDER_START");
      hr=GetAppContainerFolderPath(sidText,out folder);
      Console.Error.WriteLine("JBQA_PROFILE_PHASE_FOLDER_DONE");
      if(hr<0 || folder==IntPtr.Zero) throw new InvalidOperationException("APPCONTAINER_PROFILE_FOLDER_UNAVAILABLE");
      try {
        string folderText=Marshal.PtrToStringUni(folder);
        return Convert.ToBase64String(Encoding.UTF8.GetBytes(sidText+"\n"+folderText));
      } finally { CoTaskMemFree(folder); }
    } finally { FreeSid(sid); }
  }
}`;
  const script = "$ErrorActionPreference = 'Stop'\n" +
    "[Console]::Error.WriteLine('JBQA_PROFILE_PHASE_POWERSHELL_START')\n" +
    "$source = @'\n" + source +
    "\n'@\nAdd-Type -TypeDefinition $source -Language CSharp -ErrorAction Stop\n" +
    "[Console]::Error.WriteLine('JBQA_PROFILE_PHASE_TYPE_READY')\n" +
    "[JBQAProfileBootstrap]::CreateAndResolve($env:JBQA_PROFILE_NAME)\n";
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  try {
    const output = execFileSync(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 120000,
      env: {
        SystemRoot: systemRoot,
        WINDIR: systemRoot,
        TEMP: process.env.TEMP ?? process.env.TMP ?? "",
        TMP: process.env.TMP ?? process.env.TEMP ?? "",
        PATH: process.env.PATH ?? "",
        JBQA_PROFILE_NAME: profileName
      }
    }).trim();
    const decoded = Buffer.from(output, "base64").toString("utf8");
    const profile = parseWindowsAppContainerProfileRecord(decoded);
    const info = lstatSync(profile.profileRoot);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error("AppContainer profile folder is not a regular directory");
    }
    return Object.freeze({ sid: profile.sid, profileRoot: realpathSync(profile.profileRoot) });
  } catch (error) {
    const stderr = Buffer.isBuffer(error?.stderr) ? error.stderr.toString("utf8")
      : typeof error?.stderr === "string" ? error.stderr : "";
    const phases = [...stderr.matchAll(/JBQA_PROFILE_PHASE_([A-Z_]+)/gu)];
    const phase = phases.at(-1)?.[1] ?? "UNKNOWN";
    const failureCode = error?.code === "ETIMEDOUT"
      ? "APPCONTAINER_PROFILE_BOOTSTRAP_TIMEOUT_" + phase
      : "APPCONTAINER_PROFILE_CREATE_FAILED";
    try {
      deleteProfile(profileName);
    } catch (cleanupError) {
      throw new WindowsAppContainerSecurityBoundaryError(
        "APPCONTAINER_PROFILE_CREATE_AND_CLEANUP_FAILED",
        "AppContainer profile creation failed and its partial profile could not be removed",
        new AggregateError([
          new WindowsAppContainerSecurityBoundaryError(failureCode, "AppContainer profile bootstrap did not complete", error),
          cleanupError
        ])
      );
    }
    throw new WindowsAppContainerSecurityBoundaryError(
      failureCode,
      "the AppContainer profile and its managed data folder could not be prepared",
      error
    );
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

    const profileName = "JBQA-" + randomUUID().replaceAll("-", "");
    const profile = createProfileAndResolveFolder(profileName);
    const profileRoot = profile.profileRoot;
    let executionRoot = null;
    try {
      executionRoot = mkdtempSync(path.join(profileRoot, "jbqa-execution-"));
      const executionInfo = lstatSync(executionRoot);
      if (executionInfo.isSymbolicLink() || !executionInfo.isDirectory() ||
          !isWithin(profileRoot, realpathSync(executionRoot))) {
        throw new WindowsAppContainerSecurityBoundaryError(
          "EXECUTION_ROOT_UNSAFE",
          "AppContainer staging must remain inside its managed profile folder"
        );
      }
      const workspaceRoot = path.join(executionRoot, "workspace");
      const nodeRoot = path.join(executionRoot, "runtime");
      const bootstrapRoot = path.join(executionRoot, "bootstrap");
      const scratchRoot = path.join(executionRoot, "scratch");
      mkdirSync(scratchRoot);
      const snapshot = copyReadOnlyWorkspace(originalRoot, workspaceRoot);
      const runtime = copyNodeRuntime(path.dirname(nodeExecutableSource), nodeRoot, nodeExecutableSource);
      mkdirSync(bootstrapRoot);
      const workerScript = path.join(bootstrapRoot, "execution-process-runner-child.mjs");
      const brokerScript = path.join(bootstrapRoot, "windows-appcontainer-process-broker.mjs");
      // The PowerShell controller is host-side orchestration, not part of the
      // AppContainer payload. Keep it in the trusted source tree rather than
      // staging it beneath the package profile's restricted ACL hierarchy.
      const launcherScript = launcherScriptSource;
      copyFileSync(workerScriptSource, workerScript);
      copyFileSync(brokerScriptSource, brokerScript);
      const hostTempRoot = realpathSync(tmpdir());
      const modulePath = path.join(workspaceRoot, path.relative(originalRoot, originalModule));
      const workspaceCwd = path.join(workspaceRoot, path.relative(originalRoot, originalCwd));
      const nodeExecutable = runtime.executable;
      const config = {
        profileName, profileRoot, nodeExecutable, workerScript, launcherScript,
        launcherScriptSha256: createHash("sha256").update(readFileSync(launcherScriptSource)).digest("hex"),
        workspaceRoot, workspaceCwd,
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
        brokerScript,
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
          profileRoot,
          scratchRoot,
          appContainerProfile: profileName,
          networkProbePort
        }),
        environment: Object.freeze({
          SystemRoot: systemRoot,
          WINDIR: systemRoot,
          PATH: [nodeRoot, path.join(systemRoot, "System32")].join(path.delimiter),
          LOCALAPPDATA: profileRoot,
          // PowerShell runs as the host account and must use the host's
          // writable temp area. The AppContainer worker receives scratchRoot
          // independently through its explicit native environment block.
          TEMP: hostTempRoot,
          TMP: hostTempRoot,
          USERPROFILE: profileRoot,
          JBQA_WINDOWS_APPCONTAINER_BROKER: "1",
          JBQA_APPCONTAINER_CONFIG_B64: configBase64
        }),
        cleanup() {
          if (cleaned) return;
          cleaned = true;
          const failures = [];
          try {
            const info = lstatSync(executionRoot);
            if (info.isSymbolicLink() || !info.isDirectory()) {
              throw new WindowsAppContainerSecurityBoundaryError("SCRATCH_CLEANUP_UNSAFE", "AppContainer execution root changed type");
            }
            rmSync(executionRoot, { recursive: true, force: false });
          } catch (error) {
            if (error?.code !== "ENOENT") failures.push(error);
          }
          try {
            deleteProfile(profileName);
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
      const cleanupFailures = [];
      if (executionRoot) {
        try { rmSync(executionRoot, { recursive: true, force: true }); }
        catch (cleanupError) { if (cleanupError?.code !== "ENOENT") cleanupFailures.push(cleanupError); }
      }
      try { deleteProfile(profileName); }
      catch (cleanupError) { cleanupFailures.push(cleanupError); }
      if (cleanupFailures.length) {
        throw new WindowsAppContainerSecurityBoundaryError(
          "APPCONTAINER_STAGING_AND_CLEANUP_FAILED",
          "AppContainer staging failed and its temporary resources could not be fully removed",
          new AggregateError([error, ...cleanupFailures])
        );
      }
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
    if (activeExecutions !== 0) throw new WindowsAppContainerSecurityBoundaryError("ACTIVE_BOUNDARY_EXECUTIONS", "security boundary cannot close while executions remain active");
    closed = true;
    return getStatus();
  }
  return Object.freeze({ createExecution, recordAttestation, recordFailure, getStatus, close });
}
