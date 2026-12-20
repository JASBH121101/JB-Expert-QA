import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  appendSccmAssessment,
  buildSccmReport,
  evaluateSccmNode,
  validateSccmAssessment,
  validateSccmHistory,
  validateSccmInventory
} from "../src/index.js";

const inventory = JSON.parse(await readFile(new URL("../manifests/inventory.v1.json", import.meta.url), "utf8"));
const history = JSON.parse(await readFile(new URL("../manifests/assessments.v1.json", import.meta.url), "utf8"));
const currentSnapshotSourceId = "jb-expert-qa-main-77c30cb";
const historicalSnapshotSourceIds = new Set(["jb-expert-qa-main-77352d6", currentSnapshotSourceId, "jb-expert-qa-main-25e70b5"]);
const historicalHistory = history.filter((entry) => !historicalSnapshotSourceIds.has(entry.sourceId));
const historicalInventory = { ...inventory, nodes: inventory.nodes.filter((node) => node.id !== "jb.api-testing-engine") };
const sourceSha = inventory.sources[0].commitSha;

function evidence(outcome = "success", commitSha = sourceSha) {
  return [{
    kind: "workflow-run",
    reference: "https://github.com/example/repo/actions/runs/100",
    commitSha,
    outcome,
    summary: "Deterministic SCCM test evidence."
  }];
}

function assessment(nodeId, options = {}) {
  const node = inventory.nodes.find((entry) => entry.id === nodeId);
  const source = inventory.sources.find((entry) => entry.id === node.sourceId);
  const {
    assessmentId = "asmt.test." + nodeId.split(".").at(-1),
    status = "PASS",
    assessedAt = "2026-11-18T19:11:00Z",
    ev = evidence(status === "FAIL" ? "failure" : "success", source.commitSha),
    findings = []
  } = options;
  return {
    assessmentId,
    nodeId,
    version: node.version,
    commitSha: source.commitSha,
    status,
    assessedAt,
    evidence: ev,
    findings
  };
}

function fixtureInventory({ optionalComponent = false, withDependency = false } = {}) {
  const nodes = [
    ["fixture.ecosystem", "Fixture ecosystem", "ecosystem", null, true],
    ["fixture.engine", "Fixture engine", "engine", "fixture.ecosystem", true],
    ["fixture.branch", "Fixture branch", "branch", "fixture.engine", true],
    ["fixture.subbranch", "Fixture subbranch", "subbranch", "fixture.branch", true],
    ["fixture.module", "Fixture module", "module", "fixture.subbranch", true],
    ["fixture.component", "Fixture component", "component", "fixture.module", !optionalComponent],
    ["fixture.dependency-module", "Dependency module", "module", "fixture.subbranch", true],
    ["fixture.dependency-component", "Dependency component", "component", "fixture.dependency-module", true]
  ].map(([id, name, level, parentId, critical]) => ({
    id, name, level, parentId, sourceId: "fixture-main", version: "1.0.0", critical, dependencies: []
  }));
  if (withDependency) nodes.find((node) => node.id === "fixture.module").dependencies.push("fixture.dependency-component");
  return {
    schema: "jb.sccm.inventory/v1",
    inventoryVersion: "1.0.0",
    generatedAt: "2026-11-18T19:00:00Z",
    sources: [{
      id: "fixture-main",
      repository: "example/repo",
      ref: "main",
      commitSha: sourceSha
    }],
    nodes
  };
}

function passHistory(testInventory, ids, assessedAt = "2026-11-18T19:11:00Z") {
  return ids.map((nodeId, index) => {
    const node = testInventory.nodes.find((entry) => entry.id === nodeId);
    return {
      assessmentId: "asmt.fixture." + index,
      nodeId,
      version: node.version,
      commitSha: sourceSha,
      status: "PASS",
      assessedAt,
      evidence: evidence(),
      findings: []
    };
  });
}

test("the versioned hierarchy inventory validates with all six certification levels", () => {
  const result = validateSccmInventory(inventory);
  assert.equal(result.valid, true, result.errors.join("; "));
  assert.deepEqual(
    [...new Set(inventory.nodes.map((node) => node.level))].sort(),
    ["branch", "component", "ecosystem", "engine", "module", "subbranch"]
  );
  assert.equal(inventory.nodes.length, 167);
  assert.equal(inventory.nodes.filter((node) => node.level === "engine").length, 9);
});

test("inventory rejects missing hierarchy parents, wrong parent levels and dependency cycles", () => {
  const malformed = structuredClone(fixtureInventory({ withDependency: true }));
  malformed.nodes.find((node) => node.id === "fixture.engine").parentId = "fixture.component";
  malformed.nodes.find((node) => node.id === "fixture.dependency-component").dependencies.push("fixture.module");
  const result = validateSccmInventory(malformed);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.includes("must have a ecosystem parent")));
  assert.ok(result.errors.some((error) => error.includes("cycle detected")));
});

test("inventory rejects invalid source snapshot references and duplicate node identifiers", () => {
  const malformed = structuredClone(fixtureInventory());
  malformed.sources[0].commitSha = "1234";
  malformed.nodes.push(structuredClone(malformed.nodes[1]));
  const result = validateSccmInventory(malformed);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.includes("full 40-character SHA")));
  assert.ok(result.errors.some((error) => error.includes("duplicated")));
});

test("inventory requires exactly one ecosystem root", () => {
  const malformed = structuredClone(fixtureInventory());
  malformed.nodes.push({
    ...structuredClone(malformed.nodes[0]),
    id: "fixture.second-ecosystem",
    name: "Second fixture ecosystem"
  });
  const result = validateSccmInventory(malformed);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.includes("exactly one ecosystem root")));
});

test("versioned assessment history enforces duplicate IDs and timestamp monotonicity", () => {
  const versioned = history.find((entry) => entry.sourceId === currentSnapshotSourceId);
  assert.ok(versioned, "fixture must include versioned snapshot assessments");

  const duplicate = validateSccmHistory(inventory, [...history, structuredClone(versioned)]);
  assert.equal(duplicate.valid, false);
  assert.ok(duplicate.errors.some((error) => error.includes("duplicate assessmentId")));

  const index = history.indexOf(versioned);
  const previous = [...history.slice(0, index)].reverse().find((entry) => entry.nodeId === versioned.nodeId);
  assert.ok(previous, "versioned assessment must have a prior history entry");
  const outOfOrder = {
    ...structuredClone(versioned),
    assessmentId: "asmt.versioned.timestamp-regression",
    assessedAt: new Date(Date.parse(previous.assessedAt) - 1000).toISOString()
  };
  const chronology = validateSccmHistory(inventory, [...history, outOfOrder]);
  assert.equal(chronology.valid, false);
  assert.ok(chronology.errors.some((error) => error.includes("history timestamps move backwards")));
});

