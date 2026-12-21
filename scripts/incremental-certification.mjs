#!/usr/bin/env node
import { appendFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { auditProject } from "../src/adapters/filesystem/audit-project.js";
import { planIncrementalCertification, validateEvidenceRecord } from "../src/certification/incremental-planner.js";
import { LOCAL_CERTIFICATION_PROFILES, runLocalCertification } from "./local-certification.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const map = JSON.parse(readFileSync(join(ROOT, "config/incremental-certification-map.json"), "utf8"));
const DATA_DIRECTORY = resolve(ROOT, ".jb-expert-qa/incremental");
const EVIDENCE_PATH = join(DATA_DIRECTORY, "evidence.jsonl");
const REPORT_DIRECTORY = join(DATA_DIRECTORY, "reports");
const SHA_PATTERN = /^[a-f0-9]{7,64}$/i;

function parseArgs(args) {
  const changedFiles = [];
  let reportDirectory = REPORT_DIRECTORY;
  let headSha = null;
  let forceFull = false;
  let noReuse = false;
  for (const arg of args) {
    if (arg.startsWith("--changed-file=")) {
      const value = arg.slice("--changed-file=".length);
      if (!value.trim()) throw new TypeError("--changed-file requires a non-empty relative path");
      changedFiles.push(value);
    } else if (arg.startsWith("--report-dir=")) {
      reportDirectory = resolve(arg.slice("--report-dir=".length));
    } else if (arg.startsWith("--head-sha=")) {
      headSha = arg.slice("--head-sha=".length).trim();
      if (!SHA_PATTERN.test(headSha)) throw new TypeError("--head-sha must be a hexadecimal commit SHA");
    } else if (arg === "--force-full") {
      forceFull = true;
    } else if (arg === "--no-reuse") {
      noReuse = true;
    } else {
      throw new TypeError("Unknown incremental certification option: " + arg);
    }
  }
  if (!changedFiles.length && !forceFull) {
    throw new TypeError("Provide at least one --changed-file=PATH or use --force-full");
  }
  return Object.freeze({ changedFiles, reportDirectory, headSha, forceFull, noReuse });
}

function getHeadSha(explicit) {
  if (explicit) return explicit.toLowerCase();
  try {
    const value = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return SHA_PATTERN.test(value) ? value.toLowerCase() : null;
  } catch {
    return null;
  }
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function globToRegExp(pattern) {
  const normalized = pattern.replace(/\\/g, "/").replace(/^\.\//, "");
  let expression = "^";
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index];
    if (char === "*" && normalized[index + 1] === "*") {
      index += 1;
      if (normalized[index + 1] === "/") { index += 1; expression += "(?:.*/)?"; }
      else expression += ".*";
    } else if (char === "*") expression += "[^/]*";
    else if (char === "?") expression += "[^/]";
    else expression += char.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
  }
  return new RegExp(expression + "$", "u");
}

async function listProjectFiles() {
  try {
    const output = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], {
      cwd: ROOT, encoding: "utf8", maxBuffer: 20 * 1024 * 1024
    });
    return [...new Set(output.split("\0").filter(Boolean).map((item) => item.replace(/\\/g, "/")))].sort();
  } catch {
    const files = [];
    async function visit(directory) {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        if ([".git", "node_modules", ".jb-expert-qa", "dist", "coverage"].includes(entry.name)) continue;
        const absolute = join(directory, entry.name);
        if (entry.isDirectory()) await visit(absolute);
        else if (entry.isFile()) files.push(relative(ROOT, absolute).split(sep).join("/"));
      }
    }
    await visit(ROOT);
    return files.sort();
  }
}

async function readEvidenceLedger() {
  try {
    const raw = await readFile(EVIDENCE_PATH, "utf8");
    const records = [];
    for (const line of raw.split(/\r?\n/u)) {
      if (!line.trim()) continue;
      try {
        const record = JSON.parse(line);
        if (record && record.schemaVersion === 1) records.push(record);
        else return { records: [], reusable: false, reason: "ledger-schema-invalid" };
      } catch {
        return { records: [], reusable: false, reason: "ledger-corrupt" };
      }
    }
    return { records, reusable: true, reason: null };
  } catch (error) {
    if (error?.code === "ENOENT") return { records: [], reusable: true, reason: null };
    return { records: [], reusable: false, reason: "ledger-unreadable" };
  }
}

function dependencyComponents(component, byId) {
  const result = new Set();
  const visit = (id) => {
    if (result.has(id)) return;
    result.add(id);
    for (const dependency of byId.get(id)?.dependsOn ?? []) visit(dependency);
  };
  visit(component.id);
  return [...result];
}

