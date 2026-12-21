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
    "ui-ux.visual-design-scan-completeness",
    "ui-ux.filter-toolbar-layout"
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
        #photo-card { height: 170px; width: 260px; margin-top: 80px; }
        #photo-card img { display: block; width: 240px; height: 140px; object-fit: cover; }
        #stacked-form { display: block; margin-top: 80px; }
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
      <section><button id="photo-card" aria-label="Open product photograph">
        <img src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" alt="">
      </button></section>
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
    assert.ok(metrics.oversizedControls.some((item) => item.selector === "#oversized"),
      "large text-only actions must remain detectable");
    assert.equal(metrics.oversizedControls.some((item) => item.selector === "#photo-card"), false,
      "media-dominant image controls must not be misclassified as oversized generic actions");
    const stackedGroup = metrics.groups.find((group) => group.selector === "#stacked-form");
    assert.ok(stackedGroup?.columnAlignmentOutliers.some((item) => item.selector === "#stack-c"));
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


test("two same-purpose filters are compared even when the toolbar has only two controls", () => {
  const findings = evaluate("ui-ux.filter-toolbar-layout", {
    viewport: { width: 390, height: 844 },
    filterToolbars: [{
      selector: ".filters",
      groupKind: "inferred-toolbar",
      clipped: false,
      sizeAnomalies: [{
        selector: "#status-b",
        semanticType: "select-filter",
        widthPx: 230,
        heightPx: 42,
        medianWidthPx: 90,
        medianHeightPx: 42,
        widthRatio: 2.56,
        heightRatio: 1,
        reason: "width-outlier",
        peerCount: 1
      }],
      alignmentAnomalies: []
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, "UIUX-028-1-1");
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].evidence.peerCount, 1);
  assert.match(findings[0].recommendation, /same-purpose/);
});

test("search and select filters are not compared as equivalent controls", () => {
  const findings = evaluate("ui-ux.filter-toolbar-layout", {
    viewport: { width: 1440, height: 900 },
    filterToolbars: [{
      selector: ".filters",
      clipped: false,
      sizeAnomalies: [],
      alignmentAnomalies: []
    }]
  });
  assert.deepEqual(findings, []);
});

test("filter toolbar scan limit is exposed as an inconclusive visual-design result", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const controls = Array.from({ length: 41 }, (_, index) =>
      '<select aria-label="Status ' + index + '"><option>All</option></select>'
    ).join("");
    await page.setContent('<div class="many-filters" style="display:flex">' + controls + '</div>');
    const { collectVisualDesignMetrics } = await import("../src/adapters/playwright/visual-design.js");
    const metrics = await collectVisualDesignMetrics(page);
    assert.equal(metrics.status, "truncated");
    assert.equal(metrics.filterToolbarScan.status, "truncated");
    assert.equal(metrics.filterToolbarScan.controlsTruncated, true);
    assert.equal(metrics.filterToolbarScan.controlsMeasured, 40);
    const findings = visualDesignRules.find((item) =>
      item.id === "ui-ux.visual-design-scan-completeness"
    ).evaluate({ viewport: metrics.viewport, visualDesignMetrics: metrics });
    assert.equal(findings.length, 1);
    assert.equal(findings[0].classification, "inconclusive");
    assert.equal(findings[0].evidence.filterToolbarScan.controlsTruncated, true);
  } finally {
    await browser.close();
  }
});

