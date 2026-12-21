import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { auditUrl } from "../../src/adapters/playwright/audit-url.js";
import { collectVisualReadiness } from "../../src/adapters/playwright/visual-readiness.js";

const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'"><title>JB Expert QA fixture</title></head>
<body style="margin:0">
  <div class="wide-panel" style="width:600px;height:20px">Wide panel</div>
  <p class="tiny-copy" style="font-size:10px">Small text sample</p>
  <button style="width:16px;height:16px;padding:0"></button>
  <div id="overlap-fixture" style="position:relative;width:320px;height:64px">
    <button id="overlap-a" style="position:absolute;left:0;top:0;width:110px;height:44px;padding:0;margin:0;border:0;box-sizing:border-box;z-index:1">A</button>
    <button id="overlap-b" style="position:absolute;left:60px;top:0;width:110px;height:44px;padding:0;margin:0;border:0;box-sizing:border-box;z-index:2">B</button>
    <button id="separate-button" style="position:absolute;left:190px;top:0;width:110px;height:44px;padding:0;margin:0;border:0;box-sizing:border-box">C</button>
  </div>
  <section id="nested-layout" style="display:flex;flex-direction:column;align-items:flex-start">
    <button id="nested-first-control">First nested control</button>
    <button id="nested-second-control" style="margin-top:220px">Second nested control</button>
  </section>
  <div class="large-gap" style="margin-top:220px">Content after test gap</div>
  <img src="/missing-image.png">
  <input id="email" type="email">
