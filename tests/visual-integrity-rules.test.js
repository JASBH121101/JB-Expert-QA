import test from "node:test";
import assert from "node:assert/strict";
import { layoutIntegrityRules } from "../src/specialists/ui-ux/layout-integrity.js";
import { uiUxRules } from "../src/specialists/ui-ux/index.js";
import { themeContrastRules } from "../src/specialists/ui-ux/theme-contrast.js";

const evaluate = (id, context) => {
  const rule = layoutIntegrityRules.find((item) => item.id === id);
  assert.ok(rule, "expected rule to exist: " + id);
  return rule.evaluate(context);
};

test("flags a primary desktop content container constrained to a narrow max width", () => {
  const findings = evaluate("ui-ux.constrained-primary-container", {
    viewport: { width: 1600, height: 900 },
    layoutIntegrity: {
      containerMetrics: [{
        selector: "main.page-content",
        tagName: "main",
        className: "page-content",
        widthPx: 820,
        parentContentWidthPx: 1480,
        widthToParentRatio: 0.554,
        maxWidth: "820px"
      }]
    }
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, "low");
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].evidence.widthPx, 820);
});

test("does not flag intentional narrow content on mobile or ordinary cards", () => {
  const metrics = [{
    selector: "main.page-content",
    tagName: "main",
    className: "page-content",
    widthPx: 820,
    parentContentWidthPx: 1480,
    widthToParentRatio: 0.554,
    maxWidth: "820px"
  }, {
    selector: "section.product-card",
    tagName: "section",
    className: "product-card",
    widthPx: 360,
    parentContentWidthPx: 1480,
    widthToParentRatio: 0.243,
    maxWidth: "360px"
  }];
  assert.equal(evaluate("ui-ux.constrained-primary-container", {
    viewport: { width: 390, height: 844 },
    layoutIntegrity: { containerMetrics: metrics }
  }).length, 0);
  assert.equal(evaluate("ui-ux.constrained-primary-container", {
    viewport: { width: 1600, height: 900 },
    layoutIntegrity: { containerMetrics: metrics.slice(1) }
  }).length, 0);
});

test("reports when language detection is skipped because html lang is missing", () => {
  const findings = evaluate("ui-ux.missing-document-language", {
    localizationAudit: { status: "skipped", languageSource: "undetermined" }
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, "low");
  assert.equal(findings[0].classification, "inconclusive");
});

test("does not report a missing language when a target language was detected", () => {
  assert.equal(evaluate("ui-ux.missing-document-language", {
    localizationAudit: { status: "checked", languageSource: "option", language: "es" }
  }).length, 0);
});


test("flags body copy below 14px and controls below their readable threshold", () => {
  const findings = evaluate("ui-ux.minimum-readable-typography", {
    viewport: { width: 1440, height: 900 },
    layoutIntegrity: {
      typographyMetrics: [
        { selector: "#description", tagName: "p", category: "body", fontSizePx: 12, minimumFontSizePx: 14, text: "Commercial copy" },
        { selector: "#action", tagName: "button", category: "control", fontSizePx: 11, minimumFontSizePx: 13, text: "Continue" }
      ]
    }
  });
  assert.equal(findings.length, 2);
  assert.equal(findings[0].severity, "medium");
  assert.equal(findings[0].evidence.minimumFontSizePx, 14);
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[1].severity, "high");
});

test("flags desktop compositions with the wrong direction or unbalanced columns", () => {
  const findings = evaluate("ui-ux.layout-pair-balance", {
    viewport: { width: 1366, height: 768 },
    layoutIntegrity: {
      layoutPairs: [{
        selector: "#feature",
        mediaSelector: ".media",
        copySelector: ".copy",
        expectedDesktopDirection: "columns",
        expectedMobileDirection: "stack",
        actualDirection: "columns",
        mediaVisible: true,
        copyVisible: true,
        rootWidthPx: 1100,
        rootHeightPx: 420,
        mediaWidthPx: 260,
        copyWidthPx: 840,
        mediaCopyWidthRatio: 0.31,
        topDeltaPx: 4
      }]
    }
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].evidence.reason, "column-balance");
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].severity, "critical");
});

