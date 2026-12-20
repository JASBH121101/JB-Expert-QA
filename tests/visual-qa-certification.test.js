import assert from "node:assert/strict";
import test from "node:test";
import {
  assessVisualQaLevels,
  VISUAL_QA_CERTIFICATION_LEVELS
} from "../src/engine-registry/adapters/visual-qa-certification.js";

function report(overrides = {}) {
  const viewports = [{
    viewport: { width: 390, height: 844 },
    horizontalOverflow: { detected: false, excessPx: 0, offenderCount: 0 },
    visualReadiness: { status: "ready" },
    responsiveTypography: { samplesMeasured: 12, truncated: false },
    visualComparison: null,
    axeScanCompleted: true,
    interaction: { enabled: true }
  }, {
    viewport: { width: 1440, height: 900 },
    horizontalOverflow: { detected: false, excessPx: 0, offenderCount: 0 },
    visualReadiness: { status: "ready" },
    responsiveTypography: { samplesMeasured: 18, truncated: false },
    visualComparison: null,
    axeScanCompleted: true,
    interaction: { enabled: true }
  }];
  return {
    complete: true,
    matrix: { totalResults: 2 },
    viewports,
    findings: [],
    summary: {
      inferredLayoutsMeasured: 4,
      containersMeasured: 4,
      interactiveElementsMeasured: 8,
      formControlsMeasured: 2,
      headingsMeasured: 6,
      cardsMeasured: 4,
      textElementsMeasured: 12,
      explicitLayoutPairsMeasured: 2,
      inferredLayoutPairsMeasured: 4,
      responsiveTypographySamplesMeasured: 24,
      responsiveTypographyMissingViewports: 0,
      responsiveTypographyTruncatedViewports: 0,
      filterToolbarsMeasured: 1,
      erpFormsMeasured: 0,
      erpFieldsMeasured: 0,
      erpKpiCardsMeasured: 0,
      erpTablesMeasured: 0,
      horizontalOverflowViewports: 0,
      baselineMissing: 0,
      axeScanComplete: true,
      interactionCoverageRequested: true,
      interactionCoverageComplete: true,
      axeViolations: 0
    },
    ...overrides
  };
}

test("Visual QA defines exactly five independently reportable certification levels", () => {
  assert.deepEqual(VISUAL_QA_CERTIFICATION_LEVELS.map((level) => level.id), [
    "visual-structure",
    "visual-responsive",
    "visual-regression",
    "visual-experience",
    "visual-design-intelligence"
  ]);
});

test("Visual certification does not pass regression without an approved baseline", () => {
  const result = assessVisualQaLevels(report());
  assert.equal(result.status, "PENDING");
  assert.equal(result.levels[0].status, "PASS");
  assert.equal(result.levels[1].status, "PASS");
  assert.equal(result.levels[2].status, "PENDING");
  assert.equal(result.levels[3].status, "PASS");
  assert.equal(result.levels[4].status, "PENDING");
  assert.equal(result.certifiedLevels, 3);
  assert.equal(result.pendingLevels, 2);
});

test("Visual certification marks measured responsive defects as FAIL", () => {
  const result = assessVisualQaLevels(report({
    findings: [{
      ruleId: "ui-ux.viewport-horizontal-overflow",
      title: "Page has horizontal overflow",
      classification: "failure"
    }]
  }));
  assert.equal(result.levels[1].status, "FAIL");
  assert.equal(result.status, "FAIL");
});

test("Visual certification keeps incomplete measurement coverage PENDING", () => {
  const source = report();
  source.complete = false;
  source.viewports[0].visualReadiness = null;
  const result = assessVisualQaLevels(source);
  assert.equal(result.levels[0].status, "PENDING");
  assert.equal(result.levels[1].status, "PENDING");
  assert.equal(result.levels[3].status, "PENDING");
});

test("Visual design intelligence cannot self-certify brand identity without references and human sign-off", () => {
  const result = assessVisualQaLevels(report());
  const design = result.levels[4];
  assert.equal(design.status, "PENDING");
  assert.equal(design.evidence.approvedBrandReferenceProvided, false);
  assert.equal(design.evidence.humanSignOff, false);
});


test("Visual Experience QA remains PENDING when interaction exploration was not requested", () => {
  const source = report();
  source.summary.interactionCoverageRequested = false;
  source.viewports.forEach((viewport) => {
    viewport.interaction.enabled = false;
  });
  const result = assessVisualQaLevels(source);
  assert.equal(result.levels[3].status, "PENDING");
  assert.equal(result.status, "PENDING");
});

