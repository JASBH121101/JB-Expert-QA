import { assessVisualQaLevels } from "./visual-qa-certification.js";
import {
  assessVisualDesignIntelligence,
  validateVisualDesignProfile,
  validateVisualDesignReview
} from "./visual-design-intelligence.js";
import { copyFile, lstat, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, isAbsolute, relative, sep } from "node:path";
import { ENGINE_VERSION } from "../../core/version.js";
import { FINDING_CLASSIFICATIONS } from "../../core/classifications.js";
import { redactSensitiveText } from "../../core/redaction.js";
import { auditViewports, DEFAULT_VIEWPORTS, FULL_VIEWPORTS } from "../../adapters/playwright/audit-url.js";
import { QUICK_VIEWPORTS } from "../../cli-profiles.js";

const ADAPTER_ID = "jb.visual-qa-engine";
const MAX_URL_LENGTH = 2048;
const MAX_TIMEOUT_MS = 30000;
const MAX_FINDINGS = 100;
const MAX_FINDING_TEXT = 280;
const MAX_VIEWPORTS = 16;
const MAX_THEMES = 2;
const SEVERITIES = Object.freeze(["critical", "high", "medium", "low", "info"]);
const VISUAL_LEVEL_FINDING_PATTERNS = Object.freeze({
  structure: /structure|layout|geometry|dimension|size|alignment|spacing|overlap|form|table|kpi|toolbar|menu|clipping|card|button|leak|escape|obstruct|layer/iu,
  responsive: /responsive|viewport|overflow|typography|composition|carousel|breakpoint/iu,
  regression: /visual\\.regression|pixel|baseline|screenshot/iu,
  experience: /interaction|usability|accessibility|axe|contrast|focus|control|failed.request|network|request/iu
});
const CAPABILITIES = Object.freeze([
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

export const VISUAL_QA_ADAPTER_ID = ADAPTER_ID;
export const VISUAL_QA_ADAPTER_VERSION = ENGINE_VERSION;
export const VISUAL_QA_ADAPTER_CAPABILITIES = CAPABILITIES;
export const VISUAL_QA_LIMITS = Object.freeze({
  maxViewports: MAX_VIEWPORTS,
  maxThemes: MAX_THEMES,
  maxResults: MAX_VIEWPORTS * MAX_THEMES,
  maxFindings: MAX_FINDINGS,
  maxTimeoutMs: MAX_TIMEOUT_MS,
  maxViewportPixels: 33_554_432,
  maxVisualImages: 120,
  visualReadinessTimeoutMs: 1800,
  baselineWrites: false,
  interactionExploration: true,
  axeScanning: true,
  maxInteractionActions: 8,
  defaultInteractionActions: 4,
  aiReview: false
});

export class VisualQaAdapterError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "VisualQaAdapterError";
    this.code = code;
  }
}

function isPlainRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function readRecord(value, label, allowedKeys) {
  if (!isPlainRecord(value)) {
    throw new VisualQaAdapterError("INVALID_RECORD", label + " must be a plain object");
  }
  const output = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || (allowedKeys && !allowedKeys.has(key))) {
      throw new VisualQaAdapterError("UNSUPPORTED_FIELD", label + " contains an unsupported field");
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, "value")) {
      throw new VisualQaAdapterError("ACCESSOR_NOT_ALLOWED", label + " cannot contain getters or setters");
    }
    output[key] = descriptor.value;
  }
  return output;
}

