const PROFILE_KEYS = new Set([
  "id", "brandName", "referenceId", "referenceApproved", "referenceApprovedBy",
  "referenceApprovedAt", "colorTokens", "typography", "photography"
]);
const TYPOGRAPHY_KEYS = new Set([
  "fontFamilies", "minimumBodyFontPx", "minimumCaptionFontPx", "minimumHeadingFontPx", "minimumSubheadingFontPx", "allowedWeights"
]);
const PHOTOGRAPHY_KEYS = new Set([
  "minimumNaturalWidth", "minimumNaturalHeight", "maximumUpscaleRatio"
]);
const REVIEW_KEYS = new Set(["reviewId", "reviewer", "reviewedAt", "approved", "checklist"]);
const REVIEW_CHECKLIST_KEYS = new Set([
  "brandIdentity", "photographyArtDirection", "composition", "aestheticCoherence"
]);

function readRecord(value, keys, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(label + " must be a plain object");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(label + " must be a plain object");
  }
  const output = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !keys.has(key)) {
      throw new TypeError(label + " contains an unsupported field");
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError(label + " cannot contain getters or setters");
    }
    output[key] = descriptor.value;
  }
  return output;
}

function requiredText(value, label, maximum = 120) {
  if (typeof value !== "string" || !value.trim() ||
      value.trim().length > maximum || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new TypeError(label + " must be a non-empty bounded string");
  }
  return value.trim();
}

function validTimestamp(value, label) {
  const text = requiredText(value, label, 40);
  const timestamp = Date.parse(text);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString() !== text) {
    throw new TypeError(label + " must be a canonical ISO-8601 timestamp");
  }
  return text;
}

function readBoundedArray(value, label, minimum, maximum, validateItem) {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum) {
    throw new TypeError(label + " must contain between " + minimum + " and " + maximum + " items");
  }
  const output = [];
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError(label + " cannot contain sparse entries or accessors");
    }
    output.push(validateItem(descriptor.value, index));
  }
  return output;
}

function normalizeCssValue(value) {
  return String(value).trim().replace(/\s+/gu, " ").toLowerCase();
}