async function fingerprintsForTasks(selectedTaskIds, changedFiles, impactedFiles, headSha) {
  const projectFiles = await listProjectFiles();
  const byId = new Map(map.components.map((component) => [component.id, component]));
  const tasks = new Map();
  for (const component of map.components) {
    for (const taskId of component.tasks) {
      const set = tasks.get(taskId) ?? new Set();
      for (const componentId of dependencyComponents(component, byId)) set.add(componentId);
      tasks.set(taskId, set);
    }
  }

  const packageJson = JSON.parse(await readFile(join(ROOT, "package.json"), "utf8"));
  const lockPath = ["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock"]
    .find((name) => packageJson && projectFiles.includes(name));
  let lockDigest = "no-supported-lockfile";
  if (lockPath) lockDigest = sha256(await readFile(join(ROOT, lockPath)));

  const intl = new Intl.DateTimeFormat().resolvedOptions();
  const environmentFingerprint = sha256(JSON.stringify({
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    locale: intl.locale,
    timeZone: intl.timeZone,
    nodeEnv: process.env.NODE_ENV ?? null,
    ci: process.env.CI === "true",
    packageName: packageJson.name,
    packageVersion: packageJson.version,
    lockDigest
  }));

  const output = new Map();
  const sharedFiles = [
    "package.json",
    "scripts/local-certification.mjs",
    "scripts/incremental-certification.mjs",
    "src/certification/incremental-planner.js",
    "config/incremental-certification-map.json",
    ...(lockPath ? [lockPath] : []),
    ...projectFiles.filter((filePath) =>
      map.alwaysFullPatterns.some((pattern) => globToRegExp(pattern).test(filePath))
    )
  ];
  for (const taskId of selectedTaskIds) {
    const componentIds = tasks.get(taskId) ?? new Set();
    const patterns = [...componentIds].flatMap((id) => byId.get(id).paths);
    const matchers = patterns.map(globToRegExp);
    const selectedFiles = new Set([
      ...sharedFiles,
      ...(componentIds.size === 0 ? projectFiles :
        projectFiles.filter((filePath) => matchers.some((matcher) => matcher.test(filePath)))),
      // A reverse dependency can cross component boundaries; include every changed
      // and impacted path in every selected task fingerprint to prevent stale reuse.
      ...changedFiles,
      ...impactedFiles
    ]);
    const hash = createHash("sha256");
    hash.update(JSON.stringify({
      taskId,
      mapVersion: map.version,
      headSha: headSha ? "head-known" : "head-unknown",
      npmScript: LOCAL_CERTIFICATION_PROFILES.full.find((task) => task.id === taskId)?.npmScript ?? null
    }));
    for (const filePath of [...selectedFiles].sort()) {
      hash.update("\0" + filePath + "\0");
      try {
        const absolutePath = join(ROOT, filePath);
        const metadata = await stat(absolutePath);
        if (!metadata.isFile()) {
          // Directory entries are not content inputs; their tracked descendants
          // are fingerprinted individually.
          hash.update("NON_FILE");
          continue;
        }
        const bytes = await readFile(absolutePath);
        hash.update(sha256(bytes));
      } catch (error) {
        if (error?.code === "ENOENT") hash.update("MISSING");
        else throw error;
      }
    }
    output.set(taskId, { fingerprint: hash.digest("hex"), environmentFingerprint });
  }
  return output;
}

function tapIsReusable(check) {
  const tap = check?.testSummary;
  return check?.status === "PASS" && check?.evidenceMode === "tap" &&
    tap?.found === true && tap?.complete === true && Number.isSafeInteger(tap.tests) &&
    tap.tests > 0 && tap.passed === tap.tests && tap.failed === 0 &&
    tap.skipped === 0 && tap.cancelled === 0 && tap.todo === 0;
}

function summarize(checks) {
  const result = { total: checks.length, passed: 0, failed: 0, partial: 0, reused: 0, testCases: 0, testsPassed: 0 };
  for (const check of checks) {
    if (check.status === "REUSED") { result.passed += 1; result.reused += 1; }
    else if (check.status === "PASS") result.passed += 1;
    else if (check.status === "PARTIAL") result.partial += 1;
    else result.failed += 1;
    const tap = check.testSummary;
    if (tap?.found) { result.testCases += tap.tests; result.testsPassed += tap.passed; }
  }
  return Object.freeze(result);
}

