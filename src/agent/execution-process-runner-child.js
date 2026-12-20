import { lstatSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { EventEmitter } from "node:events";
import net from "node:net";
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

const MAX_CONTROL_FRAME_BYTES = 2097152;
const socketMode = typeof process.env.JBQA_WORKER_IPC_SOCKET === "string";
const controlEvents = new EventEmitter();
let controlInput = null;
let controlOutput = null;

function encodeControlFrame(message) {
  const body = Buffer.from(JSON.stringify(message), "utf8");
  if (body.length < 2 || body.length > MAX_CONTROL_FRAME_BYTES) {
    throw codedError("PROCESS_PROTOCOL_INVALID");
  }
  const header = Buffer.allocUnsafe(4);
  header.writeUInt32BE(body.length, 0);
  return Buffer.concat([header, body]);
}

function sendControl(message, callback = () => undefined) {
  if (socketMode) {
    let frame;
    try {
      frame = encodeControlFrame(message);
    } catch (error) {
      callback(error);
      return;
    }
    if (!controlOutput || controlOutput.destroyed || controlOutput.writableEnded) {
      callback(codedError("PROCESS_IPC_CLOSED"));
      return;
    }
    controlOutput.write(frame, callback);
    return;
  }
  if (!process.connected) {
    callback(codedError("PROCESS_IPC_CLOSED"));
    return;
  }
  try {
    process.send(message, callback);
  } catch (error) {
    callback(error);
  }
}

function endControlAndExit(message, exitCode = 0) {
  if (!socketMode) {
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
    return;
  }

  let frame;
  try {
    frame = encodeControlFrame(message);
  } catch {
    process.exit(1);
    return;
  }
  if (!controlOutput || controlOutput.destroyed || controlOutput.writableEnded) {
    process.exit(1);
    return;
  }
  controlOutput.end(frame, (error) => process.exit(error ? 1 : exitCode));
}

function addControlMessageListener(listener, once = false) {
  if (once) controlEvents.once("message", listener);
  else controlEvents.on("message", listener);
}

async function initializeControlChannel() {
  if (!socketMode) {
    process.on("message", (message) => controlEvents.emit("message", message));
    process.on("disconnect", () => controlEvents.emit("disconnect"));
    return;
  }

  const socketPath = process.env.JBQA_WORKER_IPC_SOCKET;
  delete process.env.JBQA_WORKER_IPC_SOCKET;
  if (socketPath !== "/scratch/.jbqa-control.sock") {
    throw codedError("PROCESS_IPC_UNAVAILABLE");
  }

  const socket = net.createConnection({ path: socketPath });
  controlInput = socket;
  controlOutput = socket;
  let pending = Buffer.alloc(0);
  controlInput.on("data", (chunk) => {
    if (!Buffer.isBuffer(chunk) ||
        chunk.length > MAX_CONTROL_FRAME_BYTES + 4 ||
        pending.length + chunk.length > MAX_CONTROL_FRAME_BYTES + 4) {
      controlEvents.emit("protocolError");
      return;
    }
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 4) {
      const length = pending.readUInt32BE(0);
      if (length < 2 || length > MAX_CONTROL_FRAME_BYTES) {
        controlEvents.emit("protocolError");
        return;
      }
      if (pending.length < length + 4) return;
      let message;
      try {
        message = JSON.parse(pending.subarray(4, length + 4).toString("utf8"));
      } catch {
        controlEvents.emit("protocolError");
        return;
      }
      pending = pending.subarray(length + 4);
      controlEvents.emit("message", message);
    }
  });
  controlInput.once("end", () => controlEvents.emit("disconnect"));
  controlInput.once("error", () => controlEvents.emit("disconnect"));
  controlOutput.once("error", () => controlEvents.emit("disconnect"));
  controlEvents.once("protocolError", () => process.exit(1));

  await new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("error", reject);
  });
}

await initializeControlChannel();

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


