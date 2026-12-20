import { fork } from "node:child_process";
import {
  lstatSync,
  realpathSync
} from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const PROTOCOL = "jb-expert-qa.local-process/v1";
const ENGINE_ID_PATTERN = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/u;
const EXPORT_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/u;
const MAX_LOG_BYTES = 16 * 1024;
const CHILD_BOOTSTRAP = fileURLToPath(new URL("./execution-process-runner-child.js", import.meta.url));

export class LocalProcessEngineRunnerError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "LocalProcessEngineRunnerError";
    this.code = code;
  }
}

function readRecord(value, label, allowedKeys) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new LocalProcessEngineRunnerError("INVALID_OPTIONS", label + " must be a plain object");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new LocalProcessEngineRunnerError("INVALID_OPTIONS", label + " must be a plain object");
  }
  const output = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !allowedKeys.has(key)) {
      throw new LocalProcessEngineRunnerError("UNSUPPORTED_OPTION", label + " contains an unsupported field");
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, "value")) {
      throw new LocalProcessEngineRunnerError("ACCESSOR_NOT_ALLOWED", label + " cannot contain accessors");
    }
    output[key] = descriptor.value;
  }
  return output;
}

function isWithin(root, target) {
  const relative = path.relative(root, target);
  return relative !== "" && relative !== ".." &&
    !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

function resolveTrustedPaths(config) {
  if (typeof config.moduleRoot !== "string" || !path.isAbsolute(config.moduleRoot)) {
    throw new LocalProcessEngineRunnerError("INVALID_MODULE_ROOT", "moduleRoot must be an absolute host-controlled directory");
  }
  if (typeof config.modulePath !== "string" || !path.isAbsolute(config.modulePath)) {
    throw new LocalProcessEngineRunnerError("INVALID_MODULE_PATH", "modulePath must be an absolute host-controlled file");
  }

  try {
    const rootInfo = lstatSync(config.moduleRoot);
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
      throw new LocalProcessEngineRunnerError("UNSAFE_MODULE_ROOT", "moduleRoot must be a regular directory, not a symbolic link");
    }
    const moduleRoot = realpathSync(config.moduleRoot);
    const moduleInfo = lstatSync(config.modulePath);
    if (moduleInfo.isSymbolicLink() || !moduleInfo.isFile()) {
      throw new LocalProcessEngineRunnerError("UNSAFE_MODULE_PATH", "modulePath must be a regular file, not a symbolic link");
    }
    const modulePath = realpathSync(config.modulePath);
    if (!isWithin(moduleRoot, modulePath) || !/\.(?:mjs|cjs|js)$/u.test(modulePath)) {
      throw new LocalProcessEngineRunnerError("MODULE_OUTSIDE_ROOT", "modulePath must be a JavaScript file inside moduleRoot");
    }

    const requestedCwd = config.cwd ?? moduleRoot;
    if (typeof requestedCwd !== "string" || !path.isAbsolute(requestedCwd)) {
      throw new LocalProcessEngineRunnerError("INVALID_WORKING_DIRECTORY", "cwd must be an absolute directory inside moduleRoot");
    }
    const cwdInfo = lstatSync(requestedCwd);
    if (cwdInfo.isSymbolicLink() || !cwdInfo.isDirectory()) {
      throw new LocalProcessEngineRunnerError("UNSAFE_WORKING_DIRECTORY", "cwd must be a regular directory, not a symbolic link");
    }
    const cwd = realpathSync(requestedCwd);
    if (cwd !== moduleRoot && !isWithin(moduleRoot, cwd)) {
      throw new LocalProcessEngineRunnerError("WORKING_DIRECTORY_OUTSIDE_ROOT", "cwd must remain inside moduleRoot");
    }
    return { moduleRoot, modulePath, cwd };
  } catch (error) {
    if (error instanceof LocalProcessEngineRunnerError) throw error;
    throw new LocalProcessEngineRunnerError("INVALID_RUNNER_PATH", "runner module paths could not be safely resolved");
  }
}

