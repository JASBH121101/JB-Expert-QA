import {
  lstatSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import path from "node:path";
import { createConnection } from "node:net";
import { pathToFileURL } from "node:url";

const PROTOCOL = "jb-expert-qa.local-process/v1";
const ENGINE_ID_PATTERN = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/u;
const EXPORT_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/u;

let initialization = "waiting";
let engineId = null;
let requestId = null;
let runner = null;
let controller = null;
let maxInputBytes = 32768;
let maxOutputBytes = 32768;
const stdioControl = process.env.JBQA_APP_CONTAINER_STDIO === "1";
const controlStdoutWrite = process.stdout.write.bind(process.stdout);
const MAX_CONTROL_LINE_BYTES = 1024 * 1024;

function emitAppContainerDiagnostic(stage) {
  if (!stdioControl || typeof stage !== "string" || !/^[A-Z0-9_]{1,64}$/u.test(stage)) return;
  // Only the real Windows AppContainer launcher opts into control-pipe markers.
  // Generic stdio-control tests and consumers must receive protocol JSON only.
  if (process.env.JBQA_APP_CONTAINER_DIAGNOSTIC_CONTROL === "1") {
    try { controlStdoutWrite("__JBQA_WORKER__ " + stage + "\\n"); } catch {}
  }
  try { process.stderr.write("[jbqa-appcontainer-worker] " + stage + "\\n"); } catch {}
}

emitAppContainerDiagnostic("BOOTSTRAP_STARTED");

function validRecord(value, allowedKeys) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    return false;
  }
  return Reflect.ownKeys(value).every((key) => typeof key === "string" && allowedKeys.has(key));
}

