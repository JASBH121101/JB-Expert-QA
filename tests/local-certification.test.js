import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  LOCAL_CERTIFICATION_PROFILES,
  parseRunnerArgs,
  parseNodeTestSkips,
  parseNodeTestSummary,
  renderMarkdownReport,
  runLocalCertification,
  runProcess,
  validateCertificationProfiles,
  validateProfileScriptReferences
} from "../scripts/local-certification.mjs";

const FIXTURE_SCRIPTS = Object.fromEntries(
  Object.values(LOCAL_CERTIFICATION_PROFILES).flat().map((task) => [task.npmScript, "node -e \"process.exit(0)\""])
);

function fakeSpawn({ code = 0, stdout = "ok\n", stderr = "", delayMs = 0, error = null } = {}) {
  return () => {
    const child = new EventEmitter();
    child.stdout = new Readable({ read() {} });
    child.stderr = new Readable({ read() {} });
    child.killed = false;
    child.exitCode = null;
    child.kill = () => { child.killed = true; child.exitCode = 1; };
    setTimeout(() => {
      if (error) child.emit("error", error);
      else {
        if (stdout) child.stdout.push(Buffer.from(stdout));
        if (stderr) child.stderr.push(Buffer.from(stderr));
        child.stdout.push(null);
        child.stderr.push(null);
        child.exitCode = code;
        child.emit("close", code, null);
      }
    }, delayMs);
    return child;
  };
}

test("local profiles use only allowlisted repository npm scripts", () => {
  assert.deepEqual(LOCAL_CERTIFICATION_PROFILES.quick.map((task) => task.npmScript), [
    "test:qa-flow", "test:expert-qa-package-smoke"
  ]);
  assert.deepEqual(LOCAL_CERTIFICATION_PROFILES.core.map((task) => task.npmScript), [
    "check", "test:package-distributions", "test:engine-contracts", "test:autonomous-execution", "test:threat-lab"
  ]);
  assert.equal(LOCAL_CERTIFICATION_PROFILES.full.length > LOCAL_CERTIFICATION_PROFILES.core.length, true);
  assert.ok(LOCAL_CERTIFICATION_PROFILES.core.some((task) => task.npmScript === "test:autonomous-execution"));
  for (const task of Object.values(LOCAL_CERTIFICATION_PROFILES).flat()) {
    assert.match(task.npmScript, /^[a-z][a-z0-9:-]*$/u);
    assert.ok(["tap", "exit-code"].includes(task.evidenceMode));
  }
  assert.equal(
    LOCAL_CERTIFICATION_PROFILES.core.find((task) => task.id === "package-distributions").evidenceMode,
    "exit-code"
  );
});

test("profile contract rejects missing profiles, duplicate IDs, duplicate scripts and broken full coverage", () => {
  assert.equal(validateCertificationProfiles().valid, true);

  const missing = { quick: LOCAL_CERTIFICATION_PROFILES.quick, core: LOCAL_CERTIFICATION_PROFILES.core };
  assert.equal(validateCertificationProfiles(missing).valid, false);

  const duplicateId = structuredClone(LOCAL_CERTIFICATION_PROFILES);
  duplicateId.core[1].id = duplicateId.core[0].id;
  assert.match(validateCertificationProfiles(duplicateId).errors.join(" "), /id is duplicated/u);

  const duplicateScript = structuredClone(LOCAL_CERTIFICATION_PROFILES);
  duplicateScript.quick[1].npmScript = duplicateScript.quick[0].npmScript;
  assert.match(validateCertificationProfiles(duplicateScript).errors.join(" "), /npmScript is duplicated/u);

  const incompleteFull = structuredClone(LOCAL_CERTIFICATION_PROFILES);
  incompleteFull.full = incompleteFull.full.filter((task) => task.id !== "root-regression");
  assert.match(validateCertificationProfiles(incompleteFull).errors.join(" "), /full profile must include the core task/u);

  const invalidEvidenceMode = structuredClone(LOCAL_CERTIFICATION_PROFILES);
  invalidEvidenceMode.core[0].evidenceMode = "guess";
  assert.match(validateCertificationProfiles(invalidEvidenceMode).errors.join(" "), /evidenceMode must be tap or exit-code/u);
});