function validateCommand(value) {
  const command = readRecord(value, "command", new Set([
    "url", "profile", "matrix", "themes", "timeout", "baselineDir",
    "visualThreshold", "maxDiffPixelRatio", "updateBaselines",
    "interactionExploration", "runAxe", "maxInteractionActions", "interactionSettleMs",
    "designProfile", "designReview", "captureDir", "baselineApproval"
  ]));

  if (typeof command.url !== "string" || !command.url.trim() ||
      command.url.trim().length > MAX_URL_LENGTH ||
      /[\u0000-\u001f\u007f]/.test(command.url)) {
    throw new VisualQaAdapterError("INVALID_TARGET", "command.url must be a valid absolute HTTP(S) URL");
  }

  let parsed;
  try {
    parsed = new URL(command.url.trim());
  } catch {
    throw new VisualQaAdapterError("INVALID_TARGET", "command.url must be a valid absolute HTTP(S) URL");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new VisualQaAdapterError("UNSUPPORTED_PROTOCOL", "Only HTTP and HTTPS targets are supported");
  }
  if (parsed.username || parsed.password) {
    throw new VisualQaAdapterError("EMBEDDED_CREDENTIALS", "URLs containing embedded credentials are not allowed");
  }

  const profile = command.profile ?? null;
  if (profile !== null && !["quick", "standard", "full"].includes(profile)) {
    throw new VisualQaAdapterError("INVALID_PROFILE", "profile must be quick, standard or full");
  }
  const defaultMatrix = profile === "full" ? "full" : "default";
  const matrix = command.matrix ?? defaultMatrix;
  if (!["default", "full"].includes(matrix)) {
    throw new VisualQaAdapterError("INVALID_MATRIX", "matrix must be default or full");
  }
  if (profile !== null && matrix !== defaultMatrix) {
    throw new VisualQaAdapterError("PROFILE_MATRIX_CONFLICT", "matrix conflicts with the selected Visual QA profile");
  }
  const viewports = profile === "quick" ? QUICK_VIEWPORTS :
    matrix === "full" ? FULL_VIEWPORTS : DEFAULT_VIEWPORTS;

  const defaultThemes = profile === "full" ? ["light", "dark"] : ["light"];
  const suppliedThemes = command.themes ?? defaultThemes;
  if (!Array.isArray(suppliedThemes) || suppliedThemes.length < 1 || suppliedThemes.length > MAX_THEMES) {
    throw new VisualQaAdapterError("INVALID_THEMES", "themes must contain light, dark, or both without duplicates");
  }
  const themes = [];
  for (let index = 0; index < suppliedThemes.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(suppliedThemes, String(index));
    if (!descriptor) {
      throw new VisualQaAdapterError("INVALID_THEMES", "themes cannot contain sparse entries");
    }
    if (!Object.hasOwn(descriptor, "value")) {
      throw new VisualQaAdapterError("ACCESSOR_NOT_ALLOWED", "themes cannot contain getters or setters");
    }
    if (!["light", "dark"].includes(descriptor.value) || themes.includes(descriptor.value)) {
      throw new VisualQaAdapterError("INVALID_THEMES", "themes must contain light, dark, or both without duplicates");
    }
    themes.push(descriptor.value);
  }

  const timeout = command.timeout ?? 20000;
  if (!Number.isSafeInteger(timeout) || timeout < 1000 || timeout > MAX_TIMEOUT_MS) {
    throw new VisualQaAdapterError("INVALID_TIMEOUT", "command.timeout must be an integer between 1000 and 30000 milliseconds");
  }

  const baselineDir = command.baselineDir ?? null;
  if (baselineDir !== null &&
      (typeof baselineDir !== "string" || !baselineDir.trim() ||
       baselineDir.trim().length > 4096 || !isAbsolute(baselineDir.trim()) ||
       /[\u0000-\u001f\u007f]/.test(baselineDir))) {
    throw new VisualQaAdapterError("INVALID_BASELINE_DIRECTORY", "baselineDir must be an absolute directory path");
  }
  if (command.baselineApproval !== undefined && baselineDir === null) {
    throw new VisualQaAdapterError("BASELINE_APPROVAL_WITHOUT_BASELINE", "baselineApproval requires baselineDir");
  }
  let baselineApproval = null;
  if (command.baselineApproval !== undefined && command.baselineApproval !== null) {
    const approval = readRecord(command.baselineApproval, "baselineApproval",
      new Set(["approved", "referenceId", "sourceRunId", "sourceCommit", "capturedAt", "reviewer", "approvedAt"]));
    if (typeof approval.approved !== "boolean") {
      throw new VisualQaAdapterError("INVALID_BASELINE_APPROVAL", "baselineApproval.approved must be a boolean");
    }
    const referenceId = typeof approval.referenceId === "string" ? approval.referenceId.trim() : "";
    const sourceCommit = typeof approval.sourceCommit === "string" ? approval.sourceCommit.trim() : "";
    const sourceRunId = approval.sourceRunId;
    const capturedAt = typeof approval.capturedAt === "string" ? approval.capturedAt.trim() : "";
    if (!referenceId || referenceId.length > 160 || !/^[a-f0-9]{40}$/u.test(sourceCommit) ||
        !Number.isSafeInteger(sourceRunId) || sourceRunId <= 0 ||
        !capturedAt || !Number.isFinite(Date.parse(capturedAt)) ||
        new Date(Date.parse(capturedAt)).toISOString() !== capturedAt) {
      throw new VisualQaAdapterError("INVALID_BASELINE_APPROVAL", "baselineApproval must identify a source run, commit and capture timestamp");
    }
    const reviewer = approval.reviewer === undefined ? null :
      (typeof approval.reviewer === "string" && approval.reviewer.trim() ? approval.reviewer.trim() : null);
    const approvedAt = approval.approvedAt === undefined ? null :
      (typeof approval.approvedAt === "string" && Number.isFinite(Date.parse(approval.approvedAt)) &&
        new Date(Date.parse(approval.approvedAt)).toISOString() === approval.approvedAt ? approval.approvedAt : null);
    if (approval.approved && (!reviewer || reviewer.length > 80 || !approvedAt)) {
      throw new VisualQaAdapterError("INVALID_BASELINE_APPROVAL", "an approved baseline requires reviewer and canonical approvedAt evidence");
    }
    if (!approval.approved && (reviewer || approvedAt)) {
      throw new VisualQaAdapterError("INVALID_BASELINE_APPROVAL", "an unapproved candidate baseline cannot contain reviewer approval evidence");
    }
    baselineApproval = Object.freeze({
      approved: approval.approved,
      referenceId,
      sourceRunId,
      sourceCommit,
      capturedAt,
      reviewer,
      approvedAt
    });
  }

  const captureDir = command.captureDir ?? null;
  if (captureDir !== null &&
      (typeof captureDir !== "string" || !captureDir.trim() ||
       captureDir.trim().length > 4096 || !isAbsolute(captureDir.trim()) ||
       /[\u0000-\u001f\u007f]/.test(captureDir))) {
    throw new VisualQaAdapterError("INVALID_CAPTURE_DIRECTORY", "captureDir must be a new absolute directory path");
  }
  if (baselineDir && captureDir) {
    const baselinePath = baselineDir.trim();
    const capturePath = captureDir.trim();
    const captureFromBaseline = relative(baselinePath, capturePath);
    const baselineFromCapture = relative(capturePath, baselinePath);
    const overlaps = (value) => value === "" ||
      (value !== ".." && !value.startsWith(".." + sep) && !isAbsolute(value));
    if (overlaps(captureFromBaseline) || overlaps(baselineFromCapture)) {
      throw new VisualQaAdapterError(
        "OVERLAPPING_VISUAL_DIRECTORIES",
        "captureDir and baselineDir must be separate, non-overlapping directories"
      );
    }
  }

  if (command.updateBaselines !== undefined && command.updateBaselines !== false) {
    throw new VisualQaAdapterError("BASELINE_WRITES_DISABLED", "Visual QA adapter does not permit baseline updates");
  }

  const visualThreshold = command.visualThreshold ?? 0.1;
  const maxDiffPixelRatio = command.maxDiffPixelRatio ?? 0.005;
  for (const [name, value] of [["visualThreshold", visualThreshold], ["maxDiffPixelRatio", maxDiffPixelRatio]]) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
      throw new VisualQaAdapterError("INVALID_VISUAL_THRESHOLD", name + " must be a number between 0 and 1");
    }
  }

  const interactionExploration = command.interactionExploration ?? (profile === null || profile === "full");
  const runAxe = command.runAxe ?? true;
  if (typeof interactionExploration !== "boolean" || typeof runAxe !== "boolean") {
    throw new VisualQaAdapterError("INVALID_AUDIT_FEATURES", "interactionExploration and runAxe must be booleans");
  }
  const maxInteractionActions = command.maxInteractionActions ?? VISUAL_QA_LIMITS.defaultInteractionActions;
  if (!Number.isSafeInteger(maxInteractionActions) || maxInteractionActions < 1 ||
      maxInteractionActions > VISUAL_QA_LIMITS.maxInteractionActions) {
    throw new VisualQaAdapterError("INVALID_INTERACTION_LIMIT", "maxInteractionActions must be an integer between 1 and " + VISUAL_QA_LIMITS.maxInteractionActions);
  }
  const interactionSettleMs = command.interactionSettleMs ?? 120;
  if (!Number.isSafeInteger(interactionSettleMs) || interactionSettleMs < 0 || interactionSettleMs > 500) {
    throw new VisualQaAdapterError("INVALID_INTERACTION_SETTLE", "interactionSettleMs must be an integer between 0 and 500");
  }

  let designProfile = null;
  let designReview = null;
  try {
    designProfile = validateVisualDesignProfile(command.designProfile);
  } catch (error) {
    throw new VisualQaAdapterError("INVALID_DESIGN_PROFILE",
      error instanceof Error ? error.message : "designProfile is invalid");
  }
  try {
    designReview = validateVisualDesignReview(command.designReview);
  } catch (error) {
    throw new VisualQaAdapterError("INVALID_DESIGN_REVIEW",
      error instanceof Error ? error.message : "designReview is invalid");
  }

  return Object.freeze({
    url: parsed.href,
    profile,
    matrix,
    viewports,
    themes: Object.freeze(themes),
    timeout,
    baselineDir: baselineDir ? baselineDir.trim() : null,
    baselineApproval,
    captureDir: captureDir ? captureDir.trim() : null,
    visualThreshold,
    maxDiffPixelRatio,
    interactionExploration,
    runAxe,
    maxInteractionActions,
    interactionSettleMs,
    designProfile,
    designReview
  });
}

