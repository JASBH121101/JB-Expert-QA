import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { adminInterfaceRules } from "../src/specialists/ui-ux/admin-interface.js";

function evaluate(ruleId, adminInterfaceMetrics, viewport = { width: 1365, height: 900 }) {
  const rule = adminInterfaceRules.find((item) => item.id === ruleId);
  assert.ok(rule, "expected administrative interface rule " + ruleId);
  return rule.evaluate({ viewport, adminInterfaceMetrics });
}

test("administrative form recommendations are evidence-backed and observations do not masquerade as failures", () => {
  const findings = evaluate("ui-ux.admin-form-information-architecture", {
    forms: [{
      selector: "#product-form",
      fieldCount: 12,
      sectionCount: 0,
      actionCount: 2
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, "UIADMIN-002-1");
  assert.equal(findings[0].severity, "info");
  assert.equal(findings[0].classification, "observation");
  assert.match(findings[0].recommendation, /task-oriented sections/);
});

test("unlabeled fields in administrative forms produce a measurable warning", () => {
  const findings = evaluate("ui-ux.admin-form-label-coverage", {
    viewport: { width: 390, height: 844 },
    forms: [{
      selector: "#product-form",
      fieldCount: 4,
      unlabeledFields: [
        { selector: "#sku", type: "text", required: true, hasPlaceholder: true },
        { selector: "#cost", type: "number", required: false, hasPlaceholder: false }
      ]
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, "UIADMIN-001-1");
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].evidence.unlabeledRatio, 0.5);
  assert.equal(findings[0].evidence.fields[0].hasPlaceholder, true);
});

test("unlabeled administrative actions are reported with actionable guidance", () => {
  const findings = evaluate("ui-ux.admin-form-actions", {
    forms: [{
      selector: "#supplier-form",
      actionCount: 2,
      unlabeledActions: ["button.icon-only"]
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, "medium");
  assert.match(findings[0].recommendation, /accessible name/);
});

test("KPI cards without a label or value are warned; trend suggestions remain informational", () => {
  const invalid = evaluate("ui-ux.admin-dashboard-kpi-labels", {
    kpiCards: [{
      selector: "#kpi-sales",
      labelPresent: false,
      valuePresent: true,
      explicit: true,
      textLength: 8
    }]
  });
  assert.equal(invalid.length, 1);
  assert.equal(invalid[0].classification, "warning");

  const trend = evaluate("ui-ux.admin-dashboard-trend-context", {
    viewport: { width: 1440, height: 900 },
    kpiCards: [
      { selector: "#a", trendContextPresent: false },
      { selector: "#b", trendContextPresent: false },
      { selector: "#c", trendContextPresent: false }
    ]
  });
  assert.equal(trend.length, 1);
  assert.equal(trend[0].classification, "observation");
  assert.equal(trend[0].severity, "info");

  const partialTrend = evaluate("ui-ux.admin-dashboard-trend-context", {
    kpiCards: [
      { selector: "#a", trendContextPresent: true },
      { selector: "#b", trendContextPresent: false },
      { selector: "#c", trendContextPresent: false }
    ]
  });
  assert.equal(partialTrend.length, 1);
  assert.match(partialTrend[0].description, /2 of 3/);
  assert.deepEqual(partialTrend[0].evidence.sampledCards, ["#b", "#c"]);
});

test("large data tables produce workflow and column-density opportunities only", () => {
  const metrics = {
    tables: [{
      selector: "#orders",
      rowCount: 45,
      columnCount: 11,
      hasSearch: false,
      hasFilter: false,
      hasPagination: false,
      widthPx: 1200,
      scrollWidthPx: 1400,
      clientWidthPx: 1200
    }]
  };
  const workflow = evaluate("ui-ux.admin-table-workflow-tools", metrics);
  const density = evaluate("ui-ux.admin-table-density", metrics);
  assert.equal(workflow.length, 1);
  assert.equal(density.length, 1);
  assert.equal(workflow[0].classification, "observation");
  assert.equal(density[0].classification, "observation");
  assert.match(workflow[0].recommendation, /server-side pagination/);
  assert.match(density[0].recommendation, /column chooser/);
});

test("clean forms, labeled metrics, and manageable tables do not create administrative findings", () => {
  const clean = {
    forms: [{
      selector: "#clean-form",
      fieldCount: 4,
      unlabeledFields: [],
      sectionCount: 2,
      actionCount: 2,
      unlabeledActions: []
    }],
    kpiCards: [
      { selector: "#k1", labelPresent: true, valuePresent: true, trendContextPresent: true },
      { selector: "#k2", labelPresent: true, valuePresent: true, trendContextPresent: true }
    ],
    tables: [{
      selector: "#small-table",
      rowCount: 12,
      columnCount: 5,
      hasSearch: true,
      hasFilter: true,
      hasPagination: true
    }]
  };
  for (const rule of adminInterfaceRules) {
    assert.deepEqual(rule.evaluate({ adminInterfaceMetrics: clean }), [], rule.id);
  }
});

test("bounded administrative interface collection reports truncation as inconclusive", () => {
  const findings = evaluate("ui-ux.admin-scan-completeness", {
    status: "truncated",
    formCount: 80,
    fieldsMeasured: 800,
    actionsMeasured: 500,
    kpiCardCount: 120,
    tableCount: 60,
    scanLimits: { maxForms: 80, maxFields: 800 }
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, "inconclusive");
  assert.equal(findings[0].severity, "low");
});

test("administrative interface rules are registered through the UI/UX specialist", async () => {
  const { uiUxRules } = await import("../src/specialists/index.js");
  const registered = new Set(uiUxRules.map((rule) => rule.id));
  for (const rule of adminInterfaceRules) assert.equal(registered.has(rule.id), true, rule.id);
});

test("Playwright collector measures a form, KPI cards, and a dense data table", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
    const rows = Array.from({ length: 35 }, (_, index) =>
      "<tr>" + Array.from({ length: 10 }, (_item, column) =>
        "<td>R" + (index + 1) + " C" + (column + 1) + "</td>"
      ).join("") + "</tr>"
    ).join("");
    await page.setContent(`
      <style>
        body { font: 16px Arial, sans-serif; padding: 20px; }
        input { display: block; width: 220px; height: 38px; margin: 8px 0; }
        button { width: 100px; height: 40px; }
        .kpi-card { display: inline-flex; flex-direction: column; padding: 12px; width: 150px; border: 1px solid #ddd; }
        table { border-collapse: collapse; }
        td { border: 1px solid #ddd; padding: 4px; }
      </style>
      <form id="long-form">
        <label for="known">Known field</label><input id="known">
        <input id="missing-one" placeholder="SKU">
        <input id="missing-two">
        <input id="field-4"><input id="field-5"><input id="field-6">
        <input id="field-7"><input id="field-8"><input id="field-9"><input id="field-10">
        <button type="button" id="unnamed-action"></button>
      </form>
      <section aria-label="Dashboard">
        <article class="kpi-card" id="kpi-sales"><h3>Sales</h3><strong>$4,200</strong></article>
        <article class="kpi-card" id="kpi-orders"><h3>Orders</h3><strong>120</strong></article>
        <article class="kpi-card" id="kpi-stock"><h3>Stock</h3><strong>75</strong></article>
      </section>
      <section class="data-table-container">
        <table id="orders"><thead><tr>${Array.from({length:10},(_,i)=>"<th>Column "+i+"</th>").join("")}</tr></thead>
        <tbody>${rows}</tbody></table>
      </section>
    `);
    const { collectAdminInterfaceMetrics } = await import("../src/adapters/playwright/admin-interface.js");
    const metrics = await collectAdminInterfaceMetrics(page);
    assert.equal(metrics.status, "measured");
    assert.equal(metrics.formCount, 1);
    assert.equal(metrics.forms[0].fieldCount, 10);
    assert.ok(metrics.forms[0].unlabeledFieldCount >= 9);
    assert.equal(metrics.forms[0].unlabeledActions.length, 1);
    assert.equal(metrics.kpiCardCount, 3);
    assert.ok(metrics.kpiCards.every((card) => card.labelPresent && card.valuePresent));
    assert.equal(metrics.tableCount, 1);
    assert.equal(metrics.tables[0].rowCount, 35);
    assert.equal(metrics.tables[0].columnCount, 10);

    const findings = adminInterfaceRules.flatMap((rule) => rule.evaluate({ adminInterfaceMetrics: metrics }));
    assert.ok(findings.some((finding) => finding.id.startsWith("UIADMIN-001-")));
    assert.ok(findings.some((finding) => finding.id.startsWith("UIADMIN-002-")));
    assert.ok(findings.some((finding) => finding.id.startsWith("UIADMIN-003-")));
    assert.ok(findings.some((finding) => finding.id === "UIADMIN-005"));
    assert.ok(findings.some((finding) => finding.id.startsWith("UIADMIN-006-")));
    assert.ok(findings.some((finding) => finding.id.startsWith("UIADMIN-007-")));
  } finally {
    await browser.close();
  }
});

test("collector preserves total issue counts while bounding report samples", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
    await page.setContent(`
      <form id="bulk-form">
        ${Array.from({ length: 25 }, (_, index) => "<input id='field-" + index + "'>")}
        ${Array.from({ length: 25 }, (_, index) => "<button type='button' id='action-" + index + "'></button>")}
      </form>
    `);
    const { collectAdminInterfaceMetrics } = await import("../src/adapters/playwright/admin-interface.js");
    const metrics = await collectAdminInterfaceMetrics(page);
    assert.equal(metrics.status, "measured");
    assert.equal(metrics.forms[0].unlabeledFieldCount, 25);
    assert.equal(metrics.forms[0].unlabeledFields.length, 20);
    assert.equal(metrics.forms[0].unlabeledActionCount, 25);
    assert.equal(metrics.forms[0].unlabeledActions.length, 12);
  } finally {
    await browser.close();
  }
});

test("collector omits dynamic record identifiers from evidence selectors", async () => {
  const { collectAdminInterfaceMetrics } = await import("../src/adapters/playwright/admin-interface.js");
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(
      '<form id="user-987654321" data-testid="account-987654321">' +
      '<input id="email-user-987654321" type="text">' +
      '</form>'
    );
    const metrics = await collectAdminInterfaceMetrics(page);
    assert.equal(metrics.forms[0].selector, "form");
    assert.equal(metrics.forms[0].unlabeledFields[0].selector, "input");
    const serialized = JSON.stringify(metrics);
    assert.equal(serialized.includes("987654321"), false,
      "numeric record-like identifiers must not be copied into report evidence");
    await page.close();
  } finally {
    await browser.close();
  }
});

test("administrative interface collector rejects an invalid page", async () => {
  const { collectAdminInterfaceMetrics } = await import("../src/adapters/playwright/admin-interface.js");
  await assert.rejects(collectAdminInterfaceMetrics(null), /requires a Playwright page/);
});


test("overlapping form controls are classified as a concrete layout failure", () => {
  const findings = evaluate("ui-ux.admin-form-field-overlap", {
    viewport: { width: 390, height: 844 },
    forms: [{
      selector: "#bad-form",
      fieldGeometryCount: 2,
      overlapPairs: [{
        firstSelector: "#field-a",
        secondSelector: "#field-b",
        overlapWidthPx: 70,
        overlapHeightPx: 30,
        overlapRatio: 0.24
      }]
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, "UIADMIN-009-1");
  assert.equal(findings[0].classification, "failure");
  assert.equal(findings[0].evidence.overlapPairs[0].secondSelector, "#field-b");
});

test("uneven dashboard KPI card dimensions produce a measured warning", () => {
  const findings = evaluate("ui-ux.admin-dashboard-card-sizing", {
    viewport: { width: 1440, height: 900 },
    kpiCardGroups: [{
      selector: ".dashboard-grid",
      cardCount: 2,
      sizeAnomalies: [{
        selector: "#kpi-tall",
        widthPx: 190,
        heightPx: 132,
        medianWidthPx: 190,
        medianHeightPx: 80,
        widthRatio: 1,
        heightRatio: 1.65,
        reason: "height-outlier",
        peerCount: 1
      }]
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, "UIADMIN-010-1-1");
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].evidence.heightRatio, 1.65);
});

test("tables clipped by hidden overflow are classified as failures", () => {
  const findings = evaluate("ui-ux.admin-table-horizontal-clipping", {
    viewport: { width: 390, height: 844 },
    tables: [{
      selector: "#orders",
      containerSelector: ".table-container",
      containerWidthPx: 300,
      containerScrollWidthPx: 540,
      containerClientWidthPx: 300,
      containerOverflowX: "hidden",
      containerClippedHorizontally: true
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, "UIADMIN-011-1");
  assert.equal(findings[0].classification, "failure");
  assert.equal(findings[0].evidence.containerScrollWidthPx, 540);
});

test("Playwright collector measures form overlap, KPI card sizing and table clipping", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
    await page.setContent(String.raw`
      <style>
        * { box-sizing: border-box; }
        body { margin: 0; padding: 20px; }
        #overlap-form { position: relative; width: 420px; height: 130px; }
        #field-a { position: absolute; left: 20px; top: 20px; width: 200px; height: 42px; }
        #field-b { position: absolute; left: 150px; top: 30px; width: 200px; height: 42px; }
        .dashboard-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; width: 420px; }
        .kpi-card { min-width: 0; height: 80px; padding: 10px; }
        #kpi-tall { height: 132px; }
        .table-container { width: 300px; overflow: hidden; margin-top: 20px; }
        #wide-orders { width: 540px; table-layout: fixed; }
      </style>
      <form id="overlap-form">
        <input id="field-a" aria-label="Field A">
        <input id="field-b" aria-label="Field B">
      </form>
      <section class="dashboard-grid">
        <article class="kpi-card" id="kpi-normal"><h3>Orders</h3><strong>50</strong></article>
        <article class="kpi-card" id="kpi-tall"><h3>Revenue</h3><strong>900</strong></article>
      </section>
      <div class="table-container">
        <table id="wide-orders"><thead><tr><th>Order</th><th>Customer</th></tr></thead>
          <tbody><tr><td>1001</td><td>Example</td></tr></tbody></table>
      </div>
    `);
    const { collectAdminInterfaceMetrics } = await import("../src/adapters/playwright/admin-interface.js");
    const metrics = await collectAdminInterfaceMetrics(page);
    assert.ok(metrics.forms[0].overlapPairs.some((pair) =>
      pair.firstSelector === "#field-a" && pair.secondSelector === "#field-b"
    ));
    assert.ok(metrics.kpiCardGroups.some((group) =>
      group.selector === "section.dashboard-grid" &&
      group.sizeAnomalies.some((item) => item.selector === "#kpi-tall")
    ));
    assert.ok(metrics.tables[0].containerClippedHorizontally);
    const findings = adminInterfaceRules.flatMap((rule) => rule.evaluate({ adminInterfaceMetrics: metrics }));
    assert.ok(findings.some((finding) => finding.id.startsWith("UIADMIN-009-")));
    assert.ok(findings.some((finding) => finding.id.startsWith("UIADMIN-010-")));
    assert.ok(findings.some((finding) => finding.id.startsWith("UIADMIN-011-")));
  } finally {
    await browser.close();
  }
});


test("equivalent form fields with materially different dimensions produce a warning", () => {
  const findings = evaluate("ui-ux.admin-form-field-size-consistency", {
    viewport: { width: 1440, height: 900 },
    forms: [{
      selector: "#product-form",
      fieldSizeAnomalies: [{
        selector: "#sku",
        semanticType: "text",
        widthPx: 300,
        heightPx: 64,
        medianWidthPx: 140,
        medianHeightPx: 40,
        widthRatio: 2.14,
        heightRatio: 1.6,
        reason: "combined-size-outlier",
        peerCount: 2,
        sameRowPeerCount: 2
      }]
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, "UIADMIN-012-1-1");
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].evidence.semanticType, "text");
});

test("different form field types and textarea dimensions are not treated as comparable peers", () => {
  const findings = evaluate("ui-ux.admin-form-field-size-consistency", {
    viewport: { width: 1440, height: 900 },
    forms: [{
      selector: "#mixed-form",
      fieldSizeAnomalies: []
    }]
  });
  assert.deepEqual(findings, []);
});

test("Playwright collector detects inconsistent sizing among equivalent fields in a form", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
    await page.setContent(String.raw`
      <style>
        * { box-sizing: border-box; }
        body { margin: 0; padding: 20px; }
        #form-fields { display: grid; grid-template-columns: 140px 140px 300px; gap: 12px; width: 620px; }
        #sku { height: 64px; }
        #name, #code { height: 40px; }
        textarea { width: 600px; height: 120px; }
      </style>
      <form id="form-fields">
        <input id="name" type="text" aria-label="Name">
        <input id="code" type="text" aria-label="Code">
        <input id="sku" type="text" aria-label="SKU">
        <textarea id="description" aria-label="Description"></textarea>
      </form>
    `);
    const { collectAdminInterfaceMetrics } = await import("../src/adapters/playwright/admin-interface.js");
    const metrics = await collectAdminInterfaceMetrics(page);
    assert.ok(metrics.forms[0].fieldSizeAnomalies.some((item) => item.selector === "#sku"));
    const findings = adminInterfaceRules.flatMap((rule) => rule.evaluate({ adminInterfaceMetrics: metrics }));
    assert.ok(findings.some((finding) => finding.id.startsWith("UIADMIN-012-")));
  } finally {
    await browser.close();
  }
});


test("form action buttons with inconsistent heights and vertical alignment produce warnings", () => {
  const findings = evaluate("ui-ux.admin-form-action-layout", {
    viewport: { width: 1440, height: 900 },
    forms: [{
      selector: "#supplier-form",
      actionLayoutAnomalies: [{
        selector: "#save",
        widthPx: 128,
        heightPx: 62,
        medianHeightPx: 40,
        heightRatio: 1.55,
        heightOutlier: true,
        alignmentDeltaPx: 11,
        peerCenterYPx: 580,
        sameRowPeerCount: 1,
        peerCount: 1
      }]
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, "UIADMIN-013-1-1");
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].evidence.measuredHeightPx, 62);
});

test("Playwright collector measures form action button height and alignment", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
    await page.setContent([
      "<style>",
      "* { box-sizing: border-box; }",
      "#action-form { display: flex; align-items: center; gap: 12px; padding: 20px; }",
      "#save-action { height: 64px; width: 128px; }",
      "#cancel-action { height: 40px; width: 100px; }",
      "</style>",
      "<form id='action-form'>",
      "<input aria-label='Name'>",
      "<button type='button' id='save-action'>Save</button>",
      "<button type='button' id='cancel-action'>Cancel</button>",
      "</form>"
    ].join("\n"));
    const { collectAdminInterfaceMetrics } = await import("../src/adapters/playwright/admin-interface.js");
    const metrics = await collectAdminInterfaceMetrics(page);
    assert.ok(metrics.forms[0].actionLayoutAnomalies.some((item) =>
      item.selector === "#save-action" && item.heightOutlier
    ));
    const findings = adminInterfaceRules.flatMap((rule) => rule.evaluate({ adminInterfaceMetrics: metrics }));
    assert.ok(findings.some((finding) => finding.id.startsWith("UIADMIN-013-")));
  } finally {
    await browser.close();
  }
});
