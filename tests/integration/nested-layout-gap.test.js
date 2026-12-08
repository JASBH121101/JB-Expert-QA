import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { auditUrl } from "../../src/adapters/playwright/audit-url.js";

async function auditCatalogTools(extraStyle = "") {
  const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <title>Nested catalogue layout gap</title>
  <style>
    body { margin: 0; font: 16px sans-serif; }
    main { padding: 16px; }
    #catalog-tools { display: flex; flex-direction: column; gap: 8px; }
    .control { display: block; height: 48px; flex: 0 0 48px; }
    ${extraStyle}
  </style>
</head>
<body>
  <main>
    <h1>Catálogo de fragancias</h1>
    <div id="catalog-tools">
      <label id="search-wrap" class="control"><input aria-label="Buscar fragancias"></label>
      <label id="segment-filter-wrap" class="control"><select aria-label="Tipo"><option>Todos los tipos</option></select></label>
      <label id="availability-filter-wrap" class="control"><select aria-label="Disponibilidad"><option>Todas</option></select></label>
    </div>
  </main>
</body>
</html>`;

  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(html);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  try {
    const url = "http://127.0.0.1:" + server.address().port + "/";
    return await auditUrl(url, {
      specialist: "ui-ux",
      viewport: { width: 390, height: 844 },
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      sameOriginOnly: true,
      config: {
        profile: "nested-catalogue-layout-gap-regression",
        weights: { "ui-ux": 100 },
        severityPenalties: { critical: 25, high: 12, medium: 5, low: 2, info: 0 },
        thresholds: {
          minimumScore: 0,
          failOnCritical: true,
          largeEmptySpacePx: 160
        }
      }
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("detects a large vertical gap between nested catalogue filters", { timeout: 30000 }, async () => {
  const report = await auditCatalogTools("#availability-filter-wrap { margin-top: 240px; }");
  const finding = report.diagnostics.find((item) =>
    item.id.startsWith("UIUX-002-") &&
    item.location === "#availability-filter-wrap"
  );

  assert.ok(finding, "must detect the gap between visible catalogue filters");
  assert.equal(finding.severity, "high");
  assert.equal(finding.evidence.parentSelector, "#catalog-tools");
  assert.equal(finding.evidence.previousSelector, "#segment-filter-wrap");
  assert.equal(finding.evidence.layoutMode, "flex-column");
  assert.equal(finding.evidence.controlPair, true);
  assert.equal(finding.evidence.thresholdPx, 96);
  assert.ok(finding.evidence.heightPx >= 240);
});

test("flags a 149px gap between adjacent catalogue controls below the generic page threshold", { timeout: 30000 }, async () => {
  const report = await auditCatalogTools("#availability-filter-wrap { margin-top: 149px; }");
  const finding = report.diagnostics.find((item) =>
    item.id.startsWith("UIUX-002-") &&
    item.location === "#availability-filter-wrap"
  );

  assert.ok(finding, "must apply the stricter threshold to adjacent controls");
  assert.equal(finding.severity, "high");
  assert.equal(finding.evidence.controlPair, true);
  assert.equal(finding.evidence.thresholdPx, 96);
  assert.ok(finding.evidence.heightPx >= 149);
  assert.ok(report.evidence.controlGapsMeasured >= 1);
  assert.ok(report.evidence.controlGapSamples.some((item) =>
    item.selector === "#availability-filter-wrap" &&
    item.parentSelector === "#catalog-tools" &&
    item.heightPx >= 149
  ));
});

test("detects nested control gaps when the parent uses normal block flow", { timeout: 30000 }, async () => {
  const report = await auditCatalogTools(
    "#catalog-tools { display: block; } #availability-filter-wrap { margin-top: 149px; }"
  );
  const finding = report.diagnostics.find((item) =>
    item.id.startsWith("UIUX-002-") &&
    item.location === "#availability-filter-wrap"
  );

  assert.ok(finding, "must inspect nested control groups even when the wrapper is not flex or grid");
  assert.equal(finding.severity, "high");
  assert.equal(finding.evidence.controlPair, true);
  assert.equal(finding.evidence.parentSelector, "#catalog-tools");
  assert.equal(finding.evidence.layoutMode, "nested-control-flow");
  assert.ok(report.evidence.controlGapsMeasured >= 1);
});

test("does not flag normal spacing between stacked catalogue filters", { timeout: 30000 }, async () => {
  const report = await auditCatalogTools("");
  const gapFindings = report.diagnostics.filter((item) => item.id.startsWith("UIUX-002-"));

  assert.equal(gapFindings.length, 0);
});