function validateExecutionOptions(value) {
  const options = readRecord(value ?? {}, "execution options", new Set(["signal"]));
  if (!Object.hasOwn(options, "signal")) return options;
  const signal = options.signal;
  if (!signal || typeof signal !== "object" || typeof signal.aborted !== "boolean" ||
      typeof signal.addEventListener !== "function" || typeof signal.removeEventListener !== "function") {
    throw new VisualQaAdapterError("INVALID_SIGNAL", "execution options.signal must be an AbortSignal");
  }
  return options;
}

function finiteInteger(value, maximum = Number.MAX_SAFE_INTEGER) {
  return Number.isSafeInteger(value) && value >= 0 ? Math.min(value, maximum) : 0;
}

async function retainScreenshotEvidence(sourceDirectory, captureDirectory) {
  if (!captureDirectory) {
    return Object.freeze({ status: "not-requested", retainedCount: 0 });
  }

  let outputDirectoryCreated = false;
  try {
    await mkdir(dirname(captureDirectory), { recursive: true });
    await mkdir(captureDirectory, { recursive: false });
    outputDirectoryCreated = true;
    const entries = await readdir(sourceDirectory, { withFileTypes: true });
    let retainedCount = 0;
    for (const entry of entries) {
      if (!entry.isFile() || !/^[a-z0-9][a-z0-9._-]{0,180}\.png$/iu.test(entry.name)) continue;
      const sourcePath = join(sourceDirectory, entry.name);
      const sourceInfo = await lstat(sourcePath);
      if (!sourceInfo.isFile() || sourceInfo.isSymbolicLink()) {
        throw new Error("Screenshot evidence contains a non-regular file");
      }
      await copyFile(sourcePath, join(captureDirectory, entry.name));
      retainedCount += 1;
    }
    if (retainedCount === 0) {
      throw new Error("No top-level PNG screenshots were available to retain");
    }
    return Object.freeze({ status: "retained", retainedCount });
  } catch (error) {
    if (outputDirectoryCreated) {
      await rm(captureDirectory, { recursive: true, force: true }).catch(() => {});
    }
    throw new VisualQaAdapterError(
      "SCREENSHOT_RETENTION_FAILED",
      error instanceof Error ? error.message : "Screenshot evidence could not be retained"
    );
  }
}

function safeText(value, maximum = MAX_FINDING_TEXT) {
  return typeof value === "string" ? redactSensitiveText(value).slice(0, maximum) : "";
}

function safeIdentifier(value) {
  return typeof value === "string" ? value.replace(/[^a-z0-9._-]/gi, "-").slice(0, 120) : "";
}

function safeDimensions(value) {
  if (!value || !Number.isSafeInteger(value.width) || !Number.isSafeInteger(value.height) ||
      value.width < 1 || value.height < 1 ||
      value.width * value.height > VISUAL_QA_LIMITS.maxViewportPixels) return null;
  return Object.freeze({ width: value.width, height: value.height });
}

function safeVisualComparison(value) {
  if (!value || typeof value !== "object") return null;
  const status = ["compared", "baseline-missing", "baseline-updated", "dimension-mismatch"].includes(value.status)
    ? value.status : "unknown";
  return Object.freeze({
    status,
    passed: value.passed === true,
    diffPixels: value.diffPixels === null ? null : finiteInteger(value.diffPixels, VISUAL_QA_LIMITS.maxViewportPixels),
    totalPixels: finiteInteger(value.totalPixels, VISUAL_QA_LIMITS.maxViewportPixels),
    diffPixelRatio: typeof value.diffPixelRatio === "number" &&
      Number.isFinite(value.diffPixelRatio) && value.diffPixelRatio >= 0 && value.diffPixelRatio <= 1
      ? value.diffPixelRatio : null,
    baselineDimensions: safeDimensions(value.baselineDimensions),
    actualDimensions: safeDimensions(value.actualDimensions)
  });
}