test("Truncated findings cannot produce a false structural or responsive PASS", () => {
  const source = report();
  source.summary.findingsTruncated = true;
  const result = assessVisualQaLevels(source);
  assert.equal(result.levels[0].status, "PENDING");
  assert.equal(result.levels[1].status, "PENDING");
  assert.equal(result.levels[3].status, "PENDING");
});


test("Visual structure cannot PASS from an empty viewport matrix", () => {
  const source = report();
  source.viewports = [];
  const result = assessVisualQaLevels(source);
  assert.equal(result.levels[0].status, "PENDING");
  assert.equal(result.levels[3].status, "PENDING");
});


test("Visual certification keeps structure and responsive levels PENDING for an incomplete matrix", () => {
  const source = report();
  source.viewports.pop();
  const result = assessVisualQaLevels(source);
  assert.equal(result.levels[0].status, "PENDING");
  assert.equal(result.levels[1].status, "PENDING");
  assert.equal(result.levels[3].status, "PENDING");
});

test("Visual Structure QA uses generic page measurements without requiring ERP-specific widgets", () => {
  const source = report();
  source.summary.inferredLayoutsMeasured = 0;
  source.summary.filterToolbarsMeasured = 0;
  source.summary.erpFormsMeasured = 0;
  source.summary.erpFieldsMeasured = 0;
  source.summary.erpKpiCardsMeasured = 0;
  source.summary.erpTablesMeasured = 0;
  source.summary.containersMeasured = 3;
  source.summary.interactiveElementsMeasured = 5;
  source.summary.formControlsMeasured = 2;
  source.summary.headingsMeasured = 4;
  source.summary.cardsMeasured = 6;
  source.summary.textElementsMeasured = 10;
  source.summary.explicitLayoutPairsMeasured = 2;
  const result = assessVisualQaLevels(source);
  assert.equal(result.levels[0].status, "PASS");
  assert.equal(result.levels[0].evidence.containersMeasured, 3);
  assert.equal(result.levels[0].evidence.cardsMeasured, 6);
});

test("Visual Responsive QA remains PENDING when responsive typography has no samples", () => {
  const source = report();
  source.viewports[0].responsiveTypography.samplesMeasured = 0;
  source.summary.responsiveTypographyMissingViewports = 1;
  const result = assessVisualQaLevels(source);
  assert.equal(result.levels[1].status, "PENDING");
  assert.equal(result.levels[1].evidence.typographyMissingViewports, 1);
});

test("complete per-level finding counts preserve PASS when returned finding details are truncated", () => {
  const source = report();
  source.summary.findingsTruncated = true;
  source.summary.levelFindingCounts = {
    structure: { failure: 0, inconclusive: 0, warning: 12, observation: 0 },
    responsive: { failure: 0, inconclusive: 0, warning: 20, observation: 0 },
    regression: { failure: 0, inconclusive: 0, warning: 0, observation: 0 },
    experience: { failure: 0, inconclusive: 0, warning: 4, observation: 0 }
  };
  const result = assessVisualQaLevels(source);
  assert.equal(result.levels[0].status, "PASS");
  assert.equal(result.levels[1].status, "PASS");
  assert.equal(result.levels[3].status, "PASS");
  assert.equal(result.levels[2].status, "PENDING");
  assert.equal(result.levels[4].status, "PENDING");
});

test("aggregated measured failures override incomplete evidence and truncated detail lists", () => {
  const source = report();
  source.complete = false;
  source.summary.findingsTruncated = true;
  source.summary.levelFindingCounts = {
    structure: { failure: 1, inconclusive: 0, warning: 0, observation: 0 },
    responsive: { failure: 1, inconclusive: 0, warning: 0, observation: 0 },
    regression: { failure: 0, inconclusive: 0, warning: 0, observation: 0 },
    experience: { failure: 1, inconclusive: 0, warning: 0, observation: 0 }
  };
  source.summary.interactionCoverageRequested = false;
  source.summary.interactionCoverageComplete = false;
  const result = assessVisualQaLevels(source);
  assert.equal(result.levels[0].status, "FAIL");
  assert.equal(result.levels[1].status, "FAIL");
  assert.equal(result.levels[3].status, "FAIL");
  assert.equal(result.status, "FAIL");
});

test("Visual Responsive QA remains PENDING when overflow evidence is missing", () => {
  const source = report();
  delete source.viewports[0].horizontalOverflow;
  const result = assessVisualQaLevels(source);
  assert.equal(result.levels[1].status, "PENDING");
});

test("Visual Experience QA fails when a completed axe scan reports violations", () => {
  const source = report();
  source.summary.axeViolations = 1;
  const result = assessVisualQaLevels(source);
  assert.equal(result.levels[3].status, "FAIL");
  assert.equal(result.status, "FAIL");
});
