import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  assessVisualDesignIntelligence,
  validateVisualDesignProfile,
  validateVisualDesignReview
} from "../src/engine-registry/adapters/visual-design-intelligence.js";

const profileInput = () => ({
  id: "maison-jb-approved-dark",
  brandName: "MAISON JB",
  referenceId: "maison-jb-design-reference-v1",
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
});

const review = (approved = true) => ({
  reviewId: "maison-jb-audit-review-2026-12-20",
  reviewer: "design-reviewer",
  reviewedAt: "2026-12-20T13:00:00.000Z",
  approved,
  checklist: {
    brandIdentity: true,
    photographyArtDirection: true,
    composition: true,
    aestheticCoherence: true
  }
});

function viewport(name, theme = "dark") {
  return {
    name,
    theme,
    themeAudit: {
      colorTokens: [
        { name: "--brand-background", value: "#121212", scope: "root" },
        { name: "--brand-accent", value: "#800020", scope: "root" }
      ],
      typographySamples: [
        { selector: "p", fontFamily: "Inter, sans-serif", fontSizePx: 16, fontWeight: 400, semanticKind: "body" },
        { selector: "h1", fontFamily: "Inter, sans-serif", fontSizePx: 32, fontWeight: 700, semanticKind: "heading", headingLevel: 1 }
      ]
    },
    visualAssets: [{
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
    }],
    composition: { pairsMeasured: 2, failureCount: 0, warningCount: 0 }
  };
}

test("the checked-in MAISON JB profile is source-grounded but explicitly provisional", async () => {
  const source = JSON.parse(await readFile(
    new URL("../examples/visual-design-profiles/maison-jb.provisional.json", import.meta.url),
    "utf8"
  ));
  const profile = validateVisualDesignProfile(source.designProfile);
  assert.equal(profile.brandName, "MAISON JB");
  assert.equal(profile.referenceApproved, false);
  assert.equal(profile.referenceApprovedBy, null);
  assert.equal(profile.typography.minimumCaptionFontPx, 12);
  assert.equal(profile.typography.fontFamilies.includes("avenir next"), true);
  assert.equal(profile.typography.fontFamilies.includes("georgia"), true);
  assert.equal(profile.typography.allowedWeights.includes(450), true);
  assert.equal(profile.typography.allowedWeights.includes(550), true);
  assert.equal(profile.colorTokens.find((token) => token.name === "--gold").value, "#D4AF37");
  assert.equal(profile.colorTokens.find((token) => token.name === "--dark").value, "#5A0D1C");
  assert.equal(source.reviewStatus, "PROVISIONAL_NOT_APPROVED");
});

test("design profile schema rejects malformed token, typography and photography rules", () => {
  assert.throws(() => validateVisualDesignProfile({
    ...profileInput(),
    colorTokens: [{ name: "background", value: "#121212" }, { name: "--accent", value: "#800020" }]
  }), /CSS custom properties/u);
  assert.throws(() => validateVisualDesignProfile({
    ...profileInput(),
    typography: { ...profileInput().typography, allowedWeights: [1001] }
  }), /font weights/u);
  assert.throws(() => validateVisualDesignProfile({
    ...profileInput(),
    photography: { ...profileInput().photography, maximumUpscaleRatio: 9 }
  }), /maximumUpscaleRatio/u);
});

test("approved design reviews require all contextual sign-off dimensions", () => {
  assert.throws(() => validateVisualDesignReview({
    ...review(),
    checklist: { brandIdentity: true, photographyArtDirection: true, composition: true }
  }), /aestheticCoherence must be a boolean/u);
  assert.throws(() => validateVisualDesignReview({
    ...review(),
    checklist: { ...review().checklist, photographyArtDirection: false }
  }), /every contextual checklist item to pass/u);
  const rejected = validateVisualDesignReview({
    ...review(false),
    checklist: { ...review(false).checklist, photographyArtDirection: false }
  });
  assert.equal(rejected.approved, false);
  assert.equal(rejected.checklist.photographyArtDirection, false);
});

test("profile and review validators reject accessors and non-canonical timestamps", () => {
  let invoked = false;
  const unsafe = profileInput();
  Object.defineProperty(unsafe, "brandName", {
    enumerable: true,
    get() { invoked = true; return "MAISON JB"; }
  });
  assert.throws(() => validateVisualDesignProfile(unsafe), /getters or setters/u);
  assert.equal(invoked, false);
  assert.throws(() => validateVisualDesignReview({
    ...review(),
    reviewedAt: "yesterday"
  }), /ISO-8601/u);
});

