const LEVELS = Object.freeze([
  Object.freeze({ id: "visual-structure", name: "Visual Structure QA" }),
  Object.freeze({ id: "visual-responsive", name: "Visual Responsive QA" }),
  Object.freeze({ id: "visual-regression", name: "Visual Regression QA" }),
  Object.freeze({ id: "visual-experience", name: "Visual Experience QA" }),
  Object.freeze({ id: "visual-design-intelligence", name: "Visual Design Intelligence" })
]);

const MAX_FINDINGS = 100;

function count(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function levelResult(definition, status, reason, evidence = {}) {
  return Object.freeze({
    id: definition.id,
    name: definition.name,
    status,
    reason,
    evidence: Object.freeze(evidence)
  });
}

function findingsFor(findings, expression) {
  return findings.filter((finding) =>
    expression.test(String(finding.ruleId || "") + " " + String(finding.title || "")));
}

function statusFromFindings(findings) {
  return findings.some((finding) => finding.classification === "failure")
    ? "FAIL"
    : findings.some((finding) => finding.classification === "inconclusive")
      ? "PENDING"
      : "PASS";
}

function statusFromCounts(counts, fallbackFindings) {
  if (counts && Number.isSafeInteger(counts.failure) && counts.failure >= 0 &&
      Number.isSafeInteger(counts.inconclusive) && counts.inconclusive >= 0) {
    return counts.failure > 0 ? "FAIL" : counts.inconclusive > 0 ? "PENDING" : "PASS";
  }
  return statusFromFindings(fallbackFindings);
}

/**
 * Converts existing deterministic browser evidence into five independent
 * visual-certification levels. It deliberately does not invent evidence:
 * missing measurements, absent baselines and absent brand references remain
 * PENDING rather than being treated as successful empty results.
 */
export function assessVisualQaLevels(result) {
  if (!result || typeof result !== "object" || !result.summary ||
      !Array.isArray(result.viewports) || !Array.isArray(result.findings)) {
    throw new TypeError("Visual QA level assessment requires a summarized visual report");
  }

  const summary = result.summary;
  const findings = result.findings.slice(0, MAX_FINDINGS);
  const findingsTruncated = summary.findingsTruncated === true;
  const structureFindings = findingsFor(findings, /structure|layout|geometry|dimension|size|alignment|spacing|overlap|form|table|kpi|toolbar|menu|clipping|leak|escape|obstruct|layer/iu);
  const responsiveFindings = findingsFor(findings, /responsive|viewport|overflow|typography|composition|carousel|breakpoint/iu);
  const regressionFindings = findingsFor(findings, /visual.regression|pixel|baseline|screenshot/iu);
  const experienceFindings = findingsFor(findings, /interaction|usability|accessibility|axe|contrast|focus|control/iu);
  const designFindings = findingsFor(findings, /brand|identity|photograph|composition|aesthetic|visual.design/iu);
  const levelFindingCounts = summary.levelFindingCounts ?? null;
  const structureFindingStatus = statusFromCounts(levelFindingCounts?.structure, structureFindings);
  const responsiveFindingStatus = statusFromCounts(levelFindingCounts?.responsive, responsiveFindings);
  const experienceFindingStatus = statusFromCounts(levelFindingCounts?.experience, experienceFindings);
  const levelFindingCountsAvailable = ["structure", "responsive", "experience"].every((key) =>
    levelFindingCounts?.[key] &&
    Number.isSafeInteger(levelFindingCounts[key].failure) &&
    Number.isSafeInteger(levelFindingCounts[key].inconclusive));

  const structuralMeasurements =
    count(summary.containersMeasured) +
    count(summary.interactiveElementsMeasured) +
    count(summary.formControlsMeasured) +
    count(summary.headingsMeasured) +
    count(summary.cardsMeasured) +
    count(summary.textElementsMeasured) +
    count(summary.explicitLayoutPairsMeasured) +
    count(summary.inferredLayoutPairsMeasured) +
    count(summary.inferredLayoutsMeasured) +
    count(summary.filterToolbarsMeasured) +
    count(summary.erpFormsMeasured) +
    count(summary.erpFieldsMeasured) +
    count(summary.erpKpiCardsMeasured) +
    count(summary.erpTablesMeasured);

  const matrixCoverage = Number.isSafeInteger(result.matrix?.totalResults) &&
    result.matrix.totalResults > 0 &&
    result.viewports.length === result.matrix.totalResults;

  const structureCoverage = matrixCoverage &&
    result.viewports.every((viewport) => {
      const page = viewport?.pageStructure;
      const hasMeasuredSurface = page &&
        Number.isSafeInteger(page.domNodesMeasured) && page.domNodesMeasured > 0 &&
        [
          page.textElementsMeasured,
          page.interactiveElementsMeasured,
          page.formControlsMeasured,
          page.headingsMeasured,
          page.cardsMeasured,
          page.imagesMeasured
        ].some((value) => Number.isSafeInteger(value) && value > 0);
      return Boolean(viewport?.viewport &&
        Number.isSafeInteger(viewport.viewport.width) &&
        Number.isSafeInteger(viewport.viewport.height) &&
        hasMeasuredSurface);
    });

  const leakageCoverage = summary.visualLeakageGuardComplete !== false;
  const structureStatus = structureFindingStatus === "FAIL"
    ? "FAIL"
    : !structureCoverage || structuralMeasurements === 0 || !leakageCoverage ||
      (findingsTruncated && !levelFindingCountsAvailable)
      ? "PENDING"
      : structureFindingStatus;

  const responsiveCoverage = matrixCoverage &&
    result.viewports.every((viewport) =>
      viewport && viewport.horizontalOverflow &&
      typeof viewport.horizontalOverflow.detected === "boolean" &&
      Number.isSafeInteger(viewport.horizontalOverflow.excessPx) &&
      viewport.horizontalOverflow.excessPx >= 0 &&
      Number.isSafeInteger(viewport.horizontalOverflow.offenderCount) &&
      viewport.horizontalOverflow.offenderCount >= 0 &&
      viewport.visualReadiness?.status === "ready" &&
      Number.isSafeInteger(viewport.responsiveTypography?.samplesMeasured) &&
      viewport.responsiveTypography.samplesMeasured > 0 &&
      viewport.responsiveTypography.truncated !== true);
  const responsiveStatus = responsiveFindingStatus === "FAIL"
    ? "FAIL"
    : !responsiveCoverage || (findingsTruncated && !levelFindingCountsAvailable)
      ? "PENDING"
      : responsiveFindingStatus;

  const baselineCoverage = result.matrix?.totalResults > 0 &&
    result.viewports.length === result.matrix.totalResults &&
    result.viewports.every((viewport) => viewport.visualComparison?.status === "compared");
  const baselineApproval = result.baselineApproval;
  const baselineApproved = baselineApproval?.approved === true;
  const candidateComparisonStatus = !baselineCoverage
    ? "PENDING"
    : result.viewports.some((viewport) => viewport.visualComparison?.passed !== true)
      ? "FAIL" : "PASS";
  const regressionStatus = !baselineCoverage || !baselineApproved
    ? "PENDING"
    : candidateComparisonStatus === "FAIL" ? "FAIL" : statusFromFindings(regressionFindings);

  const interactionEvidenceMeasured =
    count(summary.interactionCandidates) > 0 &&
    count(summary.interactionActions) > 0 &&
    count(summary.interactionStates) > 0 &&
    result.viewports.every((viewport) => {
      const interaction = viewport?.interaction;
      return interaction?.enabled === true &&
        (count(interaction.candidatesDiscovered) === 0 ||
          (count(interaction.actionsAttempted) > 0 && count(interaction.statesCaptured) > 0));
    });
  const experienceCoverage = matrixCoverage &&
    summary.axeScanComplete === true &&
    Number.isSafeInteger(summary.axeViolations) &&
    summary.axeViolations >= 0 &&
    summary.interactionCoverageRequested === true &&
    summary.interactionCoverageComplete === true &&
    interactionEvidenceMeasured &&
    (!findingsTruncated || levelFindingCountsAvailable) &&
    result.viewports.every((viewport) => viewport.axeScanCompleted === true &&
      viewport.interaction?.enabled === true);
  const experienceStatus = summary.axeViolations > 0 || experienceFindingStatus === "FAIL"
    ? "FAIL"
    : !experienceCoverage
      ? "PENDING"
      : experienceFindingStatus;

  // Design Intelligence uses separately collected brand-token, typography,
  // photography and composition evidence. It still requires target-specific
  // human sign-off; geometry alone cannot certify aesthetic coherence.
  const designIntelligence = result.designIntelligence;
  const designStatus = ["PASS", "FAIL", "PENDING"].includes(designIntelligence?.status)
    ? designIntelligence.status : "PENDING";

  const levels = Object.freeze([
    levelResult(LEVELS[0], structureStatus,
      structureStatus === "PENDING" ? "Structural measurement or visual leakage guard coverage is incomplete; no passing claim is made." :
        structureStatus === "FAIL" ? "Confirmed structural findings require remediation." : "Measured structural surfaces contain no confirmed failures.",
      {
        measuredStructuralSurfaces: structuralMeasurements,
        visualLeakageGuardComplete: leakageCoverage,
        visualLeakageSurfacesMeasured: count(summary.visualLeakageSurfacesMeasured),
        visualLeakageFindings: count(summary.visualLeakageFindings),
        containersMeasured: count(summary.containersMeasured),
        interactiveElementsMeasured: count(summary.interactiveElementsMeasured),
        formControlsMeasured: count(summary.formControlsMeasured),
        headingsMeasured: count(summary.headingsMeasured),
        cardsMeasured: count(summary.cardsMeasured),
        textElementsMeasured: count(summary.textElementsMeasured),
        explicitLayoutPairsMeasured: count(summary.explicitLayoutPairsMeasured),
        inferredLayoutPairsMeasured: count(summary.inferredLayoutPairsMeasured),
        viewportCount: result.viewports.length,
        findingsTruncated
      }),
    levelResult(LEVELS[1], responsiveStatus,
      responsiveStatus === "PENDING" ? "Responsive matrix, overflow or visual-asset readiness evidence is incomplete." :
        responsiveStatus === "FAIL" ? "Confirmed responsive findings require remediation." : "Responsive measurements completed without confirmed failures.",
      {
        viewportCount: result.viewports.length,
        horizontalOverflowViewports: count(summary.horizontalOverflowViewports),
        typographySamplesMeasured: count(summary.responsiveTypographySamplesMeasured),
        typographyMissingViewports: count(summary.responsiveTypographyMissingViewports),
        typographyTruncatedViewports: count(summary.responsiveTypographyTruncatedViewports),
        findingsTruncated
      }),
    levelResult(LEVELS[2], regressionStatus,
      regressionStatus === "PENDING"
        ? baselineCoverage && !baselineApproved
          ? "All candidate screenshots were compared, but the reference set still requires explicit owner approval."
          : "An approved read-only visual baseline is required; no baseline is not a pass."
        : regressionStatus === "FAIL"
          ? "One or more approved baseline comparisons exceeded the accepted threshold."
          : "All requested screenshots were compared against the approved baseline.",
      {
        comparedViewports: count(summary.visualComparisons),
        baselineMissing: count(summary.baselineMissing),
        candidateComparisonStatus,
        candidateVisualFailures: count(summary.visualFailures),
        baselineReferenceApproved: baselineApproved,
        baselineReferenceId: baselineApproval?.referenceId ?? null,
        baselineSourceRunId: count(baselineApproval?.sourceRunId),
        baselineSourceCommit: baselineApproval?.sourceCommit ?? null,
        baselineReviewer: baselineApproval?.reviewer ?? null,
        baselineApprovedAt: baselineApproval?.approvedAt ?? null
      }),
    levelResult(LEVELS[3], experienceStatus,
      experienceStatus === "PENDING" ? "Complete interaction exploration and axe evidence are required for this level." :
        experienceStatus === "FAIL" ? "Confirmed experience or accessibility findings require remediation." : "Interaction and accessibility evidence completed without confirmed failures.",
      { axeScanComplete: summary.axeScanComplete === true, interactionCoverageRequested: summary.interactionCoverageRequested === true, interactionCoverageComplete: summary.interactionCoverageComplete === true, findingsTruncated, axeViolations: count(summary.axeViolations) }),
    levelResult(LEVELS[4], designStatus,
      designIntelligence?.reason ??
        "Brand references, measured design evidence and target-specific human review are required for Visual Design Intelligence.",
      {
        automatedSignalsAvailable:
          count(designIntelligence?.evidence?.paletteTokensMeasured) +
          count(designIntelligence?.evidence?.typographySamplesMeasured) +
          count(designIntelligence?.evidence?.visibleImagesMeasured) +
          count(designIntelligence?.evidence?.compositionPairsMeasured),
        designFindingsReturned: designFindings.length,
        automatedStatus: designIntelligence?.automatedStatus ?? "PENDING",
        ...(designIntelligence?.evidence ?? {}),
        approvedBrandReferenceProvided: designIntelligence?.evidence?.referenceApproved === true,
        humanSignOff: designIntelligence?.evidence?.targetReviewApproved === true
      })
  ]);

  const overallStatus = levels.some((level) => level.status === "FAIL")
    ? "FAIL"
    : levels.every((level) => level.status === "PASS")
      ? "PASS"
      : "PENDING";

  return Object.freeze({
    model: "jb.visual-qa-five-levels/v1",
    status: overallStatus,
    certifiedLevels: levels.filter((level) => level.status === "PASS").length,
    failedLevels: levels.filter((level) => level.status === "FAIL").length,
    pendingLevels: levels.filter((level) => level.status === "PENDING").length,
    levels
  });
}

export const VISUAL_QA_CERTIFICATION_LEVELS = LEVELS;