function renderIncrementalMarkdown(report) {
  const lines = [
    "# JB Expert QA — Incremental Certification",
    "",
    "- **Result:** " + report.result,
    "- **Scope:** " + report.certificationScope,
    "- **Integral certification:** " + (report.integralCertification ? "YES" : "NO"),
    "- **Head SHA:** " + (report.headSha ?? "unknown"),
    "- **Planner reason:** " + report.plan.reason,
    "- **Static impact coverage:** " + report.impactAnalysisStatus,
    "- **Reused evidence:** " + report.summary.reused,
    "",
    "## Changed files",
    "",
    ...report.plan.changedFiles.map((item) => "- " + item),
    "",
    "## Static import dependents",
    "",
    ...(report.plan.impactedFiles.length ? report.plan.impactedFiles.map((item) => "- " + item) : ["- None supplied; full certification may have been selected."]),
    "",
    "## Affected components",
    "",
    ...(report.plan.affectedComponents.length ? report.plan.affectedComponents.map((item) => "- " + item) : ["- Full profile selected; component mapping not relied upon."]),
    "",
    "## Task results",
    "",
    "| Task | Status | Evidence |",
    "| --- | --- | --- |"
  ];
  for (const check of report.checks) {
    const tap = check.testSummary?.found
      ? check.testSummary.tests + " test(s); " + check.testSummary.passed + " passed"
      : "No TAP evidence";
    lines.push("| " + check.id + " | **" + check.status + "** | " + tap + " |");
  }
  lines.push("", "## Certification boundary", "");
  lines.push(report.integralCertification
    ? "The complete full profile was executed. This is local evidence for the recorded runtime and SHA; it does not replace cross-platform CI, visual sign-off or higher-level ecosystem certification."
    : "This is a selective development certification. A PASS applies only to the selected tasks and must not be interpreted as integral project or ecosystem certification.");
  if (report.reuseDisabledReason) lines.push("", "Evidence reuse disabled: " + report.reuseDisabledReason);
  return lines.join("\n");
}

