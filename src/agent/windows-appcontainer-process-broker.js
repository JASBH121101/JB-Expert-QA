import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

const MAX_LINE_BYTES = 1024 * 1024;
let pendingParentMessages = 0;
let requestedExitCode = null;

function finishAfterParentMessages(code) {
  requestedExitCode = code;
  if (pendingParentMessages === 0) process.exit(code);
}

function send(message) {
  if (!process.connected) return;
  pendingParentMessages += 1;
  try {
    process.send(message, (error) => {
      pendingParentMessages = Math.max(0, pendingParentMessages - 1);
      if (error) {
        process.exit(1);
        return;
      }
      if (requestedExitCode !== null && pendingParentMessages === 0) {
        process.exit(requestedExitCode);
      }
    });
  } catch {
    process.exit(1);
  }
}

const PARENT_MESSAGE_TYPES = Object.freeze(["initialize", "execute", "cancel"]);
const WORKER_MESSAGE_TYPES = Object.freeze(["ready", "result", "failure"]);

function validMessage(value, allowedTypes) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    value.protocol === "jb-expert-qa.local-process/v1" &&
    allowedTypes.includes(value.type);
}

export function isWindowsAppContainerParentMessage(value) {
  return validMessage(value, PARENT_MESSAGE_TYPES);
}