test("flags CSS display rules that keep hidden carousel slides visible", () => {
  const findings = evaluate("ui-ux.carousel-single-active-slide", {
    layoutIntegrity: {
      carouselMetrics: [{
        selector: "#fragrance-carousel",
        slidesDeclared: 3,
        expectedActiveCount: 1,
        activeCount: 3,
        hiddenButVisibleCount: 2,
        visibleButNotCurrentCount: 0,
        states: [
          { hiddenAttribute: false, visibleInLayout: true, display: "grid" },
          { hiddenAttribute: true, visibleInLayout: true, display: "grid" },
          { hiddenAttribute: true, visibleInLayout: true, display: "flex" }
        ]
      }]
    }
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, "critical");
  assert.equal(findings[0].classification, "failure");
  assert.equal(findings[0].evidence.activeCount, 3);
});

test("treats an unannotated multi-slide carousel as a warning, not a confirmed failure", () => {
  const findings = evaluate("ui-ux.carousel-single-active-slide", {
    layoutIntegrity: {
      carouselMetrics: [{
        selector: "#multi-card-carousel",
        slidesDeclared: 4,
        expectedActiveCount: 1,
        expectedActiveCountDeclared: false,
        activeCount: 3,
        hiddenButVisibleCount: 0,
        visibleButNotCurrentCount: 0,
        states: Array.from({ length: 4 }, (_value, index) => ({
          hiddenAttribute: false,
          ariaHidden: null,
          inert: false,
          visibleInLayout: index < 3
        }))
      }]
    }
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].severity, "medium");
  assert.equal(findings[0].evidence.expectedActiveCountDeclared, false);
});

test("keeps an explicit active-slide count mismatch as a confirmed failure", () => {
  const findings = evaluate("ui-ux.carousel-single-active-slide", {
    layoutIntegrity: {
      carouselMetrics: [{
        selector: "#contracted-carousel",
        slidesDeclared: 4,
        expectedActiveCount: 1,
        expectedActiveCountDeclared: true,
        activeCount: 2,
        hiddenButVisibleCount: 0,
        visibleButNotCurrentCount: 0,
        states: []
      }]
    }
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, "failure");
  assert.equal(findings[0].severity, "high");
});

test("accepts balanced desktop columns and a full-width mobile stack", () => {
  const metrics = [{
    selector: "#feature",
    mediaVisible: true,
    copyVisible: true,
    expectedDesktopDirection: "columns",
    expectedMobileDirection: "stack",
    actualDirection: "columns",
    rootWidthPx: 1100,
    rootHeightPx: 420,
    mediaWidthPx: 506,
    copyWidthPx: 594,
    mediaCopyWidthRatio: 0.852,
    topDeltaPx: 2
  }];
  assert.equal(evaluate("ui-ux.layout-pair-balance", {
    viewport: { width: 1366, height: 768 },
    layoutIntegrity: { layoutPairs: metrics }
  }).length, 0);
  assert.equal(evaluate("ui-ux.layout-pair-balance", {
    viewport: { width: 390, height: 844 },
    layoutIntegrity: { layoutPairs: [{ ...metrics[0], actualDirection: "stack", mediaCopyWidthRatio: 1 }] }
  }).length, 0);
});

test("accepts reversed media/copy order when the responsive composition axis is correct", () => {
  const pair = {
    selector: "#feature-reversed",
    mediaSelector: ".media",
    copySelector: ".copy",
    expectedDesktopDirection: "columns",
    expectedMobileDirection: "stack",
    actualDirection: "columns",
    mediaVisible: true,
    copyVisible: true,
    rootWidthPx: 1100,
    rootHeightPx: 420,
    mediaWidthPx: 506,
    copyWidthPx: 594,
    mediaCopyWidthRatio: 0.852,
    topDeltaPx: 2
  };
  assert.equal(evaluate("ui-ux.layout-pair-balance", {
    viewport: { width: 1366, height: 768 },
    layoutIntegrity: { layoutPairs: [pair] }
  }).length, 0);
});

test("flags excessive reversed column separation as a warning without rejecting the layout direction", () => {
  const findings = evaluate("ui-ux.layout-pair-balance", {
    viewport: { width: 1366, height: 768 },
    layoutIntegrity: {
      layoutPairs: [{
        selector: "#feature-reversed-wide-gap",
        mediaSelector: ".media",
        copySelector: ".copy",
        expectedDesktopDirection: "columns",
        expectedMobileDirection: "stack",
        actualDirection: "columns",
        mediaVisible: true,
        copyVisible: true,
        rootWidthPx: 1000,
        rootHeightPx: 420,
        mediaWidthPx: 360,
        copyWidthPx: 360,
        mediaCopyWidthRatio: 1,
        mediaCopyGapPx: 160,
        topDeltaPx: 2
      }]
    }
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].evidence.reason, "column-gap");
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].severity, "medium");
  assert.equal(findings[0].evidence.mediaCopyGapPx, 160);
  assert.equal(findings[0].evidence.columnGapLimitPx, 100);
});

