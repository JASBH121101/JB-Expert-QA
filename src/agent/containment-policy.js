const MIB = 1024 ** 2;
const MAX_MEMORY_BYTES = 1024 ** 4;
const MIN_MEMORY_BYTES = 16 * MIB;
const DEFAULT_MEMORY_BYTES = 512 * MIB;
const OS_SECURITY_BOUNDARY_SCHEMA_VERSION = 1;

const MEMORY_UNITS = Object.freeze({
  B: 1,
  KB: 1000,
  MB: 1000 ** 2,
  GB: 1000 ** 3,
  TB: 1000 ** 4,
  KIB: 1024,
  MIB: 1024 ** 2,
  GIB: 1024 ** 3,
  TIB: 1024 ** 4
});

export class ContainmentPolicyError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ContainmentPolicyError";
    this.code = code;
  }
}

function readRecord(value, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ContainmentPolicyError("INVALID_POLICY", label + " must be a plain object");
  }

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new ContainmentPolicyError("INVALID_POLICY", label + " must be a plain object");
  }

  const output = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") {
      throw new ContainmentPolicyError("UNSUPPORTED_POLICY_FIELD", label + " contains an unsupported field");
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, "value")) {
      throw new ContainmentPolicyError("ACCESSOR_NOT_ALLOWED", label + " cannot contain getters or setters");
    }
    output[key] = descriptor.value;
  }
  return output;
}

function parseMemoryLimit(value) {
  if (Number.isSafeInteger(value)) return value;
  if (typeof value !== "string") {
    throw new ContainmentPolicyError("INVALID_MEMORY_LIMIT", "memoryLimit must be bytes or a size string such as 512MiB");
  }

  const match = /^([1-9][0-9]*)\s*(B|KB|MB|GB|TB|KiB|MiB|GiB|TiB)$/iu.exec(value.trim());
  if (!match) {
    throw new ContainmentPolicyError("INVALID_MEMORY_LIMIT", "memoryLimit must use B, KB, MB, GB, TB, KiB, MiB, GiB or TiB");
  }
  const amount = Number(match[1]);
  const unit = MEMORY_UNITS[match[2].toUpperCase()];
  const bytes = amount * unit;
  if (!Number.isSafeInteger(bytes)) {
    throw new ContainmentPolicyError("INVALID_MEMORY_LIMIT", "memoryLimit exceeds the safe integer range");
  }
  return bytes;
}

function normalizeMemoryLimit(value) {
  const bytes = parseMemoryLimit(value);
  if (!Number.isSafeInteger(bytes) || bytes < MIN_MEMORY_BYTES || bytes > MAX_MEMORY_BYTES) {
    throw new ContainmentPolicyError(
      "INVALID_MEMORY_LIMIT",
      "memoryLimit must be between 16 MiB and 1 TiB"
    );
  }
  return bytes;
}

/**
 * Creates the versioned, platform-neutral resource policy consumed by the
 * Phase 5 containment adapters. This function is deterministic and performs
 * no host inspection, process creation, filesystem access or OS mutation.
 *
 * memoryLimit accepts bytes or a size string (for example, "512MiB").
 * cpuLimit is a percentage from 1 to 100; processLimit is a positive count.
 */
