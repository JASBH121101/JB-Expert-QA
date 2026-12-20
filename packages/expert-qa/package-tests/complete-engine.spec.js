import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import * as engine from "../src/index.js";
import { EXPERT_QA_PACKAGE_VERSION } from "../package-version.js";

test("the npm package exposes the complete canonical JB Expert QA API", () => {
  const required = [
    "ExpertQAEngine",
    "RuleRegistry",
    "validateEngineConfig",
    "responsiveRules",
    "uiUxRules",
    "accessibilityRules",
    "performanceRules",
    "functionalRules",
    "consistencyRules",
    "codeQualityRules",
    "securityRules",
    "dependencyRules",
    "databaseRules",
    "deadCodeRules",
    "securityDefenseRules",
    "securityRuntimeRules",
    "scanProject",
    "auditProject",
    "auditDatabaseProject",
    "databaseSpecialistRules",
    "auditSecurityProject",
    "auditSecurityUrl",
    "auditUrl",
    "auditViewports",
    "createAuditEngineRegistry",
    "createQaEngineRegistry",
    "createApiTestingEngineAdapter",
    "createStaticQaEngineAdapter",
    "registerStaticQaEngine",
    "createStaticSecurityQaEngineAdapter",
    "registerStaticSecurityQaEngine",
    "createRuntimeSecurityQaEngineAdapter",
    "registerRuntimeSecurityQaEngine",
    "createAccessibilityQaEngineAdapter",
    "registerAccessibilityQaEngine",
    "AccessibilityQaAdapterError",
    "ACCESSIBILITY_QA_ADAPTER_ID",
    "ACCESSIBILITY_QA_ADAPTER_VERSION",
    "ACCESSIBILITY_QA_ADAPTER_CAPABILITIES",
    "createPerformanceQaEngineAdapter",
    "registerPerformanceQaEngine",
    "PerformanceQaAdapterError",
    "PERFORMANCE_QA_ADAPTER_ID",
    "PERFORMANCE_QA_ADAPTER_VERSION",
    "PERFORMANCE_QA_ADAPTER_CAPABILITIES",
    "createVisualQaEngineAdapter",
    "createDashboardPhase4Catalog",
    "createDashboardPhase4Execution",
    "DashboardPhase4ExecutionError",
    "registerVisualQaEngine",
    "VisualQaAdapterError",
    "VISUAL_QA_ADAPTER_ID",
    "VISUAL_QA_ADAPTER_VERSION",
    "VISUAL_QA_ADAPTER_CAPABILITIES",
    "VISUAL_QA_LIMITS",
    "createReportCertificationEngineAdapter",
    "registerReportCertificationEngine",
    "ReportCertificationAdapterError",
    "REPORT_CERTIFICATION_ADAPTER_ID",
    "REPORT_CERTIFICATION_ADAPTER_VERSION",
    "REPORT_CERTIFICATION_ADAPTER_CAPABILITIES",
    "REPORT_CERTIFICATION_LIMITS",
    "RuntimeSecurityQaAdapterError",
    "RUNTIME_SECURITY_QA_ADAPTER_ID",
    "RUNTIME_SECURITY_QA_ADAPTER_VERSION",
    "RUNTIME_SECURITY_QA_ADAPTER_CAPABILITIES",
    "StaticSecurityQaAdapterError",
    "STATIC_SECURITY_QA_ADAPTER_ID",
    "STATIC_SECURITY_QA_ADAPTER_VERSION",
    "STATIC_SECURITY_QA_ADAPTER_CAPABILITIES",
    "StaticQaAdapterError",
    "STATIC_QA_ADAPTER_ID",
    "STATIC_QA_ADAPTER_VERSION",
    "STATIC_QA_ADAPTER_CAPABILITIES",
    "registerApiTestingEngine",
    "createQaEngineOrchestrator",
    "getQaEngineActionType",
    "QaEngineOrchestratorError",
    "QA_ENGINE_ACTION_PREFIX",
    "QA_ENGINE_EXECUTION_PERMISSION",
    "QA_ENGINE_ORCHESTRATOR_RISK",
    "ApiTestingAdapterError",
    "API_TESTING_ADAPTER_ID",
    "API_TESTING_ADAPTER_VERSION",
    "API_TESTING_ADAPTER_OPERATIONS",
    "QaEngineRegistryError",
    "QA_ENGINE_ADAPTER_CONTRACT",
    "buildDashboardAnalytics",
    "buildConsolidatedReport",
    "createDashboardServer",
    "startDashboard",
    "AUDIT_ENGINE_IDS",
    "DEFAULT_VIEWPORTS",
    "comparePngBuffers",
    "comparePngFiles",
    "createGeminiProvider",
    "createCloudflareProvider",
    "createAiProviderRouter",
    "reviewScreenshot",
    "reviewViewportScreenshots",
    "createRemediationPlan",
    "runAutopilot",
    "createAutonomousExecutionEngine",
    "createAutonomousExecutionRuntime",
    "AutonomousExecutionRuntimeError",
    "createExecutionJobQueue",
    "ExecutionJobQueueError",
    "createJsonFileExecutionJobStore",
    "createPersistentExecutionJobQueue",
    "ExecutionJobStoreError",
    "createExecutionWorker",
    "ExecutionWorkerError",
    "createAutonomousExecutionPollingScheduler",
    "AutonomousExecutionPollingSchedulerError",
    "createInMemoryExecutionLedger",
    "createJsonlExecutionLedger",
    "verifyExecutionLedger",
    "evaluatePatchPaths",
    "validateUnifiedPatch",
    "createSecurityAssessment",
    "createSecurityBridgeCoordinator",
    "createSecurityBridgeServer",
    "createContainmentPolicy",
    "createContainmentControllerDispatcher",
    "ContainmentControllerDispatchError",
    "detectContainmentCapabilities",
    "createContainedLocalProcessEngineRunner",
    "ContainedProcessEngineRunnerError",
    "createLinuxCgroupV2ResourceController",
    "createWindowsJobObjectResourceController"
  ];
  for (const name of required) {
    assert.ok(name in engine, "complete package export is missing: " + name);
  }
  assert.equal(typeof engine.createAutonomousExecutionRuntime, "function");
  assert.equal(typeof engine.AutonomousExecutionRuntimeError, "function");
  assert.equal(typeof engine.createExecutionJobQueue, "function");
  assert.equal(typeof engine.ExecutionJobQueueError, "function");
  assert.equal(typeof engine.createPersistentExecutionJobQueue, "function");
  assert.equal(typeof engine.createJsonFileExecutionJobStore, "function");
  assert.equal(typeof engine.ExecutionJobStoreError, "function");
  assert.equal(typeof engine.createExecutionWorker, "function");
  assert.equal(typeof engine.ExecutionWorkerError, "function");
  assert.equal(typeof engine.createAutonomousExecutionPollingScheduler, "function");
  assert.equal(typeof engine.AutonomousExecutionPollingSchedulerError, "function");
  assert.equal(typeof engine.auditUrl, "function");
  assert.equal(typeof engine.auditViewports, "function");
  assert.equal(typeof engine.createAuditEngineRegistry, "function");
  assert.equal(typeof engine.createQaEngineRegistry, "function");
  assert.equal(typeof engine.createApiTestingEngineAdapter, "function");
  assert.equal(typeof engine.registerApiTestingEngine, "function");
  assert.equal(engine.API_TESTING_ADAPTER_ID, "jb.api-testing-engine");
  assert.equal(engine.API_TESTING_ADAPTER_VERSION, "0.1.0");
  assert.ok(engine.API_TESTING_ADAPTER_OPERATIONS.includes("rate-limit"));
  assert.equal(engine.QA_ENGINE_ADAPTER_CONTRACT, "jb.qa-engine-adapter/v1");
  assert.equal(typeof engine.buildDashboardAnalytics, "function");
  assert.equal(typeof engine.buildConsolidatedReport, "function");
  assert.equal(typeof engine.createDashboardServer, "function");
  assert.equal(typeof engine.startDashboard, "function");
  assert.deepEqual(engine.AUDIT_ENGINE_IDS, ["static", "live-site", "responsive", "accessibility", "performance", "security", "visual"]);
  assert.equal(typeof engine.comparePngBuffers, "function");
  assert.ok(Array.isArray(engine.responsiveRules));
  assert.ok(Array.isArray(engine.accessibilityRules));
  assert.equal(typeof engine.createPerformanceQaEngineAdapter, "function");
  assert.equal(engine.PERFORMANCE_QA_ADAPTER_ID, "jb.performance-qa-engine");
  assert.equal(typeof engine.createVisualQaEngineAdapter, "function");
  assert.equal(engine.VISUAL_QA_ADAPTER_ID, "jb.visual-qa-engine");
  assert.equal(typeof engine.assessVisualDesignIntelligence, "function");
  assert.equal(typeof engine.validateVisualDesignProfile, "function");
  assert.equal(typeof engine.validateVisualDesignReview, "function");
  assert.equal(typeof engine.createReportCertificationEngineAdapter, "function");
  assert.equal(engine.REPORT_CERTIFICATION_ADAPTER_ID, "jb.report-certification-engine");
  assert.equal(EXPERT_QA_PACKAGE_VERSION, "0.4.0");
});