test("missing profile or missing target-specific sign-off never self-certifies Visual Design Intelligence", () => {
  const withoutProfile = assessVisualDesignIntelligence({
    viewports: [viewport("mobile")],
    matrixComplete: true
  });
  assert.equal(withoutProfile.status, "PENDING");
  assert.equal(withoutProfile.automatedStatus, "PENDING");

  const withoutReview = assessVisualDesignIntelligence({
    designProfile: validateVisualDesignProfile(profileInput()),
    viewports: [viewport("mobile")],
    findings: [],
    matrixComplete: true
  });
  assert.equal(withoutReview.automatedStatus, "PASS");
  assert.equal(withoutReview.status, "PENDING");
});

test("body-scoped MAISON JB tokens override root defaults and caption roles use their own floor", () => {
  const mobile = viewport("mobile");
  mobile.themeAudit.colorTokens = [
    { name: "--brand-background", value: "#ffffff", scope: "root" },
    { name: "--brand-background", value: "#111114", scope: "body" },
    { name: "--brand-accent", value: "#D4AF37", scope: "root" },
    { name: "--brand-accent", value: "#D4AF37", scope: "body" }
  ];
  mobile.themeAudit.typographySamples = [
    { selector: "p.eyebrow", fontFamily: "Avenir Next, sans-serif", fontSizePx: 13, fontWeight: 450, semanticKind: "caption" },
    { selector: "p.maison-occasion-slide__notes", fontFamily: "Avenir Next, sans-serif", fontSizePx: 13, fontWeight: 550, semanticKind: "caption" },
    { selector: "h3.maison-occasion-slide__title", fontFamily: "Georgia, Times New Roman, serif", fontSizePx: 18, fontWeight: 700, semanticKind: "heading", headingLevel: 3 }
  ];
  const source = profileInput();
  source.referenceApproved = false;
  source.referenceApprovedBy = undefined;
  source.referenceApprovedAt = undefined;
  source.referenceId = "maison-jb-live-dark-css";
  source.colorTokens = [
    { name: "--brand-background", value: "#111114" },
    { name: "--brand-accent", value: "#D4AF37" }
  ];
  source.typography.fontFamilies = ["Avenir Next", "Bodoni MT", "Georgia", "Times New Roman"];
  source.typography.allowedWeights = [400, 450, 500, 550, 600, 700];
  const result = assessVisualDesignIntelligence({
    designProfile: validateVisualDesignProfile(source),
    viewports: [mobile],
    findings: [],
    matrixComplete: true
  });
  assert.equal(result.status, "PENDING");
  assert.equal(result.automatedStatus, "PENDING");
  assert.equal(result.evidence.assessmentMode, "provisional-advisory");
  assert.equal(result.evidence.candidateComplete, true);
  assert.equal(result.evidence.candidateStatuses.palette, "PASS");
  assert.equal(result.evidence.candidateStatuses.typography, "PASS");
  assert.equal(result.evidence.paletteMismatches.length, 0);
  assert.equal(result.evidence.typographyMismatches.length, 0);
});

test("matching brand tokens, typography, photography and composition plus approved review produce PASS", () => {
  const result = assessVisualDesignIntelligence({
    designProfile: validateVisualDesignProfile(profileInput()),
    designReview: validateVisualDesignReview(review()),
    viewports: [viewport("mobile"), viewport("desktop")],
    findings: [],
    matrixComplete: true
  });
  assert.equal(result.automatedStatus, "PASS");
  assert.equal(result.status, "PASS");
  assert.equal(result.evidence.paletteStatus, "PASS");
  assert.equal(result.evidence.typographyStatus, "PASS");
  assert.equal(result.evidence.photographyStatus, "PASS");
  assert.equal(result.evidence.compositionStatus, "PASS");
  assert.equal(result.evidence.paletteTokensMeasured, 4);
  assert.equal(result.evidence.visibleImagesMeasured, 2);
  assert.equal(result.evidence.productPhotographsMeasured, 2);
  assert.equal(result.evidence.compositionPairsMeasured, 4);
  assert.equal(result.evidence.reviewChecklist.aestheticCoherence, true);
});

test("h1/h2 and h3-h6 use separate approved typography floors", () => {
  const mobile = viewport("mobile");
  mobile.themeAudit.typographySamples.push(
    { selector: "h3", fontFamily: "Inter, sans-serif", fontSizePx: 17, fontWeight: 600, semanticKind: "heading", headingLevel: 3 },
    { selector: "h4", fontFamily: "Inter, sans-serif", fontSizePx: 15, fontWeight: 500, semanticKind: "heading", headingLevel: 4 }
  );
  const result = assessVisualDesignIntelligence({
    designProfile: validateVisualDesignProfile(profileInput()),
    designReview: validateVisualDesignReview(review()),
    viewports: [mobile],
    findings: [],
    matrixComplete: true
  });
  assert.equal(result.evidence.typographyStatus, "FAIL");
  assert.equal(result.evidence.typographyMismatches.some((item) =>
    item.kind === "font-size" && item.headingLevel === 4 && item.expectedMinimum === 16), true);
  assert.equal(result.evidence.typographyMismatches.some((item) =>
    item.kind === "font-size" && item.headingLevel === 3), false);
});