test("keeps severe typography findings high rather than critical", () => {
  const findings = evaluate("ui-ux.minimum-readable-typography", {
    viewport: { width: 390, height: 844 },
    layoutIntegrity: {
      typographyMetrics: [
        { selector: ".tiny-supporting-copy", tagName: "small", category: "secondary", fontSizePx: 10, minimumFontSizePx: 12, text: "Supporting information" },
        { selector: ".slightly-small-copy", tagName: "p", category: "body", fontSizePx: 13, minimumFontSizePx: 14, text: "Body copy" }
      ]
    }
  });
  assert.equal(findings.length, 2);
  assert.equal(findings[0].severity, "high");
  assert.equal(findings[1].severity, "medium");
  assert.equal(findings[0].evidence.deficitPx, 2);
});


const evaluateUiUx = (id, context) => {
  const rule = uiUxRules.find((item) => item.id === id);
  assert.ok(rule, "expected UI/UX rule to exist: " + id);
  return rule.evaluate(context);
};

test("heuristic text size, whitespace and target-size findings are warnings", () => {
  const tinyText = evaluateUiUx("ui-ux.tiny-text", {
    textElements: [{ selector: "#caption", visible: true, fontSize: 12 }]
  });
  const emptySpace = evaluateUiUx("ui-ux.oversized-empty-space", {
    verticalGaps: [{ selector: "#next", previousSelector: "#previous", visible: true, height: 200 }]
  });
  const smallTarget = evaluateUiUx("ui-ux.small-interactive-target", {
    interactiveElements: [{ selector: "#icon-button", visible: true, width: 18, height: 18 }]
  });
  assert.equal(tinyText[0].classification, "warning");
  assert.equal(emptySpace[0].classification, "warning");
  assert.equal(smallTarget[0].classification, "warning");
});

test("interactive overlap is a failure only when hit testing confirms obstruction", () => {
  const overlap = {
    selectorA: "#menu",
    selectorB: "#action",
    overlapPercentOfSmallerTarget: 30,
    blockedSampleRatio: 0,
    sampleCount: 5
  };
  const geometricOnly = evaluateUiUx("ui-ux.interactive-overlap", {
    interactiveOverlaps: [overlap]
  });
  const partialHitTest = evaluateUiUx("ui-ux.interactive-overlap", {
    interactiveOverlaps: [{ ...overlap, blockedSelector: "#action", blockingSelector: "#menu", blockedSampleRatio: 0.2 }]
  });
  const obstructed = evaluateUiUx("ui-ux.interactive-overlap", {
    interactiveOverlaps: [{ ...overlap, blockedSelector: "#action", blockingSelector: "#menu", blockedSampleRatio: 0.8 }]
  });
  const incompleteHitTest = evaluateUiUx("ui-ux.interactive-overlap", {
    interactiveOverlaps: [{
      ...overlap,
      blockedSelector: "#action",
      blockingSelector: "#menu",
      blockedSampleRatio: 1,
      sampleCount: 1
    }]
  });
  const missingSampleCount = evaluateUiUx("ui-ux.interactive-overlap", {
    interactiveOverlaps: [{
      ...overlap,
      blockedSelector: "#action",
      blockingSelector: "#menu",
      blockedSampleRatio: 1,
      sampleCount: undefined
    }]
  });
  assert.equal(geometricOnly[0].classification, "warning");
  assert.equal(partialHitTest[0].classification, "warning");
  assert.equal(obstructed[0].classification, "failure");
  assert.equal(incompleteHitTest[0].classification, "warning");
  assert.equal(missingSampleCount[0].classification, "warning");
});