function cloneJson(value, label, maxBytes) {
  const seen = new Set();
  let nodes = 0;

  function visit(current, depth) {
    nodes += 1;
    if (nodes > 20000 || depth > 24) {
      throw new LocalProcessEngineRunnerError("INVALID_JSON", label + " exceeds the structural JSON limit");
    }
    if (current === null || typeof current === "string" || typeof current === "boolean") return;
    if (typeof current === "number") {
      if (!Number.isFinite(current)) {
        throw new LocalProcessEngineRunnerError("INVALID_JSON", label + " contains a non-finite number");
      }
      return;
    }
    if (Array.isArray(current)) {
      if (seen.has(current) || current.length > 10000) {
        throw new LocalProcessEngineRunnerError("INVALID_JSON", label + " contains an invalid array");
      }
      seen.add(current);
      for (let index = 0; index < current.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(current, String(index));
        if (!descriptor || !Object.hasOwn(descriptor, "value") || descriptor.enumerable !== true) {
          throw new LocalProcessEngineRunnerError("INVALID_JSON", label + " arrays cannot contain holes or accessors");
        }
        visit(descriptor.value, depth + 1);
      }
      for (const key of Reflect.ownKeys(current)) {
        if (key !== "length" && (typeof key !== "string" || !/^(0|[1-9]\d*)$/u.test(key) ||
            Number(key) >= current.length)) {
          throw new LocalProcessEngineRunnerError("INVALID_JSON", label + " arrays cannot contain custom properties");
        }
      }
      seen.delete(current);
      return;
    }
    if (typeof current !== "object" ||
        (Object.getPrototypeOf(current) !== Object.prototype && Object.getPrototypeOf(current) !== null)) {
      throw new LocalProcessEngineRunnerError("INVALID_JSON", label + " must contain plain JSON values only");
    }
    if (seen.has(current)) {
      throw new LocalProcessEngineRunnerError("INVALID_JSON", label + " cannot contain circular references");
    }
    seen.add(current);
    for (const key of Reflect.ownKeys(current)) {
      if (typeof key !== "string" || ["__proto__", "prototype", "constructor"].includes(key)) {
        throw new LocalProcessEngineRunnerError("INVALID_JSON", label + " contains a forbidden object key");
      }
      const descriptor = Object.getOwnPropertyDescriptor(current, key);
      if (!descriptor || !Object.hasOwn(descriptor, "value") || descriptor.enumerable !== true) {
        throw new LocalProcessEngineRunnerError("INVALID_JSON", label + " cannot contain accessors or hidden properties");
      }
      visit(descriptor.value, depth + 1);
    }
    seen.delete(current);
  }

  visit(value, 0);
  let serialized;
  try {
    serialized = JSON.stringify(value);
  } catch {
    throw new LocalProcessEngineRunnerError("INVALID_JSON", label + " could not be serialized");
  }
  if (typeof serialized !== "string" || Buffer.byteLength(serialized, "utf8") > maxBytes) {
    throw new LocalProcessEngineRunnerError("PAYLOAD_LIMIT", label + " exceeds the configured byte limit");
  }
  return JSON.parse(serialized);
}

function readTrustedMethod(target, name, label) {
  if (!target || typeof target !== "object" || Array.isArray(target)) {
    throw new LocalProcessEngineRunnerError("INVALID_RESOURCE_CONTROLLER", label + " is required");
  }
  const descriptor = Object.getOwnPropertyDescriptor(target, name);
  if (!descriptor || !Object.hasOwn(descriptor, "value") || typeof descriptor.value !== "function") {
    throw new LocalProcessEngineRunnerError("INVALID_RESOURCE_CONTROLLER", label + " must expose a trusted " + name + "() method");
  }
  return descriptor.value.bind(target);
}

function readResourceController(value) {
  if (value === undefined) return null;
  return Object.freeze({
    createScope: readTrustedMethod(value, "createScope", "resourceController"),
    getStatus: readTrustedMethod(value, "getStatus", "resourceController")
  });
}

function readResourceScope(value) {
  return Object.freeze({
    attachProcess: readTrustedMethod(value, "attachProcess", "resourceScope"),
    terminateAll: readTrustedMethod(value, "terminateAll", "resourceScope"),
    getUsage: readTrustedMethod(value, "getUsage", "resourceScope"),
    close: readTrustedMethod(value, "close", "resourceScope")
  });
}

function normalizeSignal(signal) {
  if (signal === undefined) return null;
  if (!signal || typeof signal.aborted !== "boolean" ||
      typeof signal.addEventListener !== "function" ||
      typeof signal.removeEventListener !== "function") {
    throw new LocalProcessEngineRunnerError("INVALID_SIGNAL", "signal must be an AbortSignal");
  }
  return signal;
}

