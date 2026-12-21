import test from "node:test";
import assert from "node:assert/strict";
import { calculateScore } from "../src/core/scoring.js";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditProject } from "../src/adapters/filesystem/audit-project.js";
import { codeMetricsRules } from "../src/specialists/code-metrics-rules.js";
import { projectRules } from "../src/specialists/project-rules.js";

function file(path, content, extension = ".js") {
  return { path, extension, content, lineCount: content.split(/\r\n|\n|\r/).length };
}

function rule(id) {
  const selected = codeMetricsRules.find((item) => item.id === id);
  assert.ok(selected, "rule " + id + " must exist");
  return selected.evaluate;
}

const evaluateComplexity = rule("code-quality.cyclomatic-complexity");
const evaluateMaintainability = rule("code-quality.function-maintainability");
const evaluateDuplicates = rule("code-quality.duplicate-function-bodies");
const evaluateCoverage = rule("code-quality.code-metrics-coverage");
const evaluateSummary = rule("code-quality.code-metrics-summary");

test("AST complexity counts conditional, loop, switch and logical decision paths", () => {
  const source = [
    "export function routeDecision(input, state) {",
    "  let output = 0;",
    "  if (input > 0) {",
    "    if (input > 10) output += 2;",
    "    else if (input > 5) output += 1;",
    "  }",
    "  for (let index = 0; index < input; index += 1) {",
    "    if (index % 2 === 0) output += 1;",
    "  }",
    "  switch (state) {",
    "    case 'ready': output += 3; break;",
    "    case 'waiting': output += 2; break;",
    "    default: output -= 1;",
    "  }",
    "  return output > 0 && input < 100 ? output : 0;",
    "}"
  ].join("\n");
  const context = {
    projectFiles: [file("src/decision.js", source)],
    thresholds: { maxCyclomaticComplexity: 4 }
  };
  const findings = evaluateComplexity(context);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].evidence.functionName, "routeDecision");
  assert.ok(findings[0].evidence.cyclomaticComplexity > 4);
  assert.equal(findings[0].metadata.detector, "estree-ast-cyclomatic-complexity");
  assert.equal(findings[0].classification, "observation");
  assert.equal(findings[0].severity, "info");
});

test("maintainability metrics report long functions and excessive parameter lists as review-only", () => {
  const body = Array.from({ length: 84 }, (_, index) =>
    "  const value" + index + " = " + index + ";"
  ).join("\n");
  const source = "function hardToMaintain(a, b, c, d, e, f) {\n" +
    body + "\n  return value83;\n}";
  const findings = evaluateMaintainability({
    projectFiles: [file("src/large-function.js", source)]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].evidence.functionName, "hardToMaintain");
  assert.ok(findings[0].evidence.lineCount > 80);
  assert.equal(findings[0].evidence.parameterCount, 6);
  assert.ok(findings[0].evidence.maintainabilityScore < 100);
  assert.ok(findings[0].evidence.signals.includes("function-lines"));
  assert.ok(findings[0].evidence.signals.includes("parameter-count"));
  assert.equal(findings[0].metadata.scoreKind, "heuristic-not-standardized-maintainability-index");
  assert.equal(findings[0].metadata.confidence, "review-only");
});

test("duplicate function bodies ignore formatting and comments but preserve exact identifiers", () => {
  const first = [
    "function first(input) {",
    "  const stepOne = input + 1;",
    "  const stepTwo = stepOne * 2;",
    "  const stepThree = stepTwo + stepOne;",
    "  const stepFour = stepThree - 3;",
    "  const stepFive = Math.max(0, stepFour);",
    "  const stepSix = String(stepFive);",
    "  const stepSeven = stepSix.trim();",
    "  return stepSeven;",
    "}"
  ].join("\n");
  const second = [
    "function second(input){",
    "/* same executable body, different whitespace and comments */",
    "const stepOne=input+1;",
    "const stepTwo=stepOne*2;",
    "const stepThree=stepTwo+stepOne;",
    "const stepFour=stepThree-3;",
    "const stepFive=Math.max(0,stepFour);",
    "const stepSix=String(stepFive);",
    "const stepSeven=stepSix.trim();",
    "return stepSeven;",
    "}"
  ].join("\n");
  const renamed = second.replaceAll("stepOne", "renamedOne");
  const findings = evaluateDuplicates({
    projectFiles: [
      file("src/first.js", first),
      file("src/second.js", second),
      file("src/renamed.js", renamed)
    ]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].evidence.occurrenceCount, 2);
  assert.equal(findings[0].evidence.occurrences.length, 2);
  assert.equal(findings[0].metadata.confidence, "review-only");
  assert.equal(findings[0].metadata.automaticRefactoringAllowed, false);
});