test("language phrase matching is a warning while a measured direction mismatch is a failure", () => {
  const phrase = evaluate("ui-ux.localization-opposite-language", {
    localizationAudit: {
      status: "checked",
      languageSource: "option",
      findings: [{
        selector: "#button",
        detectedLanguage: "en",
        expectedLanguage: "es",
        marker: "sign in",
        text: "Sign in",
        attribute: "text",
        control: true
      }]
    }
  });
  const direction = evaluate("ui-ux.localization-direction", {
    localizationAudit: {
      directionAudit: {
        status: "review-required",
        expected: "rtl",
        computed: "ltr",
        declared: null
      }
    }
  });
  assert.equal(phrase[0].classification, "warning");
  assert.equal(direction[0].classification, "failure");
});

test("ordinary text clipping is a failure, but intentional ellipsis is a warning", () => {
  const ordinary = evaluate("ui-ux.clipped-text", {
    layoutIntegrity: {
      clippedText: [{
        selector: "#body-copy",
        tagName: "p",
        text: "Some clipped content",
        clippedVertically: true,
        clippedHorizontally: false,
        overflowY: "hidden"
      }]
    }
  });
  const intentional = evaluate("ui-ux.clipped-text", {
    layoutIntegrity: {
      clippedText: [{
        selector: "#preview",
        tagName: "p",
        text: "A deliberately clamped preview",
        clippedVertically: true,
        clippedHorizontally: false,
        overflowY: "hidden",
        textOverflow: "ellipsis"
      }]
    }
  });
  assert.equal(ordinary[0].classification, "failure");
  assert.equal(intentional[0].classification, "warning");
});

test("ancestor clipping and wrong responsive direction remain confirmed failures", () => {
  const clipping = evaluate("ui-ux.ancestor-clipping", {
    layoutIntegrity: {
      clippedByAncestor: [{
        selector: "#submit",
        ancestorSelector: ".panel",
        tagName: "button",
        control: true,
        clippedEdges: ["right"]
      }]
    }
  });
  const direction = evaluate("ui-ux.layout-pair-balance", {
    viewport: { width: 1366, height: 768 },
    layoutIntegrity: {
      layoutPairs: [{
        selector: "#hero",
        mediaVisible: true,
        copyVisible: true,
        expectedDesktopDirection: "columns",
        expectedMobileDirection: "stack",
        actualDirection: "overlap-or-gapped",
        mediaCopyWidthRatio: 1,
        rootHeightPx: 400
      }]
    }
  });
  assert.equal(clipping[0].classification, "failure");
  assert.equal(direction[0].classification, "failure");
});

test("measured contrast violations remain failures and theme drift remains a warning", () => {
  const contrast = themeContrastRules.find((item) => item.id === "ui-ux.theme-contrast").evaluate({
    contrastAnalysis: [{
      status: "measured",
      passed: false,
      contrastRatio: 2.1,
      requiredRatio: 4.5,
      kind: "text",
      selector: "#text"
    }]
  });
  const drift = themeContrastRules.find((item) => item.id === "ui-ux.theme-transition-drift").evaluate({
    themeTransitionAudit: {
      enabled: true,
      restoredStable: false,
      changedTokens: ["--surface"]
    }
  });
  assert.equal(contrast[0].classification, "failure");
  assert.equal(drift[0].classification, "warning");
});


test("inferred media/copy layouts warn on narrow mobile copy without requiring data-qa annotations", () => {
  const findings = evaluate("ui-ux.inferred-media-copy-integrity", {
    viewport: { width: 390, height: 844 },
    layoutIntegrity: {
      inferredLayoutPairs: [{
        selector: "main section.feature",
        mediaSelector: ".feature-media",
        copySelector: ".feature-copy",
        inferenceMode: "semantic-sibling-geometry",
        confidence: 0.78,
        actualDirection: "columns",
        narrowCopyLikely: true,
        copyTextLength: 120,
        rootWidthPx: 390,
        rootHeightPx: 220,
        mediaWidthPx: 270,
        copyWidthPx: 120,
        mediaCopyWidthRatio: 2.25,
        overlapRatio: 0,
        mediaPosition: "static",
        copyPosition: "static"
      }]
    }
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, "UIUX-017-1-1");
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].severity, "low");
  assert.equal(findings[0].evidence.inferenceMode, "semantic-sibling-geometry");
  assert.match(findings[0].recommendation, /stacked layout/i);
});