test("inventory rejects accessor properties without executing them", () => {
  let invoked = false;
  const input = structuredClone(fixtureInventory());
  Object.defineProperty(input, "schema", {
    enumerable: true,
    get() {
      invoked = true;
      return "jb.sccm.inventory/v1";
    }
  });
  assert.equal(validateSccmInventory(input).valid, false);
  assert.equal(invoked, false);
});

test("the append-only evidence ledger contains valid per-source exact-SHA assessments", () => {
  const result = validateSccmHistory(inventory, history);
  assert.equal(result.valid, true, result.errors.join("; "));
  assert.ok(history.length >= 604, "append-only history must retain the current snapshot, Phase 6 and all targeted hierarchy recertifications");
  assert.equal(new Set(history.filter((entry) => entry.sourceId === currentSnapshotSourceId).map((entry) => entry.nodeId)).size, 127);
  assert.equal(history.filter((entry) => entry.sourceId === "jb-expert-qa-main-0c3bef31").length, 4);
  assert.ok(history.every((entry) => {
    const node = inventory.nodes.find((item) => item.id === entry.nodeId);
    const sourceId = node && (entry.sourceId ?? node.sourceId);
    const source = inventory.sources.find((item) => item.id === sourceId);
    return Boolean(source && entry.commitSha === source.commitSha);
  }));
});

test("current snapshot assessments use exact-SHA evidence and keep unassessed nodes PENDING", () => {
  const current = history.filter((entry) => entry.sourceId === currentSnapshotSourceId);
  const latest = new Map();
  for (const entry of current) latest.set(entry.nodeId, entry);
  const inScope = inventory.nodes.filter((node) =>
    node.inScope !== false && node.sourceId !== "jb-expert-qa-pr378-phase6"
  );
  const source = inventory.sources.find((item) => item.id === currentSnapshotSourceId);
  const passedNodes = new Set([
    "jb.expert-qa", "jb.security-guard", "jb.malware-engine", "jb.resilience-engine",
    "jb.threat-lab", "jb.advisor-engine", "jb.localization-engine", "jb.currency-engine",
    "jb.api-testing-engine",
    "jb.ecosystem",
    "jb.localization-engine.runtime",
    "jb.localization-engine.runtime.intl",
    "jb.localization-engine.runtime.module",
    "jb.localization-engine.runtime.canonicalization",
    "jb.localization-engine.runtime.fallback",
    "jb.localization-engine.runtime.plurals",
    "jb.localization-engine.runtime.dates-numbers",
    "jb.currency-engine.money",
    "jb.currency-engine.money.precision",
    "jb.currency-engine.money.module",
    "jb.currency-engine.money.iso4217",
    "jb.currency-engine.money.minor-units",
    "jb.currency-engine.money.fx",
    "jb.currency-engine.money.formatting",
    "jb.security-guard.runtime",
    "jb.security-guard.runtime.request-defense",
    "jb.security-guard.runtime.module",
    "jb.security-guard.runtime.authentication",
    "jb.security-guard.runtime.rate-limit",
    "jb.security-guard.runtime.csrf",
    "jb.security-guard.runtime.upload",
    "jb.security-guard.adapters",
    "jb.security-guard.adapters.php-python",
    "jb.security-guard.adapters.module",
    "jb.security-guard.adapters.php",
    "jb.security-guard.adapters.python",
    "jb.security-guard.adapters.contracts",
    "jb.expert-qa.language",
    "jb.expert-qa.language.translation-integrity",
    "jb.expert-qa.language.module",
    "jb.expert-qa.language.locale-normalization",
    "jb.expert-qa.language.catalog-parser",
    "jb.expert-qa.language.placeholder-parity",
    "jb.expert-qa.language.glossary",
    "jb.expert-qa.language.translation-memory",
    "jb.expert-qa.language.cldr-catalog-audit",
    "jb.expert-qa.language.semantic-integrity",
    "jb.expert-qa.language.filesystem-adapter",
    "jb.expert-qa.language.review-state",
    "jb.expert-qa.language.linguistic-signals",
    "jb.expert-qa.language.regional-style-signals",
    "jb.expert-qa.language.register-signals",
    "jb.advisor-engine.recommendation",
    "jb.advisor-engine.recommendation.fragrance",
    "jb.advisor-engine.recommendation.module",
    "jb.advisor-engine.recommendation.identity",
    "jb.advisor-engine.recommendation.ranking",
    "jb.advisor-engine.recommendation.explanation",
    "jb.advisor-engine.recommendation.domain-adapter",
    "jb.expert-qa.visual",
    "jb.expert-qa.visual.browser-analysis",
    "jb.expert-qa.visual.module",
    "jb.expert-qa.visual.screenshot-diff",
    "jb.expert-qa.visual.layout-overflow",
    "jb.expert-qa.visual.responsive-matrix",
    "jb.expert-qa.visual.browser-state",
    "jb.expert-qa.security",
    "jb.expert-qa.security.static-analysis",
    "jb.expert-qa.security.module",
    "jb.expert-qa.security.rule-integrity",
    "jb.expert-qa.security.dependency-audit",
    "jb.expert-qa.security.finding-evidence",
    "jb.expert-qa.database",
    "jb.expert-qa.database.integration",
    "jb.expert-qa.database.module",
    "jb.expert-qa.database.postgres",
    "jb.expert-qa.database.migrations",
    "jb.expert-qa.database.transactions",
    "jb.expert-qa.package",
    "jb.expert-qa.package.distribution",
    "jb.expert-qa.package.module",
    "jb.expert-qa.package.consumer-install",
    "jb.expert-qa.package.exports",
    "jb.expert-qa.package.boundaries",
    "jb.expert-qa.regression",
    "jb.expert-qa.regression.matrix",
    "jb.expert-qa.regression.module",
    "jb.expert-qa.regression.node-matrix",
    "jb.expert-qa.regression.platform-matrix",
    "jb.expert-qa.regression.fixture-integrity",
    "jb.resilience-engine.policy",
    "jb.resilience-engine.policy.a1-gates",
    "jb.resilience-engine.policy.a1-module",
    "jb.resilience-engine.policy.owner-approval",
    "jb.resilience-engine.policy.action-eligibility",
    "jb.resilience-engine.orchestration",
    "jb.threat-lab.simulation.safety-policy",
    "jb.threat-lab.simulation.coverage",
    "jb.threat-lab.simulation.evidence",
    "jb.malware-engine.analysis",
    "jb.malware-engine.analysis.static-inspection",
    "jb.malware-engine.analysis.module",
    "jb.malware-engine.analysis.archive",
    "jb.malware-engine.analysis.patterns",
    "jb.malware-engine.analysis.calibration",
    "jb.malware-engine.safety",
    "jb.malware-engine.safety.resource-bounds",
    "jb.malware-engine.safety.module",
    "jb.malware-engine.safety.size-limits",
    "jb.malware-engine.safety.object-safety",
    "jb.malware-engine.safety.temp-files",
    "jb.threat-lab.simulation",
    "jb.threat-lab.simulation.six-tier",
    "jb.threat-lab.simulation.module",
    "jb.expert-qa.currency",
    "jb.expert-qa.currency.locale-validation",
    "jb.expert-qa.currency.module",
    "jb.expert-qa.currency.iso-registry",
    "jb.expert-qa.currency.decimal-precision",
    "jb.expert-qa.currency.formatting",
    "jb.expert-qa.core",
    "jb.expert-qa.core.analysis-core",
    "jb.expert-qa.core.module",
    "jb.expert-qa.core.parser",
    "jb.expert-qa.core.rules",
    "jb.expert-qa.core.findings"
  ]);
  assert.equal(latest.size, inScope.length);
  assert.equal(source.commitSha, "77c30cbd6fe69dd5081d644934c3e222fb8b146c");
  for (const node of inScope) {
    const entry = latest.get(node.id);
    assert.equal(entry.commitSha, source.commitSha, node.id);
    if (passedNodes.has(node.id)) {
      assert.equal(entry.status, "PASS", node.id);
      assert.ok(entry.evidence.length > 0, node.id);
      assert.ok(entry.evidence.every((item) => item.outcome === "success" && item.commitSha === source.commitSha), node.id);
      assert.deepEqual(entry.findings, []);
    } else {
      assert.equal(entry.status, "PENDING", node.id);
      assert.deepEqual(entry.evidence, []);
      assert.ok(entry.findings.length > 0);
    }
  }
  assert.equal(latest.get("jb.localization-engine").status, "PASS");
  assert.equal(latest.get("jb.currency-engine").status, "PASS");
  assert.equal([...latest.values()].filter((entry) => entry.status === "PASS").length, 126);
  assert.equal([...latest.values()].filter((entry) => entry.status === "PENDING").length, 1);
  assert.equal([...latest.values()].filter((entry) => entry.status === "FAIL").length, 0);
});