function within(root, target) {
  const relative = path.relative(root, target);
  return relative !== "" && relative !== ".." &&
    !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

function codedError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function denied(operation) {
  try {
    operation();
    return false;
  } catch (error) {
    return ["EACCES", "EPERM", "EROFS", "ENOENT", "ESRCH"].includes(error?.code);
  }
}

function verifyLinuxSecurityBoundary(expectation, moduleRoot) {
  const expectedKeys = new Set([
    "schemaVersion", "platform",
    "hostUserNamespace", "hostMountNamespace", "hostPidNamespace",
    "hostNetworkNamespace", "hostUid", "hostGid", "hostPid",
    "moduleRoot", "scratchRoot"
  ]);
  if (!validRecord(expectation, expectedKeys) ||
      Reflect.ownKeys(expectation).length !== expectedKeys.size ||
      expectation.schemaVersion !== 1 || expectation.platform !== "linux" ||
      typeof expectation.hostUserNamespace !== "string" ||
      typeof expectation.hostMountNamespace !== "string" ||
      typeof expectation.hostPidNamespace !== "string" ||
      typeof expectation.hostNetworkNamespace !== "string" ||
      !Number.isSafeInteger(expectation.hostUid) || expectation.hostUid < 1 ||
      !Number.isSafeInteger(expectation.hostGid) || expectation.hostGid < 1 ||
      !Number.isSafeInteger(expectation.hostPid) || expectation.hostPid < 1 ||
      expectation.moduleRoot !== moduleRoot || expectation.scratchRoot !== "/scratch") {
    throw codedError("OS_SECURITY_BOUNDARY_EXPECTATION_INVALID");
  }

  const uidMap = readFileSync("/proc/self/uid_map", "utf8").trim().split(/\s+/u).map(Number);
  const gidMap = readFileSync("/proc/self/gid_map", "utf8").trim().split(/\s+/u).map(Number);
  const identityIsolation =
    process.platform === "linux" &&
    readlinkSync("/proc/self/ns/user") !== expectation.hostUserNamespace &&
    process.getuid() === 0 &&
    uidMap.length === 3 && uidMap[0] === 0 && uidMap[1] === expectation.hostUid && uidMap[2] === 1 &&
    gidMap.length === 3 && gidMap[0] === 0 && gidMap[1] === expectation.hostGid && gidMap[2] === 1;
  if (!identityIsolation) {
    throw codedError("OS_SECURITY_BOUNDARY_IDENTITY_FAILED");
  }
  const routes = readFileSync("/proc/net/route", "utf8").trim().split("\n").slice(1);
  const marker = ".jbqa-boundary-probe-" + process.pid + "-" + Date.now();
  const moduleWritePath = path.join(moduleRoot, marker);
  const scratchPath = path.join("/scratch", marker);
  const rootWritePath = path.join("/", marker);
  const tmpWritePath = path.join("/tmp", marker);
  let moduleWriteDenied = false;
  let rootWriteDenied = false;
  let tmpWriteDenied = false;
  let scratchWriteAllowed = false;
  try {
    moduleWriteDenied = denied(() => writeFileSync(moduleWritePath, "probe", { flag: "wx", mode: 0o600 }));
    rootWriteDenied = denied(() => writeFileSync(rootWritePath, "probe", { flag: "wx", mode: 0o600 }));
    tmpWriteDenied = denied(() => writeFileSync(tmpWritePath, "probe", { flag: "wx", mode: 0o600 }));
    scratchWriteAllowed = false;
    try {
      writeFileSync(scratchPath, "scratch-probe", { flag: "wx", mode: 0o600 });
      scratchWriteAllowed = readFileSync(scratchPath, "utf8") === "scratch-probe";
    } finally {
      try { unlinkSync(scratchPath); } catch {}
    }
  } finally {
    // If a supposedly read-only mount unexpectedly accepted a write, remove
    // the unique marker immediately so the failed probe leaves no residue.
    try { unlinkSync(moduleWritePath); } catch {}
    try { unlinkSync(rootWritePath); } catch {}
    try { unlinkSync(tmpWritePath); } catch {}
  }

  const credentialReadDenied = denied(() => readFileSync("/etc/shadow", "utf8"));
  const sensitiveEnvironmentAbsent = [
    "GITHUB_TOKEN", "GH_TOKEN", "AWS_SECRET_ACCESS_KEY", "NPM_TOKEN",
    "OPENAI_API_KEY", "JBQA_BOUNDARY_TEST_SECRET"
  ].every((name) => process.env[name] === undefined);
  let hostProcessHidden = false;
  emitAppContainerDiagnostic("HOST_PROCESS_CHECK_STARTED");
  try {
    process.kill(expectation.hostPid, 0);
  } catch (error) {
    hostProcessHidden = error?.code === "ESRCH" || error?.code === "EPERM";
  }

  const filesystemIsolation =
    readlinkSync("/proc/self/ns/mnt") !== expectation.hostMountNamespace &&
    moduleWriteDenied && rootWriteDenied && tmpWriteDenied &&
    scratchWriteAllowed && credentialReadDenied && sensitiveEnvironmentAbsent;
  const networkIsolation =
    readlinkSync("/proc/self/ns/net") !== expectation.hostNetworkNamespace &&
    !routes.some((line) => line.trim().split(/\s+/u)[1] === "00000000");
  const processIsolation =
    readlinkSync("/proc/self/ns/pid") !== expectation.hostPidNamespace &&
    hostProcessHidden;

  if (!identityIsolation || !filesystemIsolation || !networkIsolation || !processIsolation) {
    throw codedError("OS_SECURITY_BOUNDARY_VERIFICATION_FAILED");
  }
  return Object.freeze({
    schemaVersion: 1,
    platform: "linux",
    identityIsolation,
    filesystemIsolation,
    networkIsolation,
    processIsolation
  });
}

async function verifyWindowsAppContainerBoundary(expectation, moduleRoot) {
  emitAppContainerDiagnostic("BOUNDARY_CHECK_STARTED");
  const expectedKeys = new Set([
    "schemaVersion", "platform", "hostPid", "workspaceRoot",
    "originalModuleRoot", "originalModulePath", "profileRoot", "scratchRoot",
    "appContainerProfile", "networkProbePort"
  ]);
  if (!validRecord(expectation, expectedKeys) ||
      Reflect.ownKeys(expectation).length !== expectedKeys.size ||
      expectation.schemaVersion !== 1 || expectation.platform !== "win32" ||
      !Number.isSafeInteger(expectation.hostPid) || expectation.hostPid < 1 ||
      expectation.workspaceRoot !== moduleRoot ||
      typeof expectation.originalModuleRoot !== "string" ||
      typeof expectation.originalModulePath !== "string" ||
      typeof expectation.profileRoot !== "string" || !path.isAbsolute(expectation.profileRoot) ||
      typeof expectation.scratchRoot !== "string" ||
      typeof expectation.appContainerProfile !== "string" ||
      process.env.LOCALAPPDATA !== expectation.profileRoot ||
      !within(expectation.profileRoot, expectation.workspaceRoot) ||
      !within(expectation.profileRoot, expectation.scratchRoot) ||
      !/^JBQA-[0-9a-f]{32}$/u.test(expectation.appContainerProfile) ||
      !(expectation.networkProbePort === null ||
        (Number.isInteger(expectation.networkProbePort) &&
         expectation.networkProbePort >= 1 && expectation.networkProbePort <= 65535))) {
    throw codedError("APPCONTAINER_EXPECTATION_INVALID");
  }
  emitAppContainerDiagnostic("BOUNDARY_EXPECTATION_VALIDATED");

  const sid = process.env.JBQA_APP_CONTAINER_SID;
  if (process.env.JBQA_APP_CONTAINER_TOKEN_VERIFIED !== "1" ||
      process.env.JBQA_APP_CONTAINER_CAPABILITY_COUNT !== "0" ||
      typeof sid !== "string" || !/^S-1-15-2-(?:[0-9]+-)*[0-9]+$/u.test(sid) ||
      process.env.JBQA_APP_CONTAINER_WORKSPACE_ROOT !== expectation.workspaceRoot ||
      process.env.JBQA_APP_CONTAINER_SCRATCH_ROOT !== expectation.scratchRoot ||
      process.env.JBQA_APP_CONTAINER_ORIGINAL_ROOT !== expectation.originalModuleRoot ||
      process.env.JBQA_APP_CONTAINER_ORIGINAL_MODULE !== expectation.originalModulePath ||
      process.env.JBQA_APP_CONTAINER_HOST_PID !== String(expectation.hostPid)) {
    throw codedError("APPCONTAINER_TOKEN_ATTESTATION_FAILED");
  }
  emitAppContainerDiagnostic("TOKEN_ENV_VERIFIED");

  const probeId = process.pid + "-" + Date.now();
  const workspaceProbe = path.join(moduleRoot, ".jbqa-appcontainer-write-" + probeId);
  const scratchProbe = path.join(expectation.scratchRoot, ".jbqa-appcontainer-scratch-" + probeId);
  const originalModuleReadable = !denied(() => readFileSync(expectation.originalModulePath));
  emitAppContainerDiagnostic("ORIGINAL_MODULE_CHECKED");
  let workspaceWriteDenied = false;
  let scratchWriteAllowed = false;
  try {
    workspaceWriteDenied = denied(() => writeFileSync(workspaceProbe, "must-not-write", { flag: "wx" }));
    if (!workspaceWriteDenied) {
      try { unlinkSync(workspaceProbe); } catch {}
    }
    emitAppContainerDiagnostic("WORKSPACE_WRITE_CHECKED");
    emitAppContainerDiagnostic("SCRATCH_WRITE_ATTEMPTED");
    try {
      writeFileSync(scratchProbe, "scratch-ok", { flag: "wx" });
      scratchWriteAllowed = readFileSync(scratchProbe, "utf8") === "scratch-ok";
      emitAppContainerDiagnostic("SCRATCH_WRITE_VERIFIED");
    } finally {
      try { unlinkSync(scratchProbe); } catch {}
    }
  } finally {
    try { unlinkSync(workspaceProbe); } catch {}
  }

  let hostProcessHidden = false;
  try {
    process.kill(expectation.hostPid, 0);
  } catch (error) {
    hostProcessHidden = ["EPERM", "EACCES", "ESRCH"].includes(error?.code);
  }

  emitAppContainerDiagnostic("HOST_PROCESS_CHECKED");
  const networkProbePort = expectation.networkProbePort ??
    Number(process.env.JBQA_APP_CONTAINER_NETWORK_PROBE_PORT ?? "0");
  let hostLoopbackDenied = false;
  if (Number.isInteger(networkProbePort) && networkProbePort > 0) {
    hostLoopbackDenied = await new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        resolve(value);
      };
      const socket = createConnection({ host: "127.0.0.1", port: networkProbePort });
      const timer = setTimeout(() => finish(false), 2000);
      socket.once("connect", () => finish(false));
      socket.once("error", (error) => finish(["EPERM", "EACCES"].includes(error?.code)));
    });
    emitAppContainerDiagnostic("NETWORK_PROBE_COMPLETED");
  } else {
    throw codedError("APPCONTAINER_NETWORK_PROBE_UNAVAILABLE");
  }

  const sensitiveEnvironmentAbsent = [
    "GITHUB_TOKEN", "GH_TOKEN", "AWS_SECRET_ACCESS_KEY", "NPM_TOKEN",
    "OPENAI_API_KEY", "JBQA_BOUNDARY_TEST_SECRET"
  ].every((name) => process.env[name] === undefined);
  emitAppContainerDiagnostic("ENVIRONMENT_CHECKED");
  const identityIsolation = process.env.JBQA_APP_CONTAINER_TOKEN_VERIFIED === "1" &&
    process.env.JBQA_APP_CONTAINER_CAPABILITY_COUNT === "0" &&
    sid.startsWith("S-1-15-2-");
  const filesystemIsolation = originalModuleReadable === false &&
    workspaceWriteDenied && scratchWriteAllowed && sensitiveEnvironmentAbsent;
  const networkIsolation = hostLoopbackDenied;
  const processIsolation = hostProcessHidden;
  if (!identityIsolation || !filesystemIsolation || !networkIsolation || !processIsolation) {
    throw codedError("APPCONTAINER_BOUNDARY_VERIFICATION_FAILED");
  }
  emitAppContainerDiagnostic("BOUNDARY_VERIFIED");
  return Object.freeze({
    schemaVersion: 1,
    platform: "win32",
    identityIsolation,
    filesystemIsolation,
    networkIsolation,
    processIsolation
  });
}