function firstFontFamily(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  return value.split(",")[0].trim().replace(/^["']|["']$/gu, "").toLowerCase();
}

function safeCount(value, maximum = 100000) {
  return Number.isSafeInteger(value) && value >= 0 ? Math.min(value, maximum) : 0;
}

/**
 * Validate a reviewed brand design system. The profile is configuration only:
 * it cannot create or promote visual baselines and it never substitutes for
 * the target-specific human review passed separately to the assessment.
 */
export function validateVisualDesignProfile(value) {
  if (value === undefined || value === null) return null;
  const profile = readRecord(value, PROFILE_KEYS, "designProfile");
  const id = requiredText(profile.id, "designProfile.id", 80);
  if (!/^[a-z0-9][a-z0-9._-]{1,79}$/u.test(id)) {
    throw new TypeError("designProfile.id must be a lowercase stable identifier");
  }
  const brandName = requiredText(profile.brandName, "designProfile.brandName", 80);
  const referenceId = requiredText(profile.referenceId, "designProfile.referenceId", 160);
  if (typeof profile.referenceApproved !== "boolean") {
    throw new TypeError("designProfile.referenceApproved must be a boolean");
  }
  const referenceApprovedBy = profile.referenceApprovedBy === undefined
    ? null : requiredText(profile.referenceApprovedBy, "designProfile.referenceApprovedBy", 80);
  const referenceApprovedAt = profile.referenceApprovedAt === undefined
    ? null : validTimestamp(profile.referenceApprovedAt, "designProfile.referenceApprovedAt");
  if (profile.referenceApproved && (!referenceApprovedBy || !referenceApprovedAt)) {
    throw new TypeError("an approved design reference requires approver and timestamp evidence");
  }

  const colorTokens = readBoundedArray(profile.colorTokens, "designProfile.colorTokens", 2, 12,
    (item, index) => {
      const token = readRecord(item, new Set(["name", "value", "theme"]), "designProfile.colorTokens[" + index + "]");
      const name = requiredText(token.name, "designProfile.colorTokens[" + index + "].name", 80);
      const value = requiredText(token.value, "designProfile.colorTokens[" + index + "].value", 120);
      const theme = token.theme === undefined ? null : token.theme;
      if (theme !== null && !["light", "dark"].includes(theme)) {
        throw new TypeError("design token theme must be light or dark");
      }
      if (!/^--[a-z0-9_-]{1,78}$/iu.test(name)) {
        throw new TypeError("design token names must be CSS custom properties");
      }
      if (/url\s*\(|expression\s*\(|[;{}]/iu.test(value)) {
        throw new TypeError("design token values must be inert CSS values");
      }
      return Object.freeze({ name, value, theme });
    });
  if (new Set(colorTokens.map((item) => item.name + ":" + (item.theme ?? "all"))).size !== colorTokens.length) {
    throw new TypeError("designProfile.colorTokens cannot contain duplicate name/theme pairs");
  }

  const typography = readRecord(profile.typography, TYPOGRAPHY_KEYS, "designProfile.typography");
  const fontFamilies = readBoundedArray(typography.fontFamilies, "designProfile.typography.fontFamilies", 1, 8,
    (item, index) => requiredText(item, "designProfile.typography.fontFamilies[" + index + "]", 80).toLowerCase());
  const allowedWeights = readBoundedArray(typography.allowedWeights, "designProfile.typography.allowedWeights", 1, 16,
    (item, index) => {
      if (!Number.isSafeInteger(item) || item < 1 || item > 1000) {
        throw new TypeError("allowed font weights must be integers from 1 to 1000");
      }
      return item;
    });
  const minimumBodyFontPx = typography.minimumBodyFontPx;
  const minimumCaptionFontPx = typography.minimumCaptionFontPx ?? 12;
  const minimumHeadingFontPx = typography.minimumHeadingFontPx;
  const minimumSubheadingFontPx = typography.minimumSubheadingFontPx;
  for (const [label, value] of [
    ["minimumBodyFontPx", minimumBodyFontPx],
    ["minimumCaptionFontPx", minimumCaptionFontPx],
    ["minimumHeadingFontPx", minimumHeadingFontPx],
    ["minimumSubheadingFontPx", minimumSubheadingFontPx]
  ]) {
    if (!Number.isSafeInteger(value) || value < 10 || value > 48) {
      throw new TypeError("designProfile.typography." + label + " must be an integer from 10 to 48");
    }
  }

  const photography = readRecord(profile.photography, PHOTOGRAPHY_KEYS, "designProfile.photography");
  for (const [label, value] of [
    ["minimumNaturalWidth", photography.minimumNaturalWidth],
    ["minimumNaturalHeight", photography.minimumNaturalHeight]
  ]) {
    if (!Number.isSafeInteger(value) || value < 64 || value > 8192) {
      throw new TypeError("designProfile.photography." + label + " must be an integer from 64 to 8192");
    }
  }
  if (typeof photography.maximumUpscaleRatio !== "number" ||
      !Number.isFinite(photography.maximumUpscaleRatio) ||
      photography.maximumUpscaleRatio < 1 || photography.maximumUpscaleRatio > 4) {
    throw new TypeError("designProfile.photography.maximumUpscaleRatio must be between 1 and 4");
  }

  return Object.freeze({
    id,
    brandName,
    referenceId,
    referenceApproved: profile.referenceApproved,
    referenceApprovedBy,
    referenceApprovedAt,
    colorTokens: Object.freeze(colorTokens),
    typography: Object.freeze({
      fontFamilies: Object.freeze([...new Set(fontFamilies)]),
      minimumBodyFontPx,
      minimumCaptionFontPx,
      minimumHeadingFontPx,
      minimumSubheadingFontPx,
      allowedWeights: Object.freeze([...new Set(allowedWeights)])
    }),
    photography: Object.freeze({
      minimumNaturalWidth: photography.minimumNaturalWidth,
      minimumNaturalHeight: photography.minimumNaturalHeight,
      maximumUpscaleRatio: photography.maximumUpscaleRatio
    })
  });
}

/** Validate the human review of this specific audit result. */
export function validateVisualDesignReview(value) {
  if (value === undefined || value === null) return null;
  const review = readRecord(value, REVIEW_KEYS, "designReview");
  if (typeof review.approved !== "boolean") {
    throw new TypeError("designReview.approved must be a boolean");
  }
  const checklist = readRecord(review.checklist, REVIEW_CHECKLIST_KEYS, "designReview.checklist");
  const checklistResult = Object.create(null);
  for (const key of REVIEW_CHECKLIST_KEYS) {
    if (typeof checklist[key] !== "boolean") {
      throw new TypeError("designReview.checklist." + key + " must be a boolean");
    }
    checklistResult[key] = checklist[key];
  }
  if (review.approved && Object.values(checklistResult).some((value) => value !== true)) {
    throw new TypeError("an approved design review requires every contextual checklist item to pass");
  }
  return Object.freeze({
    reviewId: requiredText(review.reviewId, "designReview.reviewId", 120),
    reviewer: requiredText(review.reviewer, "designReview.reviewer", 80),
    reviewedAt: validTimestamp(review.reviewedAt, "designReview.reviewedAt"),
    approved: review.approved,
    checklist: Object.freeze(checklistResult)
  });
}

function getTokenValue(themeAudit, tokenName) {
  const tokens = Array.isArray(themeAudit?.colorTokens) ? themeAudit.colorTokens : [];
  const matches = tokens.filter((token) => token?.name === tokenName);
  if (!matches.length) return null;
  // The computed body scope represents the effective storefront theme when
  // brand tokens are applied to body[data-storefront-template][data-storefront-campaign].
  const body = matches.find((token) => token.scope === "body");
  const root = matches.find((token) => token.scope === "root");
  const selected = body ?? root ?? matches[0];
  return typeof selected.value === "string" ? selected.value : null;
}

/**
 * Compare measured browser evidence with a reviewed design profile.
 * Unknown/incomplete coverage stays PENDING; measured contradictions are FAIL.
 */
export function assessVisualDesignIntelligence({
  designProfile = null,
  designReview = null,
  viewports = [],
  findings = [],
  matrixComplete = false
} = {}) {
  const baseEvidence = {
    profileProvided: Boolean(designProfile),
    referenceApproved: designProfile?.referenceApproved === true,
    targetReviewProvided: Boolean(designReview),
    targetReviewApproved: designReview?.approved === true,
    viewportCount: safeCount(viewports.length, 32)
  };
  if (!designProfile) {
    return Object.freeze({
      status: "PENDING",
      automatedStatus: "PENDING",
      reason: "A reviewed brand design profile is required to compare brand tokens, typography and photography.",
      evidence: Object.freeze({
        ...baseEvidence,
        paletteTokensExpected: 0,
        paletteTokensMeasured: 0,
        typographySamplesMeasured: 0,
        visibleImagesMeasured: 0,
        compositionPairsMeasured: 0
      })
    });
  }

  let paletteTokensMeasured = 0;
  let paletteTokensMissing = 0;
  let paletteApplicableViewports = 0;
  let paletteScanIncomplete = false;
  const paletteMismatches = [];
  let typographySamplesMeasured = 0;
  let typographySamplesMissing = 0;
  let typographyScanIncomplete = false;
  let typographyEvidenceIncomplete = false;
  const typographyMismatches = [];
  let visibleImagesMeasured = 0;
  let productPhotographsMeasured = 0;
  let productThumbnailsMeasured = 0;
  let interfaceAssetsMeasured = 0;
  let unclassifiedAssetsMeasured = 0;
  let photographyEvidenceMissingViewports = 0;
  let imageEvidenceIncomplete = false;
  let hardcodedColorDeclarationCount = 0;
  const photographyIssues = [];
  let compositionPairsMeasured = 0;
  let compositionEvidenceIncomplete = false;
  let compositionFailures = 0;
  let compositionWarnings = 0;

  for (const viewport of viewports) {
    const themeAudit = viewport?.themeAudit;
    const tokensForTheme = designProfile.colorTokens.filter((token) =>
      !token.theme || token.theme === viewport.theme);
    if (tokensForTheme.length > 0) paletteApplicableViewports += 1;
    if (!themeAudit || !Array.isArray(themeAudit.colorTokens)) {
      paletteTokensMissing += tokensForTheme.length;
      paletteScanIncomplete = true;
    } else {
      if (themeAudit.colorTokensTruncated === true) paletteScanIncomplete = true;
      hardcodedColorDeclarationCount += safeCount(themeAudit.hardcodedColorDeclarationCount, 100000);
      for (const expected of tokensForTheme) {
        const actual = getTokenValue(themeAudit, expected.name);
        if (actual === null) {
          paletteTokensMissing += 1;
          continue;
        }
        paletteTokensMeasured += 1;
        if (normalizeCssValue(actual) !== normalizeCssValue(expected.value) &&
            paletteMismatches.length < 40) {
          paletteMismatches.push({
            token: expected.name,
            expected: expected.value,
            actual: actual.slice(0, 120),
            viewport: viewport.name,
            theme: viewport.theme
          });
        }
      }
    }

    const samples = Array.isArray(themeAudit?.typographySamples)
      ? themeAudit.typographySamples : [];
    if (themeAudit?.typographySamplesTruncated === true) typographyScanIncomplete = true;
    if (samples.length === 0) typographySamplesMissing += 1;
    for (const sample of samples.slice(0, 300)) {
      typographySamplesMeasured += 1;
      const family = firstFontFamily(sample.fontFamily);
      const semanticKind = sample.semanticKind === "heading" ? "heading" :
        sample.semanticKind === "caption" ? "caption" :
          sample.semanticKind === "body" ? "body" : "ui";
      const headingLevel = sample.headingLevel;
      const fontSizePx = Number(sample.fontSizePx);
      const fontWeight = Number(sample.fontWeight);
      const headingLevelValid = semanticKind !== "heading" ||
        (Number.isSafeInteger(headingLevel) && headingLevel >= 1 && headingLevel <= 6);
      if (!family || !Number.isFinite(fontSizePx) || !Number.isFinite(fontWeight) || !headingLevelValid) {
        typographyEvidenceIncomplete = true;
        continue;
      }
      if (!designProfile.typography.fontFamilies.includes(family)) {
        if (typographyMismatches.length < 60) typographyMismatches.push({
          kind: "font-family",
          selector: String(sample.selector ?? "").slice(0, 120),
          actual: String(sample.fontFamily ?? "").slice(0, 120),
          viewport: viewport.name,
          theme: viewport.theme
        });
      }
      if (!designProfile.typography.allowedWeights.includes(fontWeight)) {
        if (typographyMismatches.length < 60) typographyMismatches.push({
          kind: "font-weight",
          selector: String(sample.selector ?? "").slice(0, 120),
          actual: fontWeight,
          viewport: viewport.name,
          theme: viewport.theme
        });
      }
      const minimum = semanticKind === "heading"
        ? (headingLevel <= 2
          ? designProfile.typography.minimumHeadingFontPx
          : designProfile.typography.minimumSubheadingFontPx)
        : semanticKind === "body" ? designProfile.typography.minimumBodyFontPx
          : semanticKind === "caption" ? designProfile.typography.minimumCaptionFontPx : null;
      if (minimum !== null && fontSizePx < minimum) {
        if (typographyMismatches.length < 60) typographyMismatches.push({
          kind: "font-size",
          selector: String(sample.selector ?? "").slice(0, 120),
          headingLevel: semanticKind === "heading" ? headingLevel : null,
          actual: fontSizePx,
          expectedMinimum: minimum,
          viewport: viewport.name,
          theme: viewport.theme
        });
      }
    }

    const images = Array.isArray(viewport?.visualAssets) ? viewport.visualAssets : [];
    if (!Array.isArray(viewport?.visualAssets)) imageEvidenceIncomplete = true;
    const photographyCandidates = images.filter((image) =>
      image.photographyRole === "product-photography" ||
      image.photographyRole === "editorial-photography");
    if (photographyCandidates.length === 0) photographyEvidenceMissingViewports += 1;
    visibleImagesMeasured += images.length;
    productPhotographsMeasured += photographyCandidates.length;
    productThumbnailsMeasured += images.filter((image) =>
      image.photographyRole === "product-thumbnail").length;
    interfaceAssetsMeasured += images.filter((image) =>
      image.photographyRole === "interface-asset").length;
    unclassifiedAssetsMeasured += images.filter((image) =>
      !["product-photography", "editorial-photography", "product-thumbnail", "interface-asset"].includes(image.photographyRole)).length;
    for (const image of images) {
      const isPhotography = image.photographyRole === "product-photography" ||
        image.photographyRole === "editorial-photography";
      if (image.status !== "loaded") {
        if (isPhotography) imageEvidenceIncomplete = true;
        if (image.status === "broken") {
          photographyIssues.push({
            kind: "broken-image",
            role: image.photographyRole ?? "unclassified",
            selector: image.selector,
            viewport: viewport.name,
            theme: viewport.theme
          });
        }
        continue;
      }
      // Logos, icons, badges and product thumbnails are measured for load
      // integrity but do not have to meet the minimum source resolution of
      // the primary product photograph.
      if (!isPhotography) continue;
      if (!Number.isFinite(image.upscaleRatio) || image.naturalWidth < 1 || image.naturalHeight < 1) {
        imageEvidenceIncomplete = true;
        continue;
      }
      if (image.naturalWidth < designProfile.photography.minimumNaturalWidth ||
          image.naturalHeight < designProfile.photography.minimumNaturalHeight ||
          image.upscaleRatio > designProfile.photography.maximumUpscaleRatio ||
          image.distorted === true) {
        if (photographyIssues.length < 60) photographyIssues.push({
          kind: "insufficient-source-resolution-or-distorted-render",
          role: image.photographyRole,
          selector: image.selector,
          naturalWidth: image.naturalWidth,
          naturalHeight: image.naturalHeight,
          upscaleRatio: image.upscaleRatio,
          aspectRatioScale: image.aspectRatioScale,
          distorted: image.distorted === true,
          viewport: viewport.name,
          theme: viewport.theme
        });
      }
    }

    compositionPairsMeasured += safeCount(viewport?.composition?.pairsMeasured, 1000);
    compositionFailures += safeCount(viewport?.composition?.failureCount, 1000);
    compositionWarnings += safeCount(viewport?.composition?.warningCount, 1000);
    if (!viewport?.composition || viewport.composition.pairsMeasured === 0) {
      compositionEvidenceIncomplete = true;
    }
  }

  const paletteComplete = matrixComplete && paletteApplicableViewports === viewports.length &&
    paletteTokensMissing === 0 && !paletteScanIncomplete;
  const typographyComplete = matrixComplete && typographySamplesMissing === 0 &&
    typographySamplesMeasured >= viewports.length && !typographyScanIncomplete &&
    !typographyEvidenceIncomplete;
  const photographyComplete = matrixComplete && productPhotographsMeasured > 0 &&
    photographyEvidenceMissingViewports === 0 && !imageEvidenceIncomplete;
  const compositionComplete = matrixComplete && compositionPairsMeasured > 0 &&
    !compositionEvidenceIncomplete;
  const automatedFailure = paletteMismatches.length > 0 ||
    typographyMismatches.length > 0 || photographyIssues.some((issue) => issue.kind === "broken-image") ||
    photographyIssues.some((issue) => issue.kind === "insufficient-source-resolution-or-distorted-render") ||
    compositionFailures > 0;
  const referenceApproved = designProfile.referenceApproved === true;
  const candidateStatuses = Object.freeze({
    palette: paletteMismatches.length > 0 ? "FAIL" : paletteComplete ? "PASS" : "PENDING",
    typography: typographyMismatches.length > 0 ? "FAIL" : typographyComplete ? "PASS" : "PENDING",
    photography: photographyIssues.length > 0 ? "FAIL" : photographyComplete ? "PASS" : "PENDING",
    composition: compositionFailures > 0 ? "FAIL" : compositionComplete ? "PASS" : "PENDING"
  });
  const candidateComplete = Object.values(candidateStatuses).every((value) => value === "PASS");
  const candidateStatus = automatedFailure ? "FAIL" : candidateComplete ? "PASS" : "PENDING";
  const automatedStatus = !referenceApproved
    ? "PENDING"
    : automatedFailure ? "FAIL" : candidateComplete ? "PASS" : "PENDING";
  const status = !referenceApproved
    ? "PENDING"
    : automatedStatus === "FAIL" || designReview?.approved === false
      ? "FAIL"
      : automatedStatus === "PASS" && designReview?.approved === true
        ? "PASS"
        : "PENDING";

  return Object.freeze({
    status,
    automatedStatus,
    reason: status === "PASS"
      ? "Measured brand tokens, typography, photography and composition match the approved profile, and the target-specific human review is approved."
      : status === "FAIL"
        ? "Measured design evidence conflicts with the approved profile or the target-specific review was rejected."
        : !referenceApproved
          ? "The design profile is provisional. Measured deviations are advisory until the brand reference is formally approved."
          : "Design evidence, approved references or target-specific human review is incomplete.",
    evidence: Object.freeze({
      ...baseEvidence,
      profileId: designProfile.id,
      brandName: designProfile.brandName,
      referenceId: designProfile.referenceId,
      assessmentMode: referenceApproved ? "approved-reference" : "provisional-advisory",
      candidateStatus,
      candidateComplete,
      candidateStatuses,
      paletteTokensExpected: designProfile.colorTokens.reduce((sum, token) =>
        sum + viewports.filter((viewport) => !token.theme || token.theme === viewport.theme).length, 0),
      paletteTokensMeasured,
      paletteTokensMissing,
      paletteApplicableViewports,
      paletteScanIncomplete,
      paletteMismatches: Object.freeze(paletteMismatches),
      hardcodedColorDeclarationCount,
      typographySamplesMeasured,
      typographySamplesMissingViewports: typographySamplesMissing,
      typographyScanIncomplete,
      typographyEvidenceIncomplete,
      typographyMismatches: Object.freeze(typographyMismatches),
      visibleImagesMeasured,
      productPhotographsMeasured,
      productThumbnailsMeasured,
      interfaceAssetsMeasured,
      unclassifiedAssetsMeasured,
      photographyEvidenceMissingViewports,
      photographyIssues: Object.freeze(photographyIssues),
      compositionPairsMeasured,
      compositionFailures,
      compositionWarnings,
      paletteStatus: candidateStatuses.palette,
      typographyStatus: candidateStatuses.typography,
      photographyStatus: candidateStatuses.photography,
      compositionStatus: candidateStatuses.composition,
      referenceApprovedAt: designProfile.referenceApprovedAt,
      referenceApprovedBy: designProfile.referenceApprovedBy,
      profileApprovalRequired: !referenceApproved,
      measuredDesignContradictions: automatedFailure,
      reviewId: designReview?.reviewId ?? null,
      reviewer: designReview?.reviewer ?? null,
      reviewedAt: designReview?.reviewedAt ?? null,
      reviewChecklist: designReview?.checklist ?? null
    })
  });
}
