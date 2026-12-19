import test from "node:test";
import assert from "node:assert/strict";
import { snapshotImmutableValue } from "../src/core/safe-record.js";
import { ENGINE_VERSION } from "../src/core/version.js";
import {
  ExpertQAEngine,
  RuleRegistry,
  createDiagnostic,
  calculateScore,
  FINDING_CLASSIFICATIONS
} from "../src/index.js";

const config = {
  profile: "test",
  weights: { "ui-ux": 50, responsive: 50 },
  severityPenalties: { critical: 25, high: 12, medium: 5, low: 2, info: 0 },
  thresholds: { failOnCritical: true }
};

test("registry rejects duplicate rule identifiers", () => {
  const registry = new RuleRegistry();
  const rule = { id: "test.rule", specialist: "ui-ux", evaluate: () => [] };
  registry.register(rule);
  assert.throws(() => registry.register(rule), /already registered/);
});

test("registry supports project-specific specialist identifiers", () => {
  const registry = new RuleRegistry();
  registry.register({
    id: "erp.inventory.low-stock",
    specialist: "erp-inventory",
    evaluate: () => []
  });
  assert.deepEqual(registry.listSpecialists(), ["erp-inventory"]);
  assert.equal(registry.list({ specialist: "erp-inventory" }).length, 1);
});

test("registry rejects malformed specialist identifiers", () => {
  const registry = new RuleRegistry();
  assert.throws(() => registry.register({
    id: "invalid.specialist",
    specialist: "ERP Inventory",
    evaluate: () => []
  }), /valid specialist id/);
});

test("diagnostics require fields and valid severity", () => {
  assert.throws(() => createDiagnostic({ id: "x" }), /required/);
  assert.throws(() => createDiagnostic({
    id: "x", specialist: "ui-ux", title: "x", description: "x", severity: "urgent"
  }), /Unknown severity/);
});

test("engine runs rules and returns structured findings", async () => {
  const registry = new RuleRegistry();
  registry.register({
    id: "layout.overflow",
    specialist: "responsive",
    evaluate: () => ({
      id: "RESP-001",
      title: "Horizontal overflow",
      description: "Content exceeds the viewport width.",
      severity: "high",
      recommendation: "Inspect fixed widths and overflowing children."
    })
  });

  const report = await new ExpertQAEngine({ registry, config }).audit();
  assert.equal(report.summary.rulesExecuted, 1);
  assert.equal(report.summary.findings, 1);
  assert.equal(report.diagnostics[0].severity, "high");
  assert.equal(report.scoring.passed, true);
  assert.equal(report.version, ENGINE_VERSION);
  assert.deepEqual(report.summary.specialists, ["responsive"]);
});

test("engine supports project-specific specialists when their weight is configured", async () => {
  const registry = new RuleRegistry();
  registry.register({
    id: "erp.inventory.integrity",
    specialist: "erp-inventory",
    evaluate: () => []
  });
  const report = await new ExpertQAEngine({
    registry,
    config: { weights: { "erp-inventory": 100 } }
  }).audit();
  assert.equal(report.scoring.score, 100);
  assert.equal(report.scoring.passed, true);
});

test("configured minimum score controls approval", () => {
  const result = calculateScore([{
    specialist: "responsive",
    severity: "medium"
  }], {
    weights: config.weights,
    minimumScore: 98
  });
  assert.equal(result.score, 98);
  assert.equal(result.passed, true);
});

test("only specialists included in the audit affect its score", () => {
  const result = calculateScore([{
    specialist: "responsive",
    severity: "high"
  }], {
    weights: { responsive: 20, "ui-ux": 20, accessibility: 15, performance: 15, functional: 20, consistency: 10 },
    includedSpecialists: ["responsive"]
  });
  assert.equal(result.score, 88);
  assert.deepEqual(result.assessedSpecialists, ["responsive"]);
});


test("legacy scoring policies keep new specialists visible but explicitly unweighted", () => {
  const result = calculateScore([], {
    weights: { responsive: 100 },
    includedSpecialists: ["responsive", "language"]
  });
  assert.equal(result.score, 100);
  assert.equal(result.passed, true);
  assert.deepEqual(result.unweightedSpecialists, ["language"]);
  assert.equal(result.specialistScores.language, 100);
});

