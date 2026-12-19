import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { visualDesignRules } from "../src/specialists/ui-ux/visual-design.js";

function evaluate(ruleId, visualDesignMetrics, viewport = { width: 1365, height: 900 }) {
  const rule = visualDesignRules.find((item) => item.id === ruleId);
  assert.ok(rule, "expected visual design rule " + ruleId);
  return rule.evaluate({ viewport, visualDesignMetrics });
}

test("same-group component size outliers produce measured, actionable warnings", () => {
  const findings = evaluate("ui-ux.component-size-consistency", {
    status: "measured",
    viewport: { width: 390, height: 844 },
    groups: [{
      selector: ".filters",
      category: "field",
      groupKind: "inferred-container",
      componentCount: 4,
      medianWidthPx: 150,
      medianHeightPx: 42,
      sizeOutliers: [{
        selector: "#brand-filter",
        widthPx: 160,
        heightPx: 92,
        medianWidthPx: 150,
        medianHeightPx: 42,
        widthRatio: 1.07,
        heightRatio: 2.19,
        reason: "height-outlier"
      }]
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, "UIUX-022-1-1");
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].severity, "high");
  assert.match(findings[0].description, /160×92px/);
  assert.match(findings[0].recommendation, /padding/);
});

test("filter width outliers are detected relative to comparable fields", () => {
  const findings = evaluate("ui-ux.component-size-consistency", {
    status: "measured",
    viewport: { width: 1440, height: 900 },
    groups: [{
      selector: ".catalog-filters",
      category: "field",
      groupKind: "explicit-design-group",
      componentCount: 3,
      medianWidthPx: 120,
      medianHeightPx: 42,
      sizeOutliers: [{
        selector: "#search-filter",
        widthPx: 280,
        heightPx: 42,
        medianWidthPx: 120,
        medianHeightPx: 42,
        widthRatio: 2.33,
        heightRatio: 1,
        reason: "width-outlier"
      }]
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].evidence.reason, "width-outlier");
  assert.match(findings[0].recommendation, /width constraints/);
});

test("balanced component dimensions do not create findings", () => {
  assert.deepEqual(evaluate("ui-ux.component-size-consistency", {
    status: "measured",
    groups: [{
      selector: ".toolbar",
      category: "button",
      componentCount: 3,
      sizeOutliers: []
    }]
  }), []);
});

test("row alignment anomalies identify the affected control and its measured offset", () => {
  const findings = evaluate("ui-ux.component-row-alignment", {
    status: "measured",
    viewport: { width: 1440, height: 900 },
    groups: [{
      selector: ".admin-filters",
      category: "field",
      alignmentOutliers: [{
        selector: "#category",
        centerYPx: 218,
        peerCenterYPx: 204,
        deltaPx: 14,
        tolerancePx: 7,
        peerCount: 3
      }]
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].location, "#category");
  assert.equal(findings[0].evidence.deltaPx, 14);
});

test("large controls are advisory findings, not automatic design failures", () => {
  const findings = evaluate("ui-ux.oversized-control", {
    status: "measured",
    viewport: { width: 390, height: 844 },
    oversizedControls: [{
      selector: ".primary-filter",
      category: "button",
      widthPx: 330,
      heightPx: 132,
      thresholdPx: 88,
      viewportHeightPx: 844,
      viewportHeightRatio: 0.156,
      groupSelector: ".filters"
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].evidence.heightPx, 132);
  assert.match(findings[0].recommendation, /intentional large touch targets/);
});


test("stacked form columns report horizontal alignment offsets", () => {
  const findings = evaluate("ui-ux.component-column-alignment", {
    status: "measured",
    viewport: { width: 390, height: 844 },
    groups: [{
      selector: "#stacked-form",
      category: "field",
      groupKind: "explicit-design-group",
      columnAlignmentOutliers: [{
        selector: "#stack-c",
        leftPx: 34,
        peerLeftPx: 20,
        deltaPx: 14,
        tolerancePx: 10,
        peerCount: 2
      }]
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, "UIUX-026-1-1");
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].evidence.deltaPx, 14);
});

test("oversized menus are advisory while menus outside the viewport are failures", () => {
  const rule = visualDesignRules.find((item) => item.id === "ui-ux.overlay-geometry");
  assert.ok(rule);
  const oversized = rule.evaluate({
    viewport: { width: 390, height: 844 },
    visualDesignMetrics: {
      overlayMetrics: [{
        selector: "#large-menu",
        role: "menu",
        menuLike: true,
        widthPx: 180,
        heightPx: 650,
        viewportWidthPx: 390,
        viewportHeightPx: 844,
        widthRatio: 0.46,
        heightRatio: 0.77,
        areaRatio: 0.35,
        outsideViewportEdges: [],
        oversized: true
      }]
    }
  });
  assert.equal(oversized.length, 1);
  assert.equal(oversized[0].classification, "warning");

  const clipped = rule.evaluate({
    viewport: { width: 390, height: 844 },
    visualDesignMetrics: {
      overlayMetrics: [{
        selector: "#clipped-menu",
        role: "menu",
        menuLike: true,
        widthPx: 180,
        heightPx: 650,
        viewportWidthPx: 390,
        viewportHeightPx: 844,
        widthRatio: 0.46,
        heightRatio: 0.77,
        areaRatio: 0.35,
        outsideViewportEdges: ["bottom"],
        oversized: false
      }]
    }
  });
  assert.equal(clipped.length, 1);
  assert.equal(clipped[0].classification, "failure");
  assert.equal(clipped[0].evidence.outsideViewportEdges[0], "bottom");
});

test("truncated measurements are explicitly inconclusive", () => {
  const findings = evaluate("ui-ux.visual-design-scan-completeness", {
    status: "truncated",
    candidatesFound: 2600,
    componentsMeasured: 900,
    groupsMeasured: 160,
    scanLimits: { maxCandidates: 2400, maxComponents: 900, maxGroups: 160 }
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, "inconclusive");
});

test("the new design rules are registered in the UI UX specialist", async () => {
  const { uiUxRules } = await import("../src/specialists/index.js");
  const registered = new Set(uiUxRules.map((rule) => rule.id));
  for (const id of [
    "ui-ux.component-size-consistency",
    "ui-ux.component-row-alignment",
    "ui-ux.component-column-alignment",
    "ui-ux.oversized-control",
    "ui-ux.overlay-geometry",
    "ui-ux.visual-design-scan-completeness"
  ]) assert.equal(registered.has(id), true, id + " must be registered");
});

test("collector rejects an invalid Playwright page before evaluating it", async () => {
  const { collectVisualDesignMetrics } = await import("../src/adapters/playwright/visual-design.js");
  await assert.rejects(
    collectVisualDesignMetrics(null),
    /require a Playwright page/
  );
});


test("Playwright collector measures filter dimensions, row alignment and oversized controls", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.setContent(`
      <style>
        * { box-sizing: border-box; }
        body { margin: 0; padding: 20px; font: 16px sans-serif; }
        [data-qa-design-group] { display: flex; gap: 8px; }
        #filter-group { align-items: center; }
        #action-group { align-items: flex-start; margin-top: 80px; }
        input, button { width: 110px; min-width: 0; }
        input { height: 40px; }
        button { height: 40px; }
        #filter-c { height: 92px; }
        #action-c { margin-top: 14px; }
        #oversized { height: 150px; width: 260px; margin-top: 80px; }
        #stacked-form { margin-top: 80px; }
        #stacked-form input { display: block; height: 40px; width: 200px; margin-top: 12px; }
        #stack-c { margin-left: 14px; }
      </style>
      <form id="filter-group" data-qa-design-group="filters">
        <input id="filter-a" aria-label="Filter A">
        <input id="filter-b" aria-label="Filter B">
        <input id="filter-c" aria-label="Filter C">
      </form>
      <div id="action-group" data-qa-design-group="actions">
        <button id="action-a">One</button>
        <button id="action-b">Two</button>
        <button id="action-c">Three</button>
      </div>
      <form id="stacked-form" data-qa-design-group="stacked-fields">
        <input id="stack-a" aria-label="Stack A">
        <input id="stack-b" aria-label="Stack B">
        <input id="stack-c" aria-label="Stack C">
      </form>
      <section><button id="oversized">Oversized action</button></section>
      <div aria-hidden="true"><button id="hidden-behind">Hidden background control</button></div>
    `);
    const { collectVisualDesignMetrics } = await import("../src/adapters/playwright/visual-design.js");
    const metrics = await collectVisualDesignMetrics(page);
    const filterGroup = metrics.groups.find((group) => group.selector === "#filter-group");
    const actionGroup = metrics.groups.find((group) => group.selector === "#action-group");
    assert.ok(filterGroup, "filter group should be collected");
    assert.ok(filterGroup.sizeOutliers.some((item) => item.selector === "#filter-c"));
    assert.ok(actionGroup, "action group should be collected");
    assert.ok(actionGroup.alignmentOutliers.some((item) => item.selector === "#action-c"));
    assert.equal(actionGroup.alignmentOutliers.length, 1, "only the misaligned action should be reported");
    assert.ok(metrics.oversizedControls.some((item) => item.selector === "#oversized"));
    const stackedGroup = metrics.groups.find((group) => group.selector === "#stacked-form");
    assert.ok(stackedGroup?.columnAlignmentOutliers.some((item) => item.selector === "#stack-c"), JSON.stringify({ stackedGroup, allGroups: metrics.groups }, null, 2));
    assert.equal(metrics.componentsMeasured, metrics.candidatesFound - 1);
    assert.equal(metrics.status, "measured");

    await page.setContent(`
      <button id="background-action">Background action</button>
      <div role="dialog" aria-modal="true" id="active-dialog"
        style="position:fixed;inset:10px;background:white;padding:20px">
        <button id="dialog-action" style="height:40px">Dialog action</button>
      </div>
    `);
    const modalMetrics = await collectVisualDesignMetrics(page);
    assert.equal(modalMetrics.componentsMeasured, 1);
    assert.ok(modalMetrics.groups.some((group) => group.selector === "#active-dialog"));

    await page.setContent(`
      <div role="menu" id="large-menu"
        style="position:fixed;top:10px;left:10px;width:180px;height:650px;overflow:auto">
        <button role="menuitem" id="menu-action" style="height:40px">Menu action</button>
      </div>
    `);
    const menuMetrics = await collectVisualDesignMetrics(page);
    const menu = menuMetrics.overlayMetrics.find((item) => item.selector === "#large-menu");
    assert.ok(menu?.oversized, "large menu should be measured as oversized");
    const menuFinding = visualDesignRules.find((item) => item.id === "ui-ux.overlay-geometry")
      .evaluate({ viewport: menuMetrics.viewport, visualDesignMetrics: menuMetrics });
    assert.equal(menuFinding.length, 1);
    assert.equal(menuFinding[0].classification, "warning");

    await page.setContent(`
      <div role="menu" id="clipped-menu"
        style="position:fixed;top:300px;left:10px;width:180px;height:650px;overflow:auto">
        <button role="menuitem" id="clipped-menu-action">Clipped menu action</button>
      </div>
    `);
    const clippedMenuMetrics = await collectVisualDesignMetrics(page);
    assert.ok(clippedMenuMetrics.overlayMetrics.some((item) =>
      item.selector === "#clipped-menu" && item.outsideViewportEdges.includes("bottom")
    ));
  } finally {
    await browser.close();
  }
});