test("targeted current-snapshot hierarchies have exact-SHA component evidence and preserve parent gates", () => {
  const certifiedIds = [
  "jb.advisor-engine.recommendation",
  "jb.advisor-engine.recommendation.fragrance",
  "jb.advisor-engine.recommendation.module",
  "jb.advisor-engine.recommendation.identity",
  "jb.advisor-engine.recommendation.ranking",
  "jb.advisor-engine.recommendation.explanation",
  "jb.advisor-engine.recommendation.domain-adapter",
  "jb.expert-qa.visual",
  "jb.expert-qa.visual.browser-analysis",
  "jb.expert-qa.visual.module",
  "jb.expert-qa.visual.screenshot-diff",
  "jb.expert-qa.visual.layout-overflow",
  "jb.expert-qa.visual.responsive-matrix",
  "jb.expert-qa.visual.browser-state",
  "jb.expert-qa.security",
  "jb.expert-qa.security.static-analysis",
  "jb.expert-qa.security.module",
  "jb.expert-qa.security.rule-integrity",
  "jb.expert-qa.security.dependency-audit",
  "jb.expert-qa.security.finding-evidence",
  "jb.expert-qa.database",
  "jb.expert-qa.database.integration",
  "jb.expert-qa.database.module",
  "jb.expert-qa.database.postgres",
  "jb.expert-qa.database.migrations",
  "jb.expert-qa.database.transactions",
  "jb.expert-qa.package",
  "jb.expert-qa.package.distribution",
  "jb.expert-qa.package.module",
  "jb.expert-qa.package.consumer-install",
  "jb.expert-qa.package.exports",
  "jb.expert-qa.package.boundaries",
  "jb.expert-qa.regression",
  "jb.expert-qa.regression.matrix",
  "jb.expert-qa.regression.module",
  "jb.expert-qa.regression.node-matrix",
  "jb.expert-qa.regression.platform-matrix",
  "jb.expert-qa.regression.fixture-integrity",
  "jb.resilience-engine.policy",
  "jb.resilience-engine.policy.a1-gates",
  "jb.resilience-engine.policy.a1-module",
  "jb.resilience-engine.policy.owner-approval",
  "jb.resilience-engine.policy.action-eligibility",
  "jb.resilience-engine.orchestration",
  "jb.threat-lab.simulation.safety-policy",
  "jb.threat-lab.simulation.coverage",
  "jb.threat-lab.simulation.evidence",
  "jb.malware-engine.analysis",
  "jb.malware-engine.analysis.static-inspection",
  "jb.malware-engine.analysis.module",
  "jb.malware-engine.analysis.archive",
  "jb.malware-engine.analysis.patterns",
  "jb.malware-engine.analysis.calibration",
  "jb.malware-engine.safety",
  "jb.malware-engine.safety.resource-bounds",
  "jb.malware-engine.safety.module",
  "jb.malware-engine.safety.size-limits",
  "jb.malware-engine.safety.object-safety",
  "jb.malware-engine.safety.temp-files",
  "jb.threat-lab.simulation",
  "jb.threat-lab.simulation.six-tier",
  "jb.threat-lab.simulation.module",
  "jb.expert-qa.currency",
  "jb.expert-qa.currency.locale-validation",
  "jb.expert-qa.currency.module",
  "jb.expert-qa.currency.iso-registry",
  "jb.expert-qa.currency.decimal-precision",
  "jb.expert-qa.currency.formatting",
  "jb.expert-qa.core",
  "jb.expert-qa.core.analysis-core",
  "jb.expert-qa.core.module",
  "jb.expert-qa.core.parser",
  "jb.expert-qa.core.rules",
  "jb.expert-qa.core.findings",
  "jb.ecosystem"
];
  for (const id of certifiedIds) {
    const entry = [...history].reverse().find(item => item.sourceId === currentSnapshotSourceId && item.nodeId === id);
    assert.ok(entry, id);
    assert.equal(entry.status, "PASS", id);
    assert.equal(entry.commitSha, "77c30cbd6fe69dd5081d644934c3e222fb8b146c", id);
    assert.ok(entry.evidence.length >= 2, id);
    assert.ok(entry.evidence.every(item => item.outcome === "success" && item.commitSha === entry.commitSha), id);
    assert.deepEqual(entry.findings, [], id);
  }

  for (const id of [
    "jb.advisor-engine.recommendation",
    "jb.expert-qa.visual",
    "jb.expert-qa.security",
    "jb.expert-qa.database",
    "jb.expert-qa.package",
    "jb.expert-qa.regression",
    "jb.resilience-engine.policy",
    "jb.resilience-engine.orchestration",
    "jb.malware-engine.analysis",
    "jb.malware-engine.safety",
    "jb.malware-engine",
    "jb.expert-qa.currency",
    "jb.expert-qa.core",
    "jb.expert-qa.core.analysis-core",
    "jb.expert-qa.core.module"
  ]) {
    const result = evaluateSccmNode(inventory, history, id);
    assert.equal(result.ownStatus, "PASS", id);
    assert.equal(result.status, "PASS", id);
  }
  for (const id of [
    "jb.threat-lab.simulation.safety-policy",
    "jb.threat-lab.simulation.coverage",
    "jb.threat-lab.simulation.evidence"
  ]) {
    const result = evaluateSccmNode(inventory, history, id);
    assert.equal(result.ownStatus, "PASS", id);
    assert.equal(result.status, "PASS", id);
  }

  const coreBranch = evaluateSccmNode(inventory, history, "jb.expert-qa.core");
  const coreSubbranch = evaluateSccmNode(inventory, history, "jb.expert-qa.core.analysis-core");
  const coreModule = evaluateSccmNode(inventory, history, "jb.expert-qa.core.module");
  for (const node of [coreBranch, coreSubbranch, coreModule]) {
    assert.equal(node.ownStatus, "PASS", node.id);
    assert.equal(node.status, "PASS", node.id);
  }
  assert.equal(coreModule.children.length, 3);
  assert.ok(coreModule.children.every((component) =>
    component.ownStatus === "PASS" &&
    component.status === "PASS" &&
    component.evidenceCount === 2 &&
    component.commitSha === "77c30cbd6fe69dd5081d644934c3e222fb8b146c"
  ));

  const orchestration = evaluateSccmNode(inventory, history, "jb.resilience-engine.orchestration");
  assert.equal(orchestration.ownStatus, "PASS");
  assert.equal(orchestration.status, "PASS");
  assert.equal(orchestration.evidenceCount, 6);
  assert.equal(orchestration.commitSha, "77c30cbd6fe69dd5081d644934c3e222fb8b146c");

  const currencyBranch = evaluateSccmNode(inventory, history, "jb.expert-qa.currency");
  const currencySubbranch = evaluateSccmNode(inventory, history, "jb.expert-qa.currency.locale-validation");
  const currencyModule = evaluateSccmNode(inventory, history, "jb.expert-qa.currency.module");
  for (const node of [currencyBranch, currencySubbranch, currencyModule]) {
    assert.equal(node.ownStatus, "PASS", node.id);
    assert.equal(node.status, "PASS", node.id);
  }
  assert.equal(currencyModule.children.length, 3);
  assert.ok(currencyModule.children.every((component) =>
    component.ownStatus === "PASS" &&
    component.status === "PASS" &&
    component.evidenceCount === 4 &&
    component.commitSha === "77c30cbd6fe69dd5081d644934c3e222fb8b146c"
  ));
  assert.equal(evaluateSccmNode(inventory, history, "jb.advisor-engine").status, "PASS");
  assert.equal(evaluateSccmNode(inventory, history, "jb.expert-qa").status, "PASS");
  assert.equal(evaluateSccmNode(inventory, history, "jb.resilience-engine").status, "PASS");
  for (const id of ["jb.threat-lab.simulation", "jb.threat-lab.simulation.six-tier", "jb.threat-lab.simulation.module"]) {
    const result = evaluateSccmNode(inventory, history, id);
    assert.equal(result.ownStatus, "PASS", id);
    assert.equal(result.status, "PENDING", id);
  }
  assert.equal(evaluateSccmNode(inventory, history, "jb.malware-engine").status, "PASS");
  assert.equal(evaluateSccmNode(inventory, history, "jb.threat-lab.simulation").status, "PENDING");
  const ecosystemRoot = evaluateSccmNode(inventory, history, "jb.ecosystem");
  assert.equal(ecosystemRoot.ownStatus, "PASS");
  assert.equal(ecosystemRoot.status, "PENDING");
});