test("unweighted specialist findings block a pass until the policy assigns a weight", () => {
  const result = calculateScore([{
    specialist: "language",
    severity: "high"
  }], {
    weights: { responsive: 100 },
    includedSpecialists: ["responsive", "language"]
  });
  assert.equal(result.score, 100);
  assert.equal(result.passed, false);
  assert.equal(result.blockedByUnweightedFindings, true);
});

test("audit cannot pass when a rule execution fails", async () => {
  const registry = new RuleRegistry();
  registry.register({
    id: "test.failure",
    specialist: "ui-ux",
    evaluate() { throw new Error("simulated failure"); }
  });
  const report = await new ExpertQAEngine({ registry, config }).audit();
  assert.equal(report.scoring.passed, false);
  assert.equal(report.scoring.blockedByExecutionErrors, true);
});

test("audit with no registered rules cannot pass", async () => {
  const report = await new ExpertQAEngine({
    registry: new RuleRegistry(),
    config
  }).audit();
  assert.equal(report.scoring.score, null);
  assert.equal(report.scoring.passed, false);
});

test("critical findings block approval", () => {
  const result = calculateScore([{
    specialist: "ui-ux",
    severity: "critical"
  }], { weights: config.weights, failOnCritical: true });
  assert.equal(result.passed, false);
  assert.equal(result.blockedByCritical, true);
});

test("rule execution errors are reported without crashing the audit", async () => {
  const registry = new RuleRegistry();
  registry.register({
    id: "test.failure",
    specialist: "ui-ux",
    evaluate() { throw new Error("simulated failure"); }
  });

  const report = await new ExpertQAEngine({ registry, config }).audit();
  assert.equal(report.summary.rulesWithErrors, 1);
  assert.equal(report.execution[0].status, "error");
});

test("rule timeouts bound stalled asynchronous specialists and fail the audit closed", async () => {
  const registry = new RuleRegistry();
  let receivedSignal;
  registry.register({
    id: "test.stalled",
    specialist: "ui-ux",
    evaluate(_context, { signal }) {
      receivedSignal = signal;
      return new Promise(() => {});
    }
  });

  const report = await new ExpertQAEngine({
    registry,
    config: { weights: { "ui-ux": 100 }, execution: { ruleTimeoutMs: 10 } }
  }).audit();

  assert.equal(report.summary.rulesWithErrors, 1);
  assert.equal(report.summary.rulesTimedOut, 1);
  assert.equal(report.execution[0].status, "error");
  assert.equal(report.execution[0].failureKind, "timeout");
  assert.match(report.execution[0].error, /timed out after 10 ms/);
  assert.equal(receivedSignal.aborted, true);
  assert.equal(report.scoring.blockedByExecutionErrors, true);
  assert.equal(report.scoring.passed, false);
});

test("ordinary rule exceptions are classified separately from timeouts", async () => {
  const registry = new RuleRegistry();
  registry.register({
    id: "test.throwing",
    specialist: "ui-ux",
    evaluate() { throw new Error("fixture failure"); }
  });
  const report = await new ExpertQAEngine({ registry, config }).audit();
  assert.equal(report.execution[0].status, "error");
  assert.equal(report.execution[0].failureKind, "rule-error");
  assert.equal(report.summary.rulesTimedOut, 0);
});

test("rule execution errors redact credentials and bound report text", async () => {
  const registry = new RuleRegistry();
  registry.register({
    id: "test.secret-error",
    specialist: "ui-ux",
    evaluate() {
      throw new Error("failed https://example.invalid/path?token=url-secret Authorization: Bearer bearer-secret api_key=key-secret " + "x".repeat(2000));
    }
  });
  const report = await new ExpertQAEngine({
    registry,
    config: { weights: { "ui-ux": 100 } }
  }).audit();

  const error = report.execution[0].error;
  assert.equal(error.includes("url-secret"), false);
  assert.equal(error.includes("bearer-secret"), false);
  assert.equal(error.includes("key-secret"), false);
  assert.ok(error.length <= 512);
  assert.match(error, /REDACTED/);
});

test("execution timeout configuration is validated and bounded", () => {
  assert.throws(() => new ExpertQAEngine({
    registry: new RuleRegistry(),
    config: { execution: { ruleTimeoutMs: 0 } }
  }), /between 1 and 120000/);
  assert.throws(() => new ExpertQAEngine({
    registry: new RuleRegistry(),
    config: { execution: { unexpected: true } }
  }), /Unknown execution option/);
});