</body>
</html>`;

test("Playwright and axe-core detect page defects with browser evidence", { timeout: 30000 }, async () => {
  const server = createServer((request, response) => {
    if (request.url === "/missing-image.png") {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("missing");
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(html);
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  const url = "http://127.0.0.1:" + address.port + "/";
  const config = {
    profile: "playwright-integration",
    weights: { responsive: 20, "ui-ux": 20, accessibility: 20, performance: 20, functional: 20 },
    severityPenalties: { critical: 25, high: 12, medium: 5, low: 2, info: 0 },
    thresholds: {
      minimumScore: 0,
      failOnCritical: true,
      minimumBodyFontPx: 12,
      largeEmptySpacePx: 160,
      minimumTargetSizePx: 24
    }
  };

  try {
    const report = await auditUrl(url, {
      config,
      viewport: { width: 390, height: 844 },
      timeout: 10000,
      allowPrivateNetworks: true
    });

    const ids = report.diagnostics.map((item) => item.id);
    assert.ok(ids.includes("RESP-001"), "should detect document horizontal overflow");
    assert.ok(ids.some((id) => id.startsWith("UIUX-014")), "should detect small text");
    assert.ok(ids.some((id) => id.startsWith("UIUX-003")), "should detect small interactive target");
    const nestedGapFinding = report.diagnostics.find((item) =>
      item.id.startsWith("UIUX-002-") && item.location === "#nested-second-control");
    assert.ok(nestedGapFinding, "should detect a large vertical gap inside a nested flex-column layout");
    assert.equal(nestedGapFinding.evidence.heightPx >= 200, true);
    assert.equal(nestedGapFinding.evidence.layoutMode, "flex-column");
    const overlapFinding = report.diagnostics.find((item) =>
      item.id.startsWith("UIUX-004-") && item.evidence?.selectorA === "#overlap-a");
    assert.ok(overlapFinding, "should detect overlapping buttons");
    assert.equal(overlapFinding.severity, "high", "should flag the button hidden behind the top layer");
    assert.equal(overlapFinding.evidence.blockedSelector, "#overlap-a");
    assert.equal(overlapFinding.evidence.blockingSelector, "#overlap-b");
    assert.ok(overlapFinding.evidence.overlapPercentOfSmallerTarget >= 40);
    assert.equal(report.diagnostics.some((item) =>
      item.id.startsWith("UIUX-004-") && item.location?.includes("#separate-button")), false,
    "should not flag the separate button");
    assert.ok(ids.some((id) => id.startsWith("A11Y-001")), "should detect image without alt");
    assert.ok(ids.some((id) => id.startsWith("A11Y-002")), "should detect unlabeled field");
    assert.ok(ids.some((id) => id.startsWith("A11Y-AXE-")), "should include axe-core findings");
    assert.ok(ids.some((id) => id.startsWith("FUNC-003")), "should detect HTTP error");
    assert.ok(report.evidence.axeViolations > 0);
    assert.equal(report.evidence.axeScanCompleted, true);
    assert.ok(report.summary.rulesExecuted >= 18);
    assert.equal(report.target.url, url);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});



test("visual leakage guard scans safe opened menu states and reports interaction-state escapes", { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Interaction leakage fixture</title></head>
      <body style="margin:0">
        <main><h1>Menu fixture</h1>
          <button id="menu-toggle" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="menu">
            Open menu
          </button>
          <div id="menu" role="menu" hidden style="position:fixed;right:-90px;top:30px;width:220px;height:100px;background:#fff;border:1px solid #000">
            <button type="button" role="menuitem">Option</button>
          </div>
        </main>
        <script>
          const toggle = document.querySelector("#menu-toggle");
          const menu = document.querySelector("#menu");
          toggle.addEventListener("click", () => {
            const open = toggle.getAttribute("aria-expanded") !== "true";
            toggle.setAttribute("aria-expanded", String(open));
            menu.hidden = !open;
          });
        </script>
      </body></html>`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      config: {
        profile: "playwright-interaction-leakage",
        weights: { responsive: 20, "ui-ux": 20, accessibility: 20, performance: 20, functional: 20 },
        severityPenalties: { critical: 25, high: 12, medium: 5, low: 2, info: 0 },
        thresholds: { minimumScore: 0, failOnCritical: true, minimumBodyFontPx: 12, largeEmptySpacePx: 160, minimumTargetSizePx: 24 }
      },
      viewport: { width: 390, height: 844 },
      timeout: 10000,
      allowPrivateNetworks: true,
      interactionExploration: true,
      interactionSettleMs: 0,
      runAxe: false
    });
    assert.equal(report.evidence.interactionExploration.statesCaptured, 1);
    assert.equal(report.evidence.visualLeakageGuard.interactionStatesMeasured, 1);
    assert.equal(report.evidence.visualLeakageGuard.interactionStateCoverageComplete, true);
    assert.ok(report.evidence.visualLeakageGuard.counts["viewport-escape"] >= 1);
    const finding = report.diagnostics.find((item) =>
      item.ruleId === "ui-ux.visual-surface-leakage" &&
      item.evidence?.interactionState?.includes("interaction-1")
    );
    assert.ok(finding, "should preserve the interaction state that exposed the escaping menu");
    assert.equal(finding.severity, "high");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("accessibility specialist completes axe-core and only executes accessibility rules", { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(
      "<!doctype html><html><head><title>A11y fixture</title></head>" +
      "<body><main><h1>Accessibility fixture</h1>" +
      "<img src='data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='>" +
      "<input type='email'></main></body></html>"
    );
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      specialist: "accessibility",
      timeout: 10000,
      allowPrivateNetworks: true,
      sameOriginOnly: true,
      interactionExploration: false
    });
    assert.equal(report.evidence.axeScanCompleted, true);
    assert.equal(report.evidence.sameOriginOnly, true);
    assert.equal(report.evidence.interactionExploration.enabled, false);
    assert.deepEqual(report.summary.specialists, ["accessibility"]);
    assert.equal(report.summary.rulesExecuted, 5);
    assert.ok(report.diagnostics.some((item) => item.id.startsWith("A11Y-AXE-")));
    assert.ok(report.diagnostics.some((item) => item.id.startsWith("A11Y-001-")));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("browser audit redacts secrets from target and resource URLs", { timeout: 30000 }, async () => {
  const targetSecret = "target-secret-value";
  const resourceSecret = "resource-secret-value";
  const server = createServer((request, response) => {
    if (request.url.startsWith("/asset.js?")) {
      response.writeHead(200, { "content-type": "application/javascript; charset=utf-8" });
      response.end("window.auditAssetLoaded = true;" + " ".repeat(5000));
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(
      "<!doctype html><html lang='en'><head><title>URL redaction fixture</title>" +
      "<script src='/asset.js?api_key=" + resourceSecret + "'></script>" +
      "</head><body><main><h1>Audit</h1></main></body></html>"
    );
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const url = "http://127.0.0.1:" + address.port + "/?access_token=" + targetSecret;
  const config = {
    profile: "redaction-integration",
    weights: { responsive: 1, "ui-ux": 1, accessibility: 1, performance: 1, functional: 1, consistency: 1 },
    thresholds: { minimumScore: 0, failOnCritical: false, largeResourceBytes: 1 }
  };
  try {
    const report = await auditUrl(url, {
      config,
      viewport: { width: 390, height: 844 },
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true
    });
    const serialized = JSON.stringify(report);
    assert.equal(new URL(report.target.url).searchParams.get("access_token"), "[REDACTED]");
    assert.equal(serialized.includes(targetSecret), false);
    assert.equal(serialized.includes(resourceSecret), false);
    assert.ok(report.diagnostics.some((item) => item.id.startsWith("PERF-001")));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("same-origin-only browser audits block all third-party HTTP requests", { timeout: 30000 }, async () => {
  let externalRequests = 0;
  const externalServer = createServer((_request, response) => {
    externalRequests += 1;
    response.writeHead(200, { "content-type": "image/svg+xml" });
    response.end("<svg xmlns='http://www.w3.org/2000/svg' width='2' height='2'></svg>");
  });
  await new Promise((resolve, reject) => {
    externalServer.once("error", reject);
    externalServer.listen(0, "127.0.0.1", resolve);
  });

  const externalUrl = "http://127.0.0.1:" + externalServer.address().port + "/pixel.svg";
  const mainServer = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end("<!doctype html><html lang='en'><head><title>Isolated audit</title></head><body><h1>Local preview</h1><img src='" + externalUrl + "' alt='pixel'></body></html>");
  });
  await new Promise((resolve, reject) => {
    mainServer.once("error", reject);
    mainServer.listen(0, "127.0.0.1", resolve);
  });

  const url = "http://127.0.0.1:" + mainServer.address().port + "/";
  try {
    const report = await auditUrl(url, {
      config: {
        profile: "same-origin-isolation",
        weights: { responsive: 50, "ui-ux": 50 },
        thresholds: { minimumScore: 0, failOnCritical: true }
      },
      viewport: { width: 390, height: 844 },
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      sameOriginOnly: true
    });
    assert.equal(report.evidence.sameOriginOnly, true);
    assert.ok(report.evidence.blockedRequests >= 1);
    assert.equal(externalRequests, 0, "third-party server must receive no browser request");
  } finally {
    await new Promise((resolve) => mainServer.close(resolve));
    await new Promise((resolve) => externalServer.close(resolve));
  }
});


test("visual readiness samples lazy-loaded product images through bounded vertical scrolling", { timeout: 30000 }, async () => {
  let requestedImages = 0;
  const server = createServer((request, response) => {
    if (request.url.startsWith("/product-image-")) {
      requestedImages += 1;
      response.writeHead(200, { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "no-store" });
      response.end("<svg xmlns='http://www.w3.org/2000/svg' width='1200' height='900' viewBox='0 0 1200 900'><rect width='1200' height='900' fill='#321b25'/><circle cx='600' cy='450' r='230' fill='#D4AF37'/></svg>");
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    const sections = Array.from({ length: 6 }, (_, index) =>
      "<section style='height:1450px;padding-top:30px'>" +
      "<h2>Collection " + (index + 1) + "</h2>" +
      "<img loading='lazy' width='280' height='210' alt='Fragrance " + (index + 1) +
      "' src='/product-image-" + (index + 1) + ".svg'></section>"
    ).join("");
    response.end("<!doctype html><html lang='en'><head><meta charset='utf-8'><title>Lazy product gallery</title>" +
      "<style>body{margin:0;font:16px sans-serif}section{box-sizing:border-box}img{display:block;width:280px;height:210px;object-fit:cover}</style>" +
      "</head><body><main>" + sections + "</main></body></html>");
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      config: {
        profile: "lazy-product-gallery-readiness",
        weights: { responsive: 100 },
        severityPenalties: { critical: 25, high: 12, medium: 5, low: 2, info: 0 },
        thresholds: { minimumScore: 0, failOnCritical: false }
      },
      viewport: { width: 390, height: 844 },
      timeout: 15000,
      runAxe: false,
      interactionExploration: false,
      allowPrivateNetworks: true,
      sameOriginOnly: true
    });
    const readiness = report.evidence.visualReadiness;
    assert.equal(readiness.status, "ready");
    assert.equal(readiness.pageImagesFound, 6);
    assert.equal(readiness.measuredImages, 6);
    assert.equal(readiness.loadedImages, 6);
    assert.equal(readiness.brokenImages, 0);
    assert.equal(readiness.pendingImages, 0);
    assert.equal(readiness.truncated, false);
    assert.equal(readiness.verticalCheckpoints > 1, true);
    assert.equal(requestedImages, 6, "every lazy product image should load during the bounded vertical pass");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});


test("visual readiness finds below-the-fold lazy images and restores the exact scroll position", { timeout: 30000 }, async () => {
  let requestedImages = 0;
  const server = createServer((request, response) => {
    if (request.url.startsWith("/product-image-")) {
      requestedImages += 1;
      response.writeHead(200, { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "no-store" });
      response.end("<svg xmlns='http://www.w3.org/2000/svg' width='1200' height='900' viewBox='0 0 1200 900'><rect width='1200' height='900' fill='#321b25'/><circle cx='600' cy='450' r='230' fill='#D4AF37'/></svg>");
      return;
    }
    if (request.url === "/brand-logo.svg") {
      requestedImages += 1;
      response.writeHead(200, { "content-type": "image/svg+xml; charset=utf-8" });
      response.end("<svg xmlns='http://www.w3.org/2000/svg' width='180' height='80'><rect width='180' height='80' fill='#5A0D1C'/></svg>");
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    const sections = Array.from({ length: 6 }, (_, index) =>
      "<section style='height:1450px;padding-top:30px'>" +
      "<h2>Collection " + (index + 1) + "</h2>" +
      "<div class='product-visual'><picture class='product-image-frame'>" +
      "<img loading='lazy' width='280' height='210' alt='Fragrance " + (index + 1) +
      "' src='/product-image-" + (index + 1) + ".svg'></picture></div></section>"
    ).join("");
    response.end("<!doctype html><html lang='en'><head><meta charset='utf-8'><title>Lazy product gallery</title>" +
      "<style>body{margin:0;font:16px sans-serif}section{box-sizing:border-box}img{display:block;width:280px;height:210px;object-fit:cover}</style>" +
      "</head><body><header><img class='brand-logo' src='/brand-logo.svg' alt='MAISON JB'></header><main>" + sections + "</main></body></html>");
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const url = "http://127.0.0.1:" + server.address().port + "/";
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 10000 });
    await page.evaluate(() => window.scrollTo(0, 100));
    const initialScroll = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));

    const readiness = await collectVisualReadiness(page, {
      maxWaitMs: 1800,
      maxImages: 20,
      maxScrollCheckpoints: 12,
      scrollSettleMs: 25
    });
    const restoredScroll = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));

    assert.deepEqual(restoredScroll, initialScroll, "the collector must restore both scroll coordinates before capture");
    assert.equal(readiness.status, "ready");
    assert.equal(readiness.pageImagesFound, 7);
    assert.equal(readiness.measuredImages, 7);
    assert.equal(readiness.loadedImages, 7);
    assert.equal(readiness.brokenImages, 0);
    assert.equal(readiness.pendingImages, 0);
    assert.equal(readiness.truncated, false);
    assert.equal(readiness.verticalCheckpoints > 1, true);
    assert.equal(readiness.scrollCoverageTruncated, false);
    assert.equal(readiness.requiredScrollCheckpoints <= 12, true);
    assert.equal(readiness.initialViewportImages, 2, "the initial viewport contains the brand mark and the first product image");
    assert.equal(readiness.images.filter((image) => image.photographyRole === "product-photography").length, 6);
    assert.equal(readiness.images.filter((image) => image.photographyRole === "interface-asset").length, 1);
    assert.equal(requestedImages, 7, "all native lazy product images should load and the brand mark should remain measurable");

    const truncated = await collectVisualReadiness(page, {
      maxWaitMs: 1200,
      maxImages: 20,
      maxScrollCheckpoints: 2,
      scrollSettleMs: 0
    });
    assert.equal(truncated.status, "incomplete");
    assert.equal(truncated.scrollCoverageTruncated, true);
    assert.equal(await page.evaluate(() => window.scrollY), initialScroll.y,
      "even an incomplete bounded pass must restore the exact original scroll position");
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
