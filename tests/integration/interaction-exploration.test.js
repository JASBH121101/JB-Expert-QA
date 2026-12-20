import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditUrl } from "../../src/adapters/playwright/audit-url.js";

function startServer(handler) {
  const server = createServer(handler);
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

test("interactive exploration opens a closed sidebar and detects its overlapping controls", { timeout: 30000 }, async () => {
  const server = await startServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html>
<html lang="en">
<head>
  <title>Closed sidebar fixture</title>
  <style>
    #sidebar.sidebar { display: none; position: fixed; inset: 0 auto auto 0; width: 260px; height: 220px; z-index: 20; background: white; }
    #sidebar.sidebar.open { display: block; }
    #sidebar button { position: absolute; top: 20px; left: 12px; width: 150px; height: 48px; }
    #menu-b { left: 55px !important; top: 20px; z-index: 2; }
    #menu-a { z-index: 1; }
  </style>
</head>
<body>
  <button id="sidebar-toggle" type="button" aria-label="Open sidebar menu" aria-expanded="false" aria-controls="sidebar">☰</button>
  <button id="save-button" type="button">Save changes</button>
  <button id="background-overlap" type="button" style="position:fixed;top:20px;left:60px;width:150px;height:48px;z-index:10">Background control</button>
  <aside id="sidebar" class="sidebar" hidden>
    <button id="menu-a" type="button">First navigation item</button>
    <button id="menu-b" type="button">Second navigation item</button>
  </aside>
  <script>
    const toggle = document.getElementById("sidebar-toggle");
    const sidebar = document.getElementById("sidebar");
    toggle.addEventListener("click", () => {
      sidebar.hidden = false;
      sidebar.classList.add("open");
      toggle.setAttribute("aria-expanded", "true");
    });
  </script>
</body>
</html>`);
  });

  const url = "http://127.0.0.1:" + server.address().port + "/";
  const screenshotRoot = await mkdtemp(join(tmpdir(), "jb-expert-qa-interactions-"));
  try {
    const report = await auditUrl(url, {
      config: {
        profile: "interaction-exploration-test",
        weights: { "ui-ux": 100 },
        severityPenalties: { critical: 25, high: 12, medium: 5, low: 2, info: 0 },
        thresholds: { minimumScore: 0, failOnCritical: true }
      },
      viewport: { width: 390, height: 844 },
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      sameOriginOnly: true,
      interactionExploration: true,
      maxInteractionActions: 8,
      interactionScreenshotDir: screenshotRoot,
      interactionViewportName: "mobile"
    });

    const overlap = report.diagnostics.find((item) =>
      item.id.startsWith("UIUX-004-") &&
      item.evidence?.state?.startsWith("interaction-") &&
      [item.evidence.selectorA, item.evidence.selectorB].includes("#menu-a") &&
      [item.evidence.selectorA, item.evidence.selectorB].includes("#menu-b")
    );

    assert.ok(overlap, "should detect the collision that only exists after opening the sidebar");
    assert.equal(report.diagnostics.some((item) =>
      item.id.startsWith("UIUX-004-") &&
      item.evidence?.state?.startsWith("interaction-") &&
      [item.evidence.selectorA, item.evidence.selectorB].includes("#background-overlap")
    ), false, "should not flag background controls intentionally covered by the open drawer");
    assert.equal(overlap.evidence.triggerSelector, "#sidebar-toggle");
    assert.equal(overlap.evidence.blockedSelector, "#menu-a");
    assert.equal(report.evidence.interactionStatesChecked, 1);
    assert.equal(report.evidence.interactionActionsAttempted, 1);
    assert.equal(report.evidence.interactionExploration.enabled, true);
    assert.equal(report.evidence.interactionExploration.states[0].overlapCount > 0, true);
    assert.equal(report.evidence.interactionExploration.skipped.length, 0);
    assert.ok(overlap.evidence.screenshotPath, "should attach a screenshot of the open sidebar state");
    const screenshot = await readFile(overlap.evidence.screenshotPath);
    assert.equal(screenshot.subarray(1, 4).toString(), "PNG");
    assert.equal(report.target.pageTitle, "Closed sidebar fixture");
  } finally {
    await rm(screenshotRoot, { recursive: true, force: true });
    await new Promise((resolve) => server.close(resolve));
  }
});

test("interaction exploration does not click destructive or submit actions", { timeout: 30000 }, async () => {
  const server = await startServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html>
<html lang="en">
<head><title>Safe interaction fixture</title></head>
<body>
  <button id="menu-toggle" type="button" aria-expanded="false" aria-controls="menu">Open menu</button>
  <nav id="menu" hidden><a href="#home">Home</a></nav>
  <button id="whatsapp-open" type="button" aria-expanded="false" aria-controls="whatsapp-panel">Open WhatsApp contact</button>
  <button id="order-open" type="button" aria-expanded="false" aria-controls="order-panel">Open order panel</button>
  <button id="contact-open" type="button" aria-expanded="false" aria-controls="contact-panel">Open contact details</button>
  <button id="delete-record" type="button" onclick="window.deleted = true">Delete record</button>
  <form><button id="submit-form" type="submit">Submit form</button></form>
  <script>
    document.getElementById("menu-toggle").addEventListener("click", () => {
      document.getElementById("menu").hidden = false;
    });
    document.getElementById("delete-record").addEventListener("click", () => {
      document.body.dataset.deleted = "true";
    });
  </script>
</body>
</html>`);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      config: { profile: "safe-interaction-test", weights: { "ui-ux": 100 }, thresholds: { minimumScore: 0 } },
      viewport: { width: 390, height: 844 },
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      interactionExploration: true
    });
    assert.equal(report.evidence.interactionExploration.candidatesDiscovered, 1);
    assert.equal(report.evidence.interactionExploration.actionsAttempted, 1);
    assert.equal(report.evidence.interactionExploration.states[0].triggerSelector, "#menu-toggle");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});