export function isWindowsAppContainerWorkerMessage(value) {
  return validMessage(value, WORKER_MESSAGE_TYPES);
}
export function startWindowsAppContainerProcessBroker() {
  let launcher = null;
  let initialized = false;
  let closed = false;
  let output = "";
  let activeRequestId = null;
  let terminalMessageSent = false;
  let failureMessageSent = false;
  let lastLauncherPhase = null;
  let lastWorkerPhase = null;
  let lastWorkerErrorClass = null;
  let lastPowerShellFailurePhase = null;
  let lastStandardHandlePhase = null;
  let lastWorkerExitPhase = null;
  let lastWorkerErrorDetail = null;

  function sendFailure(code) {
    if (failureMessageSent || !activeRequestId || !process.connected) return;
    const safeCode = typeof code === "string" && /^[A-Z0-9_]{1,64}$/u.test(code)
      ? code
      : "APPCONTAINER_LAUNCHER_FAILED";
    failureMessageSent = true;
    terminalMessageSent = true;
    send({
      protocol: "jb-expert-qa.local-process/v1",
      type: "failure",
      requestId: activeRequestId,
      code: safeCode
    });
  }

let launcherDiagnosticCarry = "";

function recordLauncherDiagnostics(chunk) {
  const incoming = chunk.toString("utf8");
  const combined = launcherDiagnosticCarry + incoming;
  // Stream boundaries are arbitrary; only parse complete diagnostic lines.
  const lines = combined.split(/\r?\n|\\n/u);
  launcherDiagnosticCarry = lines.pop() ?? "";
  if (Buffer.byteLength(launcherDiagnosticCarry, "utf8") > 8192) {
    launcherDiagnosticCarry = launcherDiagnosticCarry.slice(-8192);
  }

  const marker = "[JBQA_APPCONTAINER_PHASE] ";
  const workerMarker = "[jbqa-appcontainer-worker] ";
  for (const line of lines) {
    const powershellFailure = line.match(/\[JBQA_APPCONTAINER_FAILURE\]\s+([A-Za-z0-9_]+)\s+0x([A-Fa-f0-9]{8})\s+line=(\d+)\s+inner=([A-Za-z0-9_>]+)\s+win32=(none|\d+)/u);
    if (powershellFailure) {
      const lineNumber = Number(powershellFailure[3]);
      if (Number.isSafeInteger(lineNumber) && lineNumber > 0 && lineNumber < 10000) {
        lastPowerShellFailurePhase = "PS_LINE_" + String(lineNumber);
        if (powershellFailure[2].toUpperCase() === "80070005" || powershellFailure[5] === "5") {
          lastWorkerErrorClass = "ACCESS_DENIED";
        }
      }
    }

    const at = line.indexOf(marker);
    if (at >= 0) {
      const candidate = line.slice(at + marker.length).trim().split(/\s/u)[0];
      if (/^[A-Z0-9_]{1,40}$/u.test(candidate)) {
        if (candidate.startsWith("STDIO_TYPES_")) lastStandardHandlePhase = candidate;
        else if (candidate.startsWith("WORKER_EXIT_CODE_")) lastWorkerExitPhase = candidate;
        else lastLauncherPhase = candidate;
      }
    }
    const workerAt = line.indexOf(workerMarker);
    if (workerAt >= 0) {
      const workerStage = line.slice(workerAt + workerMarker.length).trim().split(/\s/u)[0];
      if (/^[A-Z0-9_]{1,40}$/u.test(workerStage)) lastWorkerPhase = workerStage.slice(0, 26);
    }

    const scriptLocation = line.match(/([^\\/\\s]+\\.(?:mjs|cjs|js|ps1)):(\\d+)(?::(\\d+))?/iu);
    if (scriptLocation) {
      const fileName = scriptLocation[1].toLowerCase();
      const lineNumber = Number(scriptLocation[2]);
      if (Number.isSafeInteger(lineNumber) && lineNumber > 0 && lineNumber < 100000) {
        const scriptKind = fileName.includes("execution-process-runner-child")
          ? "BOOTSTRAP"
          : fileName === "runner.mjs" || fileName === "runner.js"
            ? "ADAPTER"
            : fileName.endsWith(".ps1") ? "POWERSHELL" : "SCRIPT";
        lastWorkerPhase = scriptKind + "_SCRIPT_LINE_" + String(lineNumber);
      }
    }
    const unmarkedText = line
      .replace(/\[JBQA_APPCONTAINER_PHASE\]\s+[A-Z0-9_]+/gu, " ")
      .replace(/\[jbqa-appcontainer-worker\]\s+[A-Z0-9_]+/gu, " ")
      .replace(/\[jbqa-appcontainer-broker\]\s+[A-Z0-9_]+/gu, " ")
      .replace(/\[JBQA_APPCONTAINER_FAILURE\].*/u, " ")
      .trim();
    if (unmarkedText) {
      const normalized = unmarkedText.toLowerCase();
      // Retain a bounded, identifier-free fragment for the failure code. This
      // distinguishes access-denied causes without exposing paths or secrets.
      const safeFragment = normalized
        .replace(/\b[a-z]:\\\S+/giu, " PATH ")
        .replace(/\bfile:\/\/\S+/giu, " URL ")
        .replace(/\b[0-9a-f]{8,}\b/giu, " HEX ")
        .replace(/\b[A-Z0-9+/_=-]{24,}\b/giu, " VALUE ")
        .replace(/\b\d+\b/gu, " N ")
        .replace(/[^a-z0-9]+/giu, "_")
        .replace(/^_+|_+$/gu, "")
        .slice(0, 18)
        .toUpperCase();
      if (safeFragment && lastWorkerErrorDetail === null) lastWorkerErrorDetail = safeFragment;
      if (lastLauncherPhase === null) lastLauncherPhase = "POWERSHELL_STDERR";
      if (normalized.includes("cannot find module") || normalized.includes("cannot find package") ||
          normalized.includes("err_module_not_found")) lastWorkerErrorClass = "MODULE_NOT_FOUND";
      else if (normalized.includes("access is denied") || normalized.includes("access denied") ||
               normalized.includes("eacces") || normalized.includes("eperm")) lastWorkerErrorClass = "ACCESS_DENIED";
      else if (normalized.includes("unknown file extension") ||
               normalized.includes("err_unknown_file_extension")) lastWorkerErrorClass = "UNSUPPORTED_EXTENSION";
      else if (normalized.includes("syntaxerror") || normalized.includes("unexpected token")) {
        lastWorkerErrorClass = "SYNTAX_ERROR";
        if (lastWorkerPhase === null && lastLauncherPhase === "WORKER_RESUMED") {
          lastWorkerPhase = "UNATTRIBUTED_SCRIPT_SYNTAX";
        }
      }
      else if (normalized.includes("not a valid win32 application")) lastWorkerErrorClass = "RUNTIME_IMAGE_INVALID";
      else if (normalized.includes("cannot find path") || normalized.includes("does not exist") ||
               normalized.includes("cannot be found")) {
        lastWorkerErrorClass = lastLauncherPhase === "WORKER_RESUMED"
          ? "ENTRYPOINT_NOT_FOUND" : "SCRIPT_PATH_NOT_FOUND";
      } else if (lastLauncherPhase === "WORKER_RESUMED" && lastWorkerPhase === null &&
          lastWorkerErrorClass === null) {
        lastWorkerErrorClass = safeFragment ? "STDERR_" + safeFragment : "STDERR_PRESENT";
      }
    }
  }
  process.stderr.write(incoming);
}
  const systemRoot = process.env.SystemRoot ?? process.env.WINDIR;
  if (!systemRoot) { fail("SYSTEM_ROOT_MISSING"); return; }
  const powershell = path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  function fail(code = "BROKER_FAILED") {
    if (closed) return;
    closed = true;
    const safeCode = typeof code === "string" && /^[A-Z0-9_]{1,64}$/u.test(code)
      ? code
      : "BROKER_FAILED";
    try { launcher?.kill(); } catch {}
    sendFailure(safeCode);
    process.stderr.write("[jbqa-appcontainer-broker] " + safeCode + "\n", () => finishAfterParentMessages(1));
  }
  function consume(chunk) {
    output += chunk.toString("utf8");
    if (Buffer.byteLength(output, "utf8") > MAX_LINE_BYTES) { fail("PROTOCOL_LIMIT"); return; }
    while (true) {
      const at = output.indexOf("\n");
      if (at < 0) break;
      const line = output.slice(0, at).trim();
      output = output.slice(at + 1);
      if (!line) continue;
      if (line.startsWith("__JBQA_PHASE__ ")) {
        const phase = line.slice("__JBQA_PHASE__ ".length).trim();
        if (!/^[A-Z0-9_]{1,64}$/u.test(phase)) { fail("DIAGNOSTIC_PHASE_INVALID"); return; }
        lastLauncherPhase = phase;
        process.stderr.write("[jbqa-appcontainer-phase] " + phase + "\n");
        continue;
      }
      if (line.startsWith("__JBQA_WORKER__ ")) {
        const phase = line.slice("__JBQA_WORKER__ ".length).trim();
        if (!/^[A-Z0-9_]{1,64}$/u.test(phase)) { fail("DIAGNOSTIC_WORKER_PHASE_INVALID"); return; }
        lastWorkerPhase = phase.slice(0, 40);
        process.stderr.write("[jbqa-appcontainer-worker] " + lastWorkerPhase + "\n");
        continue;
      }
      if (line.startsWith("__JBQA_FAILURE__ ")) {
        const fields = line.slice("__JBQA_FAILURE__ ".length).split(/\s+/u);
        const label = fields[0] ?? "UNKNOWN";
        const typeName = fields[1] ?? "UNKNOWN";
        const hresult = fields[2] ?? "UNKNOWN";
        const lineNumberField = fields[3] ?? "line=0";
        const win32Field = fields.find((field) => field.startsWith("win32=")) ?? "win32=none";
        const lineNumber = lineNumberField.replace(/^line=/u, "");
        const win32 = win32Field.slice("win32=".length);
        lastPowerShellFailurePhase = "PS_LINE_" + (/^\d+$/u.test(lineNumber) ? lineNumber : "UNKNOWN");
        if (hresult.toUpperCase() === "0X80070005" || win32 === "5") lastWorkerErrorClass = "ACCESS_DENIED";
        process.stderr.write("[jbqa-appcontainer-failure] " +
          label + "_" + typeName + "_" + hresult + "_WIN32_" + win32 + "\n");
        continue;
      }
      let message;
      try { message = JSON.parse(line); } catch { fail("PROTOCOL_INVALID_JSON"); return; }
      if (!isWindowsAppContainerWorkerMessage(message)) { fail("PROTOCOL_INVALID_MESSAGE"); return; }
      if (message.type === "result" || message.type === "failure") terminalMessageSent = true;
      send(message);
    }
  }
  function start() {
    const env = Object.create(null);
    for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP", "PATH", "JBQA_APPCONTAINER_CONFIG_B64"]) {
      const value = process.env[key];
      if (typeof value === "string" && !/[\0\r\n]/u.test(value)) env[key] = value;
    }
    if (!env.JBQA_APPCONTAINER_CONFIG_B64) { fail("CONFIG_MISSING"); return; }
    let launcherScript;
    try {
      const config = JSON.parse(Buffer.from(env.JBQA_APPCONTAINER_CONFIG_B64, "base64").toString("utf8"));
      if (!config || typeof config !== "object" ||
          typeof config.launcherScript !== "string" || !path.isAbsolute(config.launcherScript) ||
          !/^[0-9a-f]{64}$/u.test(config.launcherScriptSha256)) {
        fail("LAUNCHER_SCRIPT_PATH_INVALID");
        return;
      }
      const scriptInfo = lstatSync(config.launcherScript);
      const trustedScriptPath = realpathSync(config.launcherScript);
      if (scriptInfo.isSymbolicLink() || !scriptInfo.isFile() ||
          trustedScriptPath !== config.launcherScript) {
        fail("LAUNCHER_SCRIPT_PATH_INVALID");
        return;
      }
      const scriptDigest = createHash("sha256")
        .update(readFileSync(trustedScriptPath))
        .digest("hex");
      if (scriptDigest !== config.launcherScriptSha256) {
        fail("LAUNCHER_SCRIPT_INTEGRITY_FAILED");
        return;
      }
      launcherScript = trustedScriptPath;
    } catch {
      fail("CONFIG_INVALID");
      return;
    }
    try {
      launcher = spawn(powershell, [
        "-NoLogo", "-NoProfile", "-NonInteractive",
        "-ExecutionPolicy", "Bypass",
        "-File", launcherScript
      ], {
        windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env
      });
    } catch (error) {
      const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,64}$/u.test(error.code)
        ? error.code : "POWERSHELL_SPAWN_FAILED";
      fail(code);
      return;
    }
    launcher.stdout.on("data", consume);
    launcher.stderr.on("data", recordLauncherDiagnostics);
    launcher.stdin.on("error", (error) => {
      const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,32}$/u.test(error.code)
        ? "POWERSHELL_STDIN_" + error.code : "POWERSHELL_STDIN_FAILED";
      fail(code);
    });
    launcher.stdout.on("error", () => fail("POWERSHELL_STDOUT_FAILED"));
    launcher.stderr.on("error", () => fail("POWERSHELL_STDERR_FAILED"));
    launcher.on("spawn", () => process.stderr.write("[jbqa-appcontainer-broker] POWERSHELL_SPAWNED\n"));
    launcher.on("error", (error) => {
      const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,64}$/u.test(error.code)
        ? error.code : "POWERSHELL_PROCESS_ERROR";
      fail(code);
    });
    launcher.on("close", (code) => {
      // Drain a final unterminated stderr fragment before choosing the
      // sanitized exit phase. Child-process pipes do not guarantee a newline
      // after the final syntax/launcher diagnostic.
      if (launcherDiagnosticCarry) recordLauncherDiagnostics(Buffer.from("\\n"));
      if (closed) return;
      closed = true;
      if (output.trim()) {
        try {
          const message = JSON.parse(output.trim());
          if (!isWindowsAppContainerWorkerMessage(message)) {
            sendFailure("APPCONTAINER_FINAL_PROTOCOL_INVALID");
          } else {
            if (message.type === "result" || message.type === "failure") terminalMessageSent = true;
            send(message);
          }
        } catch {
          sendFailure("APPCONTAINER_FINAL_PROTOCOL_INVALID");
        }
      }
      if (code !== 0) {
        if (!terminalMessageSent) {
          const workerPhase = lastWorkerPhase
            ? (lastWorkerPhase + (lastWorkerErrorClass ? "_" + lastWorkerErrorClass : "")).slice(0, 40)
            : lastWorkerErrorClass;
          const phaseCandidate = workerPhase ??
            (lastPowerShellFailurePhase
              ? lastPowerShellFailurePhase + (lastWorkerErrorClass ? "_" + lastWorkerErrorClass : "")
              : null) ??
            (lastLauncherPhase
              ? lastLauncherPhase +
                (lastWorkerExitPhase ? "_" + lastWorkerExitPhase : "") +
                (lastWorkerErrorClass ? "_" + lastWorkerErrorClass : "")
              : null) ??
            (lastStandardHandlePhase
              ? lastStandardHandlePhase + "_" + (lastWorkerExitPhase ?? "EXIT_UNKNOWN") +
                (lastWorkerErrorClass ? "_" + lastWorkerErrorClass : "")
              : lastWorkerExitPhase ?? lastWorkerErrorClass);
          const basePhase = typeof phaseCandidate === "string" &&
            /^[A-Z0-9_]{1,40}$/u.test(phaseCandidate)
            ? phaseCandidate
            : "UNKNOWN_PHASE";
          const detail = lastWorkerErrorDetail && lastWorkerErrorDetail !== lastWorkerErrorClass
            ? "_" + lastWorkerErrorDetail
            : "";
          const phase = (basePhase.slice(0, Math.max(1, 40 - detail.length)) + detail)
            .replace(/_+$/u, "");
          sendFailure("APPCONTAINER_EXIT_AFTER_" + phase);
        }
        process.stderr.write("[jbqa-appcontainer-broker] POWERSHELL_EXIT_" +
          String(Number.isInteger(code) ? code : "UNKNOWN") + "\n", () => finishAfterParentMessages(1));
        return;
      }
      if (!terminalMessageSent) sendFailure("APPCONTAINER_RESULT_MISSING");
      finishAfterParentMessages(terminalMessageSent ? 0 : 1);
    });
  }
  process.on("uncaughtException", () => fail("BROKER_UNCAUGHT_EXCEPTION"));
  process.on("unhandledRejection", () => fail("BROKER_UNHANDLED_REJECTION"));
  process.on("message", (message) => {
    if (closed || !isWindowsAppContainerParentMessage(message)) { fail("PARENT_PROTOCOL_INVALID"); return; }
    if (activeRequestId === null) activeRequestId = message.requestId;
    if (message.requestId !== activeRequestId) { fail("PARENT_REQUEST_ID_MISMATCH"); return; }
    if (message.type === "initialize") {
      if (initialized) { fail("ALREADY_INITIALIZED"); return; }
      initialized = true;
      start();
    }
    if (launcher && !launcher.killed) {
      try { launcher.stdin.write(JSON.stringify(message) + "\n"); }
      catch { fail(); }
    } else if (message.type !== "initialize") fail("POWERSHELL_NOT_READY");
  });
  process.on("disconnect", () => {
    closed = true;
    try { launcher?.stdin.end(); } catch {}
    try { launcher?.kill(); } catch {}
  });
}


if (process.env.JBQA_WINDOWS_APPCONTAINER_BROKER === "1") {
  startWindowsAppContainerProcessBroker();
}