test("profile script preflight rejects missing or blank package scripts", () => {
  assert.equal(validateProfileScriptReferences(
    LOCAL_CERTIFICATION_PROFILES.core,
    FIXTURE_SCRIPTS
  ).valid, true);
  const missing = validateProfileScriptReferences(LOCAL_CERTIFICATION_PROFILES.core, {});
  assert.equal(missing.valid, false);
  assert.equal(missing.errors.length, LOCAL_CERTIFICATION_PROFILES.core.length);
  assert.match(missing.errors[0], /missing npm script/u);
});

test("repository exposes local commands without GitHub or Cloudflare API wiring", async () => {
  const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const runnerSource = await readFile(new URL("../scripts/local-certification.mjs", import.meta.url), "utf8");
  assert.equal(packageJson.scripts["qa:local:quick"], "node scripts/local-certification.mjs --profile=quick");
  assert.equal(packageJson.scripts["qa:local"], "node scripts/local-certification.mjs --profile=core");
  assert.equal(packageJson.scripts["qa:local:full"], "node scripts/local-certification.mjs --profile=full");
  assert.equal(validateProfileScriptReferences(
    Object.values(LOCAL_CERTIFICATION_PROFILES).flat(),
    packageJson.scripts
  ).valid, true, "every declared profile task must resolve to a repository npm script");
  assert.doesNotMatch(runnerSource, /api\.github\.com|actions\/checkout|actions\/setup-node|cloudflare\.com\/client/u);
});

test("TAP skip summaries are counted in the standard and Unicode Node reporters", () => {
  assert.equal(parseNodeTestSkips("# tests 8\n# pass 7\n# fail 0\n# skipped 1\n"), 1);
  assert.equal(parseNodeTestSkips("ℹ tests 3\nℹ skipped 0\n"), 0);
  assert.equal(parseNodeTestSkips("no TAP summary"), 0);
  assert.throws(() => parseNodeTestSkips(null), /output must be a string/u);
});

test("TAP summary parser aggregates multiple suites and rejects incomplete evidence", () => {
  const summary = parseNodeTestSummary([
    "# tests 8", "# pass 7", "# fail 0", "# cancelled 0", "# skipped 1", "# todo 0",
    "ℹ tests 4", "ℹ pass 4", "ℹ fail 0", "ℹ cancelled 0", "ℹ skipped 0", "ℹ todo 0"
  ].join("\n"));
  assert.deepEqual(summary, {
    found: true, complete: true, summaryCount: 2,
    tests: 12, passed: 11, failed: 0, skipped: 1, cancelled: 0, todo: 0
  });

  const incomplete = parseNodeTestSummary("# tests 4\n# pass 4\n# fail 0\n");
  assert.equal(incomplete.found, true);
  assert.equal(incomplete.complete, false);
  assert.equal(parseNodeTestSummary("build completed").found, false);
  assert.equal(parseNodeTestSummary("# tests 0\n# pass 0\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0").complete, false);
  const todo = parseNodeTestSummary("# tests 1\n# pass 0\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 1");
  assert.equal(todo.complete, true);
  assert.equal(todo.todo, 1);
  assert.equal(parseNodeTestSummary("# tests 3\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0").complete, false, "all TAP cases must be accounted for");
  assert.throws(() => parseNodeTestSummary(null), /output must be a string/u);
});

test("argument parser accepts safe profiles and report directories", () => {
  const parsed = parseRunnerArgs(["--profile=full", "--report-dir=.reports/local", "--timeout-ms=12000"]);
  assert.equal(parsed.profile, "full");
  assert.equal(parsed.timeoutMs, 12000);
  assert.match(parsed.reportDirectory, /\.reports[\\/]local$/u);
  assert.equal(parseRunnerArgs(["--profile=quick"]).profile, "quick");
  assert.equal(parseRunnerArgs([]).profile, "core");
  assert.equal(parseRunnerArgs(["--help"]).help, true);
});