function summarizeReport(report, {
  expectedViewports,
  themes,
  baselineEnabled,
  interactionExplorationRequested,
  axeRequested,
  designProfile,
  designReview,
  baselineApproval
}) {
  if (!report || !Array.isArray(report.viewports) ||
      report.viewports.length !== expectedViewports.length * themes.length ||
      !report.summary || !Array.isArray(report.themeComparisons)) {
    throw new VisualQaAdapterError(
      "UNSAFE_AUDIT_RESULT",
      "Visual QA refuses a browser report that does not match the requested viewport matrix"
    );
  }

  const severityCounts = Object.fromEntries(SEVERITIES.map((severity) => [severity, 0]));
  const classificationCounts = Object.fromEntries(FINDING_CLASSIFICATIONS.map((classification) => [classification, 0]));
  const levelFindingCounts = Object.fromEntries(
    Object.keys(VISUAL_LEVEL_FINDING_PATTERNS).map((level) => [level, {
      failure: 0, inconclusive: 0, warning: 0, observation: 0
    }])
  );
  const findings = [];
  let rulesWithErrors = 0;
  let screenshotsCaptured = 0;
  let visualComparisons = 0;
  let baselineMissing = 0;
  let visualFailures = 0;
  let viewportsPassed = 0;
  let interactionCoverageComplete = true;
  let visualLeakageGuardComplete = Array.isArray(report.viewports) && report.viewports.length > 0;
  let visualLeakageGuardEvidenceCount = 0;
  let visualLeakageSurfacesMeasured = 0;
  let visualLeakageInteractionStatesMeasured = 0;
  let visualLeakageInteractionStateCoverageComplete = true;
  let visualLeakageFindings = 0;
  let axeScanComplete = true;
  let interactionCandidates = 0;
  let interactionActions = 0;
  let interactionStates = 0;
  let interactionOverlaps = 0;
  let inferredLayoutsMeasured = 0;
  let filterToolbarsMeasured = 0;
  let filterToolbarSizeAnomalies = 0;
  let filterToolbarAlignmentAnomalies = 0;
  let clippedFilterToolbars = 0;
  let erpFormsMeasured = 0;
  let erpFieldsMeasured = 0;
  let erpFormOverlapPairs = 0;
  let erpFormFieldSizeAnomalies = 0;
  let erpKpiCardsMeasured = 0;
  let erpKpiGroupsMeasured = 0;
  let erpKpiCardSizeAnomalies = 0;
  let erpTablesMeasured = 0;
  let erpClippedTables = 0;
  let axeViolations = 0;
  let visualReadinessComplete = true;
  let visualImagesMeasured = 0;
  let pageImagesFound = 0;
  let verticalScrollCheckpoints = 0;
  let requiredScrollCheckpoints = 0;
  let scrollCoverageTruncatedViewports = 0;
  let brokenImages = 0;
  let pendingImages = 0;
  let viewportsWithVisualReadiness = 0;
  let horizontalOverflowViewports = 0;
  let maxHorizontalOverflowPx = 0;
  let domNodesMeasured = 0;
  let textElementsMeasured = 0;
  let interactiveElementsMeasured = 0;
  let formControlsMeasured = 0;
  let headingsMeasured = 0;
  let cardsMeasured = 0;
  let pageImagesMeasured = 0;
  let containersMeasured = 0;
  let typographyMetricsMeasured = 0;
  let explicitLayoutPairsMeasured = 0;
  let inferredLayoutPairsMeasured = 0;
  let carouselMetricsMeasured = 0;
  let responsiveTypographySamplesMeasured = 0;
  let responsiveTypographyMissingViewports = 0;
  let responsiveTypographyTruncatedViewports = 0;

  const viewports = report.viewports.map((item) => {
    if (!item || typeof item.name !== "string" || !themes.includes(item.theme) ||
        !Array.isArray(item.execution) || !Array.isArray(item.findings)) {
      throw new VisualQaAdapterError("UNSAFE_AUDIT_RESULT", "Visual QA returned an invalid viewport result");
    }

    const dimensions = safeDimensions(item.viewport);
    if (!dimensions) {
      throw new VisualQaAdapterError("UNSAFE_AUDIT_RESULT", "Visual QA returned unsafe viewport dimensions");
    }
    rulesWithErrors += item.execution.filter((entry) => entry?.status === "error").length;
    inferredLayoutsMeasured += finiteInteger(item.evidence?.layoutIntegrity?.inferredLayoutPairsMeasured, 200);
    const leakage = item.evidence?.visualLeakageGuard;
    if (!item.evidence || !Object.hasOwn(item.evidence, "visualLeakageGuard")) {
      visualLeakageGuardComplete = false;
    } else {
      visualLeakageGuardEvidenceCount += 1;
      if (leakage?.status !== "complete") visualLeakageGuardComplete = false;
      visualLeakageSurfacesMeasured += finiteInteger(leakage?.visibleSurfacesMeasured, 10000);
      visualLeakageInteractionStatesMeasured += finiteInteger(leakage?.interactionStatesMeasured, 10000);
      if (leakage?.interactionStateCoverageComplete === false) visualLeakageInteractionStateCoverageComplete = false;
      visualLeakageFindings += finiteInteger(leakage?.findingCount, 10000);
    }
    const pageStructure = item.evidence?.pageStructure ?? {};
    const rawTypographySamples = item.evidence?.themeAudit?.typographySamples;
    const typographySampleCount = Array.isArray(rawTypographySamples) ? rawTypographySamples.length : 0;
    const typographySamplesTruncated = item.evidence?.themeAudit?.typographySamplesTruncated === true ||
      (Array.isArray(rawTypographySamples) && rawTypographySamples.length > 180);
    responsiveTypographySamplesMeasured += Math.min(typographySampleCount, 180);
    if (typographySampleCount === 0) responsiveTypographyMissingViewports += 1;
    if (typographySamplesTruncated) responsiveTypographyTruncatedViewports += 1;
    domNodesMeasured += finiteInteger(pageStructure.domNodesMeasured, 1000000);
    textElementsMeasured += finiteInteger(pageStructure.textElementsMeasured, 1000);
    interactiveElementsMeasured += finiteInteger(pageStructure.interactiveElementsMeasured, 400);
    formControlsMeasured += finiteInteger(pageStructure.formControlsMeasured, 300);
    headingsMeasured += finiteInteger(pageStructure.headingsMeasured, 200);
    cardsMeasured += finiteInteger(pageStructure.cardsMeasured, 100);
    pageImagesMeasured += finiteInteger(pageStructure.imagesMeasured, 500);
    containersMeasured += Array.isArray(item.evidence?.containerMetrics)
      ? Math.min(item.evidence.containerMetrics.length, 1000) : 0;
    typographyMetricsMeasured += Array.isArray(item.evidence?.typographyMetrics)
      ? Math.min(item.evidence.typographyMetrics.length, 1000) : 0;
    explicitLayoutPairsMeasured += Array.isArray(item.evidence?.layoutPairs)
      ? Math.min(item.evidence.layoutPairs.length, 1000) : 0;
    inferredLayoutPairsMeasured += Array.isArray(item.evidence?.inferredLayoutPairs)
      ? Math.min(item.evidence.inferredLayoutPairs.length, 1000) : 0;
    carouselMetricsMeasured += Array.isArray(item.evidence?.carouselMetrics)
      ? Math.min(item.evidence.carouselMetrics.length, 500) : 0;
    const designAudit = item.evidence?.visualDesignAudit;
    filterToolbarsMeasured += finiteInteger(designAudit?.filterToolbarsMeasured, 100);
    filterToolbarSizeAnomalies += finiteInteger(designAudit?.filterToolbarSizeAnomalies, 1000);
    filterToolbarAlignmentAnomalies += finiteInteger(designAudit?.filterToolbarAlignmentAnomalies, 1000);
    clippedFilterToolbars += finiteInteger(designAudit?.clippedFilterToolbars, 100);
    const erpAudit = item.evidence?.erpAdminAudit;
    erpFormsMeasured += finiteInteger(erpAudit?.formsMeasured, 80);
    erpFieldsMeasured += finiteInteger(erpAudit?.fieldsMeasured, 800);
    erpFormOverlapPairs += finiteInteger(erpAudit?.formOverlapPairs, 1600);
    erpFormFieldSizeAnomalies += finiteInteger(erpAudit?.formFieldSizeAnomalies, 1600);
    erpKpiCardsMeasured += finiteInteger(erpAudit?.kpiCardsMeasured, 120);
    erpKpiGroupsMeasured += finiteInteger(erpAudit?.kpiGroupsMeasured, 120);
    erpKpiCardSizeAnomalies += finiteInteger(erpAudit?.kpiCardSizeAnomalies, 1200);
    erpTablesMeasured += finiteInteger(erpAudit?.tablesMeasured, 60);
    erpClippedTables += finiteInteger(erpAudit?.clippedTables, 60);
    const viewportOverflow = item.evidence?.viewportOverflow;
    if (viewportOverflow?.hasHorizontalOverflow === true) {
      horizontalOverflowViewports += 1;
      maxHorizontalOverflowPx = Math.max(maxHorizontalOverflowPx,
        finiteInteger(viewportOverflow.horizontalOverflowPx, 100000));
    }

    if (typeof item.screenshotPath === "string" && item.screenshotPath) screenshotsCaptured += 1;
    const comparison = safeVisualComparison(item.visualComparison);
    if (comparison?.status === "compared") visualComparisons += 1;
    if (comparison?.status === "baseline-missing") baselineMissing += 1;
    if (comparison?.status === "compared" && !comparison.passed) visualFailures += 1;
    if (item.passed === true) viewportsPassed += 1;

    const interaction = item.evidence?.interactionExploration;
    if (interactionExplorationRequested) {
      if (!interaction || interaction.enabled !== true || !Array.isArray(interaction.states)) {
        interactionCoverageComplete = false;
      } else {
        interactionCandidates += finiteInteger(interaction.candidatesDiscovered, VISUAL_QA_LIMITS.maxInteractionActions * 10);
        interactionActions += finiteInteger(interaction.actionsAttempted, VISUAL_QA_LIMITS.maxInteractionActions);
        interactionStates += finiteInteger(interaction.statesCaptured, VISUAL_QA_LIMITS.maxInteractionActions);
        interactionOverlaps += finiteInteger(interaction.overlapsFound, 1000);
        if (interaction.states.length !== finiteInteger(interaction.statesCaptured, VISUAL_QA_LIMITS.maxInteractionActions)) {
          interactionCoverageComplete = false;
        }
      }
    }
    if (axeRequested && item.evidence?.axeScanCompleted !== true) axeScanComplete = false;
    axeViolations += finiteInteger(item.evidence?.axeViolations, 10000);
    const visualReadiness = item.evidence?.visualReadiness;
    if (!visualReadiness || visualReadiness.status !== "ready") visualReadinessComplete = false;
    if (visualReadiness) {
      viewportsWithVisualReadiness += 1;
      visualImagesMeasured += finiteInteger(visualReadiness.measuredImages, VISUAL_QA_LIMITS.maxVisualImages);
      pageImagesFound += finiteInteger(visualReadiness.pageImagesFound, 10000);
      verticalScrollCheckpoints += finiteInteger(visualReadiness.verticalCheckpoints, 12);
      requiredScrollCheckpoints += finiteInteger(visualReadiness.requiredScrollCheckpoints, 1000);
      if (visualReadiness.scrollCoverageTruncated === true) scrollCoverageTruncatedViewports += 1;
      brokenImages += finiteInteger(visualReadiness.brokenImages, VISUAL_QA_LIMITS.maxVisualImages);
      pendingImages += finiteInteger(visualReadiness.pendingImages, VISUAL_QA_LIMITS.maxVisualImages);
    }

    for (const finding of item.findings) {
      if (SEVERITIES.includes(finding?.severity)) severityCounts[finding.severity] += 1;
      const classification = FINDING_CLASSIFICATIONS.includes(finding?.classification)
        ? finding.classification : "failure";
      classificationCounts[classification] += 1;
      const findingLabel = String(finding?.ruleId || "") + " " + String(finding?.title || "");
      for (const [level, expression] of Object.entries(VISUAL_LEVEL_FINDING_PATTERNS)) {
        if (expression.test(findingLabel) && Object.hasOwn(levelFindingCounts[level], classification)) {
          levelFindingCounts[level][classification] += 1;
        }
      }
      if (findings.length < MAX_FINDINGS) {
        findings.push(Object.freeze({
          id: safeIdentifier(finding?.id),
          ruleId: safeIdentifier(finding?.ruleId),
          specialist: safeIdentifier(finding?.specialist),
          severity: SEVERITIES.includes(finding?.severity) ? finding.severity : "info",
          classification,
          title: safeText(finding?.title, 180),
          description: safeText(finding?.description, MAX_FINDING_TEXT),
          viewport: safeText(item.name, 80),
          theme: item.theme
        }));
      }
    }

    return Object.freeze({
      name: safeText(item.name, 80),
      theme: item.theme,
      viewport: dimensions,
      passed: item.passed === true,
      score: typeof item.score === "number" && Number.isFinite(item.score)
        ? Math.max(0, Math.min(100, item.score)) : null,
      findingsCount: item.findings.length,
      inferredLayoutsMeasured: finiteInteger(item.evidence?.layoutIntegrity?.inferredLayoutPairsMeasured, 200),
      pageStructure: Object.freeze({
        domNodesMeasured: finiteInteger(pageStructure.domNodesMeasured, 1000000),
        textElementsMeasured: finiteInteger(pageStructure.textElementsMeasured, 1000),
        interactiveElementsMeasured: finiteInteger(pageStructure.interactiveElementsMeasured, 400),
        formControlsMeasured: finiteInteger(pageStructure.formControlsMeasured, 300),
        headingsMeasured: finiteInteger(pageStructure.headingsMeasured, 200),
        cardsMeasured: finiteInteger(pageStructure.cardsMeasured, 100),
        imagesMeasured: finiteInteger(pageStructure.imagesMeasured, 500)
      }),
      responsiveTypography: Object.freeze({
        samplesMeasured: typographySampleCount,
        truncated: typographySamplesTruncated
      }),
      layoutMeasurements: Object.freeze({
        containersMeasured: Array.isArray(item.evidence?.containerMetrics) ? Math.min(item.evidence.containerMetrics.length, 1000) : 0,
        typographyMetricsMeasured: Array.isArray(item.evidence?.typographyMetrics) ? Math.min(item.evidence.typographyMetrics.length, 1000) : 0,
        explicitLayoutPairsMeasured: Array.isArray(item.evidence?.layoutPairs) ? Math.min(item.evidence.layoutPairs.length, 1000) : 0,
        inferredLayoutPairsMeasured: Array.isArray(item.evidence?.inferredLayoutPairs) ? Math.min(item.evidence.inferredLayoutPairs.length, 1000) : 0,
        carouselMetricsMeasured: Array.isArray(item.evidence?.carouselMetrics) ? Math.min(item.evidence.carouselMetrics.length, 500) : 0
      }),
      filterToolbarAudit: Object.freeze({
        toolbarsMeasured: finiteInteger(designAudit?.filterToolbarsMeasured, 100),
        sizeAnomalies: finiteInteger(designAudit?.filterToolbarSizeAnomalies, 1000),
        alignmentAnomalies: finiteInteger(designAudit?.filterToolbarAlignmentAnomalies, 1000),
        clippedToolbars: finiteInteger(designAudit?.clippedFilterToolbars, 100)
      }),
      erpAdminAudit: erpAudit ? Object.freeze({
        status: ["measured", "truncated"].includes(erpAudit.status) ? erpAudit.status : "unknown",
        formsMeasured: finiteInteger(erpAudit.formsMeasured, 80),
        fieldsMeasured: finiteInteger(erpAudit.fieldsMeasured, 800),
        formOverlapPairs: finiteInteger(erpAudit.formOverlapPairs, 1600),
        formFieldSizeAnomalies: finiteInteger(erpAudit.formFieldSizeAnomalies, 1600),
        kpiCardsMeasured: finiteInteger(erpAudit.kpiCardsMeasured, 120),
        kpiGroupsMeasured: finiteInteger(erpAudit.kpiGroupsMeasured, 120),
        kpiCardSizeAnomalies: finiteInteger(erpAudit.kpiCardSizeAnomalies, 1200),
        tablesMeasured: finiteInteger(erpAudit.tablesMeasured, 60),
        clippedTables: finiteInteger(erpAudit.clippedTables, 60)
      }) : null,
      horizontalOverflow: viewportOverflow ? Object.freeze({
        detected: viewportOverflow.hasHorizontalOverflow === true,
        excessPx: finiteInteger(viewportOverflow.horizontalOverflowPx, 100000),
        offenderCount: finiteInteger(viewportOverflow.offenderCount, 12)
      }) : null,
      visualReadiness: visualReadiness ? Object.freeze({
        status: visualReadiness.status === "ready" ? "ready" : "incomplete",
        fontsReady: visualReadiness.fontsReady === true,
        measuredImages: finiteInteger(visualReadiness.measuredImages, VISUAL_QA_LIMITS.maxVisualImages),
        pageImagesFound: finiteInteger(visualReadiness.pageImagesFound, 10000),
        verticalCheckpoints: finiteInteger(visualReadiness.verticalCheckpoints, 12),
        requiredScrollCheckpoints: finiteInteger(visualReadiness.requiredScrollCheckpoints, 1000),
        scrollCoverageTruncated: visualReadiness.scrollCoverageTruncated === true,
        brokenImages: finiteInteger(visualReadiness.brokenImages, VISUAL_QA_LIMITS.maxVisualImages),
        pendingImages: finiteInteger(visualReadiness.pendingImages, VISUAL_QA_LIMITS.maxVisualImages),
        timedOut: visualReadiness.timedOut === true
      }) : null,
      screenshotCaptured: typeof item.screenshotPath === "string" && item.screenshotPath.length > 0,
      visualComparison: comparison,
      interaction: Object.freeze({
        enabled: interaction?.enabled === true,
        candidatesDiscovered: finiteInteger(interaction?.candidatesDiscovered, VISUAL_QA_LIMITS.maxInteractionActions * 10),
        actionsAttempted: finiteInteger(interaction?.actionsAttempted, VISUAL_QA_LIMITS.maxInteractionActions),
        statesCaptured: finiteInteger(interaction?.statesCaptured, VISUAL_QA_LIMITS.maxInteractionActions),
        overlapsFound: finiteInteger(interaction?.overlapsFound, 1000)
      }),
      axeScanCompleted: item.evidence?.axeScanCompleted === true,
      axeViolations: finiteInteger(item.evidence?.axeViolations, 10000),
      themeAudit: item.evidence?.themeAudit ? Object.freeze({
        scannedCssRules: finiteInteger(item.evidence.themeAudit.scannedCssRules, 3000),
        unreadableStylesheets: finiteInteger(item.evidence.themeAudit.unreadableStylesheets, 200),
        colorTokensTruncated: item.evidence.themeAudit.colorTokensTruncated === true ||
          item.evidence.themeAudit.colorTokenScan?.colorTokensTruncated === true,
        hardcodedColorDeclarationCount: finiteInteger(item.evidence.themeAudit.hardcodedColorDeclarationCount, 100000),
        colorTokens: Object.freeze((Array.isArray(item.evidence.themeAudit.colorTokens)
          ? item.evidence.themeAudit.colorTokens : []).slice(0, 200).map((token) => Object.freeze({
            name: safeIdentifier(token?.name),
            value: safeText(token?.value, 160),
            scope: token?.scope === "body" ? "body" : "root"
          })).filter((token) => token.name && token.value)),
        typographySamplesTruncated: item.evidence.themeAudit.typographySamplesTruncated === true ||
          (Array.isArray(item.evidence.themeAudit.typographySamples) && item.evidence.themeAudit.typographySamples.length > 180),
        typographySamples: Object.freeze((Array.isArray(item.evidence.themeAudit.typographySamples)
          ? item.evidence.themeAudit.typographySamples : []).slice(0, 180).map((sample) => Object.freeze({
            selector: safeText(sample?.selector, 120),
            fontFamily: safeText(sample?.fontFamily, 160),
            fontSizePx: typeof sample?.fontSizePx === "number" && Number.isFinite(sample.fontSizePx)
              ? sample.fontSizePx : null,
            lineHeightPx: typeof sample?.lineHeightPx === "number" && Number.isFinite(sample.lineHeightPx)
              ? sample.lineHeightPx : null,
            fontWeight: typeof sample?.fontWeight === "number" && Number.isFinite(sample.fontWeight)
              ? sample.fontWeight : null,
            semanticKind: ["heading", "body", "caption", "ui"].includes(sample?.semanticKind) ? sample.semanticKind : "ui",
            headingLevel: Number.isSafeInteger(sample?.headingLevel) && sample.headingLevel >= 1 && sample.headingLevel <= 6
              ? sample.headingLevel : null
          })).filter((sample) => sample.fontFamily))
      }) : null,
      visualAssets: visualReadiness && Array.isArray(visualReadiness.images)
        ? Object.freeze(visualReadiness.images.slice(0, VISUAL_QA_LIMITS.maxVisualImages).map((image) => Object.freeze({
          selector: safeText(image?.selector, 120),
          photographyRole: ["product-photography", "editorial-photography", "product-thumbnail", "interface-asset", "unclassified"].includes(image?.photographyRole)
            ? image.photographyRole : "unclassified",
          status: ["loaded", "broken", "pending", "empty"].includes(image?.status) ? image.status : "unknown",
          naturalWidth: finiteInteger(image?.naturalWidth, 100000),
          naturalHeight: finiteInteger(image?.naturalHeight, 100000),
          renderedWidth: typeof image?.renderedWidth === "number" && Number.isFinite(image.renderedWidth)
            ? image.renderedWidth : 0,
          renderedHeight: typeof image?.renderedHeight === "number" && Number.isFinite(image.renderedHeight)
            ? image.renderedHeight : 0,
          objectFit: ["cover", "contain", "fill", "none", "scale-down"].includes(image?.objectFit)
            ? image.objectFit : "unknown",
          aspectRatioScale: typeof image?.aspectRatioScale === "number" &&
            Number.isFinite(image.aspectRatioScale) ? image.aspectRatioScale : null,
          upscaleRatio: typeof image?.upscaleRatio === "number" &&
            Number.isFinite(image.upscaleRatio) ? image.upscaleRatio : null,
          distorted: image?.distorted === true
        }))) : null,
      composition: (() => {
        const explicitPairs = Array.isArray(item.evidence?.layoutPairs) ? item.evidence.layoutPairs : [];
        const inferredPairs = Array.isArray(item.evidence?.inferredLayoutPairs) ? item.evidence.inferredLayoutPairs : [];
        const compositionFindings = item.findings.filter((finding) =>
          /composition|media.copy|media-copy|visual.balance/iu.test(
            String(finding?.ruleId ?? "") + " " + String(finding?.title ?? "")
          ));
        return Object.freeze({
          pairsMeasured: Math.min(1000, explicitPairs.length + inferredPairs.length),
          failureCount: compositionFindings.filter((finding) => finding?.classification === "failure").length,
          warningCount: compositionFindings.filter((finding) =>
            finding?.classification === "warning" || finding?.classification === "observation").length
        });
      })()
    });
  });

  const totalFindings = report.viewports.reduce((sum, item) => sum + item.findings.length, 0);
  const executionComplete = rulesWithErrors === 0 &&
    report.viewports.every((item) => item.execution.length > 0);
  const matrixComplete = viewports.length === expectedViewports.length * themes.length &&
    screenshotsCaptured === expectedViewports.length * themes.length;
  const baselineComparisonComplete = !baselineEnabled ||
    report.viewports.every((item) => item.visualComparison?.status === "compared");
  const complete = executionComplete && matrixComplete && baselineComparisonComplete &&
    interactionCoverageComplete && axeScanComplete && visualReadinessComplete &&
    visualLeakageGuardComplete;
  const hasInconclusiveFindings = classificationCounts.inconclusive > 0;
  const hasConfirmedFailures = classificationCounts.failure > 0;
  const passed = complete && report.passed === true && viewportsPassed === viewports.length &&
    visualFailures === 0 && baselineMissing === 0 && !hasInconclusiveFindings && !hasConfirmedFailures;

  const summary = Object.freeze({
    adapter: ADAPTER_ID,
    mode: "bounded-browser-visual-qa",
    engine: safeText(report.engine, 100),
    version: safeText(report.version, 32),
    generatedAt: safeText(report.generatedAt, 40),
    complete,
    assessmentStatus: complete && !hasInconclusiveFindings ? "complete" : "inconclusive",
    passed,
    matrix: Object.freeze({
      profile: expectedViewports.length === FULL_VIEWPORTS.length ? "full" : "default",
      viewportCount: expectedViewports.length,
      themes: themes,
      totalResults: expectedViewports.length * themes.length
    }),
    summary: Object.freeze({
      viewportsChecked: viewports.length,
      passedViewports: viewportsPassed,
      failedViewports: viewports.length - viewportsPassed,
      screenshotsCaptured,
      visualComparisons,
      baselineMissing,
      visualFailures,
      baselineWrites: 0,
      totalFindings,
      findingsReturned: findings.length,
      findingsTruncated: totalFindings > findings.length,
      rulesWithErrors,
      interactionCoverageRequested: interactionExplorationRequested,
      visualLeakageGuardComplete: visualLeakageGuardComplete && visualLeakageGuardEvidenceCount === report.viewports.length,
      visualLeakageGuardEvidenceCount,
      visualLeakageSurfacesMeasured,
      visualLeakageInteractionStatesMeasured,
      visualLeakageInteractionStateCoverageComplete,
      visualLeakageFindings,
      interactionCoverageComplete,
      interactionCandidates,
      interactionActions,
      interactionStates,
      interactionOverlaps,
      inferredLayoutsMeasured,
      domNodesMeasured,
      textElementsMeasured,
      interactiveElementsMeasured,
      formControlsMeasured,
      headingsMeasured,
      cardsMeasured,
      pageImagesMeasured,
      containersMeasured,
      typographyMetricsMeasured,
      explicitLayoutPairsMeasured,
      inferredLayoutPairsMeasured,
      carouselMetricsMeasured,
      responsiveTypographySamplesMeasured,
      responsiveTypographyMissingViewports,
      responsiveTypographyTruncatedViewports,
      filterToolbarsMeasured,
      filterToolbarSizeAnomalies,
      filterToolbarAlignmentAnomalies,
      clippedFilterToolbars,
      erpFormsMeasured,
      erpFieldsMeasured,
      erpFormOverlapPairs,
      erpFormFieldSizeAnomalies,
      erpKpiCardsMeasured,
      erpKpiGroupsMeasured,
      erpKpiCardSizeAnomalies,
      erpTablesMeasured,
      erpClippedTables,
      horizontalOverflowViewports,
      maxHorizontalOverflowPx,
      visualReadinessComplete,
      viewportsWithVisualReadiness,
      visualImagesMeasured,
      pageImagesFound,
      verticalScrollCheckpoints,
      requiredScrollCheckpoints,
      scrollCoverageTruncatedViewports,
      brokenImages,
      pendingImages,
      hasConfirmedFailures,
      axeScanComplete,
      axeViolations,
      bySeverity: Object.freeze({ ...severityCounts }),
      byClassification: Object.freeze({ ...classificationCounts }),
      levelFindingCounts: Object.freeze(Object.fromEntries(
        Object.entries(levelFindingCounts).map(([level, counts]) => [level, Object.freeze({ ...counts })])
      )),
      themePairsCompared: finiteInteger(report.summary.themePairsCompared, MAX_VIEWPORTS)
    }),
    viewports: Object.freeze(viewports),
    findings: Object.freeze(findings),
    limitations: Object.freeze([
      "The adapter explores a bounded set of visible controls on the audited page; it does not crawl routes or authenticate into protected areas.",
      "axe-core findings are counted in the report; accessibility severity and remediation remain available through the dedicated Accessibility QA engine.",
      "Pixel comparison is performed only when a baseline directory is supplied. Missing or unreadable baseline evidence is not treated as a pass.",
      "Baseline directories are read-only through this adapter; baseline creation and updates are intentionally disabled.",
      "AI screenshot review is not invoked. Findings come from deterministic browser, interaction and specialist rules.",
      "Visible image and font readiness is checked with a bounded wait. Broken image resources are defects; unresolved visible assets make the assessment inconclusive.",
      "The visual leakage guard checks bounded DOM surfaces for container escapes, viewport escapes and pointer-intercepting overlays; truncated scans remain inconclusive.",
      "The browser URL safety guard blocks private and reserved destinations; cross-origin public resources may load as part of the page.",
      "Each browser navigation is capped by the requested timeout; the canonical viewport loop does not expose mid-run AbortSignal cancellation."
    ])
  });
  const designIntelligence = assessVisualDesignIntelligence({
    designProfile,
    designReview,
    viewports,
    findings,
    matrixComplete: executionComplete && matrixComplete && visualReadinessComplete
  });
  const visualCertification = assessVisualQaLevels({ ...summary, designIntelligence, baselineApproval });
  return Object.freeze({ ...summary, baselineApproval, designIntelligence, visualCertification });
}