test("metrics parse JavaScript, TypeScript and React TSX while reporting actual parse omissions", () => {
  const context = {
    projectFiles: [
      file("src/valid.js", "export function valid() { return 1; }"),
      file("src/broken.js", "export function broken( {"),
      file("src/widget.tsx", "export const Widget = () => <div />;", ".tsx"),
      file("src/model.ts", "export interface Model { id: string }", ".ts"),
      file("tests/fixture.js", "function fixture() { if (true) return 1; return 0; }")
    ]
  };
  const coverage = evaluateCoverage(context);
  assert.equal(coverage.length, 1);
  assert.equal(coverage[0].metadata.confidence, "coverage-warning");
  assert.equal(coverage[0].evidence.summary.filesAnalyzed, 3);
  assert.equal(coverage[0].evidence.summary.parseSkippedFiles, 1);
  assert.equal(coverage[0].evidence.summary.unsupportedSourceFiles, 0);
  assert.equal(coverage[0].evidence.summary.functionsAnalyzed, 2);
  const summary = evaluateSummary(context);
  assert.equal(summary.length, 1);
  assert.equal(summary[0].evidence.summary.parser, "Acorn + Babel (ESTree)");
  assert.equal(summary[0].evidence.summary.supportedExtensions.join(","), ".js,.mjs,.cjs,.jsx,.ts,.tsx,.mts,.cts");

  const scopedOnly = evaluateCoverage({
    projectFiles: [file("src/only-python.py", "def greet(): return 'hi'", ".py")]
  });
  assert.equal(scopedOnly.length, 1);
  assert.equal(scopedOnly[0].classification, "observation");
  assert.equal(scopedOnly[0].metadata.confidence, "scope-limitation");
  assert.equal(scopedOnly[0].evidence.summary.unsupportedSourceFiles, 1);

  const scriptsAndSchemas = evaluateCoverage({
    projectFiles: [
      file("scripts/check.sh", "if [ -f package.json ]; then echo yes; fi", ".sh"),
      file("scripts/deploy.ps1", "Write-Output 'deploy'", ".ps1"),
      file("schema/api.graphql", "type Query { status: String! }", ".graphql")
    ]
  });
  assert.equal(scriptsAndSchemas.length, 1);
  assert.equal(scriptsAndSchemas[0].metadata.confidence, "scope-limitation");
  assert.equal(scriptsAndSchemas[0].evidence.summary.unsupportedSourceFiles, 3);
  assert.deepEqual(scriptsAndSchemas[0].evidence.summary.excludedExtensions, [".graphql", ".ps1", ".sh"]);
});


test("large production modules above the former 500-function cap retain complete AST metrics", () => {
  const count = 650;
  const source = Array.from({ length: count }, (_, index) =>
    "function generated" + index + "(value) { return value + " + index + "; }"
  ).join("\n");
  const context = { projectFiles: [file("src/large-production-module.js", source)] };
  const coverage = evaluateCoverage(context);
  assert.deepEqual(coverage, [], "650 supported functions must fit within the bounded per-file metrics limit");
  const summary = evaluateSummary(context)[0].evidence.summary;
  assert.equal(summary.functionsAnalyzed, count);
  assert.equal(summary.truncated, false);
  assert.equal(summary.parseSkippedFiles, 0);
});

test("all code-metrics rules are registered in the project audit rule set", () => {
  const registered = new Set(projectRules.map((item) => item.id));
  for (const id of [
    "code-quality.cyclomatic-complexity",
    "code-quality.function-maintainability",
    "code-quality.duplicate-function-bodies",
    "code-quality.code-metrics-coverage",
    "code-quality.code-metrics-summary"
  ]) assert.equal(registered.has(id), true, id + " must be registered");
});