test("scoring rejects inherited weight and severity policy properties", () => {
  const inheritedWeights = Object.create({ responsive: 100 });
  assert.throws(() => calculateScore([], {
    weights: inheritedWeights,
    includedSpecialists: ["responsive"]
  }), /weights must be a plain object/);

  const inheritedPenalties = Object.create({ high: 100 });
  assert.throws(() => calculateScore([{
    specialist: "responsive",
    severity: "high"
  }], {
    weights: { responsive: 100 },
    severityPenalties: inheritedPenalties,
    includedSpecialists: ["responsive"]
  }), /severityPenalties must be a plain object/);
});

test("scoring accepts null-prototype policy maps without inheriting object members", () => {
  const weights = Object.create(null);
  weights.responsive = 100;
  const penalties = Object.create(null);
  penalties.high = 12;
  const result = calculateScore([{
    specialist: "responsive",
    severity: "high"
  }], {
    weights,
    severityPenalties: penalties,
    includedSpecialists: ["responsive"]
  });
  assert.equal(result.score, 88);
  assert.equal(result.passed, true);
});

test("scoring rejects finite weights whose aggregate overflows numeric bounds", () => {
  assert.throws(() => calculateScore([], {
    weights: { responsive: Number.MAX_VALUE, "ui-ux": Number.MAX_VALUE },
    includedSpecialists: ["responsive", "ui-ux"]
  }), /total weight must be a finite positive number/);
});
test("rule registry rejects accessors without invoking them", () => {
  let invoked = false;
  const rule = { id: "test.accessor", specialist: "ui-ux" };
  Object.defineProperty(rule, "evaluate", {
    enumerable: true,
    get() {
      invoked = true;
      return () => [];
    }
  });

  const registry = new RuleRegistry();
  assert.throws(() => registry.register(rule), /rule\.evaluate must be an enumerable data property/);
  assert.equal(invoked, false);
  assert.equal(registry.size, 0);
});

test("rule registry rejects inherited rule objects and accessor-backed filters", () => {
  const registry = new RuleRegistry();
  const inheritedRule = Object.create({
    id: "test.inherited",
    specialist: "ui-ux",
    evaluate: () => []
  });
  assert.throws(() => registry.register(inheritedRule), /rule must be a plain object/);

  let invoked = false;
  const filter = {};
  Object.defineProperty(filter, "specialist", {
    enumerable: true,
    get() {
      invoked = true;
      return "ui-ux";
    }
  });
  assert.throws(() => registry.list(filter), /registry filter\.specialist must be an enumerable data property/);
  assert.equal(invoked, false);
});

test("diagnostic metadata rejects accessors without invoking them", () => {
  let invoked = false;
  const metadata = {};
  Object.defineProperty(metadata, "secret", {
    enumerable: true,
    get() {
      invoked = true;
      return "value";
    }
  });
  assert.throws(() => createDiagnostic({
    id: "CORE-ACCESSOR",
    specialist: "ui-ux",
    title: "Accessor metadata",
    description: "Must not execute metadata getters.",
    severity: "low",
    metadata
  }), /diagnostic\.metadata\.secret must be an enumerable data property/);
  assert.equal(invoked, false);
});

test("engine fails closed on accessor-backed rule findings and freezes execution entries", async () => {
  let invoked = false;
  const registry = new RuleRegistry();
  registry.register({
    id: "test.finding-accessor",
    specialist: "ui-ux",
    evaluate() {
      const finding = {
        id: "CORE-ACCESSOR-FINDING",
        title: "Accessor finding",
        severity: "low"
      };
      Object.defineProperty(finding, "description", {
        enumerable: true,
        get() {
          invoked = true;
          return "must not run";
        }
      });
      return finding;
    }
  });

  const report = await new ExpertQAEngine({ registry, config }).audit();
  assert.equal(invoked, false);
  assert.equal(report.diagnostics.length, 0);
  assert.equal(report.execution[0].status, "error");
  assert.equal(report.scoring.blockedByExecutionErrors, true);
  assert.equal(Object.isFrozen(report.execution[0]), true);
});

