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

function readOsSecurityBoundary(value) {
  if (value === undefined) return null;
  return Object.freeze({
    createExecution: readTrustedMethod(value, "createExecutionBoundary", "osSecurityBoundary"),
    recordAttestation: readTrustedMethod(value, "recordExecutionBoundaryAttestation", "osSecurityBoundary"),
    recordFailure: readTrustedMethod(value, "recordExecutionBoundaryFailure", "osSecurityBoundary"),
    getStatus: readTrustedMethod(value, "getStatus", "osSecurityBoundary")
  });
}

function validBoundaryAttestation(value) {
  const keys = new Set([
    "schemaVersion", "platform", "identityIsolation",
    "filesystemIsolation", "networkIsolation", "processIsolation"
  ]);
  return messageShape(value, keys) &&
    value.schemaVersion === 1 &&
    (value.platform === "linux" || value.platform === "win32") &&
    value.identityIsolation === true &&
    value.filesystemIsolation === true &&
    value.networkIsolation === true &&
    value.processIsolation === true;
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

function safeBoundaryFailureCode(error) {
  const seen = new Set();
  const codes = [];
  const queue = [error];
  while (queue.length && seen.size < 12 && codes.length < 5) {
    const current = queue.shift();
    if (!current || (typeof current !== "object" && typeof current !== "function") || seen.has(current)) continue;
    seen.add(current);
    const code = current.code;
    if (typeof code === "string" && /^[A-Z][A-Z0-9_]{0,79}$/u.test(code) && !codes.includes(code)) {
      codes.push(code);
    } else if (current.status === 1 && !codes.includes("NATIVE_PROCESS_EXIT_1")) {
      codes.push("NATIVE_PROCESS_EXIT_1");
    } else if (typeof current.signal === "string" && /^SIG[A-Z0-9]{1,12}$/u.test(current.signal)) {
      const signalCode = "NATIVE_PROCESS_" + current.signal;
      if (!codes.includes(signalCode)) codes.push(signalCode);
    }
    if (Array.isArray(current.errors)) queue.push(...current.errors.slice(0, 4));
    if (current.cause) queue.push(current.cause);
  }
  return codes.length ? codes.join("+") : "UNCLASSIFIED_SETUP_FAILURE";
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

/**
 * Creates a host-configured runner that executes one adapter module inside a
 * fresh Node child process per invocation. When an OS security-boundary
 * launcher is supplied, the worker verifies the native boundary before it
 * imports the adapter. Without that launcher this remains process fault
 * isolation, not an OS sandbox.
 */
export function createLocalProcessEngineRunner(options = {}) {
  const config = readRecord(options, "options", new Set([
    "engineId", "moduleRoot", "modulePath", "exportName", "cwd",
    "timeoutMs", "killGraceMs", "maxInputBytes", "maxOutputBytes",
    "resourceController", "requireResourceContainment", "osSecurityBoundary"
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
  const osSecurityBoundary = readOsSecurityBoundary(config.osSecurityBoundary);
  if (requireResourceContainment && resourceController === null) {
    throw new LocalProcessEngineRunnerError("RESOURCE_CONTAINMENT_REQUIRED", "resource containment was required but no trusted OS resource controller was supplied");
  }
  if (osSecurityBoundary && resourceController === null) {
    throw new LocalProcessEngineRunnerError("OS_SECURITY_BOUNDARY_REQUIRES_RESOURCE_CONTAINMENT", "OS security isolation requires a native resource controller");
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
      osSecurityBoundary: osSecurityBoundary ? osSecurityBoundary.getStatus().securityBoundary : Object.freeze({
        status: "not-configured",
        identityIsolation: false,
        filesystemIsolation: false,
        networkIsolation: false,
        processIsolation: false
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
    let boundaryExecution = null;
    if (osSecurityBoundary) {
      try {
        boundaryExecution = osSecurityBoundary.createExecution({
          moduleRoot: paths.moduleRoot,
          modulePath: paths.modulePath,
          cwd: paths.cwd,
          bootstrapPath: CHILD_BOOTSTRAP,
          nodeExecutable: process.execPath
        });
        if (!boundaryExecution || typeof boundaryExecution.execPath !== "string" ||
            !Array.isArray(boundaryExecution.execArgv) ||
            boundaryExecution.execArgv.some((item) => typeof item !== "string" || item.includes("\0")) ||
            typeof boundaryExecution.cleanup !== "function" ||
            typeof boundaryExecution.moduleRoot !== "string" ||
            typeof boundaryExecution.modulePath !== "string" ||
            !boundaryExecution.expectation || typeof boundaryExecution.expectation !== "object") {
          throw new LocalProcessEngineRunnerError(
            "OS_SECURITY_BOUNDARY_LAUNCH_SPEC_INVALID",
            "OS security-boundary launcher returned an invalid execution specification"
          );
        }
      } catch (error) {
        osSecurityBoundary.recordFailure();
        const failureCode = safeBoundaryFailureCode(error);
        return Promise.reject(new LocalProcessEngineRunnerError(
          "OS_SECURITY_BOUNDARY_LAUNCH_FAILED",
          "native OS security-boundary execution could not be prepared (reason: " + failureCode + ")"
        ));
      }
    }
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
        try { osSecurityBoundary?.recordFailure(); } catch {}
        try { boundaryExecution?.cleanup(); } catch {}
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
    let exitInfo = null;
    let processClosed = false;
    let resultValue;
    let failureCode = null;
    let terminationReason = null;
    let finished = false;
    let finishing = false;
    let phase = "starting";
    let logBytes = 0;
    let boundaryStderrTail = "";
    let timeoutHandle = null;
    let killHandle = null;

    const execution = {
      requestId,
      child: null,
      resourceScope,
      boundaryExecution,
      boundaryAttested: false,
      completion,
      terminate: null
    };
    active = execution;

    function clearTimersAndListeners() {
      if (timeoutHandle !== null) clearTimeout(timeoutHandle);
      if (killHandle !== null) clearTimeout(killHandle);
      if (signal) signal.removeEventListener("abort", onAbort);
    }

    function safeCleanupCode(error) {
      if (error instanceof AggregateError && Array.isArray(error.errors)) {
        const nested = error.errors
          .map((item) => safeCleanupCode(item))
          .filter((code) => code && code !== "UNKNOWN_FAILURE");
        if (nested.length) return nested.join("+");
      }
      if (error?.cause) {
        const causeCode = safeCleanupCode(error.cause);
        if (causeCode !== "UNKNOWN_FAILURE") return causeCode;
      }
      const code = error?.code;
      if (typeof code === "string" && /^[A-Z][A-Z0-9_]{0,79}$/u.test(code)) return code;
      if (error?.status === 1) return "NATIVE_HELPER_EXIT_1";
      if (error?.code === "ENOENT") return "NATIVE_HELPER_NOT_FOUND";
      return "UNKNOWN_FAILURE";
    }

    async function finish(error, value) {
      if (finished || finishing) return;
      finishing = true;
      clearTimersAndListeners();
      let finalError = error;
      if (resourceScope) {
        try {
          await resourceScope.close();
        } catch {
          if (boundaryExecution) {
            try { osSecurityBoundary.recordFailure(); } catch {}
          }
          if (!finalError) failedProcesses += 1;
          finalError = new LocalProcessEngineRunnerError(
            "RESOURCE_CLEANUP_FAILED",
            "OS resource scope could not be fully cleaned up; execution is not reported as successful"
          );
        }
      }
      if (boundaryExecution) {
        if (!execution.boundaryAttested) {
          try { osSecurityBoundary.recordFailure(); } catch {}
        }
        try {
          boundaryExecution.cleanup();
        } catch (error) {
          try { osSecurityBoundary.recordFailure(); } catch {}
          if (!finalError) failedProcesses += 1;
          const cleanupError = new LocalProcessEngineRunnerError(
            "OS_SECURITY_BOUNDARY_CLEANUP_FAILED",
            "OS security-boundary scratch resources could not be fully cleaned up",
            error
          );
          if (finalError) {
            const executionCode = safeCleanupCode(finalError);
            const cleanupCode = safeCleanupCode(error);
            finalError = new LocalProcessEngineRunnerError(
              "OS_SECURITY_BOUNDARY_EXECUTION_AND_CLEANUP_FAILED",
              "execution failed with " + executionCode +
                " and OS security-boundary cleanup failed with " + cleanupCode,
              new AggregateError(
                [finalError, cleanupError],
                "execution and OS security-boundary cleanup both failed"
              )
            );
          } else {
            finalError = cleanupError;
          }
        }
      }
      if (!finalError && value !== undefined) completedProcesses += 1;
      finished = true;
      if (active === execution) active = null;
      if (finalError) rejectCompletion(finalError);
      else resolveCompletion(value);
    }

    function terminate(reason) {
      if (terminationReason || exitInfo || !child) return;
      terminationReason = reason;
      try {
        if (child.connected) {
          child.send({
            protocol: PROTOCOL,
            type: "cancel",
            requestId
          }, () => undefined);
        }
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
      if (!processClosed || !exitInfo || finished || finishing) return;
      if (boundaryExecution?.expectation?.platform === "linux" &&
          process.env.JBQA_OS_BOUNDARY_DIAGNOSTICS === "1" &&
          (exitInfo.code !== 0 || exitInfo.signal !== null)) {
        const safeDiagnostic = boundaryStderrTail
          .replace(/\/(?:[^\\s:"]+)/gu, "<path>")
          .replace(/[\\r\\n]+/gu, " ")
          .slice(-768);
        process.stderr.write(
          "[jbqa-bwrap-launch] " + (safeDiagnostic || "<empty stderr>") +
          " [exit=" + String(exitInfo.code) + ", signal=" + String(exitInfo.signal) + "]\\n"
        );
      }
      if (boundaryExecution && process.platform === "win32" &&
          process.env.JBQA_OS_BOUNDARY_DIAGNOSTICS === "1" &&
          (exitInfo.code !== 0 || exitInfo.signal !== null)) {
        const safeDiagnostic = boundaryStderrTail
          .replace(/[A-Za-z]:\\[^\s:"]+/gu, "<path>")
          .replace(/\/[^\s:"]+/gu, "<path>")
          .replace(/[\r\n]+/gu, " ")
          .slice(-768);
        process.stderr.write(
          "[jbqa-appcontainer-launch] " + safeDiagnostic +
          " [exit=" + String(exitInfo.code) + ", signal=" + String(exitInfo.signal) + "]\n"
        );
      }
      if (boundaryExecution && terminationReason === "CGROUP_ATTACH_VERIFY_FAILED") {
        const diagnostic = boundaryStderrTail.toLowerCase();
        let classified = "BUBBLEWRAP_EXITED_BEFORE_CGROUP_ATTACH";
        if (/permission denied|operation not permitted/u.test(diagnostic)) {
          classified = "BUBBLEWRAP_PERMISSION_DENIED";
        } else if (/no such file|not found/u.test(diagnostic)) {
          classified = "BUBBLEWRAP_RUNTIME_PATH_UNAVAILABLE";
        } else if (/invalid argument|unknown option/u.test(diagnostic)) {
          classified = "BUBBLEWRAP_ARGUMENT_REJECTED";
        } else if (/namespace|unshare/u.test(diagnostic)) {
          classified = "BUBBLEWRAP_NAMESPACE_SETUP_FAILED";
        } else if (/mount|bind/u.test(diagnostic)) {
          classified = "BUBBLEWRAP_MOUNT_SETUP_FAILED";
        }
        terminationReason = classified;
        failureCode = classified;
        if (process.env.JBQA_OS_BOUNDARY_DIAGNOSTICS === "1") {
          const safeDiagnostic = boundaryStderrTail
            ? boundaryStderrTail
              .replace(/\/(?:[^\s:"]+)/gu, "<path>")
              .replace(/[\r\n]+/gu, " ")
              .slice(0, 512)
            : "<empty stderr>";
          process.stderr.write(
            "[jbqa-os-boundary] " + safeDiagnostic +
            " [exit=" + String(exitInfo.code) + ", signal=" + String(exitInfo.signal) + "]\n"
          );
        }
      }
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

    try {
      const childEnv = boundaryExecution
        ? { ...boundaryExecution.environment }
        : env;
      const windowsAppContainer = boundaryExecution?.launchMode === "windows-appcontainer";
      const childEntrypoint = windowsAppContainer
        ? boundaryExecution.bootstrapPath
        : boundaryExecution
          ? "/runtime/worker.js"
          : CHILD_BOOTSTRAP;
      child = fork(
        childEntrypoint,
        [],
        {
        cwd: paths.cwd,
        env: childEnv,
        execPath: boundaryExecution ? boundaryExecution.execPath : process.execPath,
        execArgv: boundaryExecution ? [...boundaryExecution.execArgv] : [],
        stdio: ["ignore", "pipe", "pipe", "ipc"],
        serialization: "json",
        windowsHide: true,
        detached: false
      });
      execution.child = child;
      startedProcesses += 1;
    } catch {
      failedProcesses += 1;
      finish(new LocalProcessEngineRunnerError("PROCESS_SPAWN_FAILED", "isolated engine process could not be started"));
      return completion;
    }

    function countLogs(chunk, stream = "stdout") {
      logBytes += Buffer.byteLength(chunk);
      if (boundaryExecution && stream === "stderr") {
        boundaryStderrTail = (boundaryStderrTail + Buffer.from(chunk).toString("utf8")).slice(-2048);
      }
      if (logBytes > MAX_LOG_BYTES) terminate("PROCESS_OUTPUT_LIMIT");
    }
    child.stdout?.on("data", (chunk) => countLogs(chunk));
    child.stderr?.on("data", (chunk) => countLogs(chunk, "stderr"));
    child.on("spawn", () => {
      if (terminationReason || finished) return;
      const sendInitialize = () => {
        if (terminationReason || finished || child.exitCode !== null || child.signalCode !== null) return;
        try {
          child.send({
            protocol: PROTOCOL,
            type: "initialize",
            requestId,
            engineId: config.engineId,
            moduleRoot: boundaryExecution ? boundaryExecution.moduleRoot : paths.moduleRoot,
            modulePath: boundaryExecution ? boundaryExecution.modulePath : paths.modulePath,
            ...(boundaryExecution ? { securityBoundary: boundaryExecution.expectation } : {}),
            exportName,
            maxInputBytes,
            maxOutputBytes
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
      };
      if (!resourceScope) {
        sendInitialize();
        return;
      }
      // A Windows Job Object attachment is asynchronous. Do not initialize
      // the child bootstrap (and therefore do not load adapter code) until
      // the OS confirms that the process belongs to its resource scope.
      Promise.resolve()
        .then(() => resourceScope.attachProcess(child.pid))
        .then(() => {
          sendInitialize();
        })
        .catch((error) => {
          // Preserve only a bounded, machine-readable native error code. The
          // generic runner error remains sanitized, while CI evidence can
          // distinguish cgroup attachment from a launcher/namespace failure.
          const candidateCode = error?.nativeCode ?? error?.code;
          const nativeCode = typeof candidateCode === "string" &&
            /^[A-Z][A-Z0-9_]{0,79}$/u.test(candidateCode)
            ? candidateCode
            : "RESOURCE_ATTACH_FAILED";
          failureCode = nativeCode;
          terminationReason = nativeCode;
          try { child.kill("SIGKILL"); } catch {}
        });
    });

    child.on("message", (message) => {
      const exactSchema = message?.type === "ready"
        ? new Set(boundaryExecution
          ? ["protocol", "type", "requestId", "engineId", "securityBoundary"]
          : ["protocol", "type", "requestId", "engineId"])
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
        if (boundaryExecution) {
          let attested = false;
          try {
            attested = validBoundaryAttestation(message.securityBoundary) &&
              osSecurityBoundary.recordAttestation(message.securityBoundary) === true;
          } catch {
            attested = false;
          }
          if (!attested) {
            failureCode = "OS_SECURITY_BOUNDARY_ATTESTATION_FAILED";
            terminate("OS_SECURITY_BOUNDARY_ATTESTATION_FAILED");
            return;
          }
          execution.boundaryAttested = true;
        }
        phase = "running";
        try {
          child.send({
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
    child.on("exit", (code, signalName) => {
      if (exitInfo === null) exitInfo = { code, signal: signalName };
    });
    // "close" fires only after stdout/stderr have been fully drained.
    // Finalize boundary errors here so diagnostics are not lost on "exit".
    child.on("close", (code, signalName) => {
      if (exitInfo === null) exitInfo = { code, signal: signalName };
      processClosed = true;
      maybeFinishAfterExit();
    });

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