test("inferred layout audit does not warn on a full-width stack or an intentional absolute overlay", () => {
  const stacked = evaluate("ui-ux.inferred-media-copy-integrity", {
    viewport: { width: 390, height: 844 },
    layoutIntegrity: {
      inferredLayoutPairs: [{
        selector: "main section.feature",
        actualDirection: "stack",
        narrowCopyLikely: false,
        overlapRatio: 0,
        mediaPosition: "static",
        copyPosition: "static"
      }]
    }
  });
  const overlay = evaluate("ui-ux.inferred-media-copy-integrity", {
    viewport: { width: 1366, height: 900 },
    layoutIntegrity: {
      inferredLayoutPairs: [{
        selector: "main section.hero",
        actualDirection: "overlap",
        overlapRatio: 0.4,
        narrowCopyLikely: false,
        mediaPosition: "static",
        copyPosition: "absolute"
      }]
    }
  });
  assert.equal(stacked.length, 0);
  assert.equal(overlay.length, 0);
});

test("inferred geometric overlap remains a warning rather than a confirmed failure", () => {
  const findings = evaluate("ui-ux.inferred-media-copy-integrity", {
    viewport: { width: 1280, height: 800 },
    layoutIntegrity: {
      inferredLayoutPairs: [{
        selector: "#feature",
        inferenceMode: "semantic-sibling-geometry",
        confidence: 0.78,
        actualDirection: "overlap",
        overlapRatio: 0.2,
        narrowCopyLikely: false,
        mediaPosition: "static",
        copyPosition: "static",
        rootWidthPx: 1000,
        rootHeightPx: 300,
        mediaWidthPx: 600,
        copyWidthPx: 500
      }]
    }
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].severity, "medium");
  assert.equal(findings[0].evidence.reason, "media-copy-overlap");
});


test("reports broken visible images, warns on stretched assets, and keeps unsettled resources inconclusive", () => {
  const rule = layoutIntegrityRules.find((item) => item.id === "ui-ux.media-resource-integrity");
  assert.ok(rule);
  const findings = rule.evaluate({
    visualReadiness: {
      status: "incomplete", fontsReady: false, timedOut: true,
      visibleImages: 3, measuredImages: 3, pendingImages: 1, truncated: false,
      images: [
        { selector: "#broken-product", status: "broken", sourcePresent: true,
          naturalWidth: 0, naturalHeight: 0, renderedWidth: 240, renderedHeight: 240 },
        { selector: "#stretched-product", status: "loaded", sourcePresent: true,
          naturalWidth: 100, naturalHeight: 50, renderedWidth: 240, renderedHeight: 240,
          objectFit: "fill", aspectRatioScale: 2.4, distorted: true },
        { selector: "#pending-product", status: "pending", sourcePresent: true,
          naturalWidth: 0, naturalHeight: 0, renderedWidth: 240, renderedHeight: 160 }
      ]
    }
  });
  const broken = findings.find((item) => item.id === "UIUX-018-1");
  const distorted = findings.find((item) => item.id === "UIUX-019-2");
  const incomplete = findings.find((item) => item.id === "UIUX-020");
  assert.equal(broken.classification, "failure");
  assert.equal(broken.severity, "high");
  assert.equal(distorted.classification, "warning");
  assert.equal(incomplete.classification, "inconclusive");
});

test("does not flag loaded, proportionally rendered, empty or intentionally contained images", () => {
  const rule = layoutIntegrityRules.find((item) => item.id === "ui-ux.media-resource-integrity");
  const findings = rule.evaluate({
    visualReadiness: {
      status: "ready", fontsReady: true, pendingImages: 0, truncated: false,
      images: [
        { selector: "#proportional", status: "loaded", sourcePresent: true,
          naturalWidth: 400, naturalHeight: 200, renderedWidth: 200, renderedHeight: 100,
          objectFit: "fill", aspectRatioScale: 1, distorted: false },
        { selector: "#contained", status: "loaded", sourcePresent: true,
          naturalWidth: 400, naturalHeight: 200, renderedWidth: 100, renderedHeight: 100,
          objectFit: "contain", aspectRatioScale: 2, distorted: false },
        { selector: "#empty-placeholder", status: "empty", sourcePresent: false,
          naturalWidth: 0, naturalHeight: 0, renderedWidth: 0, renderedHeight: 0 }
      ]
    }
  });
  assert.deepEqual(findings, []);
});


