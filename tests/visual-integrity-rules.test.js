import test from "node:test";
import assert from "node:assert/strict";
import { layoutIntegrityRules } from "../src/specialists/ui-ux/layout-integrity.js";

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
  assert.equal(findings[0].evidence.activeCount, 3);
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