test("interaction audit ignores background controls covered by an active product image lightbox", { timeout: 30000 }, async () => {
  const server = await startServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html>
<html lang="en">
<head>
  <title>Product image lightbox fixture</title>
  <style>
    #background-search { position: fixed; inset: 20px auto auto 20px; width: 180px; height: 44px; z-index: 2; }
    #product-image-open { position: fixed; inset: 80px auto auto 20px; width: 180px; height: 44px; }
    .product-image-lightbox { display: none; position: fixed; inset: 0; z-index: 100; background: #111e; }
    .product-image-lightbox[aria-hidden="false"] { display: grid; place-items: start; }
    .product-image-lightbox__close { position: absolute; top: 20px; left: 20px; width: 180px; height: 44px; }
  </style>
</head>
<body>
  <button id="background-search" type="button">Background search</button>
  <button id="product-image-open" type="button" aria-label="Open product image" aria-expanded="false" aria-controls="product-image-viewer-storefront">Open product image</button>
  <section id="product-image-viewer-storefront" class="product-image-lightbox" role="region" aria-hidden="true" hidden tabindex="-1">
    <button class="product-image-lightbox__close" type="button">Close image</button>
  </section>
  <script>
    const trigger = document.getElementById("product-image-open");
    const viewer = document.getElementById("product-image-viewer-storefront");
    trigger.addEventListener("click", () => {
      viewer.hidden = false;
      viewer.setAttribute("aria-hidden", "false");
      trigger.setAttribute("aria-expanded", "true");
    });
  </script>
</body>
</html>`);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      config: { profile: "image-lightbox-overlay-test", weights: { "ui-ux": 100 }, thresholds: { minimumScore: 0 } },
      viewport: { width: 390, height: 844 },
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      sameOriginOnly: true,
      interactionExploration: true,
      maxInteractionActions: 8
    });
    assert.equal(report.evidence.interactionStatesChecked, 1);
    assert.equal(report.evidence.interactionExploration.states[0].triggerSelector, "#product-image-open");
    assert.equal(report.evidence.interactionExploration.states[0].overlapCount, 0);
    assert.equal(report.diagnostics.some((item) =>
      item.id.startsWith("UIUX-004-") &&
      item.evidence?.state?.startsWith("interaction-") &&
      [item.evidence.selectorA, item.evidence.selectorB].includes("#background-search")
    ), false, "the lightbox must make background controls out-of-scope while it is open");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("interaction audit scopes an open mobile navigation details menu to its own links", { timeout: 30000 }, async () => {
  const server = await startServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html>
<html lang="en">
<head>
  <title>Mobile navigation overlay fixture</title>
  <style>
    .maison-mobile-menu { position: fixed; inset: 0 auto auto 0; width: 260px; height: 180px; z-index: 50; background: white; }
    .maison-mobile-menu nav { display: none; position: absolute; inset: 48px auto auto 0; width: 260px; height: 130px; }
    .maison-mobile-menu[open] nav { display: block; }
    .maison-mobile-menu nav a { position: absolute; top: 24px; left: 16px; width: 210px; height: 42px; }
    #background-product { position: fixed; top: 72px; left: 16px; width: 210px; height: 42px; z-index: 2; }
  </style>
</head>
<body>
  <details id="mobile-menu" class="maison-mobile-menu">
    <summary id="nav-toggle" aria-label="Open navigation menu">Menu</summary>
    <nav aria-label="Mobile navigation"><a id="nav-home" href="#home">Home</a></nav>
  </details>
  <button id="background-product" type="button">Open product details</button>
</body>
</html>`);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      config: { profile: "mobile-navigation-overlay-test", weights: { "ui-ux": 100 }, thresholds: { minimumScore: 0 } },
      viewport: { width: 390, height: 844 },
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      sameOriginOnly: true,
      interactionExploration: true,
      maxInteractionActions: 8
    });
    assert.equal(report.evidence.interactionStatesChecked, 1);
    assert.equal(report.evidence.interactionExploration.states[0].triggerSelector, "#nav-toggle");
    assert.equal(report.evidence.interactionExploration.states[0].overlapCount, 0);
    assert.equal(report.diagnostics.some((item) =>
      item.id.startsWith("UIUX-004-") &&
      item.evidence?.state?.startsWith("interaction-") &&
      [item.evidence.selectorA, item.evidence.selectorB].includes("#background-product")
    ), false, "the open navigation disclosure must scope hit-testing to its foreground menu");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
