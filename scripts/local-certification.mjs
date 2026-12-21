#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { redactSensitiveText } from "../src/core/redaction.js";

const SCRIPT_DIRECTORY = dirname(fileURLToPath(import.meta.url));
export const REPOSITORY_ROOT = resolve(SCRIPT_DIRECTORY, "..");
export const DEFAULT_TASK_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_OUTPUT_TAIL = 6000;

const CORE_TASKS = [
  {
    id: "root-regression",
      evidenceMode: "tap",
    title: "Syntax and root regression suite",
    npmScript: "check",
    timeoutMs: 20 * 60 * 1000
  },
  {
    id: "package-distributions",
    evidenceMode: "exit-code",
    title: "Independent package distribution boundaries",
    npmScript: "test:package-distributions",
    timeoutMs: 5 * 60 * 1000
  },
  {
    id: "engine-contracts",
      evidenceMode: "tap",
    title: "Shared engine contract tests",
    npmScript: "test:engine-contracts",
    timeoutMs: 5 * 60 * 1000
  },
  {
    id: "autonomous-execution",
      evidenceMode: "tap",
    title: "Policy-bounded autonomous execution and audit ledger tests",
    npmScript: "test:autonomous-execution",
    timeoutMs: 5 * 60 * 1000
  },
  {
    id: "threat-lab",
      evidenceMode: "tap",
    title: "Threat Lab safe integration tests",
    npmScript: "test:threat-lab",
    timeoutMs: 10 * 60 * 1000
  }
];

const QUICK_TASKS = [
  {
    id: "qa-flow-contracts",
      evidenceMode: "tap",
    title: "Focused Visual QA, orchestration and certification contracts",
    npmScript: "test:qa-flow",
    timeoutMs: 5 * 60 * 1000
  },
  {
    id: "package-build-smoke",
      evidenceMode: "tap",
    title: "Standalone Expert QA package build and API smoke test",
    npmScript: "test:expert-qa-package-smoke",
    timeoutMs: 8 * 60 * 1000
  }
];

export const LOCAL_CERTIFICATION_PROFILES = Object.freeze({
  quick: Object.freeze(QUICK_TASKS.map((task) => Object.freeze({ ...task }))),
  core: Object.freeze(CORE_TASKS.map((task) => Object.freeze({ ...task }))),
  full: Object.freeze([
    ...CORE_TASKS,
    {
      id: "security-guard",
      evidenceMode: "tap",
      title: "Security Guard regression suite",
      npmScript: "test:security-guard",
      timeoutMs: 15 * 60 * 1000
    },
    {
      id: "resilience-engine",
      evidenceMode: "tap",
      title: "Resilience Engine regression suite",
      npmScript: "test:resilience-engine",
      timeoutMs: 10 * 60 * 1000
    },
    {
      id: "internationalization",
      evidenceMode: "tap",
      title: "Language, Localization and Currency regression suites",
      npmScript: "test:internationalization",
      timeoutMs: 15 * 60 * 1000
    },
    {
      id: "dead-code-analysis",
      evidenceMode: "tap",
      title: "Static dead-code analysis regression tests",
      npmScript: "test:dead-code",
      timeoutMs: 5 * 60 * 1000
    },
    {
      id: "project-audit-impact",
      evidenceMode: "tap",
      title: "Project Auditor impact graph and planner contracts",
      npmScript: "test:change-impact",
      timeoutMs: 5 * 60 * 1000
    },
    {
      id: "project-audit-e2e",
      evidenceMode: "tap",
      title: "Project Auditor end-to-end coverage and recovery",
      npmScript: "test:project-audit-e2e",
      timeoutMs: 5 * 60 * 1000
    },
    {
      id: "visual-qa-contracts",
      evidenceMode: "tap",
      title: "Five-level Visual QA and design intelligence contracts",
      npmScript: "test:qa-flow",
      timeoutMs: 8 * 60 * 1000
    },
    {
      id: "visual-leakage-guard",
      evidenceMode: "tap",
      title: "Visual surface leakage and obstruction guard",
      npmScript: "test:visual-leakage",
      timeoutMs: 5 * 60 * 1000
    },
    {
      id: "local-certification-contracts",
      evidenceMode: "tap",
      title: "Incremental planner and local certification contracts",
      npmScript: "test:incremental-certification",
      timeoutMs: 5 * 60 * 1000
    }
  ].map((task) => Object.freeze({ ...task })))
});