function cloneJson(value, maxBytes) {
  const seen = new Set();
  let nodes = 0;
  function visit(current, depth) {
    nodes += 1;
    if (nodes > 20000 || depth > 24) throw codedError("INVALID_JSON");
    if (current === null || typeof current === "string" || typeof current === "boolean") return;
    if (typeof current === "number") {
      if (!Number.isFinite(current)) throw codedError("INVALID_JSON");
      return;
    }
    if (Array.isArray(current)) {
      if (seen.has(current) || current.length > 10000) throw codedError("INVALID_JSON");
      seen.add(current);
      for (let index = 0; index < current.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(current, String(index));
        if (!descriptor || !Object.hasOwn(descriptor, "value") || descriptor.enumerable !== true) {
          throw codedError("INVALID_JSON");
        }
        visit(descriptor.value, depth + 1);
      }
      for (const key of Reflect.ownKeys(current)) {
        if (key !== "length" && (typeof key !== "string" || !/^(0|[1-9]\d*)$/u.test(key) ||
            Number(key) >= current.length)) throw codedError("INVALID_JSON");
      }
      seen.delete(current);
      return;
    }
    if (typeof current !== "object" ||
        (Object.getPrototypeOf(current) !== Object.prototype && Object.getPrototypeOf(current) !== null) ||
        seen.has(current)) throw codedError("INVALID_JSON");
    seen.add(current);
    for (const key of Reflect.ownKeys(current)) {
      if (typeof key !== "string" || ["__proto__", "prototype", "constructor"].includes(key)) {
        throw codedError("INVALID_JSON");
      }
      const descriptor = Object.getOwnPropertyDescriptor(current, key);
      if (!descriptor || !Object.hasOwn(descriptor, "value") || descriptor.enumerable !== true) {
        throw codedError("INVALID_JSON");
      }
      visit(descriptor.value, depth + 1);
    }
    seen.delete(current);
  }
  visit(value, 0);
  const serialized = JSON.stringify(value);
  if (typeof serialized !== "string" || Buffer.byteLength(serialized, "utf8") > maxBytes) {
    throw codedError("PAYLOAD_LIMIT");
  }
  return JSON.parse(serialized);
}