test("scoring rejects accessor-backed policy options and diagnostic inputs without invoking getters", () => {
  let optionsInvoked = false;
  const options = {};
  Object.defineProperty(options, "weights", {
    enumerable: true,
    get() {
      optionsInvoked = true;
      return { responsive: 100 };
    }
  });
  assert.throws(() => calculateScore([], options), /scoring options\.weights must be an enumerable data property/);
  assert.equal(optionsInvoked, false);

  let weightInvoked = false;
  const weights = {};
  Object.defineProperty(weights, "responsive", {
    enumerable: true,
    get() {
      weightInvoked = true;
      return 100;
    }
  });
  assert.throws(() => calculateScore([], { weights, includedSpecialists: ["responsive"] }), /weights\.responsive must be an enumerable data property/);
  assert.equal(weightInvoked, false);

  let diagnosticInvoked = false;
  const diagnostic = { specialist: "responsive", severity: "low" };
  Object.defineProperty(diagnostic, "specialist", {
    enumerable: true,
    get() {
      diagnosticInvoked = true;
      return "responsive";
    }
  });
  assert.throws(() => calculateScore([diagnostic], { weights: { responsive: 100 } }), /diagnostics\[0\]\.specialist must be an enumerable data property/);
  assert.equal(diagnosticInvoked, false);
});

test("scoring safely handles prototype-sensitive specialist names", () => {
  const result = calculateScore([], {
    weights: { ["__proto__"]: 100 },
    includedSpecialists: ["__proto__"]
  });
  assert.equal(Object.hasOwn(result.specialistScores, "__proto__"), true);
  assert.equal(result.specialistScores.__proto__, 100);
  assert.equal(Object.getPrototypeOf(result.specialistScores), Object.prototype);
});

test("engine constructor and audit options reject accessors without invoking them", async () => {
  let constructorInvoked = false;
  const constructorOptions = {};
  Object.defineProperty(constructorOptions, "registry", {
    enumerable: true,
    get() {
      constructorInvoked = true;
      return new RuleRegistry();
    }
  });
  assert.throws(() => new ExpertQAEngine(constructorOptions), /engine options\.registry must be an enumerable data property/);
  assert.equal(constructorInvoked, false);

  let auditInvoked = false;
  const auditOptions = {};
  Object.defineProperty(auditOptions, "specialist", {
    enumerable: true,
    get() {
      auditInvoked = true;
      return "ui-ux";
    }
  });
  const engine = new ExpertQAEngine({ registry: new RuleRegistry(), config });
  await assert.rejects(() => engine.audit({}, auditOptions), /audit options\.specialist must be an enumerable data property/);
  assert.equal(auditInvoked, false);
});

test("scoring rejects accessor-backed array entries without invoking getters", () => {
  let invoked = false;
  const specialists = ["responsive"];
  Object.defineProperty(specialists, "0", {
    enumerable: true,
    configurable: true,
    get() {
      invoked = true;
      return "responsive";
    }
  });
  assert.throws(() => calculateScore([], {
    weights: { responsive: 100 },
    includedSpecialists: specialists
  }), /includedSpecialists\[0\] must be an enumerable data property/);
  assert.equal(invoked, false);
});

test("engine rejects accessor-backed findings arrays without invoking index getters", async () => {
  let invoked = false;
  const registry = new RuleRegistry();
  registry.register({
    id: "test.finding-array-accessor",
    specialist: "ui-ux",
    evaluate() {
      const findings = [{
        id: "CORE-ARRAY-ACCESSOR",
        title: "Array accessor",
        description: "Must not run.",
        severity: "low"
      }];
      Object.defineProperty(findings, "0", {
        enumerable: true,
        configurable: true,
        get() {
          invoked = true;
          return {
            id: "CORE-ARRAY-ACCESSOR",
            title: "Array accessor",
            description: "Must not run.",
            severity: "low"
          };
        }
      });
      return findings;
    }
  });

  const report = await new ExpertQAEngine({ registry, config }).audit();
  assert.equal(invoked, false);
  assert.equal(report.execution[0].status, "error");
  assert.equal(report.scoring.blockedByExecutionErrors, true);
});


test("diagnostics default to failure classification and reject unknown classifications", () => {
  const diagnostic = createDiagnostic({
    id: "UIUX-LEGACY",
    specialist: "ui-ux",
    title: "Legacy finding",
    description: "Existing rules keep their historical failure semantics.",
    severity: "medium"
  });
  assert.equal(diagnostic.classification, "failure");
  assert.deepEqual(FINDING_CLASSIFICATIONS, ["failure", "warning", "observation", "inconclusive"]);
  assert.throws(() => createDiagnostic({
    id: "UIUX-INVALID-CLASS",
    specialist: "ui-ux",
    title: "Invalid classification",
    description: "Must reject unsupported classifications.",
    severity: "low",
    classification: "maybe"
  }), /Unknown finding classification/);
});