test("filter toolbar clipping is a measured layout failure", () => {
  const findings = evaluate("ui-ux.filter-toolbar-layout", {
    viewport: { width: 390, height: 844 },
    filterToolbars: [{
      selector: ".filters",
      scrollWidthPx: 520,
      clientWidthPx: 360,
      overflowX: "hidden",
      clipped: true,
      outOfBoundsControls: [{ selector: "#date-filter", leftPx: 250, rightPx: 470 }],
      sizeAnomalies: [],
      alignmentAnomalies: []
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, "UIUX-030-1");
  assert.equal(findings[0].classification, "failure");
  assert.equal(findings[0].evidence.scrollWidthPx, 520);
});

test("Playwright collector inspects two-control filter toolbars without conflating search and select widths", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.setContent(String.raw`
      <style>
        * { box-sizing: border-box; }
        body { margin: 0; padding: 12px; }
        .filters { width: 340px; display: flex; gap: 8px; align-items: center; }
        .filters select { height: 42px; min-width: 0; flex-shrink: 0; }
        #status-a { width: 160px; }
        #status-b { width: 240px; }
        .wrapped-filters { width: 300px; display: flex; flex-wrap: wrap; gap: 8px; margin-top: 20px; }
        .wrapped-filters select { height: 42px; }
        #wrapped-a { width: 140px; }
        #wrapped-b { width: 220px; }
        .misaligned-filters { width: 340px; display: flex; gap: 8px; align-items: flex-start; margin-top: 20px; }
        .misaligned-filters select { width: 100px; height: 40px; }
        #misaligned-b { transform: translateY(22px); }
        .search-filters { width: 340px; display: flex; gap: 8px; margin-top: 20px; }
        .search-filters input { height: 42px; }
        .search-filters input[type="search"] { width: 240px; }
        .search-filters select { width: 92px; height: 42px; }
        .clipped-filters { width: 300px; display: flex; gap: 8px; overflow: hidden; margin-top: 20px; }
        .clipped-filters select { flex: 0 0 220px; height: 42px; }
      </style>
      <div class="filters">
        <select id="status-a" aria-label="Status one"><option>One</option></select>
        <select id="status-b" aria-label="Status two"><option>Two</option></select>
      </div>
      <div class="search-filters">
        <input type="search" aria-label="Search records">
        <select aria-label="Category filter"><option>All</option></select>
      </div>
      <div class="clipped-filters">
        <select aria-label="First clipped filter"><option>One</option></select>
        <select aria-label="Second clipped filter"><option>Two</option></select>
      </div>
      <div class="wrapped-filters">
        <select id="wrapped-a" aria-label="Wrapped status one"><option>One</option></select>
        <select id="wrapped-b" aria-label="Wrapped status two"><option>Two</option></select>
      </div>
      <div class="misaligned-filters">
        <select id="misaligned-a" aria-label="Aligned status one"><option>One</option></select>
        <select id="misaligned-b" aria-label="Misaligned status two"><option>Two</option></select>
      </div>
    `);
    const { collectVisualDesignMetrics } = await import("../src/adapters/playwright/visual-design.js");
    const metrics = await collectVisualDesignMetrics(page);
    const twoFilters = metrics.filterToolbars.find((toolbar) => toolbar.selector === "div.filters");
    assert.ok(twoFilters, "two-control filter toolbar should be collected");
    assert.equal(twoFilters.controls.find((item) => item.selector === "#status-a")?.widthPx, 160);
    assert.equal(twoFilters.controls.find((item) => item.selector === "#status-b")?.widthPx, 240);
    assert.ok(twoFilters.sizeAnomalies.some((item) => item.selector === "#status-b"));
    const searchFilters = metrics.filterToolbars.find((toolbar) => toolbar.selector === "div.search-filters");
    assert.ok(searchFilters, "search toolbar should be collected");
    assert.equal(searchFilters.sizeAnomalies.length, 0, "different semantic filter types must not be compared");
    assert.ok(twoFilters.sizeAnomalies.some((item) =>
      item.selector === "#status-b" && item.widthRatio >= 1.5
    ), "a 160px versus 240px same-purpose pair must be detected");
    const wrapped = metrics.filterToolbars.find((toolbar) => toolbar.selector === "div.wrapped-filters");
    assert.ok(wrapped, "wrapped filter toolbar should be collected");
    assert.equal(wrapped.rowCount, 2, "controls on separate visual rows should be separated");
    assert.equal(wrapped.sizeAnomalies.length, 0,
      "widths of controls on different rows must not be compared");
    const misaligned = metrics.filterToolbars.find((toolbar) => toolbar.selector === "div.misaligned-filters");
    assert.ok(misaligned, "misaligned filter toolbar should be collected");
    assert.equal(misaligned.rowCount, 1,
      "visually offset controls that still overlap must remain in the same row");
    assert.ok(misaligned.alignmentAnomalies.some((item) => item.selector === "#misaligned-b"),
      "vertical offset in a single row must be reported");
    const clipped = metrics.filterToolbars.find((toolbar) => toolbar.selector === "div.clipped-filters");
    assert.ok(clipped?.clipped, "overflow hidden with excess content should be detected");
    const rule = visualDesignRules.find((item) => item.id === "ui-ux.filter-toolbar-layout");
    const findings = rule.evaluate({ viewport: metrics.viewport, visualDesignMetrics: metrics });
    assert.ok(findings.some((item) => item.id.startsWith("UIUX-028-")));
    assert.ok(findings.some((item) => item.id.startsWith("UIUX-030-")));
  } finally {
    await browser.close();
  }
});


test("responsive filter toolbar wrapping is measured without being treated as a defect", () => {
  const findings = evaluate("ui-ux.filter-toolbar-layout", {
    viewport: { width: 390, height: 844 },
    filterToolbars: [{
      selector: ".responsive-filters",
      rowCount: 2,
      appearsSingleRow: false,
      clipped: false,
      sizeAnomalies: [],
      alignmentAnomalies: []
    }]
  });
  assert.deepEqual(findings, []);
});
test("same-purpose filter width boundary is inclusive and values below both limits stay quiet", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.setContent(String.raw`
      <style>
        .below-filter-toolbar, .boundary-filter-toolbar { display: flex; gap: 8px; }
        select { box-sizing: border-box; height: 42px; flex: none; }
        #below-a { width: 100px; } #below-b { width: 149px; }
        #boundary-a { width: 100px; } #boundary-b { width: 150px; }
      </style>
      <div class="below-filter-toolbar">
        <select id="below-a" aria-label="Status one"><option>One</option></select>
        <select id="below-b" aria-label="Status two"><option>Two</option></select>
      </div>
      <div class="boundary-filter-toolbar">
        <select id="boundary-a" aria-label="Category one"><option>One</option></select>
        <select id="boundary-b" aria-label="Category two"><option>Two</option></select>
      </div>
    `);
    const { collectVisualDesignMetrics, FILTER_TOOLBAR_GEOMETRY_THRESHOLDS } =
      await import("../src/adapters/playwright/visual-design.js");
    const metrics = await collectVisualDesignMetrics(page);
    const below = metrics.filterToolbars.find((toolbar) => toolbar.selector === "div.below-filter-toolbar");
    const boundary = metrics.filterToolbars.find((toolbar) => toolbar.selector === "div.boundary-filter-toolbar");
    assert.ok(below);
    assert.ok(boundary);
    assert.deepEqual(below.sizeAnomalies, [],
      "149px versus 100px is below the 1.5 ratio despite exceeding the pixel delta");
    assert.ok(boundary.sizeAnomalies.some((item) => item.selector === "#boundary-a" || item.selector === "#boundary-b"),
      "150px versus 100px meets the inclusive 1.5 ratio threshold");
    assert.equal(FILTER_TOOLBAR_GEOMETRY_THRESHOLDS.minWidthRatio, 1.5);
    assert.equal(FILTER_TOOLBAR_GEOMETRY_THRESHOLDS.minWidthDeltaPx, 40);
  } finally {
    await browser.close();
  }
});