export async function runIncrementalCertification({
  changedFiles = [],
  forceFull = false,
  noReuse = false,
  headSha = null,
  reportDirectory = REPORT_DIRECTORY,
  cwd = ROOT,
  auditProjectFn = auditProject,
  runCertificationFn = runLocalCertification
} = {}) {
  const packagePath = resolve(cwd, "package.json");
  const packageJson = JSON.parse(await readFile(packagePath, "utf8"));
  if (typeof auditProjectFn !== "function" || typeof runCertificationFn !== "function") {
    throw new TypeError("auditProjectFn and runCertificationFn must be functions");
  }
  if (packageJson.name !== "jb-expert-qa") throw new Error("Incremental certification must run from the JB-Expert-QA repository root");
  if (!forceFull && (!Array.isArray(changedFiles) || !changedFiles.length)) {
    throw new TypeError("changedFiles must contain at least one path unless forceFull is true");
  }
  const exactHeadSha = getHeadSha(headSha);
  let impactAnalysisStatus = "not-run";
  let plan;
  if (forceFull) {
    plan = planIncrementalCertification({
      changedFiles: changedFiles.length ? changedFiles : ["package.json"],
      map,
      fullTaskIds: LOCAL_CERTIFICATION_PROFILES.full.map((task) => task.id),
      analysisComplete: false
    });
    plan = Object.freeze({ ...plan, reason: "explicit-full-certification" });
  } else {
    const audit = await auditProjectFn(cwd, { changedFiles });
    const impact = audit.analysisScope?.changeImpact;
    impactAnalysisStatus = impact?.status ?? "missing";
    const complete = audit.analysisScope?.complete === true && impactAnalysisStatus === "complete";
    const impactedFiles = Array.isArray(impact?.impactedModules) ? impact.impactedModules : [];
    plan = planIncrementalCertification({
      changedFiles,
      impactedFiles,
      map,
      fullTaskIds: LOCAL_CERTIFICATION_PROFILES.full.map((task) => task.id),
      analysisComplete: complete
    });
  }

  const ledger = await readEvidenceLedger();
  const reuseAllowed = !noReuse && plan.scope === "SELECTIVE" && ledger.reusable && Boolean(exactHeadSha);
  const reuseDisabledReason = noReuse ? "explicitly-disabled" :
    plan.scope !== "SELECTIVE" ? "full-certification-runs-all-selected-tasks" :
      !exactHeadSha ? "exact-head-sha-unavailable" :
        !ledger.reusable ? ledger.reason : null;

  const fingerprints = reuseAllowed
    ? await fingerprintsForTasks(plan.selectedTaskIds, plan.changedFiles, plan.impactedFiles, exactHeadSha)
    : new Map();
  const taskSpecs = new Map(LOCAL_CERTIFICATION_PROFILES.full.map((task) => [task.id, task]));
  const reusedChecks = new Map();
  const pendingTaskIds = [];

  for (const taskId of plan.selectedTaskIds) {
    const spec = taskSpecs.get(taskId);
    const fp = fingerprints.get(taskId);
    const prior = reuseAllowed ? [...ledger.records].reverse().find((record) =>
      validateEvidenceRecord(record, {
        taskId,
        fingerprint: fp.fingerprint,
        environmentFingerprint: fp.environmentFingerprint,
        mapVersion: map.version
      })
    ) : null;
    if (prior) {
      reusedChecks.set(taskId, {
        id: taskId, title: spec.title, npmScript: spec.npmScript, evidenceMode: spec.evidenceMode,
        status: "REUSED", originalStatus: "PASS", testSummary: prior.tap, headSha: prior.headSha,
        evidenceSource: { headSha: prior.headSha, createdAt: prior.createdAt }
      });
    } else pendingTaskIds.push(taskId);
  }

  let freshReport = null;
  if (pendingTaskIds.length) {
    freshReport = await runCertificationFn({
      profile: "full",
      taskIds: plan.scope === "FULL" ? null : pendingTaskIds,
      cwd,
      writeReports: false
    });
  }
  const freshById = new Map((freshReport?.checks ?? []).map((check) => [check.id, check]));
  const checks = plan.selectedTaskIds.map((taskId) => reusedChecks.get(taskId) ?? freshById.get(taskId)).filter(Boolean);
  const summary = summarize(checks);
  const result = checks.some((item) => ["FAIL", "TIMEOUT"].includes(item.status)) ? "FAILED" :
    checks.some((item) => item.status === "PARTIAL" || item.status === "SKIPPED") ? "PARTIAL" :
      checks.length === plan.selectedTaskIds.length ? "PASSED" : "PARTIAL";
  const completedAt = new Date();
  const report = Object.freeze({
    schemaVersion: 1,
    engine: "JB Expert QA Incremental Certification",
    engineVersion: packageJson.version,
    result,
    certificationScope: plan.scope,
    integralCertification: plan.scope === "FULL",
    headSha: exactHeadSha,
    impactAnalysisStatus,
    plan,
    reuseDisabledReason,
    summary,
    runtime: Object.freeze({ node: process.version, platform: process.platform, arch: process.arch }),
    startedAt: freshReport?.startedAt ?? completedAt.toISOString(),
    completedAt: completedAt.toISOString(),
    durationMs: freshReport?.durationMs ?? 0,
    checks: Object.freeze(checks)
  });

  const stamp = completedAt.toISOString().replace(/[:.]/g, "-");
  await mkdir(reportDirectory, { recursive: true });
  const jsonPath = join(reportDirectory, "incremental-certification-" + stamp + ".json");
  const markdownPath = join(reportDirectory, "incremental-certification-" + stamp + ".md");
  const { writeFile } = await import("node:fs/promises");
  await writeFile(jsonPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  await writeFile(markdownPath, renderIncrementalMarkdown(report) + "\n", "utf8");

  if (exactHeadSha && ledger.reusable) {
    await mkdir(DATA_DIRECTORY, { recursive: true });
    for (const check of checks) {
      if (!tapIsReusable(check) || check.status === "REUSED") continue;
      const fp = fingerprints.get(check.id);
      if (!fp) continue;
      const record = {
        schemaVersion: 1,
        taskId: check.id,
        status: "PASS",
        headSha: exactHeadSha,
        fingerprint: fp.fingerprint,
        environmentFingerprint: fp.environmentFingerprint,
        mapVersion: map.version,
        integralCertification: report.integralCertification,
        createdAt: completedAt.toISOString(),
        tap: check.testSummary
      };
      await appendFile(EVIDENCE_PATH, JSON.stringify(record) + "\n", "utf8");
    }
  }

  console.log("[JB Expert QA] " + report.result + " — " + report.certificationScope +
    " — " + summary.passed + "/" + summary.total + " tasks passed (" + summary.reused + " evidence reused)");
  console.log("JSON report: " + jsonPath);
  console.log("Markdown report: " + markdownPath);
  return report;
}

export function printHelp() {
  console.log([
    "JB Expert QA — incremental certification",
    "",
    "Usage:",
    "  node scripts/incremental-certification.mjs --changed-file=PATH [--changed-file=PATH ...]",
    "  node scripts/incremental-certification.mjs --force-full",
    "",
    "Options:",
    "  --head-sha=SHA  Bind evidence to an explicit exact Git commit SHA",
    "  --no-reuse      Disable verified prior-evidence reuse",
    "  --force-full    Execute the full certification profile"
  ].join("\n"));
}

async function main(args) {
  if (args.includes("--help") || args.includes("-h")) { printHelp(); return 0; }
  const options = parseArgs(args);
  const report = await runIncrementalCertification(options);
  return report.result === "PASSED" ? 0 : 1;
}

const isDirectExecution = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isDirectExecution) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((error) => {
    console.error("[JB Expert QA] " + (error instanceof Error ? error.message : String(error)));
    process.exitCode = 2;
  });
}
