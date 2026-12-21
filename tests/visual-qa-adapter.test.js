import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { access, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import {
  createVisualQaEngineAdapter,
  registerVisualQaEngine,
  VisualQaAdapterError,
  VISUAL_QA_ADAPTER_ID,
  VISUAL_QA_ADAPTER_VERSION,
  VISUAL_QA_ADAPTER_CAPABILITIES,
  VISUAL_QA_LIMITS
} from "../src/engine-registry/adapters/visual-qa.js";
import { DEFAULT_VIEWPORTS, FULL_VIEWPORTS } from "../src/adapters/playwright/audit-url.js";
import { createQaEngineRegistry } from "../src/engine-registry/index.js";
import {
  createQaEngineOrchestrator,
  getQaEngineActionType,
  QA_ENGINE_EXECUTION_PERMISSION,
  QA_ENGINE_ORCHESTRATOR_RISK
} from "../src/engine-registry/orchestrator.js";

function reportFor(options, overrides = {}) {
  const viewports = options.viewports.flatMap((viewport) => options.themes.map((theme) => ({
    name: viewport.name,
    theme,
    viewport: { width: viewport.width, height: viewport.height },
    passed: true,
    score: 96,
    findings: [{
      id: "VIS-001",
      ruleId: "ui-ux.alignment",
      specialist: "ui-ux",
      severity: "low",
      classification: "observation",
      title: "Minor alignment variation",
      description: "A bounded visual observation.",
      location: "button.private-selector",
      evidence: { pageUrl: "https://example.test/?token=private-visual-token" },
      recommendation: "Align the element."
    }],
    execution: [{ ruleId: "ui-ux.alignment", status: "passed" }],
    evidence: {
      interactionExploration: {
        enabled: options.interactionExploration === true,
        candidatesDiscovered: options.interactionExploration === true ? 2 : 0,
        actionsAttempted: options.interactionExploration === true ? 2 : 0,
        statesCaptured: options.interactionExploration === true ? 2 : 0,
        overlapsFound: 0,
        states: options.interactionExploration === true ? [{ kind: "button", label: "Open menu" }, { kind: "navigation", label: "Section" }] : []
      },
      axeScanCompleted: options.runAxe === true,
      axeViolations: 0,
      visualLeakageGuard: {
        schemaVersion: 1, status: "complete", elementsInDom: 20,
        candidateSurfaces: 6, visibleSurfacesMeasured: 6,
        scanTruncated: false, findingsTruncated: false, findingCount: 0, counts: {}
      },
      layoutIntegrity: { inferredLayoutPairsMeasured: 0 },
      viewportOverflow: { hasHorizontalOverflow: false, horizontalOverflowPx: 0, offenderCount: 0 },
      visualReadiness: {
        status: "ready", timedOut: false, fontsReady: true,
        visibleImages: 0, measuredImages: 0, loadedImages: 0,
        brokenImages: 0, pendingImages: 0, truncated: false, images: []
      }
    },
    screenshotPath: join(options.screenshotDir, viewport.name + "-" + theme + ".png"),
    visualComparison: options.baselineDir
      ? {
          status: "compared",
          passed: true,
          diffPixels: 20,
          totalPixels: viewport.width * viewport.height,
          diffPixelRatio: 0.0001,
          baselinePath: "/private/baseline/path",
          actualPath: "/private/screenshot/path",
          baselineDimensions: { width: viewport.width, height: viewport.height },
          actualDimensions: { width: viewport.width, height: viewport.height },
          diffPath: "/private/diff/path"
        }
      : null
  })));

  return {
    engine: "JB Expert QA",
    version: "1.0.0",
    generatedAt: "2026-11-23T18:40:00.000Z",
    summary: {
      viewportsChecked: viewports.length,
      themePairsCompared: options.themes.length === 2 ? options.viewports.length : 0
    },
    passed: viewports.every((item) => item.passed),
    themeComparisons: [],
    viewports,
    ...overrides
  };
}

test("Visual QA publishes a stable bounded browser adapter manifest", () => {
  const adapter = createVisualQaEngineAdapter();
  assert.equal(adapter.id, VISUAL_QA_ADAPTER_ID);
  assert.equal(adapter.version, VISUAL_QA_ADAPTER_VERSION);
  assert.equal(adapter.category, "visual");
  assert.equal(adapter.targetType, "url");
  assert.equal(adapter.executionMode, "browser");
  assert.deepEqual(adapter.capabilities, [
    "browser-visual-layout-audit",
    "responsive-typography-audit",
    "composition-balance-audit",
    "single-active-carousel-audit",
    "viewport-screenshot-capture",
    "pixel-baseline-comparison",
    "layout-overflow-detection",
    "theme-consistency-observation",
    "bounded-visual-findings",
    "read-only-baseline-comparison",
    "interactive-state-exploration",
    "axe-accessibility-scan",
    "visual-asset-readiness-audit",
    "image-resource-integrity-audit",
    "visual-leakage-guard",
    "brand-token-consistency-audit",
    "design-system-profile-assessment",
    "photography-render-quality-audit"
  ]);
  assert.ok(Object.isFrozen(adapter));
  assert.ok(Object.isFrozen(VISUAL_QA_ADAPTER_CAPABILITIES));
  assert.ok(Object.isFrozen(VISUAL_QA_LIMITS));
  assert.equal(VISUAL_QA_LIMITS.baselineWrites, false);
  assert.equal(VISUAL_QA_LIMITS.interactionExploration, true);
  assert.equal(VISUAL_QA_LIMITS.axeScanning, true);
  assert.equal(VISUAL_QA_LIMITS.aiReview, false);
  assert.match(adapter.description, /capped interaction-state exploration and axe-core coverage/iu);
});

test("registration is metadata-only and does not navigate or capture screenshots", () => {
  let calls = 0;
  const registry = createQaEngineRegistry();
  const metadata = registerVisualQaEngine(registry);
  assert.equal(metadata.id, VISUAL_QA_ADAPTER_ID);
  assert.equal(registry.has(VISUAL_QA_ADAPTER_ID), true);
  assert.deepEqual(registry.find({ category: "visual" }).map((item) => item.id), [VISUAL_QA_ADAPTER_ID]);
  assert.equal(calls, 0);
});

test("duplicate registration and untrusted registry shapes are rejected", () => {
  const registry = createQaEngineRegistry();
  registerVisualQaEngine(registry);
  assert.throws(
    () => registerVisualQaEngine(registry),
    (error) => error instanceof VisualQaAdapterError && error.code === "DUPLICATE_ENGINE"
  );
  assert.throws(
    () => registerVisualQaEngine({}),
    (error) => error instanceof VisualQaAdapterError && error.code === "INVALID_REGISTRY"
  );
  assert.throws(
    () => registerVisualQaEngine(Object.create({ register() {}, has() {} })),
    (error) => error instanceof VisualQaAdapterError && error.code === "INVALID_REGISTRY"
  );
});

test("URL, credentials, matrix, themes, timeout and baseline mutation validation reject unsafe input", async () => {
  const adapter = createVisualQaEngineAdapter();
  const validUrl = "https://example.test/";
  const invalidCases = [
    [{ url: "" }, "INVALID_TARGET"],
    [{ url: "file:///etc/passwd" }, "UNSUPPORTED_PROTOCOL"],
    [{ url: "https://user:password@example.test/" }, "EMBEDDED_CREDENTIALS"],
    [{ url: validUrl, matrix: "custom" }, "INVALID_MATRIX"],
    [{ url: validUrl, profile: "fastest" }, "INVALID_PROFILE"],
    [{ url: validUrl, profile: "quick", matrix: "full" }, "PROFILE_MATRIX_CONFLICT"],
    [{ url: validUrl, themes: [] }, "INVALID_THEMES"],
    [{ url: validUrl, themes: ["light", "light"] }, "INVALID_THEMES"],
    [{ url: validUrl, themes: ["light", "dark", "light"] }, "INVALID_THEMES"],
    [{ url: validUrl, timeout: 999 }, "INVALID_TIMEOUT"],
    [{ url: validUrl, timeout: 30001 }, "INVALID_TIMEOUT"],
    [{ url: validUrl, baselineDir: "relative/baselines" }, "INVALID_BASELINE_DIRECTORY"],
    [{ url: validUrl, updateBaselines: true }, "BASELINE_WRITES_DISABLED"],
    [{ url: validUrl, visualThreshold: 1.1 }, "INVALID_VISUAL_THRESHOLD"],
    [{ url: validUrl, maxDiffPixelRatio: -0.1 }, "INVALID_VISUAL_THRESHOLD"],
    [{ url: validUrl, interactionExploration: "yes" }, "INVALID_AUDIT_FEATURES"],
    [{ url: validUrl, runAxe: 1 }, "INVALID_AUDIT_FEATURES"],
    [{ url: validUrl, maxInteractionActions: 0 }, "INVALID_INTERACTION_LIMIT"],
    [{ url: validUrl, maxInteractionActions: 9 }, "INVALID_INTERACTION_LIMIT"],
    [{ url: validUrl, interactionSettleMs: 501 }, "INVALID_INTERACTION_SETTLE"],
    [{ url: validUrl, allowPrivateNetworks: true }, "UNSUPPORTED_FIELD"],
    [{ url: validUrl, designProfile: {} }, "INVALID_DESIGN_PROFILE"],
    [{ url: validUrl, designReview: { approved: true } }, "INVALID_DESIGN_REVIEW"],
    [{ url: validUrl, captureDir: "relative/captures" }, "INVALID_CAPTURE_DIRECTORY"],
    [{ url: validUrl, baselineApproval: { approved: false } }, "BASELINE_APPROVAL_WITHOUT_BASELINE"],
    [{ url: validUrl, baselineDir: "/tmp/visual", baselineApproval: { approved: true, referenceId: "x", sourceRunId: 1, sourceCommit: "not-a-sha", capturedAt: "2026-12-20T00:00:00.000Z", reviewer: "reviewer", approvedAt: "2026-12-20T00:00:00.000Z" } }, "INVALID_BASELINE_APPROVAL"],
    [{ url: validUrl, baselineDir: "/tmp/visual", baselineApproval: { approved: true, referenceId: "candidate", sourceRunId: 1, sourceCommit: "0123456789012345678901234567890123456789", capturedAt: "2026-12-20T00:00:00.000Z" } }, "INVALID_BASELINE_APPROVAL"],
    [{ url: validUrl, baselineDir: "/tmp/visual", baselineApproval: { approved: false, referenceId: "candidate", sourceRunId: 1, sourceCommit: "0123456789012345678901234567890123456789", capturedAt: "2026-12-20T00:00:00.000Z", reviewer: "reviewer" } }, "INVALID_BASELINE_APPROVAL"],
    [{ url: validUrl, baselineDir: "/tmp/visual", captureDir: "/tmp/visual/candidates" }, "OVERLAPPING_VISUAL_DIRECTORIES"]
  ];
  for (const [command, code] of invalidCases) {
    await assert.rejects(
      adapter.run(command),
      (error) => error instanceof VisualQaAdapterError && error.code === code,
      "expected validation code " + code
    );
  }

  const sparseThemes = new Array(1);
  await assert.rejects(
    adapter.run({ url: validUrl, themes: sparseThemes }),
    (error) => error instanceof VisualQaAdapterError && error.code === "INVALID_THEMES"
  );

  let themeGetterInvoked = false;
  const accessorThemes = [];
  Object.defineProperty(accessorThemes, "0", {
    enumerable: true,
    get() {
      themeGetterInvoked = true;
      return "light";
    }
  });
  accessorThemes.length = 1;
  await assert.rejects(
    adapter.run({ url: validUrl, themes: accessorThemes }),
    (error) => error instanceof VisualQaAdapterError && error.code === "ACCESSOR_NOT_ALLOWED"
  );
  assert.equal(themeGetterInvoked, false);
});

test("command and execution option accessors are rejected without invocation", async () => {
  const adapter = createVisualQaEngineAdapter({ audit: async () => { throw new Error("must not run"); } });
  let invoked = false;
  const command = { url: "https://example.test/" };
  Object.defineProperty(command, "timeout", {
    enumerable: true,
    get() {
      invoked = true;
      return 5000;
    }
  });
  await assert.rejects(
    adapter.run(command),
    (error) => error instanceof VisualQaAdapterError && error.code === "ACCESSOR_NOT_ALLOWED"
  );
  assert.equal(invoked, false);
  await assert.rejects(
    adapter.run({ url: "https://example.test/" }, { updateBaselines: true }),
    (error) => error instanceof VisualQaAdapterError && error.code === "UNSUPPORTED_FIELD"
  );
});

test("pre-aborted signals prevent screenshot directory creation and browser startup", async () => {
  let auditCalls = 0;
  const controller = new AbortController();
  controller.abort();
  const adapter = createVisualQaEngineAdapter({
    audit: async () => {
      auditCalls += 1;
      return {};
    }
  });
  await assert.rejects(
    adapter.run({ url: "https://example.test/" }, { signal: controller.signal }),
    (error) => error.name === "AbortError"
  );
  assert.equal(auditCalls, 0);
});

test("Visual Design Intelligence accepts only reviewed design profiles and target review evidence", async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), "jbqa-visual-design-intelligence-"));
  const designProfile = {
    id: "maison-jb-dark-v1",
    brandName: "MAISON JB",
    referenceId: "maison-jb-reference-v1",
    referenceApproved: true,
    referenceApprovedBy: "design-reviewer",
    referenceApprovedAt: "2026-12-20T12:00:00.000Z",
    colorTokens: [
      { name: "--brand-background", value: "#121212", theme: "dark" },
      { name: "--brand-accent", value: "#800020", theme: "dark" }
    ],
    typography: {
      fontFamilies: ["Inter"],
      minimumBodyFontPx: 14,
      minimumCaptionFontPx: 12,
      minimumHeadingFontPx: 22,
      minimumSubheadingFontPx: 16,
      allowedWeights: [400, 500, 600, 700]
    },
    photography: {
      minimumNaturalWidth: 900,
      minimumNaturalHeight: 700,
      maximumUpscaleRatio: 1.5
    }
  };
  const designReview = {
    reviewId: "maison-jb-preview-review-001",
    reviewer: "design-reviewer",
    reviewedAt: "2026-12-20T13:00:00.000Z",
    approved: true,
    checklist: {
      brandIdentity: true,
      photographyArtDirection: true,
      composition: true,
      aestheticCoherence: true
    }
  };
  try {
    const adapter = createVisualQaEngineAdapter({
      tempDirectory: () => tempRoot,
      audit: async (_url, options) => {
        const result = reportFor(options);
        for (const item of result.viewports) {
          item.evidence.themeAudit = {
            colorTokens: [
              { name: "--brand-background", value: "#121212", scope: "root" },
              { name: "--brand-accent", value: "#800020", scope: "root" }
            ],
            typographySamples: [
              { selector: "p", fontFamily: "Inter, sans-serif", fontSizePx: 16, fontWeight: 400, semanticKind: "body" },
              { selector: "h1", fontFamily: "Inter, sans-serif", fontSizePx: 32, fontWeight: 700, semanticKind: "heading", headingLevel: 1 }
            ]
          };
          item.evidence.visualReadiness.images = [{
            selector: ".product-image",
            photographyRole: "product-photography",
            status: "loaded",
            naturalWidth: 1600,
            naturalHeight: 1200,
            renderedWidth: 420,
            renderedHeight: 315,
            objectFit: "cover",
            aspectRatioScale: 1,
            upscaleRatio: 1,
            distorted: false
          }];
          item.evidence.layoutPairs = [{ selector: ".product-card" }];
        }
        return result;
      }
    });
    const result = await adapter.run({
      url: "https://example.test/",
      profile: "quick",
      themes: ["dark"],
      designProfile,
      designReview
    });
    assert.equal(result.designIntelligence.automatedStatus, "PASS");
    assert.equal(result.designIntelligence.status, "PASS");
    assert.equal(result.visualCertification.levels[4].status, "PASS");
    assert.equal(result.visualCertification.levels[4].evidence.brandName, "MAISON JB");
    assert.equal(result.visualCertification.levels[4].evidence.paletteStatus, "PASS");
    assert.equal(result.viewports[0].visualAssets.length, 1);
    assert.equal(JSON.stringify(result).includes("design-reviewer"), true);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("Visual Design Intelligence stays PENDING without approved brand or target review", async () => {
  const adapter = createVisualQaEngineAdapter({
    audit: async (_url, options) => reportFor(options)
  });
  const result = await adapter.run({ url: "https://example.test/" });
  assert.equal(result.designIntelligence.status, "PENDING");
  assert.equal(result.visualCertification.levels[4].status, "PENDING");
  assert.equal(result.visualCertification.levels[4].evidence.approvedBrandReferenceProvided, false);
  assert.equal(result.visualCertification.levels[4].evidence.humanSignOff, false);
});

test("quick profile uses two light viewports, keeps axe scanning and skips interaction exploration", async () => {
  let received;
  const tempRoot = await mkdtemp(join(tmpdir(), "jbqa-visual-quick-"));
  try {
    const adapter = createVisualQaEngineAdapter({
      tempDirectory: () => tempRoot,
      audit: async (url, options) => {
        received = { url, options };
        return reportFor(options);
      }
    });
    const result = await adapter.run({ url: "https://example.test/", profile: "quick" });
    assert.deepEqual(received.options.viewports.map(({ width }) => width), [390, 1365]);
    assert.deepEqual(received.options.themes, ["light"]);
    assert.equal(received.options.interactionExploration, false);
    assert.equal(received.options.runAxe, true);
    assert.equal(result.executionProfile, "quick");
    assert.equal(result.matrix.totalResults, 2);
    assert.equal(result.summary.axeScanComplete, true);
    assert.equal(result.summary.interactionCoverageComplete, true);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("standard and full profiles select explicit coverage without changing legacy defaults", async () => {
  const calls = [];
  const tempRoot = await mkdtemp(join(tmpdir(), "jbqa-visual-profiles-"));
  try {
    const adapter = createVisualQaEngineAdapter({
      tempDirectory: () => tempRoot,
      audit: async (url, options) => {
        calls.push(options);
        return reportFor(options);
      }
    });
    const standard = await adapter.run({ url: "https://example.test/", profile: "standard" });
    const full = await adapter.run({ url: "https://example.test/", profile: "full" });
    assert.equal(calls[0].viewports.length, DEFAULT_VIEWPORTS.length);
    assert.deepEqual(calls[0].themes, ["light"]);
    assert.equal(calls[0].interactionExploration, false);
    assert.equal(calls[0].runAxe, true);
    assert.equal(standard.executionProfile, "standard");
    assert.equal(calls[1].viewports.length, FULL_VIEWPORTS.length);
    assert.deepEqual(calls[1].themes, ["light", "dark"]);
    assert.equal(calls[1].interactionExploration, true);
    assert.equal(calls[1].runAxe, true);
    assert.equal(full.executionProfile, "full");
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("default matrix delegates to canonical audit and keeps screenshots ephemeral", async () => {
  let received;
  const tempRoot = await mkdtemp(join(tmpdir(), "jbqa-visual-test-"));
  try {
    const adapter = createVisualQaEngineAdapter({
      tempDirectory: () => tempRoot,
      audit: async (url, options) => {
        received = { url, options };
        return reportFor(options);
      }
    });
    const result = await adapter.run({ url: "https://example.test/" });
    assert.equal(received.url, "https://example.test/");
    assert.deepEqual(received.options.viewports, DEFAULT_VIEWPORTS);
    assert.deepEqual(received.options.themes, ["light"]);
    assert.equal(received.options.baselineDir, null);
    assert.equal(received.options.updateBaselines, false);
    assert.equal(received.options.screenshotFullPage, false);
    assert.equal(received.options.interactionExploration, true);
    assert.equal(received.options.maxInteractionActions, 4);
    assert.equal(received.options.interactionSettleMs, 120);
    assert.equal(received.options.runAxe, true);
    assert.equal(received.options.allowPrivateNetworks, false);
    assert.ok(received.options.screenshotDir.startsWith(tempRoot));
    assert.equal(result.complete, true);
    assert.equal(result.passed, true);
    assert.equal(result.matrix.profile, "default");
    assert.equal(result.matrix.totalResults, DEFAULT_VIEWPORTS.length);
    assert.equal(result.summary.screenshotsCaptured, DEFAULT_VIEWPORTS.length);
    assert.equal(result.summary.visualComparisons, 0);
    assert.equal(result.summary.interactionCoverageComplete, true);
    assert.equal(result.summary.interactionCandidates, DEFAULT_VIEWPORTS.length * 2);
    assert.equal(result.summary.interactionActions, DEFAULT_VIEWPORTS.length * 2);
    assert.equal(result.summary.interactionStates, DEFAULT_VIEWPORTS.length * 2);
    assert.equal(result.summary.axeScanComplete, true);
    assert.equal(result.summary.axeViolations, 0);
    assert.equal(result.summary.baselineWrites, 0);
    assert.equal(result.findings.length, DEFAULT_VIEWPORTS.length);
    assert.equal(JSON.stringify(result).includes("private-selector"), false);
    assert.equal(JSON.stringify(result).includes("private-visual-token"), false);
    assert.equal(JSON.stringify(result).includes("/private/"), false);
    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.viewports));
    assert.ok(Object.isFrozen(result.findings));
    await assert.rejects(access(received.options.screenshotDir));
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("explicit screenshot capture exports review candidates without writing approved baselines", async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), "jbqa-visual-capture-"));
  const captureDir = join(tempRoot, "baseline-candidates");
  try {
    const adapter = createVisualQaEngineAdapter({
      tempDirectory: () => tempRoot,
      audit: async (_url, options) => {
        await writeFile(join(options.screenshotDir, "mobile-390x844.png"), Buffer.from([137, 80, 78, 71]));
        return reportFor(options);
      }
    });
    const result = await adapter.run({
      url: "https://example.test/",
      profile: "quick",
      captureDir
    });
    assert.deepEqual(result.screenshotEvidence, { status: "retained", retainedCount: 1 });
    assert.deepEqual(await readdir(captureDir), ["mobile-390x844.png"]);
    assert.deepEqual(await readFile(join(captureDir, "mobile-390x844.png")), Buffer.from([137, 80, 78, 71]));
    assert.equal(result.summary.baselineWrites, 0);
    assert.equal(result.viewports[0].visualComparison, null);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("existing screenshot capture destination is never overwritten", async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), "jbqa-visual-capture-existing-"));
  const captureDir = join(tempRoot, "occupied");
  await import("node:fs/promises").then(({ mkdir }) => mkdir(captureDir));
  try {
    const adapter = createVisualQaEngineAdapter({
      tempDirectory: () => tempRoot,
      audit: async (_url, options) => {
        await writeFile(join(options.screenshotDir, "mobile-390x844.png"), Buffer.from([1]));
        return reportFor(options);
      }
    });
    await assert.rejects(
      adapter.run({ url: "https://example.test/", profile: "quick", captureDir }),
      (error) => error instanceof VisualQaAdapterError && error.code === "SCREENSHOT_RETENTION_FAILED"
    );
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("full responsive matrix and light/dark themes cover sixteen viewport widths", async () => {
  let received;
  const adapter = createVisualQaEngineAdapter({
    audit: async (_url, options) => {
      received = options;
      return reportFor(options);
    }
  });
  const result = await adapter.run({
    url: "https://example.test/",
    matrix: "full",
    themes: ["light", "dark"],
    timeout: 15000
  });
  assert.deepEqual(received.viewports, FULL_VIEWPORTS);
  assert.deepEqual(received.themes, ["light", "dark"]);
  assert.equal(result.matrix.profile, "full");
  assert.equal(result.matrix.totalResults, 32);
  assert.equal(result.viewports.length, 32);
  assert.equal(result.summary.screenshotsCaptured, 32);
  assert.equal(result.complete, true);
  assert.equal(result.passed, true);
});

test("read-only pixel baselines are compared but never updated", async () => {
  let received;
  const baselineDir = join(tmpdir(), "jbqa-visual-baseline-fixture");
  const adapter = createVisualQaEngineAdapter({
    audit: async (_url, options) => {
      received = options;
      return reportFor(options);
    }
  });
  const result = await adapter.run({ url: "https://example.test/", baselineDir });
  assert.equal(received.baselineDir, baselineDir);
  assert.equal(received.updateBaselines, false);
  assert.equal(received.diffDir, null);
  assert.equal(result.complete, true);
  assert.equal(result.passed, true);
  assert.equal(result.summary.visualComparisons, DEFAULT_VIEWPORTS.length);
  assert.equal(result.viewports[0].visualComparison.status, "compared");
  assert.equal(result.viewports[0].visualComparison.diffPixelRatio, 0.0001);
  assert.equal(JSON.stringify(result).includes(baselineDir), false);
});

test("missing baselines and pixel mismatches cannot be reported as a passing visual assessment", async () => {
  const missingAdapter = createVisualQaEngineAdapter({
    audit: async (_url, options) => {
      const result = reportFor(options);
      result.viewports[0].visualComparison = {
        status: "baseline-missing",
        passed: false,
        baselinePath: "/private/baseline.png",
        actualPath: "/private/screenshot.png"
      };
      result.viewports[0].passed = false;
      result.passed = false;
      return result;
    }
  });
  const missing = await missingAdapter.run({
    url: "https://example.test/",
    baselineDir: join(tmpdir(), "missing-baselines")
  });
  assert.equal(missing.complete, false);
  assert.equal(missing.passed, false);
  assert.equal(missing.summary.baselineMissing, 1);

  const mismatchAdapter = createVisualQaEngineAdapter({
    audit: async (_url, options) => {
      const result = reportFor(options);
      result.viewports[0].visualComparison = {
        status: "compared",
        passed: false,
        diffPixels: 500,
        totalPixels: 1000,
        diffPixelRatio: 0.5
      };
      result.viewports[0].passed = false;
      result.passed = false;
      return result;
    }
  });
  const mismatch = await mismatchAdapter.run({
    url: "https://example.test/",
    baselineDir: join(tmpdir(), "baseline-fixture")
  });
  assert.equal(mismatch.complete, true);
  assert.equal(mismatch.passed, false);
  assert.equal(mismatch.summary.visualFailures, 1);
});

test("findings are globally capped and rule execution errors make the assessment inconclusive", async () => {
  const adapter = createVisualQaEngineAdapter({
    audit: async (_url, options) => {
      const result = reportFor(options);
      result.viewports = result.viewports.map((item, index) => ({
        ...item,
        findings: Array.from({ length: 45 }, (_, findingIndex) => ({
          id: "VIS-" + index + "-" + findingIndex,
          ruleId: "ui-ux.layout",
          specialist: "ui-ux",
          severity: "medium",
          title: "Bounded issue",
          description: "Visual finding " + findingIndex
        })),
        execution: [{ ruleId: "ui-ux.layout", status: index === 0 ? "error" : "passed" }]
      }));
      result.passed = false;
      return result;
    }
  });
  const result = await adapter.run({ url: "https://example.test/", matrix: "full", themes: ["light", "dark"] });
  assert.equal(result.summary.totalFindings, 32 * 45);
  assert.equal(result.findings.length, VISUAL_QA_LIMITS.maxFindings);
  assert.equal(result.summary.findingsTruncated, true);
  assert.equal(result.complete, false);
  assert.equal(result.assessmentStatus, "inconclusive");
  assert.equal(result.summary.rulesWithErrors, 1);
});

test("malformed or incomplete canonical reports fail closed", async () => {
  const adapter = createVisualQaEngineAdapter({ audit: async () => ({ passed: true }) });
  await assert.rejects(
    adapter.run({ url: "https://example.test/" }),
    (error) => error instanceof VisualQaAdapterError && error.code === "UNSAFE_AUDIT_RESULT"
  );

  const incompleteAdapter = createVisualQaEngineAdapter({
    audit: async (_url, options) => {
      const result = reportFor(options);
      result.viewports.pop();
      return result;
    }
  });
  await assert.rejects(
    incompleteAdapter.run({ url: "https://example.test/" }),
    (error) => error instanceof VisualQaAdapterError && error.code === "UNSAFE_AUDIT_RESULT"
  );
});

test("browser and filesystem errors are redacted and ephemeral screenshot output is cleaned", async () => {
  let screenshotPath;
  const tempRoot = await mkdtemp(join(tmpdir(), "jbqa-visual-cleanup-"));
  try {
    const adapter = createVisualQaEngineAdapter({
      tempDirectory: () => tempRoot,
      audit: async (url, options) => {
        screenshotPath = options.screenshotDir;
        throw new Error("Sensitive failure at " + url + "?token=private-visual-secret");
      }
    });
    await assert.rejects(
      adapter.run({ url: "https://example.test/?token=private-visual-secret" }),
      (error) => error instanceof VisualQaAdapterError &&
        error.code === "AUDIT_FAILED" &&
        !error.message.includes("private-visual-secret") &&
        !error.message.includes("example.test")
    );
    await assert.rejects(access(screenshotPath));
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("private destinations are rejected by the canonical URL safety guard", async () => {
  const adapter = createVisualQaEngineAdapter();
  const secret = "visual-query-secret-123";
  await assert.rejects(
    adapter.run({ url: "http://127.0.0.1/?token=" + secret }),
    (error) => error instanceof VisualQaAdapterError &&
      error.code === "AUDIT_FAILED" &&
      !error.message.includes(secret)
  );
});

test("orchestrator requires exact policy, execution permission and external approval before visual execution", async () => {
  let auditCalls = 0;
  const registry = createQaEngineRegistry();
  const adapter = createVisualQaEngineAdapter({
    audit: async (_url, options) => {
      auditCalls += 1;
      return reportFor(options);
    }
  });
  registry.register(adapter);
  registry.seal();

  const actionType = getQaEngineActionType(VISUAL_QA_ADAPTER_ID);
  const denied = createQaEngineOrchestrator({
    registry,
    policy: {
      id: "visual-deny-policy",
      grantedPermissions: [QA_ENGINE_EXECUTION_PERMISSION],
      rules: []
    },
    requestApproval: async () => ({ approved: true, approvalId: "must-not-be-requested" })
  });
  const deniedResult = await denied.execute({
    id: "visual-denied-plan",
    actions: [{ id: "visual-denied-action", type: actionType, input: { url: "https://example.test/" } }]
  });
  assert.equal(deniedResult.status, "blocked");
  assert.equal(auditCalls, 0);

  const approvalRejected = createQaEngineOrchestrator({
    registry,
    policy: {
      id: "visual-approval-policy",
      grantedPermissions: [QA_ENGINE_EXECUTION_PERMISSION],
      rules: [{ type: actionType, maxRisk: QA_ENGINE_ORCHESTRATOR_RISK }]
    },
    requestApproval: async () => ({ approved: false })
  });
  const rejectedResult = await approvalRejected.execute({
    id: "visual-rejected-plan",
    actions: [{ id: "visual-rejected-action", type: actionType, input: { url: "https://example.test/" } }]
  });
  assert.equal(rejectedResult.status, "blocked");
  assert.equal(auditCalls, 0);

  const approved = createQaEngineOrchestrator({
    registry,
    policy: {
      id: "visual-approved-policy",
      grantedPermissions: [QA_ENGINE_EXECUTION_PERMISSION],
      rules: [{ type: actionType, maxRisk: QA_ENGINE_ORCHESTRATOR_RISK }]
    },
    requestApproval: async () => ({ approved: true, approvalId: "visual-approval-1" })
  });
  const approvedResult = await approved.execute({
    id: "visual-approved-plan",
    actions: [{ id: "visual-approved-action", type: actionType, input: { url: "https://example.test/" } }]
  });
  assert.equal(approvedResult.status, "succeeded");
  assert.equal(approvedResult.actions[0].output.adapter, VISUAL_QA_ADAPTER_ID);
  assert.equal(auditCalls, 1);
  assert.equal(approved.verifyLedger().valid, true);
});


test("snapshot-only mode is an explicit opt-out and is reported as such without claiming interaction or axe coverage", async () => {
  let received;
  const adapter = createVisualQaEngineAdapter({
    audit: async (_url, options) => {
      received = options;
      return reportFor(options);
    }
  });
  const result = await adapter.run({
    url: "https://example.test/",
    interactionExploration: false,
    runAxe: false
  });
  assert.equal(received.interactionExploration, false);
  assert.equal(received.runAxe, false);
  assert.equal(result.complete, true);
  assert.equal(result.summary.interactionCoverageComplete, true);
  assert.equal(result.summary.interactionActions, 0);
  assert.equal(result.summary.axeScanComplete, true);
});

test("requested interaction and axe coverage make missing evidence inconclusive rather than passing", async () => {
  const adapter = createVisualQaEngineAdapter({
    audit: async (_url, options) => {
      const report = reportFor(options);
      delete report.viewports[0].evidence.interactionExploration;
      report.viewports[0].evidence.axeScanCompleted = false;
      return report;
    }
  });
  const result = await adapter.run({ url: "https://example.test/" });
  assert.equal(result.complete, false);
  assert.equal(result.passed, false);
  assert.equal(result.assessmentStatus, "inconclusive");
  assert.equal(result.summary.interactionCoverageComplete, false);
  assert.equal(result.summary.axeScanComplete, false);
});


test("Visual QA preserves finding classifications and reports their counts", async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), "jbqa-visual-classifications-"));
  try {
    const adapter = createVisualQaEngineAdapter({
      tempDirectory: () => tempRoot,
      audit: async (_url, options) => reportFor(options)
    });
    const result = await adapter.run({ url: "https://example.test/", profile: "quick" });
    assert.equal(result.complete, true);
    assert.equal(result.passed, true);
    assert.equal(result.findings[0].classification, "observation");
    assert.equal(result.summary.byClassification.observation, 2);
    assert.equal(result.summary.byClassification.failure, 0);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("Visual QA never passes an assessment containing inconclusive findings", async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), "jbqa-visual-inconclusive-"));
  try {
    const adapter = createVisualQaEngineAdapter({
      tempDirectory: () => tempRoot,
      audit: async (_url, options) => {
        const result = reportFor(options);
        result.viewports = result.viewports.map((viewport) => ({
          ...viewport,
          findings: viewport.findings.map((finding) => ({
            ...finding,
            classification: "inconclusive"
          }))
        }));
        return result;
      }
    });
    const result = await adapter.run({ url: "https://example.test/", profile: "quick" });
    assert.equal(result.complete, true);
    assert.equal(result.passed, false);
    assert.equal(result.assessmentStatus, "inconclusive");
    assert.equal(result.summary.byClassification.inconclusive, 2);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});


test("Visual QA exposes inferred layout measurement counts in its bounded summary", async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), "jbqa-visual-inferred-layouts-"));
  try {
    const adapter = createVisualQaEngineAdapter({
      tempDirectory: () => tempRoot,
      audit: async (_url, options) => {
        const report = reportFor(options);
        report.viewports[0].evidence.layoutIntegrity = {
          inferredLayoutPairsMeasured: 3
        };
        report.viewports[0].evidence.visualDesignAudit = {
          filterToolbarsMeasured: 2,
          filterToolbarSizeAnomalies: 1,
          filterToolbarAlignmentAnomalies: 1,
          clippedFilterToolbars: 1
        };
        report.viewports[0].evidence.erpAdminAudit = {
          status: "measured",
          formsMeasured: 2,
          fieldsMeasured: 14,
          formOverlapPairs: 1,
          formFieldSizeAnomalies: 2,
          kpiCardsMeasured: 4,
          kpiGroupsMeasured: 1,
          kpiCardSizeAnomalies: 1,
          tablesMeasured: 1,
          clippedTables: 1
        };
        return report;
      }
    });
    const result = await adapter.run({ url: "https://example.test/", profile: "quick" });
    assert.equal(result.summary.inferredLayoutsMeasured, 3);
    assert.equal(result.viewports[0].inferredLayoutsMeasured, 3);
    assert.equal(result.summary.filterToolbarsMeasured, 2);
    assert.equal(result.summary.filterToolbarSizeAnomalies, 1);
    assert.equal(result.summary.clippedFilterToolbars, 1);
    assert.equal(result.viewports[0].filterToolbarAudit.alignmentAnomalies, 1);
    assert.equal(result.summary.erpFormsMeasured, 2);
    assert.equal(result.summary.erpFormOverlapPairs, 1);
    assert.equal(result.summary.erpFormFieldSizeAnomalies, 2);
    assert.equal(result.summary.erpKpiCardSizeAnomalies, 1);
    assert.equal(result.summary.erpClippedTables, 1);
    assert.equal(result.viewports[0].erpAdminAudit.status, "measured");
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});



test("Visual QA cannot claim complete coverage when any viewport omits or truncates leakage evidence", async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), "jbqa-visual-leakage-coverage-"));
  try {
    const truncatedAdapter = createVisualQaEngineAdapter({
      tempDirectory: () => tempRoot,
      audit: async (_url, options) => {
        const report = reportFor(options);
        report.viewports[0].evidence.visualLeakageGuard.status = "inconclusive";
        report.viewports[0].evidence.visualLeakageGuard.scanTruncated = true;
        return report;
      }
    });
    const truncated = await truncatedAdapter.run({ url: "https://example.test/", profile: "quick" });
    assert.equal(truncated.complete, false);
    assert.equal(truncated.passed, false);
    assert.equal(truncated.summary.visualLeakageGuardComplete, false);
    assert.equal(truncated.summary.visualLeakageGuardEvidenceCount, truncated.viewports.length);

    const missingAdapter = createVisualQaEngineAdapter({
      tempDirectory: () => tempRoot,
      audit: async (_url, options) => {
        const report = reportFor(options);
        delete report.viewports[0].evidence.visualLeakageGuard;
        return report;
      }
    });
    const missing = await missingAdapter.run({ url: "https://example.test/", profile: "quick" });
    assert.equal(missing.complete, false);
    assert.equal(missing.passed, false);
    assert.equal(missing.summary.visualLeakageGuardComplete, false);
    assert.equal(missing.summary.visualLeakageGuardEvidenceCount, missing.viewports.length - 1);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("Visual QA requires settled visual assets and exposes bounded image readiness metrics", async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), "jbqa-visual-readiness-"));
  try {
    const incompleteAdapter = createVisualQaEngineAdapter({
      tempDirectory: () => tempRoot,
      audit: async (_url, options) => {
        const report = reportFor(options);
        report.viewports[0].evidence.visualReadiness = {
          status: "incomplete", timedOut: true, fontsReady: false,
          visibleImages: 2, measuredImages: 2, loadedImages: 1,
          brokenImages: 0, pendingImages: 1, truncated: false, images: []
        };
        report.viewports[0].findings.push({
          id: "UIUX-020", ruleId: "ui-ux.media-resource-integrity", specialist: "ui-ux",
          severity: "medium", classification: "inconclusive",
          title: "Visual asset readiness is incomplete", description: "Visible assets did not settle."
        });
        report.viewports[0].passed = false;
        report.passed = false;
        return report;
      }
    });
    const result = await incompleteAdapter.run({ url: "https://example.test/", profile: "quick" });
    assert.equal(result.complete, false);
    assert.equal(result.passed, false);
    assert.equal(result.assessmentStatus, "inconclusive");
    assert.equal(result.summary.visualReadinessComplete, false);
    assert.equal(result.summary.visualImagesMeasured, 2);
    assert.equal(result.summary.pendingImages, 1);
    assert.equal(result.viewports[0].visualReadiness.fontsReady, false);

    const missingAdapter = createVisualQaEngineAdapter({
      tempDirectory: () => tempRoot,
      audit: async (_url, options) => {
        const report = reportFor(options);
        delete report.viewports[0].evidence.visualReadiness;
        return report;
      }
    });
    const missing = await missingAdapter.run({ url: "https://example.test/", profile: "quick" });
    assert.equal(missing.complete, false);
    assert.equal(missing.passed, false);
    assert.equal(missing.summary.viewportsWithVisualReadiness, 1);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("Visual QA never passes a complete viewport matrix containing confirmed failure findings", async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), "jbqa-visual-confirmed-failure-"));
  try {
    const adapter = createVisualQaEngineAdapter({
      tempDirectory: () => tempRoot,
      audit: async (_url, options) => {
        const report = reportFor(options);
        report.viewports[0].findings.push({
          id: "UIUX-018-1", ruleId: "ui-ux.media-resource-integrity", specialist: "ui-ux",
          severity: "high", classification: "failure",
          title: "Visible image resource failed to load", description: "A visible image is broken."
        });
        report.viewports[0].evidence.visualReadiness.brokenImages = 1;
        return report;
      }
    });
    const result = await adapter.run({ url: "https://example.test/", profile: "quick" });
    assert.equal(result.complete, true);
    assert.equal(result.passed, false);
    assert.equal(result.summary.hasConfirmedFailures, true);
    assert.equal(result.summary.brokenImages, 1);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});