const EXPECTED_PROFILE_NAMES = Object.freeze(["quick", "core", "full"]);
const CERTIFICATION_TASK_FIELDS = new Set(["id", "title", "npmScript", "timeoutMs", "evidenceMode"]);
const NPM_SCRIPT_NAME = /^[a-z][a-z0-9:-]{0,127}$/u;
const TASK_ID = /^[a-z][a-z0-9-]{1,63}$/u;

function isPlainRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function validateCertificationProfiles(profiles = LOCAL_CERTIFICATION_PROFILES) {
  const errors = [];
  if (!isPlainRecord(profiles)) {
    return Object.freeze({ valid: false, errors: Object.freeze(["profiles must be a plain object"]) });
  }

  const names = Object.keys(profiles);
  if (names.length !== EXPECTED_PROFILE_NAMES.length ||
      EXPECTED_PROFILE_NAMES.some((name) => !Object.hasOwn(profiles, name))) {
    errors.push("profiles must define exactly quick, core and full");
  }

  for (const name of EXPECTED_PROFILE_NAMES) {
    const tasks = profiles[name];
    if (!Array.isArray(tasks) || tasks.length === 0) {
      errors.push(name + " profile must contain at least one task");
      continue;
    }
    const taskIds = new Set();
    const npmScripts = new Set();
    for (const [index, task] of tasks.entries()) {
      const location = name + "[" + index + "]";
      if (!isPlainRecord(task)) {
        errors.push(location + " must be a plain task object");
        continue;
      }
      const keys = Object.keys(task);
      if (keys.some((key) => !CERTIFICATION_TASK_FIELDS.has(key)) ||
          [...CERTIFICATION_TASK_FIELDS].some((key) => !Object.hasOwn(task, key))) {
        errors.push(location + " must contain exactly id, title, npmScript, timeoutMs and evidenceMode");
      }
      if (typeof task.id !== "string" || !TASK_ID.test(task.id)) {
        errors.push(location + ".id is invalid");
      } else if (taskIds.has(task.id)) {
        errors.push(location + ".id is duplicated: " + task.id);
      } else {
        taskIds.add(task.id);
      }
      if (typeof task.title !== "string" || !task.title.trim() || task.title.length > 160) {
        errors.push(location + ".title must be a non-empty string up to 160 characters");
      }
      if (typeof task.npmScript !== "string" || !NPM_SCRIPT_NAME.test(task.npmScript)) {
        errors.push(location + ".npmScript is invalid");
      } else if (npmScripts.has(task.npmScript)) {
        errors.push(location + ".npmScript is duplicated: " + task.npmScript);
      } else {
        npmScripts.add(task.npmScript);
      }
      if (!Number.isSafeInteger(task.timeoutMs) || task.timeoutMs < 1000 || task.timeoutMs > 60 * 60 * 1000) {
        errors.push(location + ".timeoutMs must be an integer between 1000 and 3600000");
      }
      if (!["tap", "exit-code"].includes(task.evidenceMode)) {
        errors.push(location + ".evidenceMode must be tap or exit-code");
      }
    }
  }

  if (Array.isArray(profiles.core) && Array.isArray(profiles.full)) {
    const fullById = new Map(profiles.full
      .filter((task) => isPlainRecord(task) && typeof task.id === "string")
      .map((task) => [task.id, task]));
    for (const task of profiles.core) {
      if (!isPlainRecord(task) || typeof task.id !== "string") continue;
      const fullTask = fullById.get(task.id);
      if (!fullTask || fullTask.title !== task.title ||
          fullTask.npmScript !== task.npmScript || fullTask.timeoutMs !== task.timeoutMs ||
          fullTask.evidenceMode !== task.evidenceMode) {
        errors.push("full profile must include the core task unchanged: " + task.id);
      }
    }
  }

  return Object.freeze({ valid: errors.length === 0, errors: Object.freeze(errors) });
}