function childEnvironment() {
  const output = Object.create(null);
  const allowed = [
    "PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR",
    "HOME", "USERPROFILE", "LANG", "LC_ALL", "PLAYWRIGHT_BROWSERS_PATH"
  ];
  for (const key of allowed) {
    const value = process.env[key];
    if (typeof value === "string" && value.length <= 4096 && !/[\0\r\n]/u.test(value)) {
      output[key] = value;
    }
  }
  return output;
}

function normalizeCode(value, fallback = "PROCESS_FAILED") {
  return typeof value === "string" && /^[A-Z][A-Z0-9_]{0,79}$/u.test(value)
    ? value
    : fallback;
}

function messageShape(value, requiredKeys) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    return false;
  }
  const keys = Reflect.ownKeys(value);
  return keys.length === requiredKeys.size &&
    keys.every((key) => typeof key === "string" && requiredKeys.has(key)) &&
    [...requiredKeys].every((key) => Object.hasOwn(value, key));
}


const MAX_CONTROL_FRAME_BYTES = 2097152;

function readSecurityBoundaryLauncher(value) {
  if (value === undefined) return null;
  return Object.freeze({
    launch: readTrustedMethod(value, "launch", "osSecurityBoundaryLauncher"),
    getStatus: readTrustedMethod(value, "getStatus", "osSecurityBoundaryLauncher")
  });
}

function createFramedIpcTransport(stream) {
  if (!stream || typeof stream.write !== "function" || typeof stream.on !== "function") {
    throw new LocalProcessEngineRunnerError("PROCESS_IPC_UNAVAILABLE", "the isolated worker control descriptor is unavailable");
  }
  let pending = Buffer.alloc(0);
  let messageHandler = () => undefined;
  let protocolErrorHandler = () => undefined;
  let failed = false;

  function failProtocol() {
    if (failed) return;
    failed = true;
    protocolErrorHandler();
  }

  stream.on("data", (chunk) => {
    if (!Buffer.isBuffer(chunk) ||
        chunk.length > MAX_CONTROL_FRAME_BYTES + 4 ||
        pending.length + chunk.length > MAX_CONTROL_FRAME_BYTES + 4) {
      failProtocol();
      return;
    }
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 4) {
      const length = pending.readUInt32BE(0);
      if (length < 2 || length > MAX_CONTROL_FRAME_BYTES) {
        failProtocol();
        return;
      }
      if (pending.length < length + 4) return;
      let message;
      try {
        message = JSON.parse(pending.subarray(4, length + 4).toString("utf8"));
      } catch {
        failProtocol();
        return;
      }
      pending = pending.subarray(length + 4);
      messageHandler(message);
    }
  });
  stream.on("error", failProtocol);

  return Object.freeze({
    send(message, callback = () => undefined) {
      let frame;
      try {
        const body = Buffer.from(JSON.stringify(message), "utf8");
        if (body.length < 2 || body.length > MAX_CONTROL_FRAME_BYTES) {
          throw new LocalProcessEngineRunnerError("PROCESS_PROTOCOL_INVALID", "worker control frame exceeds its byte limit");
        }
        const header = Buffer.allocUnsafe(4);
        header.writeUInt32BE(body.length, 0);
        frame = Buffer.concat([header, body]);
      } catch (error) {
        callback(error);
        return;
      }
      if (failed || stream.destroyed || stream.writableEnded) {
        callback(new LocalProcessEngineRunnerError("PROCESS_IPC_CLOSED", "worker control descriptor is closed"));
        return;
      }
      stream.write(frame, callback);
    },
    onMessage(handler) {
      if (typeof handler !== "function") throw new TypeError("message handler must be a function");
      messageHandler = handler;
    },
    onProtocolError(handler) {
      if (typeof handler !== "function") throw new TypeError("protocol error handler must be a function");
      protocolErrorHandler = handler;
    }
  });
}