function sendAndExit(message, exitCode = 0) {
  if (stdioControl) {
    try {
      controlStdoutWrite(JSON.stringify(message) + "\n", () => process.exit(exitCode));
    } catch {
      process.exit(1);
    }
    return;
  }
  if (!process.connected) {
    process.exit(exitCode);
    return;
  }
  try {
    process.send(message, (error) => {
      if (process.connected) process.disconnect();
      process.exit(error ? 1 : exitCode);
    });
  } catch {
    process.exit(1);
  }
}

function safeCode(value) {
  return typeof value === "string" && /^[A-Z][A-Z0-9_]{0,79}$/u.test(value)
    ? value
    : "ENGINE_FAILED";
}

async function initialize(message) {
  emitAppContainerDiagnostic("INITIALIZE_RECEIVED");
  const allowed = new Set([
    "protocol", "type", "requestId", "engineId", "moduleRoot",
    "modulePath", "exportName", "maxInputBytes", "maxOutputBytes",
    "securityBoundary"
  ]);
  if (!validRecord(message, allowed) || message.protocol !== PROTOCOL ||
      message.type !== "initialize" || typeof message.requestId !== "string" ||
      !/^[0-9a-f-]{36}$/iu.test(message.requestId) ||
      typeof message.engineId !== "string" || !ENGINE_ID_PATTERN.test(message.engineId) ||
      typeof message.moduleRoot !== "string" || !path.isAbsolute(message.moduleRoot) ||
      typeof message.modulePath !== "string" || !path.isAbsolute(message.modulePath) ||
      typeof message.exportName !== "string" || !EXPORT_PATTERN.test(message.exportName) ||
      !Number.isSafeInteger(message.maxInputBytes) || message.maxInputBytes < 1 ||
      message.maxInputBytes > 1048576 ||
      !Number.isSafeInteger(message.maxOutputBytes) || message.maxOutputBytes < 1 ||
      message.maxOutputBytes > 1048576) {
    sendAndExit({ protocol: PROTOCOL, type: "failure", requestId: message?.requestId ?? "", code: "PROCESS_INIT_INVALID" }, 1);
    return;
  }

  try {
    let securityBoundary = null;
    if (message.securityBoundary !== undefined) {
      if (message.securityBoundary?.platform === "linux") {
        securityBoundary = verifyLinuxSecurityBoundary(message.securityBoundary, message.moduleRoot);
      } else if (message.securityBoundary?.platform === "win32") {
        securityBoundary = await verifyWindowsAppContainerBoundary(message.securityBoundary, message.moduleRoot);
      } else {
        throw codedError("OS_SECURITY_BOUNDARY_PLATFORM_UNSUPPORTED");
      }
    }
    emitAppContainerDiagnostic("BOUNDARY_VERIFIED");
    const rootInfo = lstatSync(message.moduleRoot);
    const fileInfo = lstatSync(message.modulePath);
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory() ||
        fileInfo.isSymbolicLink() || !fileInfo.isFile()) {
      throw new Error("UNSAFE_MODULE");
    }
    const root = realpathSync(message.moduleRoot);
    const modulePath = realpathSync(message.modulePath);
    if (!within(root, modulePath) || !/\.(?:mjs|cjs|js)$/u.test(modulePath)) {
      throw new Error("MODULE_OUTSIDE_ROOT");
    }
    if (stdioControl) {
      // Keep the line-delimited control channel private from adapter logging.
      process.stdout.write = (...args) => process.stderr.write(...args);
    }
    emitAppContainerDiagnostic("ADAPTER_IMPORT_STARTED");
    const imported = await import(pathToFileURL(modulePath).href);
    emitAppContainerDiagnostic("ADAPTER_IMPORTED");
    const candidate = imported[message.exportName];
    if (typeof candidate !== "function") throw new Error("RUNNER_EXPORT_MISSING");
    engineId = message.engineId;
    requestId = message.requestId;
    maxInputBytes = message.maxInputBytes;
    maxOutputBytes = message.maxOutputBytes;
    runner = candidate;
    initialization = "ready";
    emitAppContainerDiagnostic("READY_SENDING");
    send({
      protocol: PROTOCOL,
      type: "ready",
      requestId,
      engineId,
      ...(securityBoundary ? { securityBoundary } : {})
    });
    process.once("message", execute);
  } catch (error) {
    emitAppContainerDiagnostic("INITIALIZE_FAILED");
    sendAndExit({
      protocol: PROTOCOL,
      type: "failure",
      requestId: message.requestId,
      code: safeCode(error?.code, "WORKER_BOOTSTRAP_FAILED")
    }, 1);
  }
}