export function validateProfileScriptReferences(tasks, scripts) {
  const errors = [];
  if (!Array.isArray(tasks)) {
    return Object.freeze({ valid: false, errors: Object.freeze(["tasks must be an array"]) });
  }
  if (!isPlainRecord(scripts)) {
    return Object.freeze({ valid: false, errors: Object.freeze(["package.json scripts must be a plain object"]) });
  }
  for (const [index, task] of tasks.entries()) {
    const name = task?.npmScript;
    if (typeof name !== "string" || !Object.hasOwn(scripts, name) ||
        typeof scripts[name] !== "string" || !scripts[name].trim()) {
      errors.push("task[" + index + "] references a missing npm script: " + String(name));
    }
  }
  return Object.freeze({ valid: errors.length === 0, errors: Object.freeze(errors) });
}

export function parseRunnerArgs(args = []) {
  const options = new Map();
  for (const token of args) {
    if (token === "--help" || token === "-h") {
      if (options.has("--help")) throw new TypeError("--help may only be supplied once");
      options.set("--help", true);
      continue;
    }
    const match = /^(--profile|--report-dir|--timeout-ms|--task)=(.*)$/.exec(token);
    if (!match) throw new TypeError("Unknown option: " + token);
    const [, key, value] = match;
    if (!value.trim()) throw new TypeError(key + " requires a non-empty value");
    if (key === "--task") {
      const tasks = options.get(key) ?? [];
      if (tasks.includes(value.trim())) throw new TypeError("--task values must be unique");
      tasks.push(value.trim());
      options.set(key, tasks);
      continue;
    }
    if (options.has(key)) throw new TypeError(key + " may only be supplied once");
    options.set(key, value.trim());
  }

  const profile = options.get("--profile") ?? "core";
  if (!Object.hasOwn(LOCAL_CERTIFICATION_PROFILES, profile)) {
    throw new TypeError("--profile must be quick, core or full");
  }
  const timeoutMs = options.has("--timeout-ms") ? Number(options.get("--timeout-ms")) : null;
  if (timeoutMs !== null && (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60 * 60 * 1000)) {
    throw new TypeError("--timeout-ms must be an integer between 1000 and 3600000");
  }

  return Object.freeze({
    help: options.has("--help"),
    profile,
    taskIds: options.get("--task") ?? null,
    reportDirectory: resolve(options.get("--report-dir") ?? ".jb-expert-qa/certification"),
    timeoutMs
  });
}