test("Language QA hierarchy has exact-SHA evidence for branch, subbranch, module and all components", () => {
  const branch = evaluateSccmNode(inventory, history, "jb.expert-qa.language");
  const subbranch = evaluateSccmNode(inventory, history, "jb.expert-qa.language.translation-integrity");
  const module = evaluateSccmNode(inventory, history, "jb.expert-qa.language.module");
  assert.equal(branch.ownStatus, "PASS");
  assert.equal(branch.status, "PASS");
  assert.equal(subbranch.ownStatus, "PASS");
  assert.equal(subbranch.status, "PASS");
  assert.equal(module.ownStatus, "PASS");
  assert.equal(module.status, "PASS");
  assert.equal(module.children.length, 12);
  assert.ok(module.children.every((component) =>
    component.ownStatus === "PASS" &&
    component.status === "PASS" &&
    component.evidenceCount === 4 &&
    component.commitSha === "77c30cbd6fe69dd5081d644934c3e222fb8b146c"
  ));
  assert.equal(evaluateSccmNode(inventory, history, "jb.expert-qa").status, "PASS");
  assert.equal(evaluateSccmNode(inventory, history, "jb.localization-engine").status, "PASS");
});

test("Localization Engine hierarchy has exact-SHA evidence at branch, subbranch, module and component levels", () => {
  const branch = evaluateSccmNode(inventory, history, "jb.localization-engine.runtime");
  const subbranch = evaluateSccmNode(inventory, history, "jb.localization-engine.runtime.intl");
  const module = evaluateSccmNode(inventory, history, "jb.localization-engine.runtime.module");
  const engine = evaluateSccmNode(inventory, history, "jb.localization-engine");
  for (const node of [branch, subbranch, module, engine]) {
    assert.equal(node.ownStatus, "PASS", node.id);
    assert.equal(node.status, "PASS", node.id);
  }
  assert.equal(module.children.length, 4);
  assert.ok(module.children.every((component) =>
    component.ownStatus === "PASS" &&
    component.status === "PASS" &&
    component.evidenceCount === 4 &&
    component.commitSha === "77c30cbd6fe69dd5081d644934c3e222fb8b146c"
  ));
});

test("Currency Engine hierarchy has exact-SHA evidence at branch, subbranch, module and component levels", () => {
  const branch = evaluateSccmNode(inventory, history, "jb.currency-engine.money");
  const subbranch = evaluateSccmNode(inventory, history, "jb.currency-engine.money.precision");
  const module = evaluateSccmNode(inventory, history, "jb.currency-engine.money.module");
  const engine = evaluateSccmNode(inventory, history, "jb.currency-engine");
  for (const node of [branch, subbranch, module, engine]) {
    assert.equal(node.ownStatus, "PASS", node.id);
    assert.equal(node.status, "PASS", node.id);
  }
  assert.equal(module.children.length, 4);
  assert.ok(module.children.every((component) =>
    component.ownStatus === "PASS" &&
    component.status === "PASS" &&
    component.evidenceCount === 4 &&
    component.commitSha === "77c30cbd6fe69dd5081d644934c3e222fb8b146c"
  ));
});