function createDeferredFramedIpcTransport() {
  let inner = null;
  let messageHandler = null;
  let protocolErrorHandler = null;
  return Object.freeze({
    connect(stream) {
      if (inner !== null) {
        throw new LocalProcessEngineRunnerError("PROCESS_IPC_ALREADY_CONNECTED", "worker control socket is already connected");
      }
      inner = createFramedIpcTransport(stream);
      if (messageHandler) inner.onMessage(messageHandler);
      if (protocolErrorHandler) inner.onProtocolError(protocolErrorHandler);
      return inner;
    },
    send(message, callback = () => undefined) {
      if (inner === null) {
        callback(new LocalProcessEngineRunnerError("PROCESS_IPC_NOT_CONNECTED", "sandbox worker control socket is not connected"));
        return;
      }
      inner.send(message, callback);
    },
    onMessage(handler) {
      messageHandler = handler;
      if (inner !== null) inner.onMessage(handler);
    },
    onProtocolError(handler) {
      protocolErrorHandler = handler;
      if (inner !== null) inner.onProtocolError(handler);
    }
  });
}
function createForkIpcTransport(child) {
  return Object.freeze({
    send(message, callback = () => undefined) {
      if (!child.connected) {
        callback(new LocalProcessEngineRunnerError("PROCESS_IPC_CLOSED", "worker IPC channel is disconnected"));
        return;
      }
      try {
        child.send(message, callback);
      } catch (error) {
        callback(error);
      }
    },
    onMessage(handler) {
      child.on("message", handler);
    },
    onProtocolError() {}
  });
}

/**
 * Creates a host-configured runner that executes one trusted adapter module
 * inside a fresh Node child process per invocation. The runner is compatible
 * with the engine registry's run(input, { signal }) function contract.
 *
 * This is process fault isolation and hard termination, not an OS security
 * sandbox: the child uses the same OS identity and filesystem/network rights.
 */
