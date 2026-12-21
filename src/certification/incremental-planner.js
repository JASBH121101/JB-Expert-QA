import path from "node:path";

const DEFAULT_MAX_CHANGED_FILES = 100;
const SHA_PATTERN = /^[a-f0-9]{7,64}$/i;

function normalizePath(value) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError("changed file paths must be non-empty strings");
  const raw = value.trim().replace(/\\/g, "/");
  if (/^[a-z]:\//i.test(raw) || path.posix.isAbsolute(raw)) throw new TypeError("changed file paths must be project-relative");
  const normalized = path.posix.normalize(raw.replace(/^\.\//, ""));
  if (!normalized || normalized === "." || normalized === ".." || normalized.startsWith("../")) {
    throw new TypeError("changed file paths must stay inside the project root");
  }
  return normalized;
}

function globToRegExp(pattern) {
  if (typeof pattern !== "string" || !pattern.trim()) throw new TypeError("path patterns must be non-empty strings");
  const normalized = pattern.replace(/\\/g, "/").replace(/^\.\//, "");
  let expression = "^";
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index];
    if (char === "*" && normalized[index + 1] === "*") {
      index += 1;
      if (normalized[index + 1] === "/") {
        index += 1;
        expression += "(?:.*/)?";
      } else {
        expression += ".*";
      }
    } else if (char === "*") {
      expression += "[^/]*";
    } else if (char === "?") {
      expression += "[^/]";
    } else {
      expression += char.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
    }
  }
  return new RegExp(expression + "$", "u");
}

function matchesAny(filePath, patterns) {
  return patterns.some((pattern) => globToRegExp(pattern).test(filePath));
}

function validateMap(map, fullTaskIds) {
  if (!map || typeof map !== "object" || Array.isArray(map)) throw new TypeError("incremental map must be an object");
  if (!Number.isSafeInteger(map.version) || map.version < 1) throw new TypeError("incremental map requires a positive integer version");
  if (!Array.isArray(map.components) || !map.components.length) throw new TypeError("incremental map requires components");
  if (!Array.isArray(map.alwaysFullPatterns) || map.alwaysFullPatterns.some((pattern) => typeof pattern !== "string" || !pattern.trim())) {
    throw new TypeError("alwaysFullPatterns must contain non-empty string patterns");
  }
  const validTasks = new Set(fullTaskIds);
  const ids = new Set();
  for (const component of map.components) {
    if (!component || typeof component.id !== "string" || !component.id.trim() || ids.has(component.id)) {
      throw new TypeError("component IDs must be unique non-empty strings");
    }
    ids.add(component.id);
    if (!Array.isArray(component.paths) || !component.paths.length ||
        component.paths.some((pattern) => typeof pattern !== "string" || !pattern.trim()) ||
        !Array.isArray(component.tasks) || !component.tasks.length ||
        component.tasks.some((taskId) => typeof taskId !== "string" || !taskId.trim() || !validTasks.has(taskId)) ||
        new Set(component.tasks).size !== component.tasks.length ||
        !Array.isArray(component.dependsOn ?? []) ||
        (component.dependsOn ?? []).some((dependency) => typeof dependency !== "string" || !dependency.trim())) {
      throw new TypeError("each component requires valid paths, known unique tasks and valid dependsOn arrays");
    }
  }
  for (const component of map.components) {
    for (const dependency of component.dependsOn ?? []) {
      if (!ids.has(dependency)) throw new TypeError("unknown component dependency: " + dependency);
      if (dependency === component.id) throw new TypeError("component cannot depend on itself: " + dependency);
    }
  }
  const visiting = new Set();
  const visited = new Set();
  const byId = new Map(map.components.map((component) => [component.id, component]));
  const visit = (id) => {
    if (visiting.has(id)) throw new TypeError("component dependency cycle detected at " + id);
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of byId.get(id).dependsOn ?? []) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of ids) visit(id);
  for (const pattern of [...map.alwaysFullPatterns, ...map.components.flatMap((item) => item.paths)]) globToRegExp(pattern);
}

function fullPlan(changedFiles, impactedFiles, fullTaskIds, reason, version) {
  return Object.freeze({
    version,
    scope: "FULL",
    reason,
    changedFiles: Object.freeze(changedFiles),
    impactedFiles: Object.freeze(impactedFiles),
    affectedComponents: Object.freeze([]),
    selectedTaskIds: Object.freeze([...fullTaskIds]),
    reusedEvidenceAllowed: reason === "complete-impact-map",
    integralCertification: true
  });
}