test("Security Guard runtime and adapter hierarchies have exact-SHA component evidence", () => {
  const runtimeIds = [
    "jb.security-guard.runtime",
    "jb.security-guard.runtime.request-defense",
    "jb.security-guard.runtime.module"
  ];
  const adapterIds = [
    "jb.security-guard.adapters",
    "jb.security-guard.adapters.php-python",
    "jb.security-guard.adapters.module"
  ];
  for (const id of [...runtimeIds, ...adapterIds, "jb.security-guard"]) {
    const result = evaluateSccmNode(inventory, history, id);
    assert.equal(result.ownStatus, "PASS", id);
    assert.equal(result.status, "PASS", id);
  }
  const runtime = evaluateSccmNode(inventory, history, "jb.security-guard.runtime.module");
  const adapters = evaluateSccmNode(inventory, history, "jb.security-guard.adapters.module");
  assert.equal(runtime.children.length, 4);
  assert.ok(runtime.children.every((component) =>
    component.ownStatus === "PASS" &&
    component.status === "PASS" &&
    component.evidenceCount === 4 &&
    component.commitSha === "77c30cbd6fe69dd5081d644934c3e222fb8b146c"
  ));
  assert.equal(adapters.children.length, 3);
  assert.equal(adapters.children.find((n) => n.id.endsWith(".php")).evidenceCount, 5);
  assert.equal(adapters.children.find((n) => n.id.endsWith(".python")).evidenceCount, 5);
  assert.equal(adapters.children.find((n) => n.id.endsWith(".contracts")).evidenceCount, 6);
  assert.ok(adapters.children.every((component) => component.status === "PASS" && component.ownStatus === "PASS"));
  assert.equal(evaluateSccmNode(inventory, history, "jb.ecosystem").status, "PENDING");
});

test("PASS requires success evidence bound to the exact source commit", () => {
  const component = assessment("jb.expert-qa.language.semantic-integrity");
  assert.equal(validateSccmAssessment(inventory, component).valid, true);
  assert.equal(validateSccmAssessment(inventory, { ...component, evidence: [] }).valid, false);
  const mismatched = { ...component, evidence: evidence("success", "1".repeat(40)) };
  const mismatchResult = validateSccmAssessment(inventory, mismatched);
  assert.equal(mismatchResult.valid, false);
  assert.ok(mismatchResult.errors.some((error) => error.includes("must match the assessed commit")));
});

test("versioned assessments preserve immutable evidence across source revisions", () => {
  const fixture = fixtureInventory();
  const original = {
    assessmentId: "asmt.fixture.original",
    nodeId: "fixture.component",
    version: "1.0.0",
    commitSha: sourceSha,
    status: "PASS",
    assessedAt: "2026-11-18T19:11:00Z",
    evidence: evidence("success", sourceSha),
    findings: []
  };
  const nextSha = "a".repeat(40);
  fixture.sources.push({
    id: "fixture-next",
    repository: "example/repo",
    ref: "main",
    commitSha: nextSha
  });
  const revised = {
    assessmentId: "asmt.fixture.revised",
    nodeId: "fixture.component",
    version: "1.0.0",
    commitSha: nextSha,
    status: "PASS",
    assessedAt: "2026-11-18T19:12:00Z",
    evidence: evidence("success", nextSha),
    findings: [],
    sourceId: "fixture-next"
  };
  const appended = appendSccmAssessment(fixture, [original], revised);
  assert.equal(appended.length, 2);
  assert.equal(appended[0].commitSha, sourceSha);
  assert.equal(appended[1].commitSha, nextSha);
  assert.equal(validateSccmHistory(fixture, appended).valid, true);
  const latest = evaluateSccmNode(fixture, appended, "fixture.component");
  assert.equal(latest.status, "PASS");
  assert.equal(latest.commitSha, nextSha);
});

test("versioned assessments cannot cite a source snapshot from another repository", () => {
  const fixture = fixtureInventory();
  const nextSha = "b".repeat(40);
  fixture.sources.push({
    id: "fixture-foreign",
    repository: "other/repo",
    ref: "main",
    commitSha: nextSha
  });
  const invalid = {
    assessmentId: "asmt.fixture.foreign",
    nodeId: "fixture.component",
    version: "1.0.0",
    commitSha: nextSha,
    status: "PASS",
    assessedAt: "2026-11-18T19:11:00Z",
    evidence: evidence("success", nextSha),
    findings: [],
    sourceId: "fixture-foreign"
  };
  const result = validateSccmAssessment(fixture, invalid);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.includes("node's registered repository")));
});

test("PASS cannot include unresolved findings and FAIL requires failure evidence", () => {
  const passWithFinding = assessment("jb.expert-qa.language.semantic-integrity", {
    findings: ["Unresolved semantic drift"]
  });
  assert.equal(validateSccmAssessment(inventory, passWithFinding).valid, false);
  const failWithoutEvidence = assessment("jb.expert-qa.language.semantic-integrity", {
    status: "FAIL",
    ev: evidence("success")
  });
  assert.equal(validateSccmAssessment(inventory, failWithoutEvidence).valid, false);
});

test("assessment history is append-only, immutable and timestamp-monotonic per node", () => {
  const existing = historicalHistory;
  const first = assessment("jb.expert-qa.visual.screenshot-diff", {
    status: "PENDING",
    assessmentId: "asmt.visual.pending",
    assessedAt: "2026-11-18T20:57:00Z",
    ev: []
  });
  const next = appendSccmAssessment(inventory, existing, first);
  assert.equal(next.length, existing.length + 1);
  assert.equal(Object.isFrozen(next), true);
  assert.equal(Object.isFrozen(next.at(-1)), true);
  assert.equal(existing.length, historicalHistory.length);
  assert.throws(() => appendSccmAssessment(inventory, next, first), /already exists/);
  const older = { ...first, assessmentId: "asmt.visual.older", assessedAt: "2026-11-18T20:56:00Z" };
  assert.throws(() => appendSccmAssessment(inventory, next, older), /cannot move backwards/);
});

test("Language QA is PASS at component, module, subbranch and branch levels", () => {
  const branch = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.language");
  const module = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.language.module");
  const components = branch.children[0].children[0].children;
  assert.equal(branch.status, "PASS");
  assert.equal(branch.children[0].status, "PASS");
  assert.equal(module.status, "PASS");
  assert.equal(components.length, 12);
  assert.ok(components.every((component) => component.status === "PASS"));
  assert.equal(components.find((component) => component.id === "jb.expert-qa.language.linguistic-signals").ownStatus, "PASS");
  assert.equal(components.find((component) => component.id === "jb.expert-qa.language.regional-style-signals").ownStatus, "PASS");
  assert.equal(components.find((component) => component.id === "jb.expert-qa.language.register-signals").ownStatus, "PASS");
  assert.equal(components.find((component) => component.id === "jb.expert-qa.language.cldr-catalog-audit").ownStatus, "PASS");
});