test("the bundled engine keeps the default configuration and every specialist group", async () => {
  const { readFile } = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  const { resolve, dirname } = await import("node:path");
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const config = JSON.parse(await readFile(resolve(root, "config/default.config.json"), "utf8"));
  assert.equal(config.profile, "general-web");
  assert.ok(config.weights.responsive > 0);
  assert.ok(config.weights.accessibility > 0);
  assert.ok((await readFile(resolve(root, "src/adapters/playwright/interactions.js"), "utf8")).includes("exploreInteractionStates"));
  assert.ok((await readFile(resolve(root, "src/adapters/visual/png-diff.js"), "utf8")).includes("comparePngBuffers"));
  assert.ok((await readFile(resolve(root, "src/ai/visual-review.js"), "utf8")).includes("reviewViewportScreenshots"));
  assert.ok((await readFile(resolve(root, "src/agent/autopilot.js"), "utf8")).includes("runAutopilot"));
});


test("standalone Expert QA package connects API Testing Engine through the central registry", async () => {
  let calls = 0;
  const registry = engine.createQaEngineRegistry();
  const metadata = engine.registerApiTestingEngine(registry, {
    allowedOrigins: ["https://standalone-adapter.test"],
    fetchImpl: async () => {
      calls += 1;
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
  });

  assert.equal(metadata.id, "jb.api-testing-engine");
  assert.deepEqual(registry.find({ category: "api" }).map((item) => item.id), ["jb.api-testing-engine"]);
  assert.equal(calls, 0, "registration must not send API requests");

  const result = await registry.getRunner(metadata.id)({
    operation: "request",
    request: { method: "GET", url: "https://standalone-adapter.test/health" }
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.json, { ok: true });
  assert.equal(calls, 1);
});


test("standalone package orchestrates the registered API Testing Engine through policy and approval", async () => {
  let calls = 0;
  const registry = engine.createQaEngineRegistry();
  engine.registerApiTestingEngine(registry, {
    allowedOrigins: ["https://standalone-orchestrator.test"],
    fetchImpl: async () => {
      calls += 1;
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
  });
  registry.seal();

  const actionType = engine.getQaEngineActionType(engine.API_TESTING_ADAPTER_ID);
  const orchestrator = engine.createQaEngineOrchestrator({
    registry,
    policy: {
      id: "standalone-api-policy",
      grantedPermissions: [engine.QA_ENGINE_EXECUTION_PERMISSION],
      rules: [{ type: actionType, maxRisk: "high" }]
    },
    requestApproval: async () => ({ approved: true, approvalId: "standalone-approval-1" })
  });

  assert.equal(calls, 0, "construction must not invoke registered engines");
  const result = await orchestrator.execute({
    id: "standalone-api-plan",
    actions: [{
      id: "standalone-api-action",
      type: actionType,
      input: {
        operation: "request",
        request: { method: "GET", url: "https://standalone-orchestrator.test/health" }
      }
    }]
  });
  assert.equal(result.status, "succeeded");
  assert.deepEqual(result.actions[0].output.json, { ok: true });
  assert.equal(calls, 1);
});


test("standalone Expert QA package runs the canonical Static QA adapter without external advisory lookups", async () => {
  const { mkdtemp, mkdir, rm, writeFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const root = await mkdtemp(join(tmpdir(), "jbqa-static-package-"));
  try {
    await mkdir(join(root, "src"));
    await writeFile(join(root, "src", "standalone.js"), "export const ready = true;\n", "utf8");

    const registry = engine.createQaEngineRegistry();
    const metadata = engine.registerStaticQaEngine(registry);
    assert.equal(metadata.id, engine.STATIC_QA_ADAPTER_ID);
    assert.equal(registry.has(engine.STATIC_QA_ADAPTER_ID), true);

    const result = await registry.getRunner(metadata.id)({ path: root });
    assert.equal(result.readOnly, true);
    assert.equal(result.dependencyAdvisories.enabled, false);
    assert.equal(result.dependencyAdvisories.networkRequests, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("standalone Expert QA package runs canonical Static Security QA offline and without source disclosure", async () => {
  const { mkdtemp, mkdir, rm, writeFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const root = await mkdtemp(join(tmpdir(), "jbqa-static-security-package-"));
  const sourceSecret = "standalone-private-source-value";
  const token = "ghp_" + "C".repeat(36);
  try {
    await mkdir(join(root, "src"));
    await writeFile(join(root, "src", "app.js"), [
      'const endpoint = "http://api.production.example.com/v1";',
      'const GITHUB_TOKEN = "' + token + '";',
      'const marker = "' + sourceSecret + '";'
    ].join("\n"), "utf8");
    await writeFile(join(root, ".env"), "TOKEN=standalone-env-secret", "utf8");

    const registry = engine.createQaEngineRegistry();
    const metadata = engine.registerStaticSecurityQaEngine(registry);
    assert.equal(metadata.id, engine.STATIC_SECURITY_QA_ADAPTER_ID);

    const result = await registry.getRunner(metadata.id)({ path: root });
    assert.equal(result.readOnly, true);
    assert.equal(result.securityAssessment.onlineDependencyAdvisories, false);
    assert.equal(result.securityAssessment.networkRequests, 0);
    assert.equal(result.securityAssessment.databaseConnections, 0);
    const output = JSON.stringify(result);
    assert.equal(output.includes(token), false);
    assert.equal(output.includes(sourceSecret), false);
    assert.equal(output.includes("standalone-env-secret"), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("standalone Expert QA package exposes Runtime Security QA and blocks private destinations without leaking query data", async () => {
  const registry = engine.createQaEngineRegistry();
  const metadata = engine.registerRuntimeSecurityQaEngine(registry);
  assert.equal(metadata.id, engine.RUNTIME_SECURITY_QA_ADAPTER_ID);
  assert.equal(metadata.targetType, "url");
  assert.equal(metadata.executionMode, "browser");
  const runner = registry.getRunner(metadata.id);
  const secret = "package-runtime-secret-456";
  await assert.rejects(
    runner({ url: "http://127.0.0.1/?token=" + secret }),
    (error) => error instanceof engine.RuntimeSecurityQaAdapterError &&
      error.code === "AUDIT_FAILED" &&
      !error.message.includes(secret)
  );
});


test("standalone Expert QA package exposes Accessibility QA and blocks private destinations", async () => {
  const registry = engine.createQaEngineRegistry();
  const metadata = engine.registerAccessibilityQaEngine(registry);
  assert.equal(metadata.id, engine.ACCESSIBILITY_QA_ADAPTER_ID);
  assert.equal(metadata.targetType, "url");
  assert.equal(metadata.executionMode, "browser");
  const runner = registry.getRunner(metadata.id);
  await assert.rejects(
    runner({ url: "http://127.0.0.1/?token=package-accessibility-secret" }),
    (error) => error instanceof engine.AccessibilityQaAdapterError &&
      error.code === "AUDIT_FAILED" &&
      !error.message.includes("package-accessibility-secret")
  );
});

 
test("standalone Expert QA package exposes Performance QA and blocks private destinations", async () => {
  const registry = engine.createQaEngineRegistry();
  const metadata = engine.registerPerformanceQaEngine(registry);
  assert.equal(metadata.id, engine.PERFORMANCE_QA_ADAPTER_ID);
  assert.equal(metadata.targetType, "url");
  assert.equal(metadata.executionMode, "browser");
  const runner = registry.getRunner(metadata.id);
  const secret = "package-performance-secret-123";
  await assert.rejects(
    runner({ url: "http://127.0.0.1/?token=" + secret }),
    (error) => error instanceof engine.PerformanceQaAdapterError &&
      error.code === "AUDIT_FAILED" &&
      !error.message.includes(secret)
  );
});

 
test("standalone package exposes Visual Design Intelligence through its public subpath", async () => {
  const visualDesign = await import("@jb/expert-qa/visual-design-intelligence");
  assert.equal(typeof visualDesign.assessVisualDesignIntelligence, "function");
  assert.equal(typeof visualDesign.validateVisualDesignProfile, "function");
  assert.equal(typeof visualDesign.validateVisualDesignReview, "function");
  const profile = visualDesign.validateVisualDesignProfile({
    id: "package-maison-jb-profile",
    brandName: "MAISON JB",
    referenceId: "package-provisional-reference",
    referenceApproved: false,
    colorTokens: [
      { name: "--dark", value: "#5A0D1C" },
      { name: "--gold", value: "#D4AF37" }
    ],
    typography: {
      fontFamilies: ["Playfair Display", "Montserrat"],
      minimumBodyFontPx: 14,
      minimumHeadingFontPx: 22,
      minimumSubheadingFontPx: 16,
      allowedWeights: [400, 500, 600, 700]
    },
    photography: {
      minimumNaturalWidth: 900,
      minimumNaturalHeight: 700,
      maximumUpscaleRatio: 1.5
    }
  });
  assert.equal(profile.referenceApproved, false);
});

test("standalone Expert QA package publishes the visual QA command", async () => {
  const { readFile } = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  const { resolve, dirname } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const manifest = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
  assert.equal(manifest.bin["jb-qa-visual"], "./src/visual-qa-cli.js");
  const help = spawnSync(process.execPath, [resolve(root, "src/visual-qa-cli.js"), "--help"], {
    encoding: "utf8",
    timeout: 10000
  });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /jb-qa-visual/u);
});

test("standalone Expert QA package exposes Visual QA and blocks private destinations", async () => {
  const registry = engine.createQaEngineRegistry();
  const metadata = engine.registerVisualQaEngine(registry);
  assert.equal(metadata.id, engine.VISUAL_QA_ADAPTER_ID);
  assert.equal(metadata.targetType, "url");
  assert.equal(metadata.executionMode, "browser");
  const runner = registry.getRunner(metadata.id);
  const secret = "package-visual-secret-123";
  await assert.rejects(
    runner({ url: "http://127.0.0.1/?token=" + secret }),
    (error) => error instanceof engine.VisualQaAdapterError &&
      error.code === "AUDIT_FAILED" &&
      !error.message.includes(secret)
  );
});

 
test("standalone package exposes Report & Certification Engine without network or filesystem writes", async () => {
  const registry = engine.createQaEngineRegistry();
  const metadata = engine.registerReportCertificationEngine(registry, {
    clock: () => new Date("2026-11-23T19:00:00.000Z"),
    idFactory: () => "package-certification-0001"
  });
  assert.equal(metadata.id, engine.REPORT_CERTIFICATION_ADAPTER_ID);
  assert.equal(metadata.targetType, "payload");
  assert.equal(metadata.executionMode, "in-process");
  const result = await registry.getRunner(metadata.id)({
    history: [{
      id: "package-run",
      engineId: "static",
      engineName: "Static QA",
      targetHash: "package-target-hash",
      targetLabel: "Package project",
      createdAt: "2026-11-23T18:00:00.000Z",
      outcome: "passed",
      score: 98,
      findingsCount: 0,
      findings: []
    }],
    format: "json"
  });
  assert.equal(result.certification.assessment, "PASSED_WITHIN_RECORDED_SCOPE");
  assert.equal(result.certification.checkpoint.digestAlgorithm, "sha256");
  assert.equal(typeof result.artifact, "string");
});

 
test("standalone package exposes a fail-closed policy-gated Dashboard execution bridge", async () => {
  const registry = engine.createQaEngineRegistry();
  let runnerCalls = 0;
  let approvalCalls = 0;
  registry.register({
    id: "jb.package.dashboard-echo",
    name: "Package Dashboard Echo",
    version: "1.0.0",
    category: "testing",
    targetType: "payload",
    executionMode: "in-process",
    capabilities: ["echo"],
    run: async (input) => {
      runnerCalls += 1;
      return { echoed: input.value };
    }
  });
  registry.seal();

  const actionType = engine.getQaEngineActionType("jb.package.dashboard-echo");
  const policy = {
    id: "package-dashboard-execution-policy",
    grantedPermissions: [engine.QA_ENGINE_EXECUTION_PERMISSION],
    rules: [{ type: actionType, maxRisk: "high", requireApproval: true }],
    limits: {
      maxActions: 1,
      maxExecutionMs: 5000,
      maxActionMs: 3000,
      approvalTimeoutMs: 2000,
      maxInputBytes: 4096,
      maxOutputBytes: 4096
    }
  };
  assert.throws(
    () => engine.createDashboardPhase4Execution({ registry, policy }),
    (error) => error instanceof engine.DashboardPhase4ExecutionError &&
      error.code === "APPROVAL_PROVIDER_REQUIRED"
  );

  const execution = engine.createDashboardPhase4Execution({
    registry,
    policy,
    requestApproval: async (request) => {
      approvalCalls += 1;
      assert.equal(request.actionType, actionType);
      assert.equal(request.risk, "high");
      assert.equal(request.input, undefined);
      return { approved: true, approvalId: "package-human-approval" };
    }
  });
  assert.equal(execution.getStatus().enabled, true);
  assert.deepEqual(execution.getStatus().allowedEngineIds, ["jb.package.dashboard-echo"]);
  const result = await execution.executeEngine("jb.package.dashboard-echo", { value: "package-safe-input" });
  assert.equal(result.status, "succeeded");
  assert.deepEqual(result.actions[0].output, { echoed: "package-safe-input" });
  assert.equal(runnerCalls, 1);
  assert.equal(approvalCalls, 1);
  const integrity = await execution.verifyLedger();
  assert.equal(integrity.valid, true);
  const audit = await execution.getAuditTrail({ limit: 3 });
  assert.equal(audit.enabled, true);
  assert.equal(audit.integrity.valid, true);
  assert.equal(audit.records.length, 3);
  assert.ok(audit.records.every((record) => !Object.hasOwn(record, "approvalId")));
  assert.equal(JSON.stringify(audit).includes("package-safe-input"), false);
  assert.equal(JSON.stringify(audit).includes("package-human-approval"), false);
});


test("standalone package exposes the native containment modules through documented subpaths", async () => {
  const dispatcher = await import("@jb/expert-qa/containment-controller-dispatch");
  const containedRunner = await import("@jb/expert-qa/contained-process-runner");
  const capability = await import("@jb/expert-qa/containment-capability-detection");
  const linux = await import("@jb/expert-qa/linux-cgroup-v2-resource-controller");
  const windows = await import("@jb/expert-qa/windows-job-object-resource-controller");

  assert.equal(typeof dispatcher.createContainmentControllerDispatcher, "function");
  assert.equal(typeof containedRunner.createContainedLocalProcessEngineRunner, "function");
  assert.equal(typeof capability.detectContainmentCapabilities, "function");
  assert.equal(typeof linux.createLinuxCgroupV2ResourceController, "function");
  assert.equal(typeof windows.createWindowsJobObjectResourceController, "function");
});


test("standalone package exposes the autonomous polling scheduler through its public subpath", async () => {
  const standalone = await import("@jb/expert-qa/execution-polling-scheduler");
  assert.equal(standalone.createAutonomousExecutionPollingScheduler, engine.createAutonomousExecutionPollingScheduler);
  assert.equal(standalone.AutonomousExecutionPollingSchedulerError, engine.AutonomousExecutionPollingSchedulerError);
});


test("standalone package distribution includes the per-change CI bootstrap template", async () => {
  const template = await readFile(new URL("../templates/ci/jb-expert-qa.yml", import.meta.url), "utf8");
  assert.match(template, /pull_request:/);
  assert.match(template, /push:/);
  assert.ok(template.includes("JASBH121101/JB-Expert-QA/.github/workflows/consumer-project-audit.yml@main"));
});