test("reports document-level horizontal overflow with bounded offender evidence", () => {
  const findings = evaluate("ui-ux.viewport-horizontal-overflow", {
    viewport: { width: 390, height: 844 },
    layoutIntegrity: {
      viewportOverflow: {
        viewportWidthPx: 390, documentScrollWidthPx: 560, bodyScrollWidthPx: 560,
        horizontalOverflowPx: 170, hasHorizontalOverflow: true,
        offenderCount: 1, scanTruncated: false,
        offenders: [{ selector: "#wide-panel", leftExcessPx: 0, rightExcessPx: 170, widthPx: 560, position: "static" }]
      }
    }
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, "UIUX-021");
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].severity, "high");
  assert.equal(findings[0].location, "#wide-panel");
  assert.equal(findings[0].evidence.horizontalOverflowPx, 170);
});

test("does not report a page overflow when the viewport geometry is within bounds", () => {
  assert.deepEqual(evaluate("ui-ux.viewport-horizontal-overflow", {
    viewport: { width: 390, height: 844 },
    layoutIntegrity: {
      viewportOverflow: {
        viewportWidthPx: 390, documentScrollWidthPx: 390, bodyScrollWidthPx: 390,
        horizontalOverflowPx: 0, hasHorizontalOverflow: false, offenders: []
      }
    }
  }), []);
});

test("does not infer a horizontal page overflow from missing overflow evidence", () => {
  assert.deepEqual(evaluate("ui-ux.viewport-horizontal-overflow", {
    viewport: { width: 390, height: 844 }, layoutIntegrity: {}
  }), []);
});


test("uses effective rendered font size and viewport-specific readability thresholds", () => {
  const scaled = evaluate("ui-ux.minimum-readable-typography", {
    viewport: { width: 390, height: 844 },
    layoutIntegrity: { typographyMetrics: [{
      selector: ".scaled-copy", tagName: "p", category: "body",
      fontSizePx: 16, visualScale: 0.75, effectiveFontSizePx: 12,
      minimumFontSizePx: 14, viewportWidthPx: 390, text: "Readable body copy"
    }] }
  });
  assert.equal(scaled.length, 1);
  assert.equal(scaled[0].evidence.fontSizePx, 16);
  assert.equal(scaled[0].evidence.effectiveFontSizePx, 12);
  assert.equal(scaled[0].evidence.visualScale, 0.75);
  assert.equal(scaled[0].evidence.minimumFontSizePx, 14);

  const tablet = evaluate("ui-ux.minimum-readable-typography", {
    viewport: { width: 768, height: 1024 },
    layoutIntegrity: { typographyMetrics: [{
      selector: ".tablet-copy", tagName: "p", category: "body",
      fontSizePx: 14, effectiveFontSizePx: 14, minimumFontSizePx: 15,
      viewportWidthPx: 768, text: "Tablet body copy"
    }] }
  });
  assert.equal(tablet.length, 1);
  assert.equal(tablet[0].evidence.minimumFontSizePx, 15);

  const desktop = evaluate("ui-ux.minimum-readable-typography", {
    viewport: { width: 1440, height: 900 },
    layoutIntegrity: { typographyMetrics: [{
      selector: ".desktop-copy", tagName: "p", category: "body",
      fontSizePx: 15, effectiveFontSizePx: 15, minimumFontSizePx: 16,
      viewportWidthPx: 1440, text: "Desktop body copy"
    }] }
  });
  assert.equal(desktop.length, 1);
  assert.equal(desktop[0].evidence.minimumFontSizePx, 16);
});

test("does not flag text meeting its effective size or compact secondary metadata", () => {
  const findings = evaluate("ui-ux.minimum-readable-typography", {
    viewport: { width: 390, height: 844 },
    layoutIntegrity: { typographyMetrics: [
      { selector: ".body", category: "body", fontSizePx: 14, effectiveFontSizePx: 14, minimumFontSizePx: 14, text: "Body copy" },
      { selector: ".metadata", category: "secondary", fontSizePx: 12, effectiveFontSizePx: 12, minimumFontSizePx: 12, text: "SKU 1234" }
    ] }
  });
  assert.equal(findings.length, 0);
});