test("project audit publishes AST metrics, duplicate counts and partial language coverage", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-code-metrics-"));
  try {
    await mkdir(join(root, "src"));
    await writeFile(join(root, "package.json"), JSON.stringify({ name: "code-metrics-fixture" }));
    const sharedBody = [
      "  const one = input + 1;",
      "  const two = one * 2;",
      "  const three = two + one;",
      "  const four = three - 3;",
      "  const five = Math.max(0, four);",
      "  const six = String(five);",
      "  const seven = six.trim();",
      "  return seven;"
    ].join("\n");
    await writeFile(join(root, "src", "first.js"), "export function first(input) {\n" + sharedBody + "\n}\n");
    await writeFile(join(root, "src", "second.js"), "export function second(input) {\n" + sharedBody + "\n}\n");
    await writeFile(join(root, "src", "typed.ts"), "interface Typed { value: string }\n");

    const report = await auditProject(root);
    assert.equal(report.analysisScope.codeMetrics.status, "heuristic-complete");
    assert.equal(report.analysisScope.codeMetrics.parser, "Acorn + Babel (ESTree)");
    assert.equal(report.analysisScope.codeMetrics.filesAnalyzed, 3);
    assert.equal(report.analysisScope.codeMetrics.functionsAnalyzed, 2);
    assert.equal(report.analysisScope.codeMetrics.duplicateGroups, 1);
    assert.equal(report.analysisScope.codeMetrics.unsupportedSourceFiles, 0);
    assert.equal(report.analysisScope.codeMetrics.scopeLimited, false);
    assert.equal(report.analysisScope.assessmentStatus, "partial",
      "typed files are covered by the module graph but local binding heuristics remain JavaScript-only");
    assert.ok(report.diagnostics.some((item) =>
      item.ruleId === "code-quality.duplicate-function-bodies"
    ));
    assert.equal(report.diagnostics.some((item) =>
      item.ruleId === "code-quality.code-metrics-coverage"
    ), false, "supported TypeScript files must not produce unsupported-parser coverage warnings");
    assert.ok(report.diagnostics.some((item) =>
      item.id === "CODE-DEAD-LOCAL-TYPED-SCOPE"
    ), "local symbol analysis remains explicitly partial for typed files");
    assert.ok(report.diagnostics.filter((item) =>
      item.ruleId.startsWith("code-quality.") &&
      ["code-quality.cyclomatic-complexity","code-quality.function-maintainability",
        "code-quality.duplicate-function-bodies","code-quality.code-metrics-summary",
        "code-quality.code-metrics-coverage"].includes(item.ruleId)
    ).every((item) => item.severity === "info"),
    "AST metrics are advisory and must not fail or penalize the project score");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test("complexity threshold is strict and a single straight-line function remains at baseline", () => {
  const source = [
    "function straightLine(value) { return value + 1; }",
    "function oneDecision(value) { if (value) return 1; return 0; }"
  ].join("\n");
  const atBoundary = evaluateComplexity({
    projectFiles: [file("src/boundaries.js", source)],
    thresholds: { maxCyclomaticComplexity: 2 }
  });
  assert.deepEqual(atBoundary, [], "complexity equal to the configured threshold is not reported");

  const overBoundary = evaluateComplexity({
    projectFiles: [file("src/boundaries.js", source)],
    thresholds: { maxCyclomaticComplexity: 1 }
  });
  assert.equal(overBoundary.length, 1);
  assert.equal(overBoundary[0].evidence.functionName, "oneDecision");
  assert.equal(overBoundary[0].evidence.cyclomaticComplexity, 2);
});

test("nested function branches are not charged to the containing function", () => {
  const source = [
    "function outer(value) {",
    "  if (value) return nested(value);",
    "  return 0;",
    "  function nested(inner) {",
    "    if (inner > 0) return 1;",
    "    if (inner > 3) return 2;",
    "    return 0;",
    "  }",
    "}"
  ].join("\n");
  const findings = evaluateComplexity({
    projectFiles: [file("src/nested-functions.js", source)],
    thresholds: { maxCyclomaticComplexity: 2 }
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].evidence.functionName, "nested");
  assert.equal(findings[0].evidence.cyclomaticComplexity, 3);
});

test("maintainability thresholds do not flag a function exactly at the line and parameter boundaries", () => {
  const statements = Array.from({ length: 77 }, (_, index) =>
    "  const value" + index + " = " + index + ";"
  ).join("\n");
  const source = "function boundary(a, b, c, d, e) {\n" + statements +
    "\n  return value76;\n}";
  const findings = evaluateMaintainability({
    projectFiles: [file("src/maintainability-boundary.js", source)]
  });
  assert.equal(source.split("\n").length, 80);
  assert.deepEqual(findings, [], "80 lines and 5 parameters are within the documented limits");
});

test("short repeated bodies and test-only code are excluded from duplicate findings", () => {
  const shortBody = [
    "function first(value) {",
    "  const next = value + 1;",
    "  return next;",
    "}"
  ].join("\n");
  const longTestBody = [
    "function fixture(value) {",
    "  const first = value + 1;",
    "  const second = first * 2;",
    "  const third = second + first;",
    "  const fourth = third - 2;",
    "  const fifth = Math.max(0, fourth);",
    "  const sixth = String(fifth);",
    "  const seventh = sixth.trim();",
    "  return seventh;",
    "}"
  ].join("\n");
  const findings = evaluateDuplicates({
    projectFiles: [
      file("src/first.js", shortBody),
      file("src/second.js", shortBody.replace("first", "second")),
      file("tests/fixture-a.test.js", longTestBody),
      file("tests/fixture-b.test.js", longTestBody)
    ]
  });
  assert.deepEqual(findings, []);
});

test("advisory metric findings do not change the score or quality-gate result", () => {
  const findings = evaluateComplexity({
    projectFiles: [file("src/complex.js", [
      "function complex(value) {",
      "  if (value > 0) return 1;",
      "  if (value < 0) return -1;",
      "  return 0;",
      "}"
    ].join("\n"))],
    thresholds: { maxCyclomaticComplexity: 1 }
  });
  const options = {
    weights: { "code-quality": 1 },
    includedSpecialists: ["code-quality"]
  };
  const baseline = calculateScore([], options);
  const reportDiagnostics = findings.map((item) => ({
    ...item,
    specialist: "code-quality"
  }));
  const withAdvisoryMetrics = calculateScore(reportDiagnostics, options);
  assert.equal(findings.length, 1);
  assert.equal(withAdvisoryMetrics.score, baseline.score);
  assert.equal(withAdvisoryMetrics.passed, baseline.passed);
  assert.equal(withAdvisoryMetrics.blockedByInconclusive, false);
  assert.equal(withAdvisoryMetrics.classificationCounts.observation, 1);
});
test("comment-only lines do not satisfy the duplicate executable-line minimum", () => {
  const denseLine = "  const " + Array.from({ length: 10 }, (_, index) =>
    "part" + index + " = value + " + index
  ).join(", ") + "; return part9;";
  const makeFunction = (name) => [
    "function " + name + "(value) {",
    denseLine,
    "  // comment-only line",
    "",
    "  /* another comment-only line */",
    "  /* another comment-only line */",
    "}"
  ].join("\n");
  const findings = evaluateDuplicates({
    projectFiles: [
      file("src/dense-one.js", makeFunction("first")),
      file("src/dense-two.js", makeFunction("second"))
    ]
  });
  assert.deepEqual(findings, [],
    "token-identical bodies with fewer than six executable-token lines must not qualify by comment padding");
});

test("TypeScript and React TSX functions receive AST complexity and maintainability metrics", () => {
  const ts = [
    "export function calculate(value: number): number {",
    "  if (value > 10) return value * 2;",
    "  return value + 1;",
    "}"
  ].join("\n");
  const tsx = [
    "type Props = { enabled: boolean; label: string };",
    "export function StatusCard(props: Props) {",
    "  if (props.enabled) {",
    "    return <section aria-label={props.label}>{props.label}</section>;",
    "  }",
    "  return <section>Disabled</section>;",
    "}"
  ].join("\n");
  const findings = evaluateComplexity({
    projectFiles: [
      file("src/math.ts", ts, ".ts"),
      file("src/StatusCard.tsx", tsx, ".tsx")
    ],
    thresholds: { maxCyclomaticComplexity: 1 }
  });
  assert.equal(findings.length, 2);
  assert.deepEqual(findings.map(item => item.evidence.functionName).sort(), ["StatusCard", "calculate"]);
  assert.ok(findings.every(item => item.metadata.detector === "estree-ast-cyclomatic-complexity"));
});

test("token-identical TypeScript function bodies can be grouped for duplicate review", () => {
  const makeTyped = (name) => [
    "export function " + name + "(input: number): string {",
    "  const next = input + 1;",
    "  const doubled = next * 2;",
    "  const adjusted = doubled - 3;",
    "  const clamped = Math.max(0, adjusted);",
    "  const text = String(clamped);",
    "  const result = text.trim();",
    "  return result;",
    "}"
  ].join("\n");
  const findings = evaluateDuplicates({
    projectFiles: [
      file("src/one.ts", makeTyped("one"), ".ts"),
      file("src/two.ts", makeTyped("two"), ".ts")
    ]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].evidence.occurrenceCount, 2);
  assert.equal(findings[0].metadata.detector, "exact-estree-token-fingerprint");
});
