import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import projectConfig from "../config/project-audit.config.json" with { type: "json" };
import { ExpertQAEngine } from "../src/core/engine.js";
import { RuleRegistry } from "../src/core/rule-registry.js";

const cliPath = fileURLToPath(new URL("../src/project-cli.js", import.meta.url));
const TOKEN = "ghp_" + "A".repeat(36);
const ENV_SECRET = "PHASE6_ENV_SECRET_MUST_NOT_APPEAR_IN_REPORT";

function runCli(args, options = {}) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    encoding: "utf8",
    timeout: options.timeout ?? 45_000,
    cwd: options.cwd
  });
}

async function createRepresentativeProject(root) {
  const project = join(root, "consumer-fixture");
  await mkdir(join(project, "src"), { recursive: true });
  await mkdir(join(project, "tests"), { recursive: true });
  await writeFile(join(project, "package.json"), JSON.stringify({
    name: "phase6-consumer-fixture",
    version: "1.0.0",
    private: true,
    scripts: { test: "node --test" }
  }, null, 2));
  await writeFile(join(project, "src", "types.ts"), [
    "export interface WidgetProps { title: string; enabled: boolean }",
    'export type DisplayMode = "compact" | "full";'
  ].join("\n") + "\n");
  await writeFile(join(project, "src", "Widget.tsx"), [
    'import type { WidgetProps } from "./types.js";',
    "export function Widget(props: WidgetProps) {",
    "  if (props.enabled) return <h1>{props.title}</h1>;",
    "  return <span>Disabled</span>;",
    "}"
  ].join("\n") + "\n");
  await writeFile(join(project, "src", "index.js"), [
    'import { Widget } from "./Widget.js";',
    "export function renderCatalog(props) {",
    "  if (!props) return null;",
    "  return Widget(props);",
    "}"
  ].join("\n") + "\n");
  await writeFile(join(project, "tests", "catalog.test.js"), [
    'import { renderCatalog } from "../src/index.js";',
    "void renderCatalog;"
  ].join("\n") + "\n");
  await writeFile(join(project, ".env"), "TOKEN=" + ENV_SECRET + "\n");
  await writeFile(join(project, "private-key.pem"), [
    "-----BEGIN PRIVATE KEY-----",
    "PRIVATE_KEY_MATERIAL_MUST_NOT_BE_READ",
    "-----END PRIVATE KEY-----",
    ""
  ].join("\n"));
  return project;
}