test("Localization Engine branch and subbranch are PASS with historical CLDR dependency intact", () => {
  const pluralRules = evaluateSccmNode(inventory, historicalHistory, "jb.localization-engine.runtime.plurals");
  const branch = evaluateSccmNode(inventory, historicalHistory, "jb.localization-engine.runtime");
  const subbranch = evaluateSccmNode(inventory, historicalHistory, "jb.localization-engine.runtime.intl");
  const module = evaluateSccmNode(inventory, historicalHistory, "jb.localization-engine.runtime.module");
  const engine = evaluateSccmNode(inventory, historicalHistory, "jb.localization-engine");
  assert.equal(pluralRules.status, "PASS");
  assert.equal(pluralRules.ownStatus, "PASS");
  assert.equal(module.status, "PASS");
  assert.equal(branch.status, "PASS");
  assert.equal(subbranch.status, "PASS");
  assert.equal(engine.status, "PASS");
});

test("Expert QA is PASS after all in-scope critical branches pass", () => {
  const visual = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.visual.module");
  const visualBranch = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.visual");
  const expert = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa");
  assert.equal(visual.ownStatus, "PASS");
  assert.equal(visual.status, "PASS");
  assert.equal(visualBranch.status, "PASS");
  assert.equal(visualBranch.children[0].status, "PASS");
  assert.equal(visual.blockingChildren.length, 0);
  assert.equal(expert.ownStatus, "PASS");
  assert.equal(expert.status, "PASS");
  assert.equal(evaluateSccmNode(historicalInventory, historicalHistory, "jb.ecosystem").status, "PASS");
});