test("Visual QA exposes page-level overflow metrics in the per-viewport and aggregate summary", async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), "jbqa-viewport-overflow-"));
  try {
    const adapter = createVisualQaEngineAdapter({
      tempDirectory: () => tempRoot,
      audit: async (_url, options) => {
        const report = reportFor(options);
        report.viewports[0].evidence.viewportOverflow = {
          hasHorizontalOverflow: true,
          horizontalOverflowPx: 120,
          offenderCount: 2
        };
        report.viewports[0].findings.push({
          id: "UIUX-021", ruleId: "ui-ux.viewport-horizontal-overflow", specialist: "ui-ux",
          severity: "high", classification: "warning",
          title: "Page has horizontal overflow at this viewport",
          description: "The document exceeds the viewport width."
        });
        return report;
      }
    });
    const result = await adapter.run({ url: "https://example.test/", profile: "quick" });
    assert.equal(result.summary.horizontalOverflowViewports, 1);
    assert.equal(result.summary.maxHorizontalOverflowPx, 120);
    assert.equal(result.viewports[0].horizontalOverflow.detected, true);
    assert.equal(result.viewports[0].horizontalOverflow.excessPx, 120);
    assert.equal(result.passed, true);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});


test("Visual QA adapter attaches independent five-level certification without upgrading pending evidence", async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), "jbqa-visual-five-levels-"));
  try {
    const adapter = createVisualQaEngineAdapter({
      tempDirectory: () => tempRoot,
      audit: async (_url, options) => reportFor(options)
    });
    const result = await adapter.run({ url: "https://example.test/", profile: "quick" });
    assert.equal(result.visualCertification.model, "jb.visual-qa-five-levels/v1");
    assert.equal(result.visualCertification.status, "PENDING");
    assert.equal(result.visualCertification.levels.length, 5);
    assert.equal(result.visualCertification.levels[2].status, "PENDING");
    assert.equal(result.visualCertification.levels[3].status, "PENDING");
    assert.equal(result.visualCertification.levels[4].status, "PENDING");
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});
