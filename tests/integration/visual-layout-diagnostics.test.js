import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { existsSync } from "node:fs";
import { auditUrl } from "../../src/adapters/playwright/audit-url.js";

const config = {
  profile: "visual-layout-diagnostics",
  weights: { "ui-ux": 100 },
  severityPenalties: { critical: 25, high: 12, medium: 5, low: 2, info: 0 },
  thresholds: { minimumScore: 0, failOnCritical: false, minimumBodyFontPx: 12 }
};

async function withServer(html, run) {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(html);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    return await run("http://127.0.0.1:" + server.address().port + "/");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const browserAvailable = existsSync(chromium.executablePath());

test("visual audit detects generic text clipping, broken word wrapping, narrow buttons and bordered fill contrast", {
  timeout: 45000,
  skip: !browserAvailable && "Install Chromium with npx playwright install chromium to run browser diagnostics."
}, async () => {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Visual layout diagnostics fixture</title>
<style>
  body { margin: 0; padding: 20px; background: #111111; color: #eeeeee; font-family: Arial, sans-serif; }
  main { width: 600px; }
  #generic-clipped { display: block; width: 72px; height: 18px; white-space: nowrap; overflow: hidden; }
  #broken-word { width: 48px; font-size: 16px; word-break: break-all; }
  #tiny-label { width: 30px; height: 60px; padding: 0; font-size: 16px; word-break: break-all; }
  #outlined-low-contrast { color: #ffffff; background: #333333; border: 1px solid #ffffff; padding: 8px; }
  .shared-control { color: #ffffff; background: #333333; padding: 8px; }
</style>
</head>
<body>
<main>
  <div id="generic-clipped">Generic content that cannot fit this tiny box</div>
  <div id="broken-word">Supercalifragilisticexpialidocious</div>
  <button id="tiny-label" type="button">Continue<br>Shopping</button>
  <div id="scan-cap">${"<span></span>".repeat(2501)}</div>
  <button id="outlined-low-contrast" type="button">Contrast check</button>
  <button class="shared-control" type="button" style="border: 1px solid #ffffff; width: 30px; word-break: break-all">Supercalifragilistic</button>
  <button class="shared-control" type="button" style="border: 1px solid #333333; width: 70px">Normal</button>
  <article id="low-separation-card" class="product-card" style="background: #171717; color: #ffffff; padding: 8px">
    <h2>Product card</h2>
    <p>Product detail on a low-separation surface.</p>
  </article>
</main>
</body>
</html>`;

  const report = await withServer(html, (url) => auditUrl(url, {
    config,
    viewport: { width: 390, height: 844 },
    timeout: 15000,
    runAxe: false,
    allowPrivateNetworks: true
  }));

  assert.ok(
    report.diagnostics.some((item) =>
      item.ruleId === "ui-ux.clipped-text" && item.location === "#generic-clipped"
    ),
    "generic div text should be included in clipping inspection"
  );
  assert.ok(
    report.evidence.wordWrapMetrics.some((item) => item.selector === "#broken-word"),
    "long words split by break-all should be measured"
  );
  assert.ok(
    report.diagnostics.some((item) =>
      item.ruleId === "ui-ux.broken-word-wrapping" && item.location === "#broken-word"
    ),
    "broken-word wrapping should produce an actionable finding"
  );
  const tinyLabel = report.evidence.buttonLabelMetrics.find((item) => item.selector === "#tiny-label");
  assert.ok(tinyLabel, "a very narrow button label should be measured");
  assert.equal(tinyLabel.text, "Continue Shopping", "button evidence should normalize rendered whitespace");
  assert.equal(report.evidence.textNodeScan.directTextElementsInspected, 2500);
  assert.equal(report.evidence.textNodeScan.directTextScanTruncated, true,
    "the direct-text descendant cap should be reported separately from text-node inspection");
  assert.equal(report.evidence.textNodeScan.truncated, false,
    "a completed text-node scan must remain distinguishable from a truncated direct-text scan");
  assert.ok(
    report.diagnostics.some((item) =>
      item.ruleId === "ui-ux.narrow-interactive-labels" && item.location === "#tiny-label"
    ),
    "compressed button labels should produce an actionable finding"
  );
  const outlinedFillFinding = report.diagnostics.find((item) =>
    item.ruleId === "ui-ux.theme-contrast" &&
    item.evidence?.kind === "component-fill" &&
    item.location === "#outlined-low-contrast"
  );
  assert.ok(outlinedFillFinding,
    "bordered button fill contrast should be measured independently from its border");
  assert.equal(outlinedFillFinding.classification, "warning",
    "a passing high-contrast border should prevent a decorative fill from becoming a WCAG failure");
  assert.equal(outlinedFillFinding.evidence.visibleBoundaryPasses, true);
  const duplicateSelectorFill = report.diagnostics.filter((item) =>
    item.ruleId === "ui-ux.theme-contrast" &&
    item.evidence?.kind === "component-fill" &&
    item.location === "button.shared-control"
  );
  assert.equal(duplicateSelectorFill.length, 2,
    "both repeated-selector controls should retain separate fill measurements");
  const passingBoundaryFill = duplicateSelectorFill.find((item) =>
    item.evidence.componentIndex === 2
  );
  const failingBoundaryFill = duplicateSelectorFill.find((item) =>
    item.evidence.componentIndex === 3
  );
  assert.equal(passingBoundaryFill.classification, "warning");
  assert.equal(passingBoundaryFill.evidence.visibleBoundaryPasses, true);
  assert.equal(failingBoundaryFill.classification, "failure",
    "a passing border on a sibling control must not excuse this control's fill");
  assert.equal(failingBoundaryFill.evidence.visibleBoundaryPasses, false);
  const duplicateSelectorLabels = report.evidence.buttonLabelMetrics.filter((item) =>
    item.selector === "button.shared-control"
  );
  assert.equal(duplicateSelectorLabels.length, 1,
    "word-splitting evidence must not leak to a sibling control with the same selector");
  assert.equal(duplicateSelectorLabels[0].widthPx, 30);
  assert.ok(
    report.diagnostics.some((item) =>
      item.ruleId === "ui-ux.theme-contrast" &&
      item.evidence?.kind === "surface-fill" &&
      item.location === "#low-separation-card" &&
      item.classification === "warning"
    ),
    "low-contrast card surfaces should be reported as advisory warnings, not WCAG failures"
  );
});

test("word sample cap is reported when the final text node still has uninspected tokens", {
  timeout: 45000,
  skip: !browserAvailable && "Install Chromium with npx playwright install chromium to run browser diagnostics."
}, async () => {
  const tokens = "abcdefgh ".repeat(801);
  const html = "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">" +
    "<style>body{margin:0}#word-cap{display:block;width:2px;height:2px;overflow:hidden;" +
    "font-size:1px;line-height:1px;word-break:break-all}</style></head>" +
    "<body><div id=\"word-cap\">" + tokens + "</div></body></html>";
  const report = await withServer(html, (url) => auditUrl(url, {
    config,
    viewport: { width: 390, height: 844 },
    timeout: 15000,
    runAxe: false,
    allowPrivateNetworks: true
  }));
  assert.equal(report.evidence.textNodeScan.wordSamplesInspected, 800);
  assert.equal(report.evidence.textNodeScan.truncated, true,
    "the collector must report tokens left uninspected even when the last text node has no successor");
});