export function createContainmentPolicy(options = {}) {
  const config = readRecord(options, "containment policy");
  const allowedKeys = new Set([
    "required",
    "allowUncontainedFallback",
    "requireOsSecurityBoundary",
    "osSecurityBoundaryVersion",
    "osSecurityBoundaryRuntimePaths",
    "memoryLimit",
    "cpuLimit",
    "processLimit"
  ]);

  for (const key of Object.keys(config)) {
    if (!allowedKeys.has(key)) {
      throw new ContainmentPolicyError("UNSUPPORTED_POLICY_FIELD", "containment policy contains an unsupported field: " + key);
    }
  }

  const required = config.required ?? false;
  const allowUncontainedFallback = config.allowUncontainedFallback ?? false;
  const requireOsSecurityBoundary = config.requireOsSecurityBoundary ?? false;
  const osSecurityBoundaryVersion = config.osSecurityBoundaryVersion ?? OS_SECURITY_BOUNDARY_SCHEMA_VERSION;
  const runtimePathsInput = config.osSecurityBoundaryRuntimePaths ?? [];
  const memoryBytes = normalizeMemoryLimit(config.memoryLimit ?? DEFAULT_MEMORY_BYTES);
  const cpuPercent = config.cpuLimit ?? 50;
  const processCount = config.processLimit ?? 32;

  if (typeof required !== "boolean") {
    throw new ContainmentPolicyError("INVALID_REQUIRED_FLAG", "required must be boolean");
  }
  if (typeof allowUncontainedFallback !== "boolean") {
    throw new ContainmentPolicyError("INVALID_FALLBACK_FLAG", "allowUncontainedFallback must be boolean");
  }
  if (typeof requireOsSecurityBoundary !== "boolean") {
    throw new ContainmentPolicyError("INVALID_OS_SECURITY_BOUNDARY_FLAG", "requireOsSecurityBoundary must be boolean");
  }
  if (requireOsSecurityBoundary && !required) {
    throw new ContainmentPolicyError(
      "OS_SECURITY_BOUNDARY_REQUIRES_REQUIRED_POLICY",
      "an OS security boundary can only be required when resource containment is also required"
    );
  }
  if (!Array.isArray(runtimePathsInput) || runtimePathsInput.length > 32) {
    throw new ContainmentPolicyError(
      "INVALID_OS_SECURITY_BOUNDARY_RUNTIME_PATHS",
      "osSecurityBoundaryRuntimePaths must be an array of at most 32 absolute paths"
    );
  }
  const runtimeReadOnlyPaths = [];
  for (let index = 0; index < runtimePathsInput.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(runtimePathsInput, String(index));
    const candidate = descriptor?.value;
    const normalized = typeof candidate === "string" ? candidate.replaceAll("\\", "/") : "";
    const segments = normalized.split("/").filter(Boolean);
    const reservedRoot = segments[0]?.toLowerCase();
    if (!descriptor || !Object.hasOwn(descriptor, "value") || descriptor.enumerable !== true ||
        typeof candidate !== "string" || candidate.length > 1024 ||
        candidate.startsWith("//") ||
        !(candidate.startsWith("/") || /^[A-Za-z]:[\\/]/u.test(candidate)) ||
        /^[A-Za-z]:[\\/]*$/u.test(candidate) ||
        normalized.includes("\0") || normalized.includes("\n") || normalized.includes("\r") ||
        segments.includes("..") || segments.length < 2 ||
        ["etc", "proc", "sys", "dev", "run", "var", "home", "root", "tmp", "mnt", "media", "boot", "srv"].includes(reservedRoot)) {
      throw new ContainmentPolicyError(
        "INVALID_OS_SECURITY_BOUNDARY_RUNTIME_PATHS",
        "runtime allowlist entries must be explicit absolute paths outside reserved system interfaces"
      );
    }
    if (!runtimeReadOnlyPaths.includes(candidate)) runtimeReadOnlyPaths.push(candidate);
  }
  if (!requireOsSecurityBoundary && runtimeReadOnlyPaths.length > 0) {
    throw new ContainmentPolicyError(
      "OS_SECURITY_BOUNDARY_PATHS_REQUIRE_STRICT_POLICY",
      "runtime allowlist paths can only be supplied when OS security isolation is required"
    );
  }
  if (requireOsSecurityBoundary &&
      (!Number.isSafeInteger(osSecurityBoundaryVersion) ||
       osSecurityBoundaryVersion !== OS_SECURITY_BOUNDARY_SCHEMA_VERSION)) {
    throw new ContainmentPolicyError(
      "UNSUPPORTED_OS_SECURITY_BOUNDARY_VERSION",
      "the requested OS security-boundary policy version is not supported"
    );
  }
  if (required && allowUncontainedFallback) {
    throw new ContainmentPolicyError(
      "CONFLICTING_CONTAINMENT_POLICY",
      "required containment cannot allow an uncontained fallback"
    );
  }
  if (!Number.isSafeInteger(cpuPercent) || cpuPercent < 1 || cpuPercent > 100) {
    throw new ContainmentPolicyError("INVALID_CPU_LIMIT", "cpuLimit must be an integer from 1 to 100");
  }
  if (!Number.isSafeInteger(processCount) || processCount < 1 || processCount > 65535) {
    throw new ContainmentPolicyError("INVALID_PROCESS_LIMIT", "processLimit must be an integer from 1 to 65535");
  }

  return Object.freeze({
    schemaVersion: 1,
    required,
    allowUncontainedFallback,
    requireOsSecurityBoundary,
    ...(requireOsSecurityBoundary ? {
      osSecurityBoundary: Object.freeze({
        schema: "jb.expert-qa.os-security-boundary/v1",
        version: OS_SECURITY_BOUNDARY_SCHEMA_VERSION,
        identity: "unprivileged-user-namespace",
        filesystem: "read-only-runtime-and-module-root-with-private-scratch",
        network: "default-deny",
        process: "isolated-pid-namespace",
        runtimeReadOnlyPaths: Object.freeze(runtimeReadOnlyPaths)
      })
    } : {}),
    limits: Object.freeze({
      memoryBytes,
      cpuPercent,
      processCount
    })
  });
}