test("effective body-scoped brand tokens take precedence over root fallback tokens", () => {
  const mobile = viewport("mobile");
  mobile.themeAudit.colorTokens = [
    { name: "--brand-background", value: "#ffffff", scope: "root" },
    { name: "--brand-background", value: "#121212", scope: "body" },
    { name: "--brand-accent", value: "#800020", scope: "root" },
    { name: "--brand-accent", value: "#800020", scope: "body" }
  ];
  const result = assessVisualDesignIntelligence({
    designProfile: validateVisualDesignProfile(profileInput()),
    designReview: validateVisualDesignReview(review()),
    viewports: [mobile],
    findings: [],
    matrixComplete: true
  });
  assert.equal(result.evidence.paletteStatus, "PASS");
  assert.equal(result.evidence.paletteMismatches.length, 0);
});

test("measured color-token mismatch fails the approved brand assessment", () => {
  const mobile = viewport("mobile");
  mobile.themeAudit.colorTokens[0].value = "#ffffff";
  const result = assessVisualDesignIntelligence({
    designProfile: validateVisualDesignProfile(profileInput()),
    designReview: validateVisualDesignReview(review()),
    viewports: [mobile, viewport("desktop")],
    findings: [],
    matrixComplete: true
  });
  assert.equal(result.status, "FAIL");
  assert.equal(result.evidence.paletteStatus, "FAIL");
  assert.equal(result.evidence.paletteMismatches.length, 1);
});

test("measured mismatches in a provisional design profile stay advisory and PENDING", () => {
  const source = profileInput();
  source.referenceApproved = false;
  const mobile = viewport("mobile");
  mobile.themeAudit.colorTokens[0].value = "#ffffff";
  mobile.themeAudit.typographySamples[0].fontFamily = "Avenir Next, sans-serif";
  const result = assessVisualDesignIntelligence({
    designProfile: validateVisualDesignProfile(source),
    designReview: null,
    viewports: [mobile],
    findings: [],
    matrixComplete: true
  });
  assert.equal(result.status, "PENDING");
  assert.equal(result.automatedStatus, "PENDING");
  assert.equal(result.evidence.profileApprovalRequired, true);
  assert.equal(result.evidence.measuredDesignContradictions, true);
  assert.equal(result.evidence.paletteMismatches.length, 1);
  assert.equal(result.evidence.typographyMismatches.length, 1);
  assert.equal(result.evidence.paletteStatus, "FAIL",
    "the advisory candidate must expose the measured palette contradiction");
  assert.equal(result.evidence.candidateStatus, "FAIL");
  assert.equal(result.evidence.assessmentMode, "provisional-advisory");
});

test("unapproved references remain PENDING even when measured signals match", () => {
  const source = profileInput();
  source.referenceApproved = false;
  const result = assessVisualDesignIntelligence({
    designProfile: validateVisualDesignProfile(source),
    designReview: validateVisualDesignReview(review()),
    viewports: [viewport("mobile")],
    findings: [],
    matrixComplete: true
  });
  assert.equal(result.automatedStatus, "PENDING");
  assert.equal(result.status, "PENDING");
});

test("logos and product thumbnails are measured but exempt from main-photo resolution floors", () => {
  const mobile = viewport("mobile");
  mobile.visualAssets = [
    {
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
    },
    {
      selector: ".maison-logo",
      photographyRole: "interface-asset",
      status: "loaded",
      naturalWidth: 180,
      naturalHeight: 80,
      renderedWidth: 90,
      renderedHeight: 40,
      objectFit: "contain",
      aspectRatioScale: 1,
      upscaleRatio: 0.5,
      distorted: false
    },
    {
      selector: ".detail-gallery-thumb",
      photographyRole: "product-thumbnail",
      status: "loaded",
      naturalWidth: 180,
      naturalHeight: 180,
      renderedWidth: 64,
      renderedHeight: 64,
      objectFit: "cover",
      aspectRatioScale: 1,
      upscaleRatio: 0.356,
      distorted: false
    }
  ];
  const result = assessVisualDesignIntelligence({
    designProfile: validateVisualDesignProfile(profileInput()),
    designReview: validateVisualDesignReview(review()),
    viewports: [mobile],
    findings: [],
    matrixComplete: true
  });
  assert.equal(result.evidence.photographyStatus, "PASS");
  assert.equal(result.evidence.productPhotographsMeasured, 1);
  assert.equal(result.evidence.productThumbnailsMeasured, 1);
  assert.equal(result.evidence.interfaceAssetsMeasured, 1);
  assert.equal(result.evidence.photographyIssues.length, 0);
});