test("argument parser rejects unknown, duplicate and unsafe timeout values", () => {
  assert.throws(() => parseRunnerArgs(["--unknown=yes"]), /Unknown option/u);
  assert.throws(() => parseRunnerArgs(["--profile=core", "--profile=full"]), /only be supplied once/u);
  assert.throws(() => parseRunnerArgs(["--profile=production"]), /must be quick, core or full/u);
  assert.throws(() => parseRunnerArgs(["--timeout-ms=1"]), /between 1000 and 3600000/u);
  assert.throws(() => parseRunnerArgs(["--report-dir="]), /non-empty value/u);
});

test("process runner records PASS and redacts sensitive output", async () => {
  const result = await runProcess({
    command: process.execPath,
    args: ["-e", "console.log('token=super-secret-value')"],
    timeoutMs: 1000,
    spawnProcess: fakeSpawn({ stdout: "token=super-secret-value\n" })
  });
  assert.equal(result.status, "PASS");
  assert.match(result.outputTail, /token=\[REDACTED\]/u);
  assert.equal(result.outputTail.includes("super-secret-value"), false);
  assert.equal(typeof result.durationMs, "number");
});

test("process runner retains TAP counters even when the bounded output tail is truncated", async () => {
  const output = "x".repeat(9000) +
    "\n# tests 3\n# pass 3\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n";
  const result = await runProcess({
    command: process.execPath,
    args: ["-e", "process.exit(0)"],
    timeoutMs: 1000,
    spawnProcess: fakeSpawn({ stdout: output })
  });
  assert.equal(result.status, "PASS");
  assert.equal(result.outputTruncated, true);
  assert.equal(result.outputTail.length <= 6000, true);
  assert.deepEqual(result.testSummary, {
    found: true, complete: true, summaryCount: 1,
    tests: 3, passed: 3, failed: 0, skipped: 0, cancelled: 0, todo: 0
  });
});

test("process runner preserves failures instead of treating non-zero exit as a pass", async () => {
  const result = await runProcess({
    command: process.execPath,
    args: ["-e", "process.exit(7)"],
    timeoutMs: 1000,
    spawnProcess: fakeSpawn({ code: 7, stderr: "failed\n" })
  });
  assert.equal(result.status, "FAIL");
  assert.equal(result.exitCode, 7);
});

test("process runner marks timed-out commands as TIMEOUT", async () => {
  const result = await runProcess({
    command: process.execPath,
    args: ["-e", "setTimeout(() => {}, 10000)"],
    timeoutMs: 10,
    spawnProcess: fakeSpawn({ delayMs: 50 })
  });
  assert.equal(result.status, "TIMEOUT");
});

test("process runner executes a real local process without shell evaluation", async () => {
  const previousQuiet = process.env.JB_QA_LOCAL_QUIET;
  process.env.JB_QA_LOCAL_QUIET = "1";
  try {
    const result = await runProcess({
      command: process.execPath,
      args: ["-e", "process.stdout.write('local-runner-ok')"],
      timeoutMs: 2000
    });
    assert.equal(result.status, "PASS");
    assert.match(result.outputTail, /local-runner-ok/u);
  } finally {
    if (previousQuiet === undefined) delete process.env.JB_QA_LOCAL_QUIET;
    else process.env.JB_QA_LOCAL_QUIET = previousQuiet;
  }
});

test("process runner terminates a real process after its timeout", async () => {
  const previousQuiet = process.env.JB_QA_LOCAL_QUIET;
  process.env.JB_QA_LOCAL_QUIET = "1";
  try {
    const result = await runProcess({
      command: process.execPath,
      args: ["-e", "setTimeout(() => {}, 30000)"],
      timeoutMs: 25
    });
    assert.equal(result.status, "TIMEOUT");
  } finally {
    if (previousQuiet === undefined) delete process.env.JB_QA_LOCAL_QUIET;
    else process.env.JB_QA_LOCAL_QUIET = previousQuiet;
  }
});