export function planIncrementalCertification({
  changedFiles,
  impactedFiles = [],
  map,
  fullTaskIds,
  analysisComplete = true,
  maxChangedFiles = DEFAULT_MAX_CHANGED_FILES
} = {}) {
  if (!Array.isArray(changedFiles) || !changedFiles.length) {
    throw new TypeError("at least one changed file is required");
  }
  if (!Array.isArray(fullTaskIds) || !fullTaskIds.length ||
      fullTaskIds.some((id) => typeof id !== "string" || !id.trim()) ||
      new Set(fullTaskIds).size !== fullTaskIds.length) {
    throw new TypeError("fullTaskIds must contain unique non-empty task IDs");
  }
  if (!Number.isSafeInteger(maxChangedFiles) || maxChangedFiles < 1 || maxChangedFiles > 1000) {
    throw new TypeError("maxChangedFiles must be an integer between 1 and 1000");
  }
  if (!Array.isArray(impactedFiles)) throw new TypeError("impactedFiles must be an array of project-relative paths");
  const normalized = [...new Set(changedFiles.map(normalizePath))].sort();
  const normalizedImpacts = [...new Set(impactedFiles.map(normalizePath))].sort();
  let mapVersion = Number.isSafeInteger(map?.version) ? map.version : null;
  if (normalized.length > maxChangedFiles || normalizedImpacts.length > maxChangedFiles * 20) {
    return fullPlan(normalized, normalizedImpacts, fullTaskIds, "impact-path-limit-exceeded", mapVersion);
  }
  if (analysisComplete !== true) return fullPlan(normalized, normalizedImpacts, fullTaskIds, "impact-analysis-incomplete", mapVersion);
  try {
    validateMap(map, fullTaskIds);
  } catch {
    return fullPlan(normalized, normalizedImpacts, fullTaskIds, "impact-map-invalid", mapVersion);
  }
  if (matchesAny(normalized[0], map.alwaysFullPatterns) ||
      normalized.some((filePath) => matchesAny(filePath, map.alwaysFullPatterns))) {
    return fullPlan(normalized, normalizedImpacts, fullTaskIds, "shared-or-global-file-changed", mapVersion);
  }

  const direct = new Set();
  const unmatched = [];
  for (const filePath of [...normalized, ...normalizedImpacts]) {
    const matches = map.components.filter((component) => matchesAny(filePath, component.paths));
    if (!matches.length) unmatched.push(filePath);
    for (const component of matches) direct.add(component.id);
  }
  if (unmatched.some((filePath) => normalized.includes(filePath))) {
    return fullPlan(normalized, normalizedImpacts, fullTaskIds, "unmapped-changed-path", mapVersion);
  }
  if (unmatched.length) {
    return fullPlan(normalized, normalizedImpacts, fullTaskIds, "unmapped-impact-path", mapVersion);
  }

  const byId = new Map(map.components.map((component) => [component.id, component]));
  const affected = new Set(direct);
  let changed = true;
  while (changed) {
    changed = false;
    for (const component of map.components) {
      if (affected.has(component.id)) continue;
      if ((component.dependsOn ?? []).some((dependency) => affected.has(dependency))) {
        affected.add(component.id);
        changed = true;
      }
    }
  }
  const selected = new Set();
  for (const componentId of affected) {
    for (const taskId of byId.get(componentId).tasks) {
      if (!fullTaskIds.includes(taskId)) return fullPlan(normalized, normalizedImpacts, fullTaskIds, "impact-map-references-unknown-task", mapVersion);
      selected.add(taskId);
    }
  }
  if (!selected.size) return fullPlan(normalized, normalizedImpacts, fullTaskIds, "no-safe-selective-tests", mapVersion);
  const selectedTaskIds = fullTaskIds.filter((taskId) => selected.has(taskId));
  return Object.freeze({
    version: mapVersion,
    scope: "SELECTIVE",
    reason: "mapped-direct-and-transitive-dependencies",
    changedFiles: Object.freeze(normalized),
    impactedFiles: Object.freeze(normalizedImpacts),
    affectedComponents: Object.freeze([...affected].sort()),
    selectedTaskIds: Object.freeze(selectedTaskIds),
    reusedEvidenceAllowed: true,
    integralCertification: false
  });
}

export function validateEvidenceRecord(record, {
  taskId,
  fingerprint,
  environmentFingerprint,
  mapVersion
} = {}) {
  if (!record || record.schemaVersion !== 1 || record.status !== "PASS" ||
      record.integralCertification !== false && record.integralCertification !== true ||
      record.taskId !== taskId || record.fingerprint !== fingerprint ||
      record.environmentFingerprint !== environmentFingerprint ||
      record.mapVersion !== mapVersion || typeof record.headSha !== "string" ||
      !SHA_PATTERN.test(record.headSha) || !record.tap ||
      record.tap.found !== true || record.tap.complete !== true ||
      !Number.isSafeInteger(record.tap.tests) || record.tap.tests < 1 ||
      record.tap.passed !== record.tap.tests || record.tap.failed !== 0 ||
      record.tap.skipped !== 0 || record.tap.cancelled !== 0 || record.tap.todo !== 0) {
    return false;
  }
  return true;
}