test("actual image upscaling and aspect-ratio distortion are separate photography failures", () => {
  const upscaled = viewport("upscaled");
  upscaled.visualAssets[0].upscaleRatio = 2;
  const upscaledResult = assessVisualDesignIntelligence({
    designProfile: validateVisualDesignProfile(profileInput()),
    designReview: validateVisualDesignReview(review()),
    viewports: [upscaled],
    findings: [],
    matrixComplete: true
  });
  assert.equal(upscaledResult.evidence.photographyStatus, "FAIL");

  const distorted = viewport("distorted");
  distorted.visualAssets[0].distorted = true;
  const distortedResult = assessVisualDesignIntelligence({
    designProfile: validateVisualDesignProfile(profileInput()),
    designReview: validateVisualDesignReview(review()),
    viewports: [distorted],
    findings: [],
    matrixComplete: true
  });
  assert.equal(distortedResult.evidence.photographyStatus, "FAIL");
});

test("incomplete computed typography stays PENDING instead of being mislabeled as a font mismatch", () => {
  const mobile = viewport("mobile");
  mobile.themeAudit.typographySamples[0].fontFamily = "";
  const result = assessVisualDesignIntelligence({
    designProfile: validateVisualDesignProfile(profileInput()),
    designReview: validateVisualDesignReview(review()),
    viewports: [mobile],
    findings: [],
    matrixComplete: true
  });
  assert.equal(result.status, "PENDING");
  assert.equal(result.evidence.typographyEvidenceIncomplete, true);
  assert.equal(result.evidence.typographyStatus, "PENDING");
});

test("insufficient photography resolution and composition failures are reported", () => {
  const mobile = viewport("mobile");
  mobile.visualAssets[0].naturalWidth = 400;
  mobile.composition.failureCount = 1;
  const result = assessVisualDesignIntelligence({
    designProfile: validateVisualDesignProfile(profileInput()),
    designReview: validateVisualDesignReview(review()),
    viewports: [mobile],
    findings: [],
    matrixComplete: true
  });
  assert.equal(result.status, "FAIL");
  assert.equal(result.evidence.photographyStatus, "FAIL");
  assert.equal(result.evidence.compositionStatus, "FAIL");
  assert.equal(result.evidence.photographyIssues[0].upscaleRatio, 1);
});

test("missing actual upscale measurements keep photography certification PENDING", () => {
  const mobile = viewport("mobile");
  delete mobile.visualAssets[0].upscaleRatio;
  const result = assessVisualDesignIntelligence({
    designProfile: validateVisualDesignProfile(profileInput()),
    designReview: validateVisualDesignReview(review()),
    viewports: [mobile],
    findings: [],
    matrixComplete: true
  });
  assert.equal(result.status, "PENDING");
  assert.equal(result.evidence.photographyStatus, "PENDING");
});

test("truncated finding evidence cannot produce Visual Design Intelligence PASS", () => {
  const result = assessVisualDesignIntelligence({
    designProfile: validateVisualDesignProfile(profileInput()),
    designReview: validateVisualDesignReview(review()),
    viewports: [viewport("mobile")],
    findings: [],
    matrixComplete: false
  });
  assert.equal(result.status, "PENDING");
  assert.equal(result.automatedStatus, "PENDING");
});

test("per-theme color tokens are compared only against their declared theme", () => {
  const dark = viewport("dark", "dark");
  const light = viewport("light", "light");
  dark.themeAudit.colorTokens[0].value = "#121212";
  dark.themeAudit.colorTokens[1].value = "#800020";
  light.themeAudit.colorTokens[0].value = "#f8f8f8";
  light.themeAudit.colorTokens[1].value = "#800020";
  const source = profileInput();
  source.colorTokens.push(
    { name: "--brand-background", value: "#f8f8f8", theme: "light" },
    { name: "--brand-accent", value: "#800020", theme: "light" }
  );
  const result = assessVisualDesignIntelligence({
    designProfile: validateVisualDesignProfile(source),
    designReview: validateVisualDesignReview(review()),
    viewports: [dark, light],
    findings: [],
    matrixComplete: true
  });
  assert.equal(result.evidence.paletteStatus, "PASS");
  assert.equal(result.evidence.paletteTokensMeasured, 4);
});