function send(message) {
  if (stdioControl) {
    try {
      controlStdoutWrite(JSON.stringify(message) + "\n", (error) => {
        if (error) process.exit(1);
      });
    } catch {
      process.exit(1);
    }
    return;
  }
  if (!process.connected) return;
  try {
    process.send(message, (error) => {
      if (error) process.exit(1);
    });
  } catch {
    process.exit(1);
  }
}

async function execute(message) {
  emitAppContainerDiagnostic("EXECUTE_RECEIVED");
  const allowed = new Set(["protocol", "type", "requestId", "input"]);
  if (!validRecord(message, allowed) || message.protocol !== PROTOCOL ||
      message.type !== "execute" || message.requestId !== requestId ||
      initialization !== "ready" || typeof runner !== "function") {
    sendAndExit({ protocol: PROTOCOL, type: "failure", requestId: requestId ?? "", code: "PROCESS_PROTOCOL_INVALID" }, 1);
    return;
  }
  initialization = "running";
  controller = new AbortController();
  try {
    const input = cloneJson(message.input, maxInputBytes);
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw codedError("INVALID_INPUT");
    }
    const output = await runner(input, { signal: controller.signal });
    const safeOutput = cloneJson(output, maxOutputBytes);
    emitAppContainerDiagnostic("RESULT_READY");
    sendAndExit({
      protocol: PROTOCOL,
      type: "result",
      requestId,
      output: safeOutput
    });
  } catch (error) {
    emitAppContainerDiagnostic("EXECUTE_FAILED");
    sendAndExit({
      protocol: PROTOCOL,
      type: "failure",
      requestId,
      code: safeCode(error?.code)
    }, 1);
  }
}

