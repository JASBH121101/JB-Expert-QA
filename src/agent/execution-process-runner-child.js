import {
  lstatSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import path from "node:path";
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
    const securityBoundary = message.securityBoundary === undefined
      ? null
      : verifyLinuxSecurityBoundary(message.securityBoundary, message.moduleRoot);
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
    const imported = await import(pathToFileURL(modulePath).href);
    const candidate = imported[message.exportName];
    if (typeof candidate !== "function") throw new Error("RUNNER_EXPORT_MISSING");
    engineId = message.engineId;
    requestId = message.requestId;
    maxInputBytes = message.maxInputBytes;
    maxOutputBytes = message.maxOutputBytes;
    runner = candidate;
    initialization = "ready";
    send({
      protocol: PROTOCOL,
      type: "ready",
      requestId,
      engineId,
      ...(securityBoundary ? { securityBoundary } : {})
    });
    process.once("message", execute);
  } catch (error) {
    sendAndExit({
      protocol: PROTOCOL,
      type: "failure",
      requestId: message.requestId,
      code: safeCode(error?.code, "WORKER_BOOTSTRAP_FAILED")
    }, 1);
  }
}

function send(message) {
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
    sendAndExit({
      protocol: PROTOCOL,
      type: "result",
      requestId,
      output: safeOutput
    });
  } catch (error) {
    sendAndExit({
      protocol: PROTOCOL,
      type: "failure",
      requestId,
      code: safeCode(error?.code)
    }, 1);
  }
}

process.on("message", (message) => {
  if (initialization === "waiting") {
    initialization = "loading";
    void initialize(message);
    return;
  }
  if (initialization === "running") {
    const allowed = new Set(["protocol", "type", "requestId"]);
    if (validRecord(message, allowed) && message.protocol === PROTOCOL &&
        message.type === "cancel" && message.requestId === requestId) {
      controller?.abort();
    }
  }
});

process.on("disconnect", () => {
  controller?.abort();
  process.exit(1);
});
