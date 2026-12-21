import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { collectVisualLeakageGuard } from "../src/adapters/playwright/visual-leakage-guard.js";

test("visual leakage guard detects clipped media, escaped overlays and blocked controls", { timeout: 30000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.setContent(`<!doctype html><html><body>
      <main>
        <div id="clip" style="width:100px;height:80px;overflow:hidden;position:relative">
          <img id="escaped-image" data-qa-surface src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/%3E" style="position:absolute;left:120px;top:4px;width:80px;height:60px">
        </div>
        <button id="blocked" style="position:fixed;left:20px;top:150px;width:180px;height:50px">Blocked action</button>
        <div id="blocker" style="position:fixed;left:20px;top:150px;width:180px;height:50px;z-index:10;background:#000"></div>
        <div id="escaped-dialog" role="dialog" aria-modal="true" style="position:fixed;right:-50px;top:250px;width:120px;height:80px">Dialog</div>
      </main>
    </body></html>`);
    const report = await collectVisualLeakageGuard(page);
    assert.equal(report.status, "complete");
    assert.ok(report.findings.some((item) => item.kind === "container-escape" && item.selector === "#escaped-image"));
    assert.ok(report.findings.some((item) => item.kind === "hit-test-obstruction" && item.selector === "#blocked"));
    assert.ok(report.findings.some((item) => item.kind === "viewport-escape" && item.selector === "#escaped-dialog"));
    const cleanPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await cleanPage.setContent("<main><button style='width:120px;height:40px'>Safe action</button></main>");
    const clean = await collectVisualLeakageGuard(cleanPage);
    assert.equal(clean.status, "complete");
    assert.equal(clean.findingCount, 0);
    await cleanPage.close();
    await page.close();
  } finally {
    await browser.close();
  }
});

test("visual leakage guard reports bounded scans as inconclusive", { timeout: 30000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent("<main><div><button>One</button><button>Two</button></div></main>");
    const report = await collectVisualLeakageGuard(page, { maxElements: 1 });
    assert.equal(report.status, "inconclusive");
    assert.equal(report.scanTruncated, true);
    await page.close();
  } finally {
    await browser.close();
  }
});