test("local certification report keeps selected profile scope and preserves failures", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-local-certification-"));
  const originalLog = console.log;
  console.log = () => {};
  try {
    await writeFile(join(root, "package.json"), JSON.stringify({ name: "jb-expert-qa", version: "0.8.0", scripts: FIXTURE_SCRIPTS }));
    let calls = 0;
    const report = await runLocalCertification({
      profile: "core",
      cwd: root,
      writeReports: false,
      runTask: async ({ evidenceMode }) => {
        calls += 1;
        const status = calls === 2 ? "FAIL" : "PASS";
        return {
          status,
          exitCode: calls === 2 ? 1 : 0,
          durationMs: 1,
          ...(evidenceMode === "tap" ? {
            testSummary: {
              found: true, complete: true, summaryCount: 1,
              tests: 2, passed: 2, failed: 0, skipped: 0, cancelled: 0, todo: 0
            }
          } : {})
        };
      }
    });
    assert.equal(calls, LOCAL_CERTIFICATION_PROFILES.core.length);
    assert.equal(report.result, "FAILED");
    assert.equal(report.summary.passed, LOCAL_CERTIFICATION_PROFILES.core.length - 1);
    assert.equal(report.summary.failed, 1);
    assert.equal(report.notIncluded.length, LOCAL_CERTIFICATION_PROFILES.full.length - LOCAL_CERTIFICATION_PROFILES.core.length);
    assert.equal(report.coverageLimitations.length >= 3, true);
  } finally {
    console.log = originalLog;
    await rm(root, { recursive: true, force: true });
  }
});

test("local certification preflights npm scripts before starting any task", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-local-preflight-"));
  try {
    await writeFile(join(root, "package.json"), JSON.stringify({
      name: "jb-expert-qa",
      version: "0.8.0",
      scripts: {}
    }));
    let calls = 0;
    await assert.rejects(
      runLocalCertification({
        profile: "core",
        cwd: root,
        writeReports: false,
        runTask: async () => {
          calls += 1;
          return { status: "PASS", exitCode: 0, durationMs: 1 };
        }
      }),
      /Local certification preflight failed:/
    );
    assert.equal(calls, 0, "no check may run when the selected profile is incomplete");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a successful command with skipped TAP tests is reported as PARTIAL", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-local-partial-"));
  const originalLog = console.log;
  console.log = () => {};
  try {
    await writeFile(join(root, "package.json"), JSON.stringify({ name: "jb-expert-qa", version: "0.8.0", scripts: FIXTURE_SCRIPTS }));
    let calls = 0;
    const report = await runLocalCertification({
      profile: "core",
      cwd: root,
      writeReports: false,
      runTask: async ({ evidenceMode }) => {
        calls += 1;
        return {
          status: "PASS",
          exitCode: 0,
          durationMs: 1,
          outputTail: calls === 1
            ? "# tests 9\n# pass 8\n# fail 0\n# skipped 1\n"
            : evidenceMode === "tap"
              ? "# tests 4\n# pass 4\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n"
              : ""
        };
      }
    });
    assert.equal(report.result, "PARTIAL");
    assert.equal(report.summary.partial, 1);
    assert.equal(report.summary.passed, LOCAL_CERTIFICATION_PROFILES.core.length - 1);
    assert.equal(report.summary.testSkips, 1);
    assert.equal(report.checks[0].status, "PARTIAL");
    assert.equal(report.checks[0].skippedTests, 1);
  } finally {
    console.log = originalLog;
    await rm(root, { recursive: true, force: true });
  }
});

test("missing TAP test summaries cannot be reported as a successful profile", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-local-no-tap-"));
  const originalLog = console.log;
  console.log = () => {};
  try {
    await writeFile(join(root, "package.json"), JSON.stringify({
      name: "jb-expert-qa", version: "0.8.0", scripts: FIXTURE_SCRIPTS
    }));
    const report = await runLocalCertification({
      profile: "core",
      cwd: root,
      writeReports: false,
      runTask: async () => ({
        status: "PASS", exitCode: 0, durationMs: 1, outputTail: "command finished"
      })
    });
    const tapChecks = LOCAL_CERTIFICATION_PROFILES.core.filter((task) => task.evidenceMode === "tap").length;
    assert.equal(report.result, "PARTIAL");
    assert.equal(report.summary.incompleteTestEvidence, tapChecks);
    assert.equal(report.summary.passed, 1, "only the explicitly exit-code task may pass without TAP output");
    assert.equal(report.checks.find((check) => check.evidenceMode === "tap").status, "PARTIAL");
  } finally {
    console.log = originalLog;
    await rm(root, { recursive: true, force: true });
  }
});

