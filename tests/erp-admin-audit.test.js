import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { erpAdminRules } from "../src/specialists/ui-ux/erp-admin.js";

function evaluate(ruleId, erpAdminMetrics, viewport = { width: 1365, height: 900 }) {
  const rule = erpAdminRules.find((item) => item.id === ruleId);
  assert.ok(rule, "expected ERP/admin rule " + ruleId);
  return rule.evaluate({ viewport, erpAdminMetrics });
}

test("ERP form recommendations are evidence-backed and observations do not masquerade as failures", () => {
  const findings = evaluate("ui-ux.erp-form-information-architecture", {
    forms: [{
      selector: "#product-form",
      fieldCount: 12,
      sectionCount: 0,
      actionCount: 2
    }]
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, "UIERP-002-1");
  assert.equal(findings[0].severity, "info");
  assert.equal(findings[0].classification, "observation");
  assert.match(findings[0].recommendation, /task-oriented sections/);
});

test("unlabeled fields in administrative forms produce a measurable warning", () => {
  const findings = evaluate("ui-ux.erp-form-label-coverage", {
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
  assert.equal(findings[0].id, "UIERP-001-1");
  assert.equal(findings[0].classification, "warning");
  assert.equal(findings[0].evidence.unlabeledRatio, 0.5);
  assert.equal(findings[0].evidence.fields[0].hasPlaceholder, true);
});

test("unlabeled administrative actions are reported with actionable guidance", () => {
  const findings = evaluate("ui-ux.erp-form-actions", {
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
  const invalid = evaluate("ui-ux.erp-dashboard-kpi-labels", {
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

  const trend = evaluate("ui-ux.erp-dashboard-trend-context", {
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

  const partialTrend = evaluate("ui-ux.erp-dashboard-trend-context", {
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
  const workflow = evaluate("ui-ux.erp-table-workflow-tools", metrics);
  const density = evaluate("ui-ux.erp-table-density", metrics);
  assert.equal(workflow.length, 1);
  assert.equal(density.length, 1);
  assert.equal(workflow[0].classification, "observation");
  assert.equal(density[0].classification, "observation");
  assert.match(workflow[0].recommendation, /server-side pagination/);
  assert.match(density[0].recommendation, /column chooser/);
});

test("clean forms, labeled metrics, and manageable tables do not create ERP findings", () => {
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
  for (const rule of erpAdminRules) {
    assert.deepEqual(rule.evaluate({ erpAdminMetrics: clean }), [], rule.id);
  }
});

test("bounded ERP/admin collection reports truncation as inconclusive", () => {
  const findings = evaluate("ui-ux.erp-admin-scan-completeness", {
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

test("ERP/admin rules are registered through the UI/UX specialist", async () => {
  const { uiUxRules } = await import("../src/specialists/index.js");
  const registered = new Set(uiUxRules.map((rule) => rule.id));
  for (const rule of erpAdminRules) assert.equal(registered.has(rule.id), true, rule.id);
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
    const { collectErpAdminMetrics } = await import("../src/adapters/playwright/erp-admin.js");
    const metrics = await collectErpAdminMetrics(page);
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

    const findings = erpAdminRules.flatMap((rule) => rule.evaluate({ erpAdminMetrics: metrics }));
    assert.ok(findings.some((finding) => finding.id.startsWith("UIERP-001-")));
    assert.ok(findings.some((finding) => finding.id.startsWith("UIERP-002-")));
    assert.ok(findings.some((finding) => finding.id.startsWith("UIERP-003-")));
    assert.ok(findings.some((finding) => finding.id === "UIERP-005"));
    assert.ok(findings.some((finding) => finding.id.startsWith("UIERP-006-")));
    assert.ok(findings.some((finding) => finding.id.startsWith("UIERP-007-")));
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
    const { collectErpAdminMetrics } = await import("../src/adapters/playwright/erp-admin.js");
    const metrics = await collectErpAdminMetrics(page);
    assert.equal(metrics.status, "measured");
    assert.equal(metrics.forms[0].unlabeledFieldCount, 25);
    assert.equal(metrics.forms[0].unlabeledFields.length, 20);
    assert.equal(metrics.forms[0].unlabeledActionCount, 25);
    assert.equal(metrics.forms[0].unlabeledActions.length, 12);
  } finally {
    await browser.close();
  }
});

test("ERP/admin collector rejects an invalid page", async () => {
  const { collectErpAdminMetrics } = await import("../src/adapters/playwright/erp-admin.js");
  await assert.rejects(collectErpAdminMetrics(null), /requires a Playwright page/);
});