test("end-to-end project audit produces consistent JSON, Markdown and HTML without mutating consumer files", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-phase6-e2e-"));
  try {
    const project = await createRepresentativeProject(root);
    const reportDirectory = join(root, "artifacts", "jb-expert-qa");
    const jsonPath = join(reportDirectory, "audit.json");
    const markdownPath = join(reportDirectory, "audit.md");
    const htmlPath = join(reportDirectory, "audit.html");
    const sourceBefore = await readFile(join(project, "src", "Widget.tsx"), "utf8");
    const envBefore = await readFile(join(project, ".env"), "utf8");
    const sourceStatsBefore = await stat(join(project, "src", "Widget.tsx"));

    const jsonRun = runCli([
      project, "--format=json", "--output=" + jsonPath
    ]);
    assert.equal(jsonRun.status, 1, jsonRun.stderr || jsonRun.stdout);
    const report = JSON.parse(await readFile(jsonPath, "utf8"));

    assert.equal(report.engine, "JB Expert QA — Project Auditor");
    assert.equal(report.target.project, "consumer-fixture");
    assert.equal(report.analysisScope.complete, true);
    assert.equal(report.analysisScope.assessmentStatus, "partial");
    assert.equal(report.scoring.passed, true, "score pass must not override partial source coverage");
    assert.ok(report.analysisScope.languageCoverage.staticModuleGraph.supportedExtensions.includes(".tsx"));
    assert.equal(report.analysisScope.languageCoverage.staticModuleGraph.unsupportedModuleFiles, 0);
    assert.ok(report.analysisScope.codeMetrics.filesAnalyzed >= 3);
    assert.equal(report.analysisScope.networkRequests, 0);
    assert.equal(report.analysisScope.dependencyAdvisoryLookup, false);
    assert.ok(report.diagnostics.every(item => !JSON.stringify(item).includes(TOKEN)));
    assert.equal(JSON.stringify(report).includes(ENV_SECRET), false);
    assert.equal(JSON.stringify(report).includes("PRIVATE_KEY_MATERIAL_MUST_NOT_BE_READ"), false);
    assert.equal(report.projectScan.environmentFiles, 1);
    assert.equal(report.projectScan.sensitiveFiles, 1);
    assert.equal(report.analysisScope.changeImpact.status, "not-requested");

    const markdownRun = runCli([
      project, "--format=markdown", "--output=" + markdownPath
    ]);
    assert.equal(markdownRun.status, 1, markdownRun.stderr || markdownRun.stdout);
    const markdown = await readFile(markdownPath, "utf8");
    assert.match(markdown, /JB Expert QA report/);
    assert.match(markdown, /Analysis coverage/);
    assert.ok(markdown.includes("consumer\\-fixture"));
    assert.match(markdown, /\\.ts, \\\.tsx/);

    const htmlRun = runCli([
      project, "--format=html", "--output=" + htmlPath
    ]);
    assert.equal(htmlRun.status, 1, htmlRun.stderr || htmlRun.stdout);
    const html = await readFile(htmlPath, "utf8");
    assert.match(html, /JB Expert QA report/);
    assert.match(html, /Analysis coverage/);
    assert.match(html, /consumer-fixture/);
    assert.doesNotMatch(html, /PRIVATE_KEY_MATERIAL_MUST_NOT_BE_READ/);

    assert.equal(await readFile(join(project, "src", "Widget.tsx"), "utf8"), sourceBefore);
    assert.equal(await readFile(join(project, ".env"), "utf8"), envBefore);
    assert.equal((await stat(join(project, "src", "Widget.tsx"))).mtimeMs, sourceStatsBefore.mtimeMs);
    assert.equal(await readFile(join(project, "package.json"), "utf8"),
      JSON.stringify({
        name: "phase6-consumer-fixture",
        version: "1.0.0",
        private: true,
        scripts: { test: "node --test" }
      }, null, 2));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("end-to-end changed-file audit recommends connected tests and keeps execution advisory", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-phase6-impact-"));
  try {
    const project = await createRepresentativeProject(root);
    const result = runCli([
      project,
      "--changed-file=src/types.ts",
      "--format=json"
    ]);
    assert.equal(result.status, 1, result.stderr || result.stdout);
    const report = JSON.parse(result.stdout);
    const impact = report.analysisScope.changeImpact;
    assert.equal(report.analysisScope.assessmentStatus, "partial");
    assert.equal(report.scoring.passed, true);
    assert.equal(impact.status, "complete");
    assert.deepEqual(impact.matchedChangedFiles, ["src/types.ts"]);
    assert.ok(impact.impactedModules.includes("src/Widget.tsx"));
    assert.deepEqual(impact.recommendedTests, ["tests/catalog.test.js"]);
    assert.equal(impact.execution, "recommendation-only");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("end-to-end scan limits fail closed and never copy skipped secrets into the report", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-phase6-limits-"));
  try {
    const project = await createRepresentativeProject(root);
    const configPath = join(root, "limited-config.json");
    const reportPath = join(root, "limited-report.json");
    const config = structuredClone(projectConfig);
    config.scan.maxFiles = 1;
    await writeFile(configPath, JSON.stringify(config));

    const result = runCli([
      project,
      "--config=" + configPath,
      "--format=json",
      "--output=" + reportPath
    ]);
    assert.equal(result.status, 1, result.stderr || result.stdout);
    const report = JSON.parse(await readFile(reportPath, "utf8"));
    assert.equal(report.analysisScope.complete, false);
    assert.equal(report.analysisScope.coverage.truncated, true);
    assert.equal(report.scoring.passed, false);
    assert.ok(report.analysisScope.incompleteReasons.length > 0);
    const serialized = JSON.stringify(report);
    assert.equal(serialized.includes(TOKEN), false);
    assert.equal(serialized.includes(ENV_SECRET), false);
    assert.equal(serialized.includes("PRIVATE_KEY_MATERIAL_MUST_NOT_BE_READ"), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("CLI failures are explicit and a subsequent valid audit recovers cleanly", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-phase6-recovery-"));
  try {
    const project = await createRepresentativeProject(root);
    const notDirectory = join(root, "not-a-directory.js");
    await writeFile(notDirectory, "export const value = true;\n");

    const invalidPath = runCli([notDirectory, "--format=json"]);
    assert.equal(invalidPath.status, 1);
    assert.match(invalidPath.stderr, /Project path must be a real directory/);
    assert.doesNotMatch(invalidPath.stderr, /node:internal|at .*\\.js:/);

    const unsupportedFormat = runCli([project, "--format=xml"]);
    assert.equal(unsupportedFormat.status, 1);
    assert.match(unsupportedFormat.stderr, /Unsupported report format: xml/);

    const invalidConfig = join(root, "invalid-config.json");
    await writeFile(invalidConfig, "{ invalid");
    const malformedConfig = runCli([project, "--config=" + invalidConfig]);
    assert.equal(malformedConfig.status, 1);
    assert.match(malformedConfig.stderr, /Project config is not valid JSON/);

    const blockedOutput = join(root, "existing-directory");
    await mkdir(blockedOutput);
    const outputFailure = runCli([project, "--format=json", "--output=" + blockedOutput]);
    assert.equal(outputFailure.status, 1);
    assert.match(outputFailure.stderr, /EISDIR|illegal operation|is a directory/i);

    const cleanProject = join(root, "clean-js-project");
    await mkdir(join(cleanProject, "src"), { recursive: true });
    await mkdir(join(cleanProject, "tests"), { recursive: true });
    await writeFile(join(cleanProject, "package.json"), JSON.stringify({
      name: "clean-js-project", version: "1.0.0", scripts: { test: "node --test" }
    }));
    await writeFile(join(cleanProject, "package-lock.json"), "{}");
    await writeFile(join(cleanProject, "src", "index.js"), "export const healthy = true;\\n");
    await writeFile(join(cleanProject, "tests", "index.test.js"),
      'import { healthy } from "../src/index.js";\\nvoid healthy;\\n');

    const recovered = runCli([cleanProject, "--format=json"]);
    assert.equal(recovered.status, 0, recovered.stderr || recovered.stdout);
    const report = JSON.parse(recovered.stdout);
    assert.equal(report.target.project, "clean-js-project");
    assert.equal(report.analysisScope.complete, true);
    assert.equal(report.analysisScope.assessmentStatus, "scanned");
    assert.equal(report.scoring.passed, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rule execution errors fail closed, redact evidence, and do not poison the next audit", async () => {
  let calls = 0;
  const registry = new RuleRegistry();
  registry.register({
    id: "phase6.recovery-probe",
    specialist: "code-quality",
    evaluate() {
      calls += 1;
      if (calls === 1) throw new Error("Injected failure with API_KEY=" + TOKEN);
      return [];
    }
  });
  const engine = new ExpertQAEngine({ registry, config: projectConfig });

  const first = await engine.audit({});
  assert.equal(first.summary.rulesWithErrors, 1);
  assert.equal(first.execution[0].status, "error");
  assert.equal(first.scoring.blockedByExecutionErrors, true);
  assert.equal(JSON.stringify(first).includes(TOKEN), false);

  const second = await engine.audit({});
  assert.equal(second.summary.rulesWithErrors, 0);
  assert.equal(second.execution[0].status, "passed");
  assert.equal(second.scoring.blockedByExecutionErrors, false);
  assert.equal(second.scoring.passed, true);
});