/**
 * Formal engine-registry adapter over the canonical auditViewports implementation.
 * Screenshots are kept in an ephemeral directory and removed after the bounded
 * report is summarized. Existing baselines are read-only; this adapter never
 * creates or modifies baselines, invokes AI providers, or explores controls.
 */
export function createVisualQaEngineAdapter({ audit = auditViewports, tempDirectory = tmpdir } = {}) {
  if (typeof audit !== "function" || typeof tempDirectory !== "function") {
    throw new VisualQaAdapterError("INVALID_AUDITOR", "Visual QA requires a trusted audit function and temporary-directory provider");
  }

  async function run(input, executionOptions = {}) {
    const command = validateCommand(input);
    const options = validateExecutionOptions(executionOptions);
    if (options.signal?.aborted) {
      const error = new Error("Visual QA was cancelled before browser startup");
      error.name = "AbortError";
      throw error;
    }

    let screenshotDir = null;
    try {
      screenshotDir = await mkdtemp(join(tempDirectory(), "jbqa-visual-"));
      const report = await audit(command.url, {
        viewports: command.viewports,
        themes: command.themes,
        timeout: command.timeout,
        screenshotDir,
        screenshotFullPage: false,
        baselineDir: command.baselineDir,
        diffDir: null,
        updateBaselines: false,
        visualThreshold: command.visualThreshold,
        maxDiffPixelRatio: command.maxDiffPixelRatio,
        interactionExploration: command.interactionExploration,
        maxInteractionActions: command.maxInteractionActions,
        interactionSettleMs: command.interactionSettleMs,
        runAxe: command.runAxe,
        headless: true,
        allowPrivateNetworks: false,
        viewport: { width: 1365, height: 900 }
      });
      const result = summarizeReport(report, {
        expectedViewports: command.viewports,
        themes: command.themes,
        baselineEnabled: Boolean(command.baselineDir),
        interactionExplorationRequested: command.interactionExploration,
        axeRequested: command.runAxe,
        designProfile: command.designProfile,
        designReview: command.designReview,
        baselineApproval: command.baselineApproval
      });
      const screenshotEvidence = await retainScreenshotEvidence(screenshotDir, command.captureDir);
      return Object.freeze({
        ...result,
        screenshotEvidence,
        executionProfile: command.profile ?? "custom"
      });
    } catch (error) {
      if (error instanceof VisualQaAdapterError) throw error;
      throw new VisualQaAdapterError(
        "AUDIT_FAILED",
        "Visual QA could not safely complete the bounded browser and screenshot audit"
      );
    } finally {
      if (screenshotDir) await rm(screenshotDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  return Object.freeze({
    id: ADAPTER_ID,
    name: "Visual QA Engine",
    version: ENGINE_VERSION,
    category: "visual",
    targetType: "url",
    executionMode: "browser",
    capabilities: CAPABILITIES,
    description: "Quick, standard and full viewport/theme profiles with capped interaction-state exploration and axe-core coverage; optional read-only PNG baselines, ephemeral screenshots or explicit candidate capture export, no baseline writes, AI calls or authentication.",
    run
  });
}

/** Registers the trusted visual adapter without capturing screenshots or navigating. */
export function registerVisualQaEngine(registry) {
  if (!isPlainRecord(registry)) {
    throw new VisualQaAdapterError("INVALID_REGISTRY", "A JB QA engine registry instance is required");
  }
  for (const key of ["register", "has"]) {
    const descriptor = Object.getOwnPropertyDescriptor(registry, key);
    if (!descriptor || !Object.hasOwn(descriptor, "value") || typeof descriptor.value !== "function") {
      throw new VisualQaAdapterError("INVALID_REGISTRY", "Registry must expose trusted register() and has() methods");
    }
  }

  const adapter = createVisualQaEngineAdapter();
  if (registry.has(adapter.id)) {
    throw new VisualQaAdapterError("DUPLICATE_ENGINE", "Visual QA Engine is already registered");
  }
  return registry.register(adapter);
}