const TAP_SUMMARY_LINE = /^\s*(?:#|ℹ)\s+(?:tests|pass|fail|cancelled|skipped|todo)\s+\d+\s*$/u;
const TAP_TESTS_LINE = /^\s*(?:#|ℹ)\s+tests\s+(\d+)\s*$/u;
const TAP_FIELD_LINE = /^\s*(?:#|ℹ)\s+(pass|fail|cancelled|skipped|todo)\s+(\d+)\s*$/u;
const MAX_TAP_SUMMARY_LINES = 2000;

export function parseNodeTestSummary(output = "") {
  if (typeof output !== "string") throw new TypeError("output must be a string");
  const summaries = [];
  let current = null;
  const finishCurrent = () => {
    if (current) summaries.push(current);
    current = null;
  };

  for (const line of output.split(/\r?\n/u)) {
    const testsMatch = TAP_TESTS_LINE.exec(line);
    if (testsMatch) {
      finishCurrent();
      current = {
        tests: Number(testsMatch[1]),
        fields: Object.create(null),
        invalid: !Number.isSafeInteger(Number(testsMatch[1]))
      };
      continue;
    }
    const fieldMatch = TAP_FIELD_LINE.exec(line);
    if (!fieldMatch || !current) continue;
    const key = fieldMatch[1];
    const value = Number(fieldMatch[2]);
    if (Object.hasOwn(current.fields, key) || !Number.isSafeInteger(value)) {
      current.invalid = true;
    } else {
      current.fields[key] = value;
    }
  }
  finishCurrent();

  if (summaries.length === 0) {
    return Object.freeze({
      found: false, complete: false, summaryCount: 0,
      tests: 0, passed: 0, failed: 0, skipped: 0, cancelled: 0, todo: 0
    });
  }

  let complete = true;
  const totals = { tests: 0, passed: 0, failed: 0, skipped: 0, cancelled: 0, todo: 0 };
  for (const summary of summaries) {
    const fields = summary.fields;
    const hasRequired = ["pass", "fail", "cancelled", "skipped", "todo"].every((key) => Number.isSafeInteger(fields[key]));
    const cancelled = fields.cancelled ?? 0;
    const todo = fields.todo ?? 0;
    const valuesValid = Number.isSafeInteger(summary.tests) && summary.tests >= 0 &&
      Object.values(fields).every((value) => Number.isSafeInteger(value) && value >= 0) &&
      (fields.pass ?? 0) + (fields.fail ?? 0) + (fields.skipped ?? 0) + cancelled + todo === summary.tests;
    if (summary.invalid || !hasRequired || !valuesValid || summary.tests === 0) complete = false;
    totals.tests += summary.tests;
    totals.passed += fields.pass ?? 0;
    totals.failed += fields.fail ?? 0;
    totals.skipped += fields.skipped ?? 0;
    totals.cancelled += cancelled;
    totals.todo += todo;
  }
  return Object.freeze({
    found: true,
    complete,
    summaryCount: summaries.length,
    ...totals
  });
}

function createNodeTestSummaryCollector() {
  const streams = {
    stdout: { pending: "", lines: [], truncated: false },
    stderr: { pending: "", lines: [], truncated: false }
  };
  function appendLine(state, line) {
    if (!TAP_SUMMARY_LINE.test(line)) return;
    if (state.lines.length >= MAX_TAP_SUMMARY_LINES) {
      state.truncated = true;
      return;
    }
    state.lines.push(line.trim());
  }
  function push(streamName, chunk) {
    const state = streams[streamName];
    if (!state) return;
    const lines = (state.pending + chunk.toString("utf8")).split(/\r?\n/u);
    state.pending = lines.pop() ?? "";
    for (const line of lines) appendLine(state, line);
    if (state.pending.length > 4096) state.pending = "";
  }
  function result() {
    const parsed = [];
    for (const state of Object.values(streams)) {
      appendLine(state, state.pending);
      state.pending = "";
      if (state.lines.length) parsed.push(parseNodeTestSummary(state.lines.join("\n")));
    }
    const found = parsed.length > 0;
    return Object.freeze({
      found,
      complete: found && parsed.every((summary) => summary.complete) &&
        Object.values(streams).every((state) => !state.truncated),
      summaryCount: parsed.reduce((sum, summary) => sum + summary.summaryCount, 0),
      tests: parsed.reduce((sum, summary) => sum + summary.tests, 0),
      passed: parsed.reduce((sum, summary) => sum + summary.passed, 0),
      failed: parsed.reduce((sum, summary) => sum + summary.failed, 0),
      skipped: parsed.reduce((sum, summary) => sum + summary.skipped, 0),
      cancelled: parsed.reduce((sum, summary) => sum + summary.cancelled, 0),
      todo: parsed.reduce((sum, summary) => sum + summary.todo, 0)
    });
  }
  return Object.freeze({ push, result });
}

function terminateProcessTree(child, signal) {
  if (!child || child.exitCode !== null) return;
  if (process.platform !== "win32" && Number.isInteger(child.pid)) {
    try {
      // POSIX detached children lead their own process group; terminate npm and its test descendants.
      process.kill(-child.pid, signal);
      return;
    } catch (error) {
      if (error?.code !== "ESRCH" && error?.code !== "EPERM") {
        try { child.kill(signal); } catch { /* best-effort termination */ }
        return;
      }
    }
  }
  if (process.platform === "win32" && Number.isInteger(child.pid)) {
    try {
      const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore"
      });
      killer.unref?.();
    } catch {
      // Fall through to the direct child termination below.
    }
  }
  try { child.kill(signal); } catch { /* best-effort termination */ }
}

export function runProcess({ command, args = [], cwd = REPOSITORY_ROOT, timeoutMs = DEFAULT_TASK_TIMEOUT_MS, spawnProcess = spawn, shell = false }) {
  if (typeof command !== "string" || !command.trim()) throw new TypeError("command must be a non-empty string");
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== "string")) throw new TypeError("args must be an array of strings");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new TypeError("timeoutMs must be a positive integer");

  return new Promise((resolveResult) => {
    const startedAt = new Date();
    const start = Date.now();
    let output = "";
    let outputTruncated = false;
    const testSummaryCollector = createNodeTestSummaryCollector();
    let timedOut = false;
    let launchError = null;
    let settled = false;
    let timeoutHandle;
    let forceKillHandle;
    let child;

    const finish = (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutHandle);
      clearTimeout(forceKillHandle);
      const status = timedOut ? "TIMEOUT" : launchError || code !== 0 ? "FAIL" : "PASS";
      const safeOutput = redactSensitiveText(output);
      if (safeOutput && process.env.JB_QA_LOCAL_QUIET !== "1") {
        (status === "PASS" ? process.stdout : process.stderr).write(safeOutput + (safeOutput.endsWith("\n") ? "" : "\n"));
      }
      resolveResult(Object.freeze({
        status,
        exitCode: Number.isInteger(code) ? code : null,
        signal: signal ?? null,
        startedAt: startedAt.toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - start,
        error: launchError ? redactSensitiveText(launchError.message ?? String(launchError)) : null,
        outputTail: safeOutput,
        outputTruncated,
        testSummary: testSummaryCollector.result()
      }));
    };

    try {
      child = spawnProcess(command, args, {
        cwd,
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        detached: process.platform !== "win32",
        shell
      });
    } catch (error) {
      launchError = error;
      finish(null, null);
      return;
    }

    const captureOutput = (streamName, chunk) => {
      const next = output + chunk.toString("utf8");
      if (next.length > MAX_OUTPUT_TAIL) {
        output = next.slice(-MAX_OUTPUT_TAIL);
        outputTruncated = true;
      } else {
        output = next;
      }
      testSummaryCollector.push(streamName, chunk);
    };
    child.stdout?.on("data", (chunk) => captureOutput("stdout", chunk));
    child.stderr?.on("data", (chunk) => captureOutput("stderr", chunk));
    child.once("error", (error) => {
      launchError = error;
      finish(null, null);
    });
    child.once("close", (code, signal) => finish(code, signal));

    timeoutHandle = setTimeout(() => {
      timedOut = true;
      terminateProcessTree(child, "SIGTERM");
      forceKillHandle = setTimeout(() => {
        terminateProcessTree(child, "SIGKILL");
      }, 2000);
    }, timeoutMs);
  });
}