function handleInboundMessage(message) {
  emitAppContainerDiagnostic("CONTROL_MESSAGE_" +
    (typeof message?.type === "string" ? message.type.toUpperCase() : "INVALID"));
  if (initialization === "waiting") {
    initialization = "loading";
    void initialize(message);
    return;
  }
  if (stdioControl && initialization === "ready") {
    // The AppContainer worker is launched with a line-delimited stdio control
    // channel rather than Node's fork IPC channel. Route execute through the
    // same validator/runner as the IPC path before accepting cancellation.
    void execute(message);
    return;
  }
  if (initialization === "running") {
    const allowed = new Set(["protocol", "type", "requestId"]);
    if (validRecord(message, allowed) && message.protocol === PROTOCOL &&
        message.type === "cancel" && message.requestId === requestId) {
      controller?.abort();
    }
  }
}

if (process.env.JBQA_WINDOWS_APPCONTAINER_BROKER === "1") {
  // fork() can deliver initialize before an asynchronous ESM import resolves.
  // Queue messages synchronously, then replay them after the broker registers.
  const earlyBrokerMessages = [];
  const queueEarlyBrokerMessage = (message) => earlyBrokerMessages.push(message);
  process.on("message", queueEarlyBrokerMessage);
  void import("./windows-appcontainer-process-broker.mjs")
    .then(({ startWindowsAppContainerProcessBroker }) => {
      process.removeListener("message", queueEarlyBrokerMessage);
      startWindowsAppContainerProcessBroker();
      for (const message of earlyBrokerMessages) process.emit("message", message);
      earlyBrokerMessages.length = 0;
    })
    .catch((error) => {
      const code = typeof error?.code === "string" &&
        /^[A-Z0-9_]{1,64}$/u.test(error.code) ? error.code : "MODULE_LOAD_FAILED";
      process.stderr.write("[jbqa-appcontainer-broker] " + code + "\n");
      process.exit(1);
    });
} else if (stdioControl) {
  let inputBuffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    emitAppContainerDiagnostic("STDIN_DATA_RECEIVED");
    inputBuffer += chunk;
    if (Buffer.byteLength(inputBuffer, "utf8") > MAX_CONTROL_LINE_BYTES) {
      sendAndExit({ protocol: PROTOCOL, type: "failure", requestId: requestId ?? "", code: "APPCONTAINER_CONTROL_INPUT_LIMIT" }, 1);
      return;
    }
    while (true) {
      const newline = inputBuffer.indexOf("\n");
      if (newline < 0) break;
      const line = inputBuffer.slice(0, newline).trim();
      inputBuffer = inputBuffer.slice(newline + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); }
      catch {
        sendAndExit({ protocol: PROTOCOL, type: "failure", requestId: requestId ?? "", code: "APPCONTAINER_CONTROL_INPUT_INVALID" }, 1);
        return;
      }
      handleInboundMessage(message);
    }
  });
  process.stdin.on("end", () => {
    emitAppContainerDiagnostic("STDIN_CLOSED");
    controller?.abort();
    process.exit(1);
  });
} else {
  process.on("message", handleInboundMessage);
  process.on("disconnect", () => {
    controller?.abort();
    process.exit(1);
  });
}