test("markdown report separates passed, failed, timed-out and skipped states", () => {
  const markdown = renderMarkdownReport({
    result: "FAILED",
    profile: "core",
    engineVersion: "0.8.0",
    runtime: { node: "v22.0.0", platform: "linux", arch: "x64" },
    startedAt: "2026-11-23T00:00:00.000Z",
    completedAt: "2026-11-23T00:00:01.000Z",
    durationMs: 1000,
    summary: {
      total: 2, passed: 1, partial: 0, failed: 0, timedOut: 1, skipped: 0,
      testCases: 8, testsPassed: 7, testFailures: 0, testSkips: 1,
      testCancellations: 0, testTodos: 0, incompleteTestEvidence: 0
    },
    checks: [
      {
        title: "Unit tests", status: "PASS", durationMs: 100, exitCode: 0,
        evidenceMode: "tap",
        testSummary: { found: true, complete: true, tests: 8, skipped: 1, todo: 0 }
      },
      { title: "Integration tests", status: "TIMEOUT", durationMs: 900, exitCode: null, evidenceMode: "exit-code" }
    ]
  });
  assert.match(markdown, /\*\*Result:\*\* FAILED/u);
  assert.match(markdown, /\*\*TIMEOUT\*\*/u);
  assert.match(markdown, /Skipped checks: 0/u);
  assert.match(markdown, /Node test cases skipped: 1/u);
  assert.match(markdown, /8 tests \/ 1 skipped/u);
});


test("task argument parser supports unique explicit selective task IDs", () => {
  const parsed = parseRunnerArgs([
    "--profile=full",
    "--task=visual-leakage-guard",
    "--task=project-audit-impact"
  ]);
  assert.deepEqual(parsed.taskIds, ["visual-leakage-guard", "project-audit-impact"]);
  assert.throws(() => parseRunnerArgs([
    "--profile=full", "--task=visual-leakage-guard", "--task=visual-leakage-guard"
  ]), /unique/u);
});

test("selective task execution is explicitly non-integral and only runs requested checks", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-local-selective-"));
  const originalLog = console.log;
  console.log = () => {};
  try {
    await writeFile(join(root, "package.json"), JSON.stringify({
      name: "jb-expert-qa", version: "0.8.0", scripts: FIXTURE_SCRIPTS
    }));
    const calls = [];
    const report = await runLocalCertification({
      profile: "full",
      taskIds: ["visual-leakage-guard", "project-audit-impact"],
      cwd: root,
      writeReports: false,
      runTask: async ({ taskId }) => {
        calls.push(taskId);
        return {
          status: "PASS", exitCode: 0, durationMs: 1,
          testSummary: {
            found: true, complete: true, summaryCount: 1,
            tests: 3, passed: 3, failed: 0, skipped: 0, cancelled: 0, todo: 0
          }
        };
      }
    });
    assert.deepEqual(calls, ["visual-leakage-guard", "project-audit-impact"]);
    assert.deepEqual(report.selectedTaskIds, calls);
    assert.equal(report.certificationScope, "SELECTIVE");
    assert.equal(report.integralCertification, false);
    assert.equal(report.result, "PASSED");
    assert.equal(report.summary.total, 2);
  } finally {
    console.log = originalLog;
    await rm(root, { recursive: true, force: true });
  }
});

test("selective task execution rejects unknown and duplicate task IDs before running", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-local-selective-invalid-"));
  try {
    await writeFile(join(root, "package.json"), JSON.stringify({
      name: "jb-expert-qa", version: "0.8.0", scripts: FIXTURE_SCRIPTS
    }));
    let calls = 0;
    await assert.rejects(runLocalCertification({
      profile: "full", taskIds: ["not-a-task"], cwd: root, writeReports: false,
      runTask: async () => { calls += 1; return { status: "PASS" }; }
    }), /Unknown task ID/u);
    await assert.rejects(runLocalCertification({
      profile: "full", taskIds: ["visual-leakage-guard", "visual-leakage-guard"],
      cwd: root, writeReports: false,
      runTask: async () => { calls += 1; return { status: "PASS" }; }
    }), /unique task IDs/u);
    assert.equal(calls, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