export function createLocalProcessEngineRunner(options = {}) {
  const config = readRecord(options, "options", new Set([
    "engineId", "moduleRoot", "modulePath", "exportName", "cwd",
    "timeoutMs", "killGraceMs", "maxInputBytes", "maxOutputBytes",
    "resourceController", "requireResourceContainment",
    "osSecurityBoundaryLauncher", "requireOsSecurityBoundary"
  ]));

  if (typeof config.engineId !== "string" || !ENGINE_ID_PATTERN.test(config.engineId)) {
    throw new LocalProcessEngineRunnerError("INVALID_ENGINE_ID", "engineId has an invalid format");
  }
  const exportName = config.exportName ?? "run";
  if (typeof exportName !== "string" || !EXPORT_PATTERN.test(exportName)) {
    throw new LocalProcessEngineRunnerError("INVALID_EXPORT_NAME", "exportName must be a valid JavaScript export identifier");
  }
  const timeoutMs = config.timeoutMs ?? 30000;
  const killGraceMs = config.killGraceMs ?? 250;
  const maxInputBytes = config.maxInputBytes ?? 32768;
  const maxOutputBytes = config.maxOutputBytes ?? 32768;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600000) {
    throw new LocalProcessEngineRunnerError("INVALID_TIMEOUT", "timeoutMs must be an integer from 1 to 600000");
  }
  if (!Number.isSafeInteger(killGraceMs) || killGraceMs < 25 || killGraceMs > 5000) {
    throw new LocalProcessEngineRunnerError("INVALID_KILL_GRACE", "killGraceMs must be an integer from 25 to 5000");
  }
  for (const [name, value] of [["maxInputBytes", maxInputBytes], ["maxOutputBytes", maxOutputBytes]]) {
    if (!Number.isSafeInteger(value) || value < 1 || value > 1048576) {
      throw new LocalProcessEngineRunnerError("INVALID_PAYLOAD_LIMIT", name + " must be an integer from 1 to 1048576");
    }
  }

  const requireResourceContainment = config.requireResourceContainment ?? false;
  if (typeof requireResourceContainment !== "boolean") {
    throw new LocalProcessEngineRunnerError("INVALID_RESOURCE_REQUIREMENT", "requireResourceContainment must be boolean");
  }
  const resourceController = readResourceController(config.resourceController);
  const requireOsSecurityBoundary = config.requireOsSecurityBoundary ?? false;
  if (typeof requireOsSecurityBoundary !== "boolean") {
    throw new LocalProcessEngineRunnerError("INVALID_OS_SECURITY_BOUNDARY_REQUIREMENT", "requireOsSecurityBoundary must be boolean");
  }
  const osSecurityBoundaryLauncher = readSecurityBoundaryLauncher(config.osSecurityBoundaryLauncher);
  if (requireOsSecurityBoundary &&
      (osSecurityBoundaryLauncher === null || resourceController === null || !requireResourceContainment)) {
    throw new LocalProcessEngineRunnerError(
      "OS_SECURITY_BOUNDARY_UNAVAILABLE",
      "a verified OS security-boundary launcher and required resource controller must both be configured"
    );
  }
  if (!requireOsSecurityBoundary && osSecurityBoundaryLauncher !== null) {
    throw new LocalProcessEngineRunnerError(
      "OS_SECURITY_BOUNDARY_POLICY_REQUIRED",
      "an OS security-boundary launcher can only be used when requireOsSecurityBoundary is true"
    );
  }
  if (requireResourceContainment && resourceController === null) {
    throw new LocalProcessEngineRunnerError("RESOURCE_CONTAINMENT_REQUIRED", "resource containment was required but no trusted OS resource controller was supplied");
  }
  const paths = resolveTrustedPaths(config);
  const env = childEnvironment();
  let closed = false;
  let active = null;
  let closePromise = null;
  let startedProcesses = 0;
  let completedProcesses = 0;
  let failedProcesses = 0;
  let timedOutProcesses = 0;
  let cancelledProcesses = 0;
  let forcedTerminations = 0;
  let activeResourceScopes = 0;

  function safeResourceUsage(scope) {
    try { return scope.getUsage(); } catch { return Object.freeze({ state: "unavailable" }); }
  }

  function getStatus() {
    return Object.freeze({
      engineId: config.engineId,
      state: closed ? "closed" : active ? "busy" : "ready",
      accepting: !closed,
      active: active !== null,
      activePid: active?.child?.pid ?? null,
      timeoutMs,
      killGraceMs,
      maxInputBytes,
      maxOutputBytes,
      activeResourceScopes,
      securityBoundary: Object.freeze({
        required: requireOsSecurityBoundary,
        configured: osSecurityBoundaryLauncher !== null,
        status: requireOsSecurityBoundary ? "launcher-configured" : "not-requested",
        mode: osSecurityBoundaryLauncher ? osSecurityBoundaryLauncher.getStatus().mode : "none",
        identityIsolation: osSecurityBoundaryLauncher !== null,
        filesystemIsolation: osSecurityBoundaryLauncher !== null,
        networkIsolation: osSecurityBoundaryLauncher !== null
      }),
      resourceContainment: Object.freeze({
        required: requireResourceContainment,
        configured: resourceController !== null,
        controller: resourceController ? resourceController.getStatus() : Object.freeze({ mode: "none", available: false }),
        activeUsage: active?.resourceScope ? safeResourceUsage(active.resourceScope) : null
      }),
      startedProcesses,
      completedProcesses,
      failedProcesses,
      timedOutProcesses,
      cancelledProcesses,
      forcedTerminations
    });
  }

  function run(input, executionOptions = {}) {
    if (closed) {
      return Promise.reject(new LocalProcessEngineRunnerError("RUNNER_CLOSED", "isolated engine runner is closed"));
    }
    if (active !== null) {
      return Promise.reject(new LocalProcessEngineRunnerError("RUNNER_BUSY", "isolated engine runner already has an active process"));
    }

    let runConfig;
    let signal;
    let normalizedInput;
    try {
      runConfig = readRecord(executionOptions, "execution options", new Set(["signal"]));
      signal = normalizeSignal(runConfig.signal);
      if (signal?.aborted) {
        throw new LocalProcessEngineRunnerError("EXECUTION_CANCELLED", "execution was cancelled before process startup");
      }
      normalizedInput = cloneJson(input, "engine input", maxInputBytes);
      if (!normalizedInput || typeof normalizedInput !== "object" || Array.isArray(normalizedInput)) {
        throw new LocalProcessEngineRunnerError("INVALID_INPUT", "engine input must be a JSON object");
      }
    } catch (error) {
      return Promise.reject(error);
    }

    const requestId = randomUUID();
    let resourceScope = null;
    if (resourceController) {
      try {
        const rawScope = resourceController.createScope({
          engineId: config.engineId,
          requestId
        });
        const scope = readResourceScope(rawScope);
        let scopeReleased = false;
        resourceScope = Object.freeze({
          attachProcess: scope.attachProcess,
          terminateAll: scope.terminateAll,
          getUsage: scope.getUsage,
          close: async () => {
            if (scopeReleased) return;
            await scope.close();
            scopeReleased = true;
            activeResourceScopes = Math.max(0, activeResourceScopes - 1);
          }
        });
        activeResourceScopes += 1;
      } catch (error) {
        return Promise.reject(error instanceof LocalProcessEngineRunnerError
          ? error
          : new LocalProcessEngineRunnerError("RESOURCE_SCOPE_CREATE_FAILED", "OS resource scope could not be created"));
      }
    }
    let resolveCompletion;
    let rejectCompletion;
    const completion = new Promise((resolve, reject) => {
      resolveCompletion = resolve;
      rejectCompletion = reject;
    });

    let child;
    let transport = null;
    let sandboxExecution = null;
    let exitInfo = null;
    let resultValue;
    let failureCode = null;
    let terminationReason = null;
    let finished = false;
    let finishing = false;
    let phase = "starting";
    let logBytes = 0;
    let timeoutHandle = null;
    let killHandle = null;

    const execution = {
      requestId,
      child: null,
      resourceScope,
      completion,
      terminate: null
    };
    active = execution;

    function clearTimersAndListeners() {
      if (timeoutHandle !== null) clearTimeout(timeoutHandle);
      if (killHandle !== null) clearTimeout(killHandle);
      if (signal) signal.removeEventListener("abort", onAbort);
    }

    async function finish(error, value) {
      if (finished || finishing) return;
      finishing = true;
      clearTimersAndListeners();
      let finalError = error;
      if (sandboxExecution) {
        try {
          sandboxExecution.cleanup();
        } catch {
          if (!finalError) failedProcesses += 1;
          finalError = new LocalProcessEngineRunnerError(
            "SANDBOX_CLEANUP_FAILED",
            "the OS security-boundary scratch resources could not be fully cleaned up"
          );
        }
      }
      if (resourceScope) {
        try {
          await resourceScope.close();
        } catch {
          if (!finalError) failedProcesses += 1;
          finalError = new LocalProcessEngineRunnerError(
            "RESOURCE_CLEANUP_FAILED",
            "OS resource scope could not be fully cleaned up; execution is not reported as successful"
          );
        }
      }
      if (!finalError && value !== undefined) completedProcesses += 1;
      finished = true;
      if (active === execution) active = null;
      if (finalError) rejectCompletion(finalError);
      else resolveCompletion(value);
    }

    function terminate(reason) {
      if (terminationReason || exitInfo) return;
      terminationReason = reason;
      if (!child) return;
      try {
        transport?.send({
          protocol: PROTOCOL,
          type: "cancel",
          requestId
        }, () => undefined);
      } catch {
        // A disconnected child is terminated by the bounded kill timer below.
      }
      killHandle = setTimeout(() => {
        if (!exitInfo && child && child.exitCode === null && child.signalCode === null) {
          forcedTerminations += 1;
          try {
            Promise.resolve(resourceScope?.terminateAll()).catch(() => {
              failureCode = "RESOURCE_TREE_TERMINATION_FAILED";
            });
          } catch {
            failureCode = "RESOURCE_TREE_TERMINATION_FAILED";
          }
          try {
            child.kill("SIGKILL");
          } catch {
            try { child.kill(); } catch {}
          }
        }
      }, killGraceMs);
    }
    execution.terminate = terminate;

    function maybeFinishAfterExit() {
      if (!exitInfo || finished || finishing) return;
      if (terminationReason) {
        if (terminationReason === "EXECUTION_TIMEOUT") {
          timedOutProcesses += 1;
          finish(new LocalProcessEngineRunnerError("EXECUTION_TIMEOUT", "isolated engine process exceeded its execution deadline"));
        } else if (terminationReason === "EXECUTION_CANCELLED") {
          cancelledProcesses += 1;
          finish(new LocalProcessEngineRunnerError("EXECUTION_CANCELLED", "isolated engine process was cancelled"));
        } else if (terminationReason === "RUNNER_CLOSED") {
          finish(new LocalProcessEngineRunnerError("RUNNER_CLOSED", "isolated engine runner closed during execution"));
        } else {
          failedProcesses += 1;
          finish(new LocalProcessEngineRunnerError(terminationReason, "isolated engine process was terminated"));
        }
        return;
      }
      if (failureCode) {
        failedProcesses += 1;
        finish(new LocalProcessEngineRunnerError(failureCode, "isolated engine process failed"));
        return;
      }
      if (resultValue !== undefined && exitInfo.code === 0) {
        finish(null, resultValue);
        return;
      }
      failedProcesses += 1;
      finish(new LocalProcessEngineRunnerError(
        "PROCESS_EXITED",
        "isolated engine process exited before returning a valid result"
      ));
    }

    function onAbort() {
      terminate("EXECUTION_CANCELLED");
    }

    if (signal) signal.addEventListener("abort", onAbort, { once: true });

    timeoutHandle = setTimeout(() => terminate("EXECUTION_TIMEOUT"), timeoutMs);

    async function startProcess() {
    try {
      if (requireOsSecurityBoundary) {
        sandboxExecution = await osSecurityBoundaryLauncher.launch(paths);
        child = sandboxExecution.child;
        if (terminationReason || finished) {
          try { child.kill("SIGKILL"); } catch {}
          return;
        }
        transport = createDeferredFramedIpcTransport();
      } else {
        child = fork(CHILD_BOOTSTRAP, [], {
          cwd: paths.cwd,
          env,
          execPath: process.execPath,
          execArgv: [],
          stdio: ["ignore", "pipe", "pipe", "ipc"],
          serialization: "json",
          windowsHide: true,
          detached: false
        });
        transport = createForkIpcTransport(child);
      }
      execution.child = child;
      startedProcesses += 1;
      transport.onProtocolError(() => {
        failureCode = "PROCESS_PROTOCOL_INVALID";
        terminate("PROCESS_PROTOCOL_INVALID");
      });
    } catch (error) {
      failedProcesses += 1;
      if (sandboxExecution) {
        try { sandboxExecution.cleanup(); } catch {}
      }
      finish(new LocalProcessEngineRunnerError(
        error?.code === "BUBBLEWRAP_UNAVAILABLE" ? "OS_SECURITY_BOUNDARY_UNAVAILABLE" : "PROCESS_SPAWN_FAILED",
        "the isolated engine worker could not be started"
      ));
      return;
    }

    function countLogs(chunk) {
      logBytes += Buffer.byteLength(chunk);
      if (logBytes > MAX_LOG_BYTES) terminate("PROCESS_OUTPUT_LIMIT");
    }
    child.stdout?.on("data", countLogs);
    child.stderr?.on("data", countLogs);

    let spawnHandled = false;
    const handleSpawn = () => {
      if (spawnHandled) return;
      spawnHandled = true;
      if (terminationReason || finished) return;
      const sendInitialize = () => {
        if (terminationReason || finished || child.exitCode !== null || child.signalCode !== null) return;
        try {
          const initializeMessage = {
            protocol: PROTOCOL,
            type: "initialize",
            requestId,
            engineId: config.engineId,
            moduleRoot: sandboxExecution ? "/workspace" : paths.moduleRoot,
            modulePath: sandboxExecution
              ? path.posix.join("/workspace", path.relative(paths.moduleRoot, paths.modulePath).split(path.sep).join("/"))
              : paths.modulePath,
            exportName,
            maxInputBytes,
            maxOutputBytes,
            ...(sandboxExecution ? { boundary: sandboxExecution.boundaryContext } : {})
          };
          transport.send(initializeMessage, (error) => {
            if (error) {
              failureCode = "PROCESS_IPC_FAILED";
              terminate("PROCESS_IPC_FAILED");
            }
          });
        } catch {
          failureCode = "PROCESS_IPC_FAILED";
          terminate("PROCESS_IPC_FAILED");
        }
      };
      if (!resourceScope) {
        if (sandboxExecution) {
          failureCode = "RESOURCE_CONTAINMENT_REQUIRED";
          terminationReason = "RESOURCE_CONTAINMENT_REQUIRED";
          try { child.kill("SIGKILL"); } catch {}
          return;
        }
        sendInitialize();
        return;
      }
      // Attach the actual worker before releasing Bubblewrap's user-namespace
      // gate. Bubblewrap reports the host PID of the paused namespace child;
      // attaching only its outer monitor would not move an already-forked
      // worker into the cgroup. The worker then execs Node in the same PID.
      Promise.resolve()
        .then(async () => {
          const sandboxProcess = sandboxExecution
            ? await sandboxExecution.ready
            : null;
          const targetPid = sandboxProcess?.pid ?? child.pid;
          await resourceScope.attachProcess(targetPid);
          if (sandboxExecution) {
            sandboxExecution.resume();
            const controlSocket = await sandboxExecution.ipcReady;
            transport.connect(controlSocket);
          }
          sendInitialize();
        })
        .catch(() => {
          failureCode = "RESOURCE_ATTACH_FAILED";
          terminationReason = "RESOURCE_ATTACH_FAILED";
          try { child.kill("SIGKILL"); } catch {}
        });
    };
    if (Number.isSafeInteger(child.pid) && child.pid > 0) {
      queueMicrotask(handleSpawn);
    } else {
      child.once("spawn", handleSpawn);
    }

    transport.onMessage((message) => {
      const exactSchema = message?.type === "ready"
        ? (sandboxExecution
          ? new Set(["protocol", "type", "requestId", "engineId", "boundary"])
          : new Set(["protocol", "type", "requestId", "engineId"]))
        : message?.type === "result"
          ? new Set(["protocol", "type", "requestId", "output"])
          : message?.type === "failure"
            ? new Set(["protocol", "type", "requestId", "code"])
            : new Set();
      if (!exactSchema.size || !messageShape(message, exactSchema) ||
          message.protocol !== PROTOCOL || message.requestId !== requestId) {
        failureCode = "PROCESS_PROTOCOL_INVALID";
        terminate("PROCESS_PROTOCOL_INVALID");
        return;
      }
      if (message.type === "ready") {
        if (phase !== "starting" || message.engineId !== config.engineId || terminationReason) {
          failureCode = "PROCESS_PROTOCOL_INVALID";
          terminate("PROCESS_PROTOCOL_INVALID");
          return;
        }
        if (sandboxExecution) {
          const expectedBoundary = new Set([
            "mode", "identityNamespace", "uidMapping", "gidMapping",
            "mountNamespace", "pidNamespace", "networkNamespace",
            "capabilitiesDropped", "defaultRouteAbsent"
          ]);
          if (!messageShape(message.boundary, expectedBoundary) ||
              message.boundary.mode !== "linux-bubblewrap/v1" ||
              [...expectedBoundary].some((key) => key !== "mode" && message.boundary[key] !== true)) {
            failureCode = "PROCESS_BOUNDARY_VERIFICATION_FAILED";
            terminate("PROCESS_BOUNDARY_VERIFICATION_FAILED");
            return;
          }
        }
        phase = "running";
        try {
          transport.send({
            protocol: PROTOCOL,
            type: "execute",
            requestId,
            input: normalizedInput
          }, (error) => {
            if (error) {
              failureCode = "PROCESS_IPC_FAILED";
              terminate("PROCESS_IPC_FAILED");
            }
          });
        } catch {
          failureCode = "PROCESS_IPC_FAILED";
          terminate("PROCESS_IPC_FAILED");
        }
        return;
      }
      if (message.type === "result") {
        if (phase !== "running" || terminationReason) {
          failureCode = "PROCESS_PROTOCOL_INVALID";
          terminate("PROCESS_PROTOCOL_INVALID");
          return;
        }
        try {
          resultValue = cloneJson(message.output, "engine output", maxOutputBytes);
          phase = "result-received";
        } catch (error) {
          failureCode = error instanceof LocalProcessEngineRunnerError ? error.code : "INVALID_OUTPUT";
          terminate("PROCESS_OUTPUT_INVALID");
        }
        return;
      }
      if (message.type === "failure") {
        if (phase !== "starting" && phase !== "running") {
          failureCode = "PROCESS_PROTOCOL_INVALID";
          terminate("PROCESS_PROTOCOL_INVALID");
          return;
        }
        failureCode = normalizeCode(message.code, "ENGINE_FAILED");
        phase = "failed";
        return;
      }
      failureCode = "PROCESS_PROTOCOL_INVALID";
      terminate("PROCESS_PROTOCOL_INVALID");
    });

    child.on("error", () => {
      failureCode = "PROCESS_SPAWN_FAILED";
    });
    const onProcessExit = (code, signalName) => {
      if (exitInfo === null) exitInfo = { code, signal: signalName };
      maybeFinishAfterExit();
    };
    child.on("exit", onProcessExit);
    // A spawn error is not guaranteed to emit "exit"; "close" is the fallback.
    child.on("close", onProcessExit);


    }

    void startProcess();
    return completion;
  }

  function close() {
    if (closePromise) return closePromise;
    closed = true;
    closePromise = (async () => {
      const pending = active;
      if (pending) {
        pending.terminate?.("RUNNER_CLOSED");
        await pending.completion.then(() => undefined, () => undefined);
      }
      if (activeResourceScopes !== 0) {
        throw new LocalProcessEngineRunnerError(
          "RESOURCE_CLEANUP_FAILED",
          "one or more OS resource scopes remain active after runner shutdown"
        );
      }
      return getStatus();
    })();
    return closePromise;
  }

  return Object.freeze({
    engineId: config.engineId,
    run,
    getStatus,
    close
  });
}
