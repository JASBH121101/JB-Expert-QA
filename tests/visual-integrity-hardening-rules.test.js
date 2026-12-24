import test from "node:test";
import assert from "node:assert/strict";
import { layoutIntegrityRules } from "../src/specialists/ui-ux/layout-integrity.js";
import { themeContrastRules } from "../src/specialists/ui-ux/theme-contrast.js";

const evaluate = (id, context) => {
  const rule = layoutIntegrityRules.find((item) => item.id === id);
  assert.ok(rule, "expected rule to exist: " + id);
  return rule.evaluate(context);
};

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
        kind: "component-fill", selector: "#outlined-button", componentIndex: 4, state: "default"
      },
      {
        status: "measured", passed: true, contrastRatio: 12.6, requiredRatio: 3,
        kind: "component-boundary", componentPart: "top,right,bottom,left",
        selector: "#outlined-button", componentIndex: 4, state: "default"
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
      kind: "component-fill", selector: "#unoutlined-button", componentIndex: 5, state: "default"
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, "failure");
  assert.equal(findings[0].evidence.standard, "WCAG 1.4.11");
  assert.equal(findings[0].evidence.visibleBoundaryPasses, false);
});

test("a passing boundary on another control with the same selector cannot excuse a low-contrast fill", () => {
  const rule = themeContrastRules.find((item) => item.id === "ui-ux.theme-contrast");
  assert.ok(rule);
  const findings = rule.evaluate({
    contrastAnalysis: [
      {
        status: "measured", passed: false, contrastRatio: 1.4, requiredRatio: 3,
        kind: "component-fill", selector: "button.shared", componentIndex: 2, state: "default"
      },
      {
        status: "measured", passed: true, contrastRatio: 12.6, requiredRatio: 3,
        kind: "component-boundary", componentPart: "top,right,bottom,left",
        selector: "button.shared", componentIndex: 1, state: "default"
      }
    ]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, "failure");
  assert.equal(findings[0].evidence.visibleBoundaryPasses, false);
  assert.equal(findings[0].evidence.componentIndex, 2);
});

test("a passing boundary from another interaction snapshot cannot excuse a control fill", () => {
  const rule = themeContrastRules.find((item) => item.id === "ui-ux.theme-contrast");
  assert.ok(rule);
  const findings = rule.evaluate({
    contrastAnalysis: [
      {
        status: "measured", passed: false, contrastRatio: 1.4, requiredRatio: 3,
        kind: "component-fill", selector: "button.shared", componentIndex: 1,
        state: "default", interactionState: "initial", triggerSelector: null
      },
      {
        status: "measured", passed: true, contrastRatio: 12.6, requiredRatio: 3,
        kind: "component-boundary", componentPart: "top,right,bottom,left",
        selector: "button.shared", componentIndex: 1,
        state: "default", interactionState: "hover", triggerSelector: "button.other"
      }
    ]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, "failure");
  assert.equal(findings[0].evidence.visibleBoundaryPasses, false);
});


test("flags syllable-split interactive labels caused by automatic or discretionary hyphenation", () => {
  const findings = evaluate("ui-ux.broken-word-wrapping", {
    layoutIntegrity: {
      wordWrapMetrics: [{
        selector: "#admin-menu-link", text: "configuration", tokenLength: 13,
        lineCount: 3, fragmentCount: 3, wordBreak: "normal",
        overflowWrap: "normal", hyphens: "auto", fontSizePx: 14, control: true
      }]
    }
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, "failure");
  assert.equal(findings[0].severity, "high");
  assert.equal(findings[0].evidence.hyphens, "auto");
});

test("fails fixed or sticky sidebars that extend outside the viewport or lack internal scrolling", () => {
  const findings = evaluate("ui-ux.sidebar-viewport-containment", {
    layoutIntegrity: {
      sidebarViewportMetrics: [{
        selector: "#admin-sidebar", tagName: "aside", position: "sticky",
        topPx: 280, bottomPx: 1008.5, leftPx: 0, rightPx: 260,
        widthPx: 260, heightPx: 728.5, viewportWidthPx: 1365,
        viewportHeightPx: 900, scrollY: 0, scrollHeightPx: 729,
        clientHeightPx: 729, overflowY: "hidden", maxHeight: "none",
        internalScrollAvailable: false, scrollableDescendantCount: 0,
        contentOverflowsWithoutInternalScroll: false,
        outsideViewportEdges: ["bottom"], navigationItemCount: 14
      }]
    }
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, "UIUX-029-1");
  assert.equal(findings[0].classification, "failure");
  assert.equal(findings[0].severity, "high");
  assert.deepEqual(findings[0].evidence.outsideViewportEdges, ["bottom"]);
});

test("accepts a viewport-contained sidebar when long navigation content scrolls internally", () => {
  assert.deepEqual(evaluate("ui-ux.sidebar-viewport-containment", {
    layoutIntegrity: {
      sidebarViewportMetrics: [{
        selector: "#admin-sidebar", tagName: "aside", position: "sticky",
        topPx: 0, bottomPx: 900, leftPx: 0, rightPx: 260,
        widthPx: 260, heightPx: 900, viewportWidthPx: 1365,
        viewportHeightPx: 900, scrollY: 500, scrollHeightPx: 1300,
        clientHeightPx: 900, overflowY: "auto", maxHeight: "100dvh",
        internalScrollAvailable: true, scrollableDescendantCount: 0,
        contentOverflowsWithoutInternalScroll: false,
        outsideViewportEdges: [], navigationItemCount: 30
      }]
    }
  }), []);
});

test("marks critically undersized buttons as failures and near-threshold controls as warnings", () => {
  const findings = evaluate("ui-ux.minimum-interactive-target-size", {
    layoutIntegrity: {
      interactiveTargetMetrics: [
        {
          selector: "#tiny-action", text: "Go", textLength: 2, iconOnly: false,
          widthPx: 28, heightPx: 24, minimumTargetPx: 40,
          viewportWidthPx: 1365, viewportHeightPx: 900
        },
        {
          selector: "#compact-action", text: "Save", textLength: 4, iconOnly: false,
          widthPx: 38, heightPx: 38, minimumTargetPx: 40,
          viewportWidthPx: 1365, viewportHeightPx: 900
        }
      ]
    }
  });
  assert.equal(findings.length, 2);
  assert.equal(findings[0].classification, "failure");
  assert.equal(findings[0].severity, "high");
  assert.equal(findings[1].classification, "warning");
  assert.equal(findings[1].severity, "medium");
});