function npmInvocation(npmScript) {
  const npmExecPath = process.env.npm_execpath;
  if (npmExecPath) {
    return { command: process.execPath, args: [npmExecPath, "run", npmScript] };
  }
  if (process.platform === "win32") {
    // Only the fixed, repository-owned allowlisted script names reach this fallback.
    return { command: "npm.cmd", args: ["run", npmScript], shell: true };
  }
  return { command: "npm", args: ["run", npmScript] };
}

export function parseNodeTestSkips(output = "") {
  if (typeof output !== "string") throw new TypeError("output must be a string");
  const matches = [...output.matchAll(/^\s*(?:#|ℹ)\s+skipped\s+(\d+)\s*$/gm)];
  return matches.reduce((total, match) => total + Number(match[1]), 0);
}

function summarizeResults(checks) {
  const summary = {
    total: checks.length,
    passed: 0,
    partial: 0,
    failed: 0,
    timedOut: 0,
    skipped: 0,
    testCases: 0,
    testsPassed: 0,
    testFailures: 0,
    testSkips: 0,
    testCancellations: 0,
    testTodos: 0,
    incompleteTestEvidence: 0
  };
  for (const check of checks) {
    const evidence = check.testSummary;
    if (check.evidenceMode === "tap") {
      if (!evidence?.found || !evidence.complete) summary.incompleteTestEvidence += 1;
      if (evidence?.found) {
        summary.testCases += evidence.tests;
        summary.testsPassed += evidence.passed;
        summary.testFailures += evidence.failed;
        summary.testSkips += evidence.skipped;
        summary.testCancellations += evidence.cancelled;
        summary.testTodos += evidence.todo;
      }
    }
    if (check.status === "PASS") summary.passed += 1;
    else if (check.status === "PARTIAL") summary.partial += 1;
    else if (check.status === "TIMEOUT") summary.timedOut += 1;
    else if (check.status === "SKIPPED") summary.skipped += 1;
    else summary.failed += 1;
  }
  return Object.freeze(summary);
}

export function renderMarkdownReport(report) {
  const lines = [
    "# JB Expert QA — Local Certification",
    "",
    "- **Result:** " + report.result,
    "- **Profile:** " + report.profile,
    "- **Scope:** " + (report.certificationScope ?? "PROFILE"),
    "- **Integral certification:** " + (report.integralCertification === true ? "YES" : "NO"),
    "- **Version:** " + report.engineVersion,
    "- **Node:** " + report.runtime.node,
    "- **Platform:** " + report.runtime.platform + " (" + report.runtime.arch + ")",
    "- **Started:** " + report.startedAt,
    "- **Completed:** " + report.completedAt,
    "- **Duration:** " + report.durationMs + " ms",
    "",
    "## Summary",
    "",
    "- Total checks: " + report.summary.total,
    "- Passed: " + report.summary.passed,
    "- Partially passed: " + report.summary.partial,
    "- Failed: " + report.summary.failed,
    "- Timed out: " + report.summary.timedOut,
    "- Skipped checks: " + report.summary.skipped,
    "- Node test cases observed: " + report.summary.testCases,
    "- Node test cases passed: " + report.summary.testsPassed,
    "- Node test failures: " + report.summary.testFailures,
    "- Node test cases skipped: " + report.summary.testSkips,
    "- Node test cancellations: " + report.summary.testCancellations,
    "- Node test TODO cases: " + report.summary.testTodos,
    "- Checks with incomplete TAP evidence: " + report.summary.incompleteTestEvidence,
    "",
    "## Checks",
    "",
    "| Check | Status | Test evidence | Duration | Exit code |",
    "| --- | --- | --- | ---: | ---: |"
  ];
  for (const check of report.checks) {
    const evidence = check.evidenceMode === "tap"
      ? (check.testSummary?.found
        ? check.testSummary.tests + " tests / " + check.testSummary.skipped + " skipped" +
          (check.outputTruncated ? " (output tail truncated; TAP counters tracked separately)" : "")
        : "TAP summary missing")
      : "exit code";
    lines.push("| " + check.title + " | **" + check.status + "** | " + evidence + " | " + check.durationMs + " ms | " + (check.exitCode ?? "—") + " |");
  }
  if (report.notIncluded?.length) {
    lines.push("", "## Not included in this profile", "");
    for (const item of report.notIncluded) lines.push("- " + item.title + " (" + item.npmScript + ")");
  }
  lines.push("", "## Coverage limitations", "");
  for (const limitation of report.coverageLimitations ?? []) lines.push("- " + limitation);
  lines.push("", "## Execution boundary", "", "This report was generated by the local runner. It does not require GitHub Actions, does not call GitHub APIs, and does not deploy or modify external infrastructure.", "");
  return lines.join("\n");
}

export async function runLocalCertification({
  profile = "core",
  taskIds = null,
  cwd = REPOSITORY_ROOT,
  reportDirectory = resolve(cwd, ".jb-expert-qa/certification"),
  timeoutMs = null,
  runTask = runProcess,
  writeReports = true
} = {}) {
  if (!Object.hasOwn(LOCAL_CERTIFICATION_PROFILES, profile)) {
    throw new TypeError("profile must be quick, core or full");
  }
  const packageJson = JSON.parse(await readFile(resolve(cwd, "package.json"), "utf8"));
  if (packageJson.name !== "jb-expert-qa") throw new Error("Local certification must run from the JB-Expert-QA repository root");
  const nodeMajor = Number(process.versions.node.split(".")[0]);
  if (nodeMajor < 22) throw new Error("JB Expert QA local certification requires Node.js 22 or newer");

  const profileValidation = validateCertificationProfiles();
  if (!profileValidation.valid) {
    throw new Error("Invalid local certification profile contract: " + profileValidation.errors.join("; "));
  }
  const profileTasks = LOCAL_CERTIFICATION_PROFILES[profile];
  if (taskIds !== null && (!Array.isArray(taskIds) || taskIds.length === 0 ||
      taskIds.some((id) => typeof id !== "string" || !id.trim()) ||
      new Set(taskIds).size !== taskIds.length)) {
    throw new TypeError("taskIds must be null or a non-empty array of unique task IDs");
  }
  const taskLookup = new Map(profileTasks.map((task) => [task.id, task]));
  if (taskIds !== null) {
    const unknown = taskIds.filter((id) => !taskLookup.has(id));
    if (unknown.length) throw new TypeError("Unknown task ID(s) for profile " + profile + ": " + unknown.join(", "));
  }
  const tasks = taskIds === null ? profileTasks : taskIds.map((id) => taskLookup.get(id));
  const scriptValidation = validateProfileScriptReferences(tasks, packageJson.scripts);
  if (!scriptValidation.valid) {
    throw new Error("Local certification preflight failed: " + scriptValidation.errors.join("; "));
  }

  const startedAt = new Date();
  const started = Date.now();
  const checks = [];

  for (const task of tasks) {
    console.log("\n[JB Expert QA] " + task.title);
    const invocation = npmInvocation(task.npmScript);
    const outcome = await runTask({
      ...invocation,
      cwd,
      timeoutMs: timeoutMs ?? task.timeoutMs,
      taskId: task.id,
      evidenceMode: task.evidenceMode
    });
    if (!isPlainRecord(outcome) || !["PASS", "FAIL", "TIMEOUT"].includes(outcome.status)) {
      throw new TypeError("Local certification task returned an invalid process outcome: " + task.id);
    }
    const testSummary = task.evidenceMode === "tap"
      ? (outcome.testSummary ?? parseNodeTestSummary(outcome.outputTail ?? ""))
      : null;
    const skippedTests = testSummary?.found
      ? testSummary.skipped
      : task.evidenceMode === "tap" ? parseNodeTestSkips(outcome.outputTail ?? "") : 0;
    let status = outcome.status;
    let evidenceReason = null;
    if (status === "PASS" && task.evidenceMode === "tap") {
      if (!testSummary?.found || !testSummary.complete) {
        status = "PARTIAL";
        evidenceReason = "TAP test summary is missing or incomplete";
      } else if (testSummary.failed > 0) {
        status = "FAIL";
        evidenceReason = "TAP summary reports failed test cases despite a successful process exit";
      } else if (testSummary.tests === 0) {
        status = "PARTIAL";
        evidenceReason = "TAP summary reports no executed test cases";
      } else if (testSummary.cancelled > 0 || testSummary.todo > 0) {
        status = "PARTIAL";
        evidenceReason = "TAP summary reports cancelled or TODO test cases";
      } else if (testSummary.skipped > 0) {
        status = "PARTIAL";
        evidenceReason = "TAP summary reports skipped test cases";
      }
    }
    const check = Object.freeze({
      id: task.id,
      title: task.title,
      npmScript: task.npmScript,
      evidenceMode: task.evidenceMode,
      ...outcome,
      testSummary,
      evidenceReason,
      status,
      skippedTests
    });
    checks.push(check);
    console.log("[JB Expert QA] " + task.id + ": " + status +
      (evidenceReason ? " (" + evidenceReason + ")" : ""));
  }

  const completedAt = new Date();
  const summary = summarizeResults(checks);
  const selectedIds = new Set(tasks.map((task) => task.id));
  const notIncluded = LOCAL_CERTIFICATION_PROFILES.full.filter((task) => !selectedIds.has(task.id));
  const coverageLimitations = Object.freeze([
    ...(profile === "quick" ? ["The quick profile is a focused development smoke check, not an integral engine certification."] : []),
    "Runs only on the current operating system and Node.js version; it does not reproduce GitHub-hosted OS/version matrices.",
    "Tasks marked tap require a complete Node.js TAP summary with at least one executed test; missing, malformed, failed, skipped, cancelled or TODO test evidence cannot be reported as PASS.",
    "Tasks marked exit-code intentionally validate a bounded command rather than a Node.js test suite; their result is based on the process exit code.",
    "Browser binaries are not installed by this runner. Install the required Playwright browser separately before running browser-dependent test commands.",
    "No live production targets, deployments, Cloudflare resources, or external accounts are accessed."
  ]);
  const report = Object.freeze({
    schemaVersion: 1,
    engine: "JB Expert QA Local Certification",
    engineVersion: packageJson.version,
    profile,
    certificationScope: taskIds === null ? (profile === "full" ? "INTEGRAL" : "PROFILE") : "SELECTIVE",
    integralCertification: taskIds === null && profile === "full",
    selectedTaskIds: Object.freeze(tasks.map((task) => task.id)),
    result: summary.failed > 0 || summary.timedOut > 0 ? "FAILED" :
      summary.partial > 0 || summary.skipped > 0 ? "PARTIAL" : "PASSED",
    runtime: Object.freeze({ node: process.version, platform: process.platform, arch: process.arch }),
    startedAt: startedAt.toISOString(),
    completedAt: completedAt.toISOString(),
    durationMs: Date.now() - started,
    summary,
    notIncluded: Object.freeze(notIncluded.map((task) => Object.freeze({ id: task.id, title: task.title, npmScript: task.npmScript }))),
    coverageLimitations,
    checks: Object.freeze(checks)
  });

  if (writeReports) {
    const stamp = completedAt.toISOString().replace(/[:.]/g, "-");
    await mkdir(reportDirectory, { recursive: true });
    const jsonPath = resolve(reportDirectory, "local-certification-" + stamp + ".json");
    const markdownPath = resolve(reportDirectory, "local-certification-" + stamp + ".md");
    await writeFile(jsonPath, JSON.stringify(report, null, 2) + "\n", "utf8");
    await writeFile(markdownPath, renderMarkdownReport(report) + "\n", "utf8");
    console.log("\nJSON report: " + jsonPath);
    console.log("Markdown report: " + markdownPath);
  }

  console.log("\n[JB Expert QA] " + report.result + " — " + summary.passed + "/" + summary.total + " checks passed" +
    (summary.testSkips ? "; " + summary.testSkips + " individual tests skipped" : ""));
  return report;
}

export function printHelp() {
  console.log([
    "JB Expert QA — local certification runner",
    "",
    "Usage:",
    "  npm run qa:local:quick",
    "  npm run qa:local",
    "  npm run qa:local:full",
    "  node scripts/local-certification.mjs --profile=quick|core|full [--task=TASK_ID ...] [--report-dir=PATH] [--timeout-ms=MS]",
    "",
    "Profiles:",
    "  quick Focused Visual QA/orchestration contracts and standalone package build/API smoke checks",
    "  core  Root regression, package distribution, engine contracts, autonomous execution and Threat Lab",
    "  full  Core plus engine regression, Project Auditor, Visual QA, leakage guard and certification contracts",
    "  --task selects a non-empty subset; a selective PASS is not integral certification.",
    "",
    "The runner is local-first. It does not call GitHub APIs, GitHub Actions, Cloudflare, or deployment services.",
    "Dependencies must already be installed; install them separately with npm ci."
  ].join("\n"));
}

async function main(args) {
  const options = parseRunnerArgs(args);
  if (options.help) {
    printHelp();
    return 0;
  }
  const report = await runLocalCertification({
    profile: options.profile,
    taskIds: options.taskIds,
    reportDirectory: options.reportDirectory,
    timeoutMs: options.timeoutMs
  });
  return report.result === "PASSED" ? 0 : 1;
}

const isDirectExecution = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isDirectExecution) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    console.error("[JB Expert QA] " + redactSensitiveText(error instanceof Error ? error.message : String(error)));
    process.exitCode = 2;
  });
}