test("flags forced word splitting in body copy and interactive controls with different severity", () => {
  const body = evaluate("ui-ux.broken-word-wrapping", {
    layoutIntegrity: {
      wordWrapMetrics: [{
        selector: ".body-copy", text: "supercalifragilistic", tokenLength: 20,
        lineCount: 4, fragmentCount: 4, wordBreak: "break-all",
        overflowWrap: "normal", fontSizePx: 16, control: false
      }]
    }
  });
  assert.equal(body.length, 1);
  assert.equal(body[0].id, "UIUX-022-1");
  assert.equal(body[0].classification, "warning");
  assert.equal(body[0].severity, "medium");

  const button = evaluate("ui-ux.broken-word-wrapping", {
    layoutIntegrity: {
      wordWrapMetrics: [{
        selector: "#submit", text: "continueShopping", tokenLength: 17,
        lineCount: 5, fragmentCount: 5, wordBreak: "break-all",
        overflowWrap: "normal", fontSizePx: 16, control: true
      }]
    }
  });
  assert.equal(button[0].classification, "failure");
  assert.equal(button[0].severity, "high");
  assert.match(button[0].recommendation, /word-break/i);
});

test("flags compressed button labels but does not flag normal or icon-only controls", () => {
  const findings = evaluate("ui-ux.narrow-interactive-labels", {
    layoutIntegrity: {
      buttonLabelMetrics: [{
        selector: "#tiny-action", text: "Continue shopping", textLength: 18,
        widthPx: 30, heightPx: 52, contentWidthPx: 22,
        fontSizePx: 16, lineCount: 4, horizontalExcessPx: 0,
        splitWordCount: 1, widthTooNarrow: true,
        wrappingTooDeep: true, clippedLabel: false
      }]
    }
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, "UIUX-023-1");
  assert.equal(findings[0].classification, "failure");
  assert.equal(findings[0].severity, "high");
  assert.equal(findings[0].evidence.contentWidthPx, 22);

  assert.deepEqual(evaluate("ui-ux.narrow-interactive-labels", {
    layoutIntegrity: { buttonLabelMetrics: [] }
  }), []);
});

test("moderately narrow labels are warnings and do not become automatic failures", () => {
  const findings = evaluate("ui-ux.narrow-interactive-labels", {
    layoutIntegrity: {
      buttonLabelMetrics: [{
        selector: "#two-line-action", text: "Continue shopping", textLength: 18,
        widthPx: 64, heightPx: 48, contentWidthPx: 40,
        fontSizePx: 16, lineCount: 2, horizontalExcessPx: 0,
        splitWordCount: 0, widthTooNarrow: true,
        wrappingTooDeep: false, clippedLabel: false
      }]
    }
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].severity, "medium");
});

test("card surface contrast remains an advisory warning rather than a WCAG component failure", () => {
  const rule = themeContrastRules.find((item) => item.id === "ui-ux.theme-contrast");
  assert.ok(rule);
  const findings = rule.evaluate({
    contrastAnalysis: [{
      status: "measured",
      passed: false,
      contrastRatio: 1.2,
      requiredRatio: 3,
      kind: "surface-fill",
      componentPart: "surface",
      selector: ".product-card"
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].severity, "low");
  assert.equal(findings[0].evidence.standard, "advisory-surface-separation");
  assert.match(findings[0].description, /not a WCAG failure/i);
});

test("a low-contrast control fill is advisory when its visible boundary passes", () => {
  const rule = themeContrastRules.find((item) => item.id === "ui-ux.theme-contrast");
  assert.ok(rule);
  const findings = rule.evaluate({
    contrastAnalysis: [
      {
        status: "measured", passed: false, contrastRatio: 1.4, requiredRatio: 3,
        kind: "component-fill", selector: "#outlined-button", state: "default"
      },
      {
        status: "measured", passed: true, contrastRatio: 12.6, requiredRatio: 3,
        kind: "component-boundary", componentPart: "top,right,bottom,left",
        selector: "#outlined-button", state: "default"
      }
    ]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].severity, "low");
  assert.equal(findings[0].evidence.standard, "advisory-control-fill-with-passing-boundary");
  assert.equal(findings[0].evidence.visibleBoundaryPasses, true);
  assert.match(findings[0].description, /does not by itself indicate a WCAG failure/i);
});

test("a low-contrast control fill remains a WCAG failure when no visible boundary passes", () => {
  const rule = themeContrastRules.find((item) => item.id === "ui-ux.theme-contrast");
  assert.ok(rule);
  const findings = rule.evaluate({
    contrastAnalysis: [{
      status: "measured", passed: false, contrastRatio: 1.4, requiredRatio: 3,
      kind: "component-fill", selector: "#unoutlined-button", state: "default"
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, "failure");
  assert.equal(findings[0].evidence.standard, "WCAG 1.4.11");
  assert.equal(findings[0].evidence.visibleBoundaryPasses, false);
});
