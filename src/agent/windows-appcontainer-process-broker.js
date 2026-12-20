import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
    process.stderr.write("[jbqa-appcontainer-broker] " + safeCode + "\n", () => process.exit(1));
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
      let message;
      try { message = JSON.parse(line); } catch { fail("PROTOCOL_INVALID_JSON"); return; }
      if (!isWindowsAppContainerWorkerMessage(message)) { fail("PROTOCOL_INVALID_MESSAGE"); return; }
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
      const expectedScript = fileURLToPath(new URL("./windows-appcontainer-launcher.ps1", import.meta.url));
      if (!config || typeof config !== "object" || config.launcherScript !== expectedScript) {
        fail("LAUNCHER_SCRIPT_PATH_INVALID");
        return;
      }
      launcherScript = expectedScript;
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
    launcher.stderr.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      if (text.includes("[JBQA_APPCONTAINER_PHASE]")) {
        process.stderr.write(text.replace(/\\r?\\n/gu, " "));
      } else if (text.includes("[JBQA_APPCONTAINER_FAILURE]") ||
                 text.includes("[JBQA_APPCONTAINER_COMPILE_FAILED]")) {
        process.stderr.write(text);
      } else if (text.includes("[JBQA_APPCONTAINER_READY]")) {
        process.stderr.write("[jbqa-appcontainer-broker] WORKER_RESUMED\\n");
      } else {
        process.stderr.write(text);
      }
    });
    launcher.on("spawn", () => process.stderr.write("[jbqa-appcontainer-broker] POWERSHELL_SPAWNED\\n"));
    launcher.on("error", (error) => {
      const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,64}$/u.test(error.code)
        ? error.code : "POWERSHELL_PROCESS_ERROR";
      fail(code);
    });
    launcher.on("close", (code) => {
      if (closed) return;
      closed = true;
      if (output.trim()) {
        try { send(JSON.parse(output.trim())); } catch {
          process.stderr.write("[jbqa-appcontainer-broker] FINAL_PROTOCOL_INVALID\\n", () => process.exit(1));
          return;
        }
      }
      if (code !== 0) {
        process.stderr.write("[jbqa-appcontainer-broker] POWERSHELL_EXIT_" +
          String(Number.isInteger(code) ? code : "UNKNOWN") + "\\n", () => finishAfterParentMessages(1));
        return;
      }
      finishAfterParentMessages(0);
    });
  }
  process.on("message", (message) => {
    if (closed || !isWindowsAppContainerParentMessage(message)) { fail("PARENT_PROTOCOL_INVALID"); return; }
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