test("warnings and observations remain visible without reducing the score", () => {
  const result = calculateScore([
    { specialist: "responsive", severity: "high", classification: "warning" },
    { specialist: "responsive", severity: "critical", classification: "observation" }
  ], {
    weights: { responsive: 100 },
    includedSpecialists: ["responsive"]
  });
  assert.equal(result.score, 100);
  assert.equal(result.passed, true);
  assert.deepEqual(result.classificationCounts, {
    failure: 0, warning: 1, observation: 1, inconclusive: 0
  });
  assert.equal(result.blockedByCritical, false);
});

test("inconclusive findings do not reduce score but always block certification", () => {
  const result = calculateScore([
    { specialist: "responsive", severity: "info", classification: "inconclusive" }
  ], {
    weights: { responsive: 100 },
    includedSpecialists: ["responsive"]
  });
  assert.equal(result.score, 100);
  assert.equal(result.passed, false);
  assert.equal(result.blockedByInconclusive, true);
  assert.deepEqual(result.classificationCounts, {
    failure: 0, warning: 0, observation: 0, inconclusive: 1
  });
});

test("critical warnings and unweighted warnings do not block a pass", () => {
  const criticalWarning = calculateScore([
    { specialist: "responsive", severity: "critical", classification: "warning" }
  ], {
    weights: { responsive: 100 },
    includedSpecialists: ["responsive"],
    failOnCritical: true
  });
  assert.equal(criticalWarning.score, 100);
  assert.equal(criticalWarning.passed, true);
  assert.equal(criticalWarning.blockedByCritical, false);

  const unweightedWarning = calculateScore([
    { specialist: "language", severity: "high", classification: "warning" }
  ], {
    weights: { responsive: 100 },
    includedSpecialists: ["responsive", "language"]
  });
  assert.equal(unweightedWarning.passed, true);
  assert.equal(unweightedWarning.blockedByUnweightedFindings, false);
});

test("invalid finding classifications are rejected by scoring", () => {
  assert.throws(() => calculateScore([
    { specialist: "responsive", severity: "low", classification: "unverified" }
  ], {
    weights: { responsive: 100 },
    includedSpecialists: ["responsive"]
  }), /valid classification/);
});


test("each rule receives one deeply immutable context snapshot isolated from caller mutations", async () => {
  const original = {
    viewport: { width: 390, height: 844 },
    nested: { labels: ["first", "second"] }
  };
  let firstRuleContext;
  let secondRuleContext;
  const registry = new RuleRegistry();
  registry.register({
    id: "context.immutability-first",
    specialist: "ui-ux",
    evaluate(context) {
      firstRuleContext = context;
      assert.equal(Object.isFrozen(context), true);
      assert.equal(Object.isFrozen(context.nested), true);
      assert.equal(Object.isFrozen(context.nested.labels), true);
      assert.throws(() => { context.nested.labels[0] = "tampered"; }, TypeError);
      assert.throws(() => { context.nested.labels.push("tampered"); }, TypeError);
      return [];
    }
  });
  registry.register({
    id: "context.immutability-second",
    specialist: "responsive",
    evaluate(context) {
      secondRuleContext = context;
      assert.deepEqual(context.nested.labels, ["first", "second"]);
      return [];
    }
  });

  const auditPromise = new ExpertQAEngine({ registry, config }).audit(original);
  original.nested.labels[0] = "caller mutation";
  const report = await auditPromise;
  assert.equal(report.summary.rulesWithErrors, 0);
  assert.strictEqual(firstRuleContext, secondRuleContext);
  assert.deepEqual(original.nested.labels, ["caller mutation", "second"]);
  assert.deepEqual(firstRuleContext.nested.labels, ["first", "second"]);
});