function verifyLinuxBubblewrapBoundary(boundary) {
  const allowed = new Set(["mode", "hostUid", "hostGid", "hostNamespaces"]);
  if (!validRecord(boundary, allowed) || Reflect.ownKeys(boundary).length !== allowed.size ||
      boundary.mode !== "linux-bubblewrap/v1" ||
      !Number.isSafeInteger(boundary.hostUid) || boundary.hostUid < 0 ||
      !Number.isSafeInteger(boundary.hostGid) || boundary.hostGid < 0 ||
      !validRecord(boundary.hostNamespaces, new Set(["user", "mount", "pid", "network"])) ||
      Reflect.ownKeys(boundary.hostNamespaces).length !== 4) {
    throw codedError("PROCESS_BOUNDARY_INVALID");
  }

  const namespaces = {
    user: readlinkSync("/proc/self/ns/user"),
    mount: readlinkSync("/proc/self/ns/mnt"),
    pid: readlinkSync("/proc/self/ns/pid"),
    network: readlinkSync("/proc/self/ns/net")
  };
  if (Object.entries(namespaces).some(([name, value]) =>
    typeof boundary.hostNamespaces[name] !== "string" ||
    !/^\w+:\[[0-9]+\]$/u.test(boundary.hostNamespaces[name]) ||
    value === boundary.hostNamespaces[name])) {
    throw codedError("PROCESS_BOUNDARY_VERIFICATION_FAILED");
  }

  const uidMap = readFileSync("/proc/self/uid_map", "utf8").trim().split(/\s+/u);
  const gidMap = readFileSync("/proc/self/gid_map", "utf8").trim().split(/\s+/u);
  if (process.getuid?.() !== 0 || process.getgid?.() !== 0 ||
      uidMap.length !== 3 || uidMap[0] !== "0" ||
      uidMap[1] !== String(boundary.hostUid) || uidMap[2] !== "1" ||
      gidMap.length !== 3 || gidMap[0] !== "0" ||
      gidMap[1] !== String(boundary.hostGid) || gidMap[2] !== "1") {
    throw codedError("PROCESS_BOUNDARY_IDENTITY_FAILED");
  }

  const status = readFileSync("/proc/self/status", "utf8");
  const capEff = /^CapEff:\\s*([0-9a-f]+)$/imu.exec(status)?.[1];
  if (typeof capEff !== "string" || BigInt("0x" + capEff) !== 0n) {
    throw codedError("PROCESS_BOUNDARY_CAPABILITIES_NOT_DROPPED");
  }

  const ipv4Routes = readFileSync("/proc/net/route", "utf8")
    .trim().split(/\r?\n/u).slice(1);
  const hasIpv4Default = ipv4Routes.some((line) =>
    line.trim().split(/\s+/u)[1] === "00000000");
  let hasIpv6Default = false;
  try {
    hasIpv6Default = readFileSync("/proc/net/ipv6_route", "utf8")
      .trim().split(/\r?\n/u).filter(Boolean).some((line) => {
        const fields = line.trim().split(/\s+/u);
        return fields[0] === "0".repeat(32) && fields[1] === "00";
      });
  } catch {
    throw codedError("PROCESS_BOUNDARY_NETWORK_INSPECTION_FAILED");
  }
  if (hasIpv4Default || hasIpv6Default) {
    throw codedError("PROCESS_BOUNDARY_DEFAULT_ROUTE_PRESENT");
  }

  return Object.freeze({
    mode: "linux-bubblewrap/v1",
    identityNamespace: true,
    uidMapping: true,
    gidMapping: true,
    mountNamespace: true,
    pidNamespace: true,
    networkNamespace: true,
    capabilitiesDropped: true,
    defaultRouteAbsent: true
  });
}

function codedError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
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
  endControlAndExit(message, exitCode);
}

function safeCode(value) {
  return typeof value === "string" && /^[A-Z][A-Z0-9_]{0,79}$/u.test(value)
    ? value
    : "ENGINE_FAILED";
}

async function initialize(message) {
  const allowed = new Set([
    "protocol", "type", "requestId", "engineId", "moduleRoot",
    "modulePath", "exportName", "maxInputBytes", "maxOutputBytes", "boundary"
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
    let boundaryAttestation = null;
    if (process.env.JBQA_OS_BOUNDARY_MODE === "linux-bubblewrap/v1") {
      boundaryAttestation = verifyLinuxBubblewrapBoundary(message.boundary);
    } else if (message.boundary !== undefined) {
      throw codedError("PROCESS_BOUNDARY_INVALID");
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
      ...(boundaryAttestation ? { boundary: boundaryAttestation } : {})
    });
    addControlMessageListener(execute, true);
  } catch {
    sendAndExit({
      protocol: PROTOCOL,
      type: "failure",
      requestId: message.requestId,
      code: "WORKER_BOOTSTRAP_FAILED"
    }, 1);
  }
}

function send(message) {
  sendControl(message, (error) => {
    if (error) process.exit(1);
  });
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

addControlMessageListener((message) => {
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

controlEvents.once("disconnect", () => {
  controller?.abort();
  process.exit(1);
});
