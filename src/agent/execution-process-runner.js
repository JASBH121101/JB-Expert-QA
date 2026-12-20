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

export function isSafeWindowsAppContainerEnvironmentValue(value) {
  return typeof value === "string" && value.length <= 65536 &&
    !/[\0\r\n]/u.test(value);
}

const CHILD_BOOTSTRAP = fileURLToPath(new URL("./execution-process-runner-child.js", import.meta.url));
const SUPERVISOR_BOOTSTRAP = fileURLToPath(new URL("./execution-process-runner-supervisor.js", import.meta.url));

export class LocalProcessEngineRunnerError extends Error {
  constructor(code, message, causeCode, cleanupCode) {
    super(message);
    this.name = "LocalProcessEngineRunnerError";
    this.code = code;
    if (typeof causeCode === "string" && /^[A-Z0-9_]{1,100}$/u.test(causeCode)) {
      // Preserve safe machine-readable failure codes only; never expose paths,
      // profile data, raw PowerShell output or arbitrary native error text.
      this.cause = Object.freeze({
        code: causeCode,
        ...(typeof cleanupCode === "string" && /^[A-Z0-9_]{1,100}$/u.test(cleanupCode)
          ? { cleanupCode }
          : {})
      });
    }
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

function readOptionalTrustedMethod(target, name, label) {
  const descriptor = Object.getOwnPropertyDescriptor(target, name);
  if (!descriptor) return null;
  if (!Object.hasOwn(descriptor, "value") || typeof descriptor.value !== "function") {
    throw new LocalProcessEngineRunnerError("INVALID_SECURITY_BOUNDARY_LAUNCHER", label + " must expose a trusted " + name + "() method");
  }
  return descriptor.value.bind(target);
}

function readSecurityBoundaryLauncher(value) {
  if (value === undefined || value === null) return null;
  return Object.freeze({
    createExecution: readTrustedMethod(value, "createExecution", "securityBoundaryLauncher"),
    getStatus: readTrustedMethod(value, "getStatus", "securityBoundaryLauncher"),
    close: readTrustedMethod(value, "close", "securityBoundaryLauncher"),
    recordAttestation: readOptionalTrustedMethod(value, "recordAttestation", "securityBoundaryLauncher"),
    recordFailure: readOptionalTrustedMethod(value, "recordFailure", "securityBoundaryLauncher")
  });
}

function readSecurityBoundaryExecution(value) {
  const allowed = new Set([
    "mode", "bwrapPath", "bootstrapDirectory", "bootstrapPath", "scratchRoot",
    "workDirectory", "cleanup", "launchMode", "execPath", "brokerScript",
    "execArgv", "moduleRoot", "modulePath", "expectation", "environment"
  ]);
  const config = readRecord(value, "security boundary execution", allowed);
  if (typeof config.cleanup !== "function") {
    throw new LocalProcessEngineRunnerError("SECURITY_BOUNDARY_CLEANUP_MISSING", "security boundary execution must expose cleanup()");
  }
  if (config.mode === "linux-bubblewrap") {
    for (const key of ["bwrapPath", "bootstrapDirectory", "bootstrapPath", "scratchRoot", "workDirectory"]) {
      if (typeof config[key] !== "string" || !path.isAbsolute(config[key])) {
        throw new LocalProcessEngineRunnerError("LINUX_SECURITY_BOUNDARY_PATH_INVALID", "Linux security boundary paths must be absolute host-controlled paths");
      }
    }
    return Object.freeze({
      mode: config.mode,
      bwrapPath: config.bwrapPath,
      bootstrapDirectory: config.bootstrapDirectory,
      bootstrapPath: config.bootstrapPath,
      scratchRoot: config.scratchRoot,
      workDirectory: config.workDirectory,
      cleanup: config.cleanup
    });
  }
  if (config.launchMode !== "windows-appcontainer" ||
      config.mode !== undefined ||
      !Array.isArray(config.execArgv) || config.execArgv.length !== 0) {
    throw new LocalProcessEngineRunnerError("SECURITY_BOUNDARY_MODE_UNSUPPORTED", "security boundary mode is unsupported");
  }
  for (const key of ["execPath", "bootstrapPath", "brokerScript", "moduleRoot", "modulePath"]) {
    if (typeof config[key] !== "string" || !path.isAbsolute(config[key])) {
      throw new LocalProcessEngineRunnerError("WINDOWS_SECURITY_BOUNDARY_PATH_INVALID", "Windows AppContainer paths must be absolute host-controlled paths");
    }
  }
  if (!config.expectation || typeof config.expectation !== "object" ||
      config.expectation.schemaVersion !== 1 || config.expectation.platform !== "win32" ||
      typeof config.expectation.appContainerProfile !== "string") {
    throw new LocalProcessEngineRunnerError("WINDOWS_SECURITY_BOUNDARY_EXPECTATION_INVALID", "Windows AppContainer expectation is invalid");
  }
  const environmentKeys = new Set([
    "SystemRoot", "WINDIR", "PATH", "LOCALAPPDATA", "TEMP", "TMP",
    "USERPROFILE", "JBQA_WINDOWS_APPCONTAINER_BROKER", "JBQA_APPCONTAINER_CONFIG_B64"
  ]);
  const environment = readRecord(config.environment, "Windows AppContainer environment", environmentKeys);
  for (const key of ["SystemRoot", "WINDIR", "PATH", "LOCALAPPDATA", "TEMP", "TMP",
    "USERPROFILE", "JBQA_WINDOWS_APPCONTAINER_BROKER", "JBQA_APPCONTAINER_CONFIG_B64"]) {
    const value = environment[key];
    const invalidReason = typeof value !== "string"
      ? "TYPE"
      : value.length > 65536
        ? "LENGTH"
        : !isSafeWindowsAppContainerEnvironmentValue(value)
          ? "CONTROL_CHARACTER"
          : null;
    if (invalidReason !== null) {
      const keyCode = key.replace(/[^A-Z0-9]+/giu, "_").toUpperCase();
      throw new LocalProcessEngineRunnerError(
        "WINDOWS_SECURITY_BOUNDARY_ENVIRONMENT_INVALID_" + keyCode + "_" + invalidReason,
        "Windows AppContainer environment is incomplete or unsafe"
      );
    }
  }
  if (environment.JBQA_WINDOWS_APPCONTAINER_BROKER !== "1" ||
      environment.JBQA_APPCONTAINER_CONFIG_B64.length < 16) {
    throw new LocalProcessEngineRunnerError("WINDOWS_SECURITY_BOUNDARY_BROKER_INVALID", "Windows AppContainer broker configuration is invalid");
  }
  return Object.freeze({
    launchMode: config.launchMode,
    execPath: config.execPath,
    bootstrapPath: config.bootstrapPath,
    brokerScript: config.brokerScript,
    execArgv: Object.freeze([]),
    moduleRoot: config.moduleRoot,
    modulePath: config.modulePath,
    expectation: Object.freeze({ ...config.expectation }),
    environment: Object.freeze({ ...environment }),
    cleanup: config.cleanup
  });
}

async function readSecurityBoundaryExecutionWithCleanup(value) {
  try {
    return readSecurityBoundaryExecution(value);
  } catch (error) {
    const descriptor = value && typeof value === "object"
      ? Object.getOwnPropertyDescriptor(value, "cleanup")
      : null;
    if (typeof descriptor?.value === "function") {
      try {
        await descriptor.value.call(value);
      } catch (cleanupError) {
        throw new LocalProcessEngineRunnerError(
          "SECURITY_BOUNDARY_CLEANUP_FAILED",
          "unvalidated OS security-boundary staging could not be cleaned up",
          safeFailureCode(error),
          safeFailureCode(cleanupError)
        );
      }
    }
    throw error;
  }
}

function safeFailureCode(error) {
  if (error?.code === "PROCESS_EXITED" &&
      typeof error?.cause?.code === "string" &&
      /^[A-Z0-9_]{1,100}$/u.test(error.cause.code)) {
    return error.cause.code;
  }
  if (error?.code === "SECURITY_BOUNDARY_CLEANUP_FAILED" &&
      typeof error?.cause?.code === "string" &&
      /^[A-Z0-9_]{1,100}$/u.test(error.cause.code)) {
    return error.cause.code;
  }
  const pending = [error];
  const seen = new Set();
  for (let index = 0; index < pending.length && index < 16; index += 1) {
    const current = pending[index];
    if (!current || (typeof current !== "object" && typeof current !== "function") || seen.has(current)) {
      continue;
    }
    seen.add(current);
    if (typeof current.code === "string" &&
        /^[A-Z0-9_]{1,100}$/u.test(current.code) &&
        current.code !== "APPCONTAINER_PROFILE_CREATE_AND_CLEANUP_FAILED") {
      return current.code;
    }
    if (Array.isArray(current.errors)) pending.push(...current.errors.slice(0, 4));
    if (current.cause) pending.push(current.cause);
  }
  if (typeof error?.code === "string" && /^[A-Z0-9_]{1,100}$/u.test(error.code)) {
    return error.code;
  }
  return "UNKNOWN_BOUNDARY_PREPARATION_FAILURE";
}

function validBoundaryAttestation(value, platform) {
  const keys = new Set([
    "schemaVersion", "platform", "identityIsolation",
    "filesystemIsolation", "networkIsolation", "processIsolation"
  ]);
  return messageShape(value, keys) &&
    value.schemaVersion === 1 &&
    value.platform === platform &&
    value.identityIsolation === true &&
    value.filesystemIsolation === true &&
    value.networkIsolation === true &&
    value.processIsolation === true;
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
    "resourceController", "requireResourceContainment", "securityBoundaryLauncher"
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
  const securityBoundaryLauncher = readSecurityBoundaryLauncher(config.securityBoundaryLauncher);
  if (requireResourceContainment && resourceController === null) {
    throw new LocalProcessEngineRunnerError("RESOURCE_CONTAINMENT_REQUIRED", "resource containment was required but no trusted OS resource controller was supplied");
  }
  if (securityBoundaryLauncher && (!requireResourceContainment || resourceController === null)) {
    throw new LocalProcessEngineRunnerError(
      "SECURITY_BOUNDARY_REQUIRES_RESOURCE_CONTAINMENT",
      "an OS security boundary requires a mandatory OS resource controller"
    );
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
  let setupInProgress = false;
  let setupBarrier = null;
  let releaseSetupBarrier = null;

  function safeResourceUsage(scope) {
    try { return scope.getUsage(); } catch { return Object.freeze({ state: "unavailable" }); }
  }

  function getStatus() {
    return Object.freeze({
      engineId: config.engineId,
      state: closed ? "closed" : active ? "busy" : setupInProgress ? "starting" : "ready",
      accepting: !closed,
      active: active !== null || setupInProgress,
      activePid: active?.child?.pid ?? null,
      timeoutMs,
      killGraceMs,
      maxInputBytes,
      maxOutputBytes,
      activeResourceScopes,
      securityBoundary: Object.freeze({
        required: securityBoundaryLauncher !== null,
        active: active?.securityBoundaryExecution !== null && active?.securityBoundaryExecution !== undefined,
        launcher: securityBoundaryLauncher ? securityBoundaryLauncher.getStatus() : Object.freeze({ mode: "none", available: false })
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

  async function run(input, executionOptions = {}) {
    if (closed) {
      throw new LocalProcessEngineRunnerError("RUNNER_CLOSED", "isolated engine runner is closed");
    }
    if (active !== null || setupInProgress) {
      throw new LocalProcessEngineRunnerError("RUNNER_BUSY", "isolated engine runner already has an active process");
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
    setupInProgress = true;
    setupBarrier = new Promise((resolve) => { releaseSetupBarrier = resolve; });
    let securityBoundaryExecution = null;
    if (securityBoundaryLauncher) {
      try {
        const rawBoundaryExecution = await securityBoundaryLauncher.createExecution({
          moduleRoot: paths.moduleRoot,
          modulePath: paths.modulePath,
          cwd: paths.cwd,
          bootstrapPath: CHILD_BOOTSTRAP,
          nodeExecutable: process.execPath
        });
        securityBoundaryExecution = await readSecurityBoundaryExecutionWithCleanup(rawBoundaryExecution);
        if (closed) {
          await securityBoundaryExecution.cleanup();
          throw new LocalProcessEngineRunnerError("RUNNER_CLOSED", "isolated engine runner closed during boundary preparation");
        }
      } catch (error) {
        try { securityBoundaryLauncher.recordFailure?.(); } catch {}
        setupInProgress = false;
        releaseSetupBarrier?.();
        releaseSetupBarrier = null;
        setupBarrier = null;
        if (error instanceof LocalProcessEngineRunnerError && error.code === "RUNNER_CLOSED") throw error;
        const causeCode = safeFailureCode(error);
        const cleanupCode = error?.code === "SECURITY_BOUNDARY_CLEANUP_FAILED"
          ? error.cause?.cleanupCode
          : undefined;
        throw new LocalProcessEngineRunnerError(
          "SECURITY_BOUNDARY_PREPARE_FAILED",
          "the required OS security boundary could not be prepared",
          causeCode,
          cleanupCode
        );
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
        if (securityBoundaryExecution) {
          try { await securityBoundaryExecution.cleanup(); } catch { securityBoundaryLauncher?.recordFailure?.(); }
        }
        setupInProgress = false;
        releaseSetupBarrier?.();
        releaseSetupBarrier = null;
        setupBarrier = null;
        throw error instanceof LocalProcessEngineRunnerError
          ? error
          : new LocalProcessEngineRunnerError("RESOURCE_SCOPE_CREATE_FAILED", "OS resource scope could not be created");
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
    let resultValue;
    let failureCode = null;
    let terminationReason = null;
    let resourceAttachFailureCode = null;
    let finished = false;
    let finishing = false;
    let phase = "starting";
    let logBytes = 0;
    let lastDiagnosticCode = null;
    let timeoutHandle = null;
    let killHandle = null;

    const execution = {
      requestId,
      child: null,
      resourceScope,
      securityBoundaryExecution,
      completion,
      terminate: null
    };
    active = execution;
    setupInProgress = false;
    releaseSetupBarrier?.();
    releaseSetupBarrier = null;
    setupBarrier = null;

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
      if (securityBoundaryExecution) {
        if (securityBoundaryExecution.launchMode === "windows-appcontainer" && !execution.boundaryAttested) {
          try { securityBoundaryLauncher.recordFailure?.(); } catch {}
        }
        try {
          await securityBoundaryExecution.cleanup();
        } catch (cleanupError) {
          try { securityBoundaryLauncher.recordFailure?.(); } catch {}
          if (!finalError) failedProcesses += 1;
          const primaryCode = finalError ? safeFailureCode(finalError) : null;
          const cleanupCode = safeFailureCode(cleanupError);
          finalError = new LocalProcessEngineRunnerError(
            "SECURITY_BOUNDARY_CLEANUP_FAILED",
            "OS security-boundary scratch and staging resources could not be fully cleaned up",
            primaryCode ?? cleanupCode,
            primaryCode ? cleanupCode : undefined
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
        } else if (terminationReason === "RESOURCE_ATTACH_FAILED") {
          finish(new LocalProcessEngineRunnerError(
            "RESOURCE_ATTACH_FAILED",
            "OS resource scope attachment failed (" + (resourceAttachFailureCode ?? "UNKNOWN") + ")"
          ));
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
      const exitCode = Number.isInteger(exitInfo.code)
        ? "PROCESS_EXIT_CODE_" + String(exitInfo.code)
        : "PROCESS_EXIT_SIGNAL_" + String(exitInfo.signal ?? "UNKNOWN").replace(/[^A-Z0-9_]/gu, "_").toUpperCase();
      finish(new LocalProcessEngineRunnerError(
        "PROCESS_EXITED",
        "isolated engine process exited before returning a valid result",
        lastDiagnosticCode ?? exitCode
      ));
    }

    function onAbort() {
      terminate("EXECUTION_CANCELLED");
    }

    if (signal) signal.addEventListener("abort", onAbort, { once: true });

    timeoutHandle = setTimeout(() => terminate("EXECUTION_TIMEOUT"), timeoutMs);

    try {
      const windowsAppContainer = securityBoundaryExecution?.launchMode === "windows-appcontainer";
      const childEntrypoint = windowsAppContainer
        ? securityBoundaryExecution.brokerScript
        : securityBoundaryExecution
          ? SUPERVISOR_BOOTSTRAP
          : CHILD_BOOTSTRAP;
      child = fork(
        childEntrypoint,
        [],
        {
        cwd: paths.cwd,
        env: windowsAppContainer ? { ...securityBoundaryExecution.environment } : env,
        execPath: process.execPath,
        execArgv: [],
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

    function countLogs(chunk) {
      logBytes += Buffer.byteLength(chunk);
      if (securityBoundaryExecution?.launchMode === "windows-appcontainer") {
        const diagnostic = chunk.toString("utf8");
        const failure = diagnostic.match(/\[JBQA_APPCONTAINER_(?:FAILURE|COMPILE_FAILED|CONFIG_FAILED)\]\s+([A-Za-z0-9_]+)/u);
        const phase = diagnostic.match(/\[JBQA_APPCONTAINER_PHASE\]\s+([A-Z0-9_]+)/u);
        const broker = diagnostic.match(/\[jbqa-appcontainer-broker\]\s+([A-Z0-9_]+)/u);
        if (failure) {
          lastDiagnosticCode = "APPCONTAINER_" + failure[0].slice(1, failure[0].indexOf("]")).replace(/[^A-Z0-9_]/gu, "_") +
            "_" + failure[1].replace(/[^A-Z0-9_]/giu, "_").toUpperCase();
        } else if (phase) {
          lastDiagnosticCode = "APPCONTAINER_PHASE_" + phase[1];
        } else if (broker && broker[1] !== "POWERSHELL_SPAWNED" &&
            (broker[1].startsWith("POWERSHELL_EXIT_") || lastDiagnosticCode === null)) {
          lastDiagnosticCode = "BROKER_" + broker[1];
        }
      }
      if (logBytes > MAX_LOG_BYTES) terminate("PROCESS_OUTPUT_LIMIT");
    }
    child.stdout?.on("data", countLogs);
    child.stderr?.on("data", countLogs);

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
            moduleRoot: securityBoundaryExecution?.launchMode === "windows-appcontainer"
              ? securityBoundaryExecution.moduleRoot : paths.moduleRoot,
            modulePath: securityBoundaryExecution?.launchMode === "windows-appcontainer"
              ? securityBoundaryExecution.modulePath : paths.modulePath,
            exportName,
            maxInputBytes,
            maxOutputBytes,
            ...(securityBoundaryExecution ? {
              securityBoundary: securityBoundaryExecution.launchMode === "windows-appcontainer"
                ? securityBoundaryExecution.expectation
                : {
                    mode: securityBoundaryExecution.mode,
                    bwrapPath: securityBoundaryExecution.bwrapPath,
                    bootstrapDirectory: securityBoundaryExecution.bootstrapDirectory,
                    bootstrapPath: securityBoundaryExecution.bootstrapPath,
                    scratchRoot: securityBoundaryExecution.scratchRoot,
                    workDirectory: securityBoundaryExecution.workDirectory
                  }
            } : {})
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
        .then(() => sendInitialize())
        .catch((error) => {
          resourceAttachFailureCode = normalizeCode(
            error?.systemErrorCode ?? error?.code,
            "RESOURCE_ATTACH_FAILED"
          );
          failureCode = "RESOURCE_ATTACH_FAILED";
          terminationReason = "RESOURCE_ATTACH_FAILED";
          try { child.kill("SIGKILL"); } catch {}
        });
    });

    child.on("message", (message) => {
      const windowsAppContainer = securityBoundaryExecution?.launchMode === "windows-appcontainer";
      const exactSchema = message?.type === "ready"
        ? new Set(windowsAppContainer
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
        if (windowsAppContainer) {
          let attested = false;
          try {
            attested = validBoundaryAttestation(message.securityBoundary, "win32") &&
              securityBoundaryLauncher.recordAttestation?.(message.securityBoundary) === true;
          } catch {
            attested = false;
          }
          if (!attested) {
            try { securityBoundaryLauncher.recordFailure?.(); } catch {}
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
    // Wait for close, not exit: the IPC channel and stdio must drain so a final
    // broker failure/result message cannot lose a race against the process exit.
    child.on("close", (code, signalName) => {
      if (exitInfo === null) exitInfo = { code, signal: signalName };
      maybeFinishAfterExit();
    });

    return completion;
  }

  function close() {
    if (closePromise) return closePromise;
    closed = true;
    closePromise = (async () => {
      if (setupBarrier) await setupBarrier;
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
      if (securityBoundaryLauncher) {
        try { await securityBoundaryLauncher.close(); }
        catch {
          throw new LocalProcessEngineRunnerError(
            "SECURITY_BOUNDARY_CLEANUP_FAILED",
            "OS security-boundary launcher could not be closed cleanly"
          );
        }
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