test("Security QA branch, static-analysis subbranch and module are PASS within their declared scope", () => {
  const branch = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.security");
  const subbranch = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.security.static-analysis");
  const module = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.security.module");
  assert.equal(branch.status, "PASS");
  assert.equal(subbranch.status, "PASS");
  assert.equal(module.status, "PASS");
  assert.equal(module.children.length, 3);
  assert.ok(module.children.every((component) => component.ownStatus === "PASS" && component.status === "PASS"));
  assert.equal(evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa").status, "PASS");
});

test("Resilience A2 and A3 capabilities are explicitly out of scope and do not block the engine", () => {
  const excludedIds = inventory.nodes.filter((node) => node.inScope === false).map((node) => node.id);
  assert.equal(excludedIds.length, 18);
  for (const id of excludedIds) {
    const result = evaluateSccmNode(inventory, historicalHistory, id);
    assert.equal(result.status, "OUT_OF_SCOPE", id);
    assert.equal(result.inScope, false, id);
  }
  const engine = evaluateSccmNode(inventory, historicalHistory, "jb.resilience-engine");
  assert.equal(engine.status, "PASS");
  assert.equal(engine.blockingChildren.length, 0);
});

test("Currency Engine branch, precision subbranch and curated components are PASS", () => {
  const branch = evaluateSccmNode(inventory, historicalHistory, "jb.currency-engine.money");
  const subbranch = evaluateSccmNode(inventory, historicalHistory, "jb.currency-engine.money.precision");
  const module = evaluateSccmNode(inventory, historicalHistory, "jb.currency-engine.money.module");
  const engine = evaluateSccmNode(inventory, historicalHistory, "jb.currency-engine");
  assert.equal(module.status, "PASS");
  assert.equal(subbranch.status, "PASS");
  assert.equal(branch.status, "PASS");
  assert.equal(engine.status, "PASS");
  assert.ok(module.children.every((component) => component.status === "PASS"));
  assert.equal(module.children.find((component) => component.id === "jb.currency-engine.money.fx").ownStatus, "PASS");
});

test("Currency QA hierarchy passes at component, module, subbranch and branch levels", () => {
  const branch = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.currency");
  const subbranch = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.currency.locale-validation");
  const module = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.currency.module");
  assert.equal(module.status, "PASS");
  assert.equal(subbranch.status, "PASS");
  assert.equal(branch.status, "PASS");
  assert.equal(module.children.length, 3);
  assert.ok(module.children.every((component) => component.ownStatus === "PASS" && component.status === "PASS"));
  assert.equal(evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa").status, "PASS");
});

test("Database QA PostgreSQL integration hierarchy passes without certifying unsupported adapters", () => {
  const branch = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.database");
  const subbranch = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.database.integration");
  const module = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.database.module");
  assert.equal(module.status, "PASS");
  assert.equal(subbranch.status, "PASS");
  assert.equal(branch.status, "PASS");
  assert.equal(module.children.length, 3);
  assert.ok(module.children.every((component) => component.ownStatus === "PASS" && component.status === "PASS"));
  assert.equal(evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa").status, "PASS");
  assert.equal(evaluateSccmNode(historicalInventory, historicalHistory, "jb.ecosystem").status, "PASS");
});

test("Package QA distribution hierarchy is PASS on the clean consumer install matrix", () => {
  const branch = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.package");
  const subbranch = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.package.distribution");
  const module = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.package.module");
  assert.equal(module.status, "PASS");
  assert.equal(subbranch.status, "PASS");
  assert.equal(branch.status, "PASS");
  assert.equal(module.children.length, 3);
  assert.ok(module.children.every((component) => component.ownStatus === "PASS" && component.status === "PASS"));
  assert.equal(evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa").status, "PASS");
});

test("Resilience A1 remains certified while A2 and A3 are excluded from certification scope", () => {
  const policy = evaluateSccmNode(inventory, historicalHistory, "jb.resilience-engine.policy");
  assert.equal(policy.status, "PASS");
  assert.equal(policy.children[0].status, "PASS");
  assert.equal(policy.children[0].children[0].status, "PASS");
  assert.ok(policy.children[0].children[0].children.every((component) => component.status === "PASS"));

  const excludedRoots = [
    "jb.resilience-engine.orchestration.a2-readonly",
    "jb.resilience-engine.containment",
    "jb.resilience-engine.failover"
  ];
  for (const id of excludedRoots) {
    const result = evaluateSccmNode(inventory, historicalHistory, id);
    assert.equal(result.status, "OUT_OF_SCOPE", id);
    assert.equal(result.inScope, false, id);
  }
  assert.equal(evaluateSccmNode(inventory, historicalHistory, "jb.resilience-engine").status, "PASS");
});
test("a critical component failure propagates through every ancestor", () => {
  const failure = assessment("jb.expert-qa.language.semantic-integrity", {
    assessmentId: "asmt.language.semantic-integrity.failure",
    status: "FAIL",
    assessedAt: "2026-11-18T19:12:00Z",
    ev: evidence("failure")
  });
  const changed = appendSccmAssessment(inventory, historicalHistory, failure);
  assert.equal(evaluateSccmNode(inventory, changed, "jb.expert-qa.language").status, "FAIL");
  assert.equal(evaluateSccmNode(inventory, changed, "jb.expert-qa").status, "FAIL");
  assert.equal(evaluateSccmNode(inventory, changed, "jb.ecosystem").status, "FAIL");
});

test("non-critical in-scope component failure blocks every parent", () => {
  const fixture = fixtureInventory({ optionalComponent: true });
  const ids = fixture.nodes.map((node) => node.id);
  const allPass = passHistory(fixture, ids);
  const failure = {
    assessmentId: "asmt.optional.failure",
    nodeId: "fixture.component",
    version: "1.0.0",
    commitSha: sourceSha,
    status: "FAIL",
    assessedAt: "2026-11-18T19:12:00Z",
    evidence: evidence("failure"),
    findings: ["Non-critical component failure"]
  };
  const updated = appendSccmAssessment(fixture, allPass, failure);
  const root = evaluateSccmNode(fixture, updated, "fixture.ecosystem");
  assert.equal(root.status, "FAIL");
  const module = evaluateSccmNode(fixture, updated, "fixture.module");
  assert.equal(module.status, "FAIL");
  assert.equal(module.blockingChildren[0].status, "FAIL");
  assert.equal(module.warnings[0].status, "FAIL");

  const pending = passHistory(fixture, ids.filter((id) => id !== "fixture.component"));
  assert.equal(evaluateSccmNode(fixture, pending, "fixture.ecosystem").status, "PENDING");
  assert.equal(evaluateSccmNode(fixture, pending, "fixture.module").blockingChildren[0].status, "PENDING");
});

test("out-of-scope component does not block its parent", () => {
  const fixture = fixtureInventory({ optionalComponent: true });
  fixture.nodes.find((node) => node.id === "fixture.component").inScope = false;
  const ids = fixture.nodes.map((node) => node.id).filter((id) => id !== "fixture.component");
  const report = evaluateSccmNode(fixture, passHistory(fixture, ids), "fixture.ecosystem");
  assert.equal(report.status, "PASS");
  const module = evaluateSccmNode(fixture, passHistory(fixture, ids), "fixture.module");
  assert.equal(module.children.find((node) => node.id === "fixture.component").status, "OUT_OF_SCOPE");
  assert.equal(module.blockingChildren.length, 0);
});

test("required dependencies block certification until the dependency is PASS", () => {
  const fixture = fixtureInventory({ withDependency: true });
  const ids = fixture.nodes.map((node) => node.id).filter((id) => id !== "fixture.dependency-component");
  const entries = passHistory(fixture, ids);
  const module = evaluateSccmNode(fixture, entries, "fixture.module");
  assert.equal(module.ownStatus, "PASS");
  assert.equal(module.status, "PENDING");
  assert.deepEqual(module.blockingDependencies, [{ id: "fixture.dependency-component", status: "PENDING" }]);
});

test("SCCM report applies exact-SHA hierarchy evidence without bypassing dependencies", () => {
  const report = buildSccmReport(inventory, history);
  assert.equal(report.schema, "jb.sccm.report/v1");
  assert.equal(report.status, "PENDING");
  assert.equal(report.counts.component.total, 87);
  assert.equal(report.counts.component.OUT_OF_SCOPE, 10);
  assert.equal(report.counts.component.inScope, 77);
  assert.equal(report.progress.total, 149);
  assert.equal(report.progress.passed, 143);
  assert.equal(report.progress.pending, 6);
  assert.equal(report.progress.failed, 0);
  assert.equal(report.progress.outOfScope, 18);
});

 
test("Regression and Core QA hierarchies pass within their declared parser and fixture coverage", () => {
  const regression = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.regression");
  const regressionModule = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.regression.module");
  const regressionComponents = regressionModule.children;
  assert.equal(regression.status, "PASS");
  assert.equal(regression.children[0].status, "PASS");
  assert.equal(regressionModule.status, "PASS");
  assert.equal(regressionComponents.length, 3);
  assert.ok(regressionComponents.every((component) =>
    component.status === "PASS" && component.ownStatus === "PASS"
  ));

  const core = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.core");
  const coreSubbranch = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.core.analysis-core");
  const coreModule = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.core.module");
  const coreRules = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.core.rules");
  const coreFindings = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.core.findings");
  const coreParser = evaluateSccmNode(inventory, historicalHistory, "jb.expert-qa.core.parser");
  assert.equal(coreRules.status, "PASS");
  assert.equal(coreFindings.status, "PASS");
  assert.equal(coreParser.status, "PASS");
  assert.equal(coreModule.status, "PASS");
  assert.equal(coreSubbranch.status, "PASS");
  assert.equal(core.status, "PASS");
});

test("post-merge recertification uses the exact 25e70b5 source and keeps Threat Lab isolation pending", () => {
  const sourceId = "jb-expert-qa-main-25e70b5";
  const source = inventory.sources.find((item) => item.id === sourceId);
  assert.ok(source);
  assert.equal(source.commitSha, "25e70b589909999401160b6d85354a44d8374dba");
  const recertified = history.filter((entry) => entry.sourceId === sourceId);
  assert.equal(recertified.length, 14);
  assert.ok(recertified.every((entry) => entry.commitSha === source.commitSha));
  const latest = new Map(recertified.map((entry) => [entry.nodeId, entry]));
  assert.equal(latest.get("jb.expert-qa.visual.layout-overflow")?.status, "PASS");
  assert.equal(latest.get("jb.threat-lab.simulation.coverage")?.status, "PASS");
  assert.equal(latest.get("jb.threat-lab.simulation.isolation")?.status, "PENDING");
  assert.ok(latest.get("jb.threat-lab.simulation.isolation").findings.length > 0);
});

test("history validation fails closed on malformed entries rather than throwing", () => {
  const result = validateSccmHistory(inventory, [null, {}]);
  assert.equal(result.valid, false);
  assert.ok(result.errors.length > 0);
});


test("Security Guard runtime request-defense hierarchy passes within exact-SHA Node.js 22/24 evidence", () => {
  const runtime = evaluateSccmNode(inventory, historicalHistory, "jb.security-guard.runtime");
  const requestDefense = evaluateSccmNode(inventory, historicalHistory, "jb.security-guard.runtime.request-defense");
  const module = evaluateSccmNode(inventory, historicalHistory, "jb.security-guard.runtime.module");
  assert.equal(runtime.status, "PASS");
  assert.equal(requestDefense.status, "PASS");
  assert.equal(module.status, "PASS");
  assert.equal(module.children.length, 4);
  assert.ok(module.children.every((component) => component.status === "PASS" && component.ownStatus === "PASS"));
});


test("historical module PASS evidence is preserved while A2/A3 remain excluded", () => {
  const certified = [
    "jb.security-guard.adapters.php", "jb.security-guard.adapters.python", "jb.security-guard.adapters.contracts",
    "jb.security-guard.adapters.module", "jb.security-guard.adapters.php-python", "jb.security-guard.adapters",
    "jb.malware-engine.analysis.archive", "jb.malware-engine.analysis.patterns", "jb.malware-engine.analysis.calibration",
    "jb.malware-engine.safety.size-limits", "jb.malware-engine.safety.object-safety", "jb.malware-engine.safety.temp-files",
    "jb.malware-engine.analysis.static-inspection", "jb.malware-engine.safety.resource-bounds",
    "jb.malware-engine.analysis", "jb.malware-engine.safety",
    "jb.threat-lab.simulation.isolation", "jb.threat-lab.simulation.safety-policy", "jb.threat-lab.simulation.coverage",
    "jb.threat-lab.simulation.evidence", "jb.threat-lab.simulation.six-tier", "jb.threat-lab.simulation",
    "jb.advisor-engine.recommendation.identity", "jb.advisor-engine.recommendation.ranking",
    "jb.advisor-engine.recommendation.explanation", "jb.advisor-engine.recommendation.domain-adapter",
    "jb.advisor-engine.recommendation.fragrance", "jb.advisor-engine.recommendation"
  ];
  for (const id of certified) {
    const result = evaluateSccmNode(inventory, historicalHistory, id);
    assert.equal(result.ownStatus, "PASS", id);
    assert.equal(result.status, "PASS", id);
  }
  const excluded = inventory.nodes.filter((node) => node.inScope === false);
  assert.equal(excluded.length, 18);
  assert.ok(excluded.every((node) => node.critical === false));
  const report = buildSccmReport(inventory, history);
  assert.equal(report.status, "PENDING");
  assert.equal(report.historyEntries, history.length);
  assert.equal(report.progress.total, 149);
  assert.equal(report.progress.pending, 6);
  assert.equal(report.progress.failed, 0);
  assert.equal(report.progress.outOfScope, 18);
});

test("Project Audit hierarchy has six-level exact-SHA PASS evidence and does not over-certify the ecosystem", () => {
  const snapshotId = "jb-expert-qa-pr378-phase6";
  const snapshotSha = "7978abc6d1e95bc36ed81d106d0d15dda1704536";
  const projectNodes = inventory.nodes.filter((node) =>
    node.id === "jb.expert-qa.project-audit" ||
    node.id.startsWith("jb.expert-qa.project-audit.")
  );
  const projectHistory = history.filter((entry) => entry.sourceId === snapshotId);

  assert.equal(inventory.inventoryVersion, "1.2.12");
  assert.equal(inventory.nodes.length, 167);
  assert.equal(projectNodes.length, 22);
  assert.equal(projectHistory.length, 22);
  assert.equal(validateSccmInventory(inventory).valid, true);
  assert.equal(validateSccmHistory(inventory, history).valid, true);

  const source = inventory.sources.find((item) => item.id === snapshotId);
  assert.ok(source);
  assert.equal(source.commitSha, snapshotSha);
  assert.equal(source.ref, "refs/pull/378/head");

  const recertSourceId = "jb-expert-qa-pr378-recert-54c42c7";
  const recertSourceSha = "54c42c73ad54de2e91b0404418de6ab7d1c9ff2f";
  const recertSource = inventory.sources.find((item) => item.id === recertSourceId);
  assert.ok(recertSource);
  assert.equal(recertSource.commitSha, recertSourceSha);
  assert.equal(recertSource.ref, "refs/pull/378/head");
  const recertHistory = history.filter((entry) => entry.sourceId === recertSourceId);
  assert.equal(recertHistory.length, 22);

  const latestAssessmentsByNode = new Map(history.map((entry) => [entry.nodeId, entry]));
  for (const node of projectNodes) {
    const latest = latestAssessmentsByNode.get(node.id);
    assert.ok(latest, node.id);
    assert.equal(latest.status, "PASS", node.id);
    assert.equal(latest.commitSha, recertSourceSha, node.id);
    assert.equal(latest.sourceId, recertSourceId, node.id);
    assert.ok(latest.evidence.length >= 2, node.id);
    assert.ok(latest.evidence.every((item) =>
      item.outcome === "success" && item.commitSha === recertSourceSha &&
      item.reference.startsWith("https://github.com/JASBH121101/JB-Expert-QA/actions/runs/")
    ), node.id);
    assert.deepEqual(latest.findings, [], node.id);
  }

  const latestByNode = new Map(projectHistory.map((entry) => [entry.nodeId, entry]));
  for (const node of projectNodes) {
    const entry = latestByNode.get(node.id);
    assert.ok(entry, node.id);
    assert.equal(entry.status, "PASS", node.id);
    assert.equal(entry.commitSha, snapshotSha, node.id);
    assert.ok(entry.evidence.length > 0, node.id);
    assert.ok(entry.evidence.every((item) =>
      item.outcome === "success" &&
      item.commitSha === snapshotSha &&
      item.reference.startsWith("https://github.com/JASBH121101/JB-Expert-QA/actions/runs/")
    ), node.id);
    assert.deepEqual(entry.findings, [], node.id);
  }

  // Evaluate the registered Expert QA engine once. The returned recursive tree
  // proves all 22 Project Audit nodes have PASS own/effective status without
  // revalidating the full append-only history once for each descendant.
  const expertQa = evaluateSccmNode(inventory, history, "jb.expert-qa");
  assert.equal(expertQa.ownStatus, "PASS");
  assert.equal(expertQa.status, "PASS");
  const branch = expertQa.children.find((node) => node.id === "jb.expert-qa.project-audit");
  assert.ok(branch);
  assert.equal(branch.level, "branch");
  assert.equal(branch.ownStatus, "PASS");
  assert.equal(branch.status, "PASS");
  assert.equal(branch.children.length, 3);
  assert.ok(branch.children.every((subbranch) =>
    subbranch.level === "subbranch" &&
    subbranch.ownStatus === "PASS" &&
    subbranch.status === "PASS" &&
    subbranch.children.length === 2
  ));
  for (const subbranch of branch.children) {
    for (const module of subbranch.children) {
      assert.equal(module.level, "module", module.id);
      assert.equal(module.ownStatus, "PASS", module.id);
      assert.equal(module.status, "PASS", module.id);
      assert.equal(module.children.length, 2, module.id);
      assert.ok(module.children.every((component) =>
        component.level === "component" &&
        component.ownStatus === "PASS" &&
        component.status === "PASS"
      ), module.id);
    }
  }

  const ecosystemRoot = evaluateSccmNode(inventory, history, "jb.ecosystem");
  assert.equal(ecosystemRoot.status, "PENDING",
    "the ecosystem must remain pending while the unrelated Threat Lab isolation component is unresolved");
  assert.equal(ecosystemRoot.criticalFailure, false);
});