test("audit context rejects accessors, cycles and unsupported objects before running rules", async () => {
  const registry = new RuleRegistry();
  let calls = 0;
  registry.register({
    id: "context.must-not-run",
    specialist: "ui-ux",
    evaluate() { calls += 1; return []; }
  });
  const engine = new ExpertQAEngine({ registry, config });

  let accessorInvoked = false;
  const accessorContext = {};
  Object.defineProperty(accessorContext, "secret", {
    enumerable: true,
    get() { accessorInvoked = true; return "must not execute"; }
  });
  await assert.rejects(() => engine.audit(accessorContext), /audit context\.secret must be an enumerable data property/);
  assert.equal(accessorInvoked, false);

  const circular = {};
  circular.self = circular;
  await assert.rejects(() => engine.audit(circular), /circular reference/);

  await assert.rejects(() => engine.audit({ unsupported: new Map() }), /plain objects and arrays/);
  assert.equal(calls, 0);
});

test("diagnostics deeply snapshot and freeze nested evidence and metadata", () => {
  const evidence = { geometry: { samples: [10, 20] } };
  const metadata = { tags: [{ name: "image", confidence: 0.9 }] };
  const diagnostic = createDiagnostic({
    id: "CORE-DEEP-SNAPSHOT",
    specialist: "ui-ux",
    title: "Deep snapshot",
    description: "Nested diagnostic data must not remain mutable.",
    severity: "low",
    evidence,
    metadata
  });

  evidence.geometry.samples[0] = 999;
  metadata.tags[0].name = "changed";
  assert.deepEqual(diagnostic.evidence.geometry.samples, [10, 20]);
  assert.equal(diagnostic.metadata.tags[0].name, "image");
  assert.equal(Object.isFrozen(diagnostic.evidence.geometry.samples), true);
  assert.equal(Object.isFrozen(diagnostic.metadata.tags[0]), true);
  assert.throws(() => diagnostic.evidence.geometry.samples.push(30), TypeError);
  assert.throws(() => { diagnostic.metadata.tags[0].name = "tampered"; }, TypeError);
});

test("a rule's findings are committed atomically when one returned finding is invalid", async () => {
  const registry = new RuleRegistry();
  registry.register({
    id: "findings.atomic-batch",
    specialist: "ui-ux",
    evaluate() {
      const malformed = {
        id: "CORE-ATOMIC-BAD",
        specialist: "ui-ux",
        title: "Malformed finding",
        severity: "low"
      };
      Object.defineProperty(malformed, "description", {
        enumerable: true,
        get() { throw new Error("finding getter must not execute"); }
      });
      return [{
        id: "CORE-ATOMIC-GOOD",
        title: "Valid first finding",
        description: "Must not leak from a failed rule batch.",
        severity: "low"
      }, malformed];
    }
  });

  const report = await new ExpertQAEngine({ registry, config }).audit();
  assert.equal(report.summary.rulesWithErrors, 1);
  assert.equal(report.execution[0].status, "error");
  assert.equal(report.diagnostics.length, 0);
  assert.equal(report.scoring.blockedByExecutionErrors, true);
  assert.equal(report.scoring.passed, false);
});


test("immutable snapshots preserve shared references and enforce a node budget for primitive values", () => {
  const shared = { value: "stable" };
  const snapshot = snapshotImmutableValue({ left: shared, right: shared }, "fixture");
  assert.strictEqual(snapshot.left, snapshot.right);
  assert.equal(Object.isFrozen(snapshot.left), true);
  assert.throws(
    () => snapshotImmutableValue({ values: [1, 2, 3] }, "bounded fixture", { maxNodes: 3 }),
    /node limit/
  );
});


test("immutable snapshots preserve plain-record prototypes without enabling prototype mutation", () => {
  const ordinary = Object.create(Object.prototype);
  Object.defineProperty(ordinary, "__proto__", {
    value: "ordinary-data",
    enumerable: true,
    configurable: true,
    writable: true
  });
  ordinary.safe = { value: 1 };
  const snapshot = snapshotImmutableValue(ordinary, "prototype fixture");
  assert.equal(Object.getPrototypeOf(snapshot), Object.prototype);
  assert.equal(Object.hasOwn(snapshot, "__proto__"), true);
  assert.equal(snapshot.__proto__, "ordinary-data");
  assert.equal(Object.getPrototypeOf(snapshot.safe), Object.prototype);
  assert.equal(Object.isFrozen(snapshot), true);

  const nullPrototype = Object.create(null);
  nullPrototype.value = 2;
  const nullSnapshot = snapshotImmutableValue(nullPrototype, "null prototype fixture");
  assert.equal(Object.getPrototypeOf(nullSnapshot), null);
  assert.equal(nullSnapshot.value, 2);
});
