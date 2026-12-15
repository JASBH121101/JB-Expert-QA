import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { auditUrl } from "../../src/adapters/playwright/audit-url.js";
import { normalizeVisualContract } from "../../src/adapters/playwright/visual-contract.js";

test("visual contracts detect missing, hidden, misplaced and incorrectly ordered required UI", { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="es"><head><title>Visual contract fixture</title></head>
      <body><header id="header">Header</header><main id="main"><section id="hero" style="margin-top:260px">
      <div id="carousel" hidden>Carousel</div></section><section id="catalog">Catalog</section></main></body></html>`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      specialist: "functional",
      viewport: { width: 390, height: 844 },
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      interactionExploration: false,
      visualContract: {
        requiredVisible: ["#carousel"],
        requiredAtTop: [{ selector: "#hero", maxTopPx: 120 }],
        order: [{ before: "#carousel", after: "#catalog" }]
      }
    });
    assert.equal(report.evidence.visualContract.enabled, true);
    assert.equal(report.evidence.visualContract.passed, false);
    assert.equal(report.evidence.visualContract.failedChecks, 2);
    const findings = report.diagnostics.filter((item) => item.id.startsWith("FUNC-VISUAL-CONTRACT-"));
    assert.equal(findings.length, 2);
    assert.ok(findings.every((item) => item.severity === "critical"));
    assert.equal(report.scoring.passed, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("visual contract accepts a visible hero carousel at the start of the page", { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="es"><head><title>Passing visual contract</title></head>
      <body><header id="header">Header</header><main><section id="hero"><div id="carousel">Slide</div></section>
      <section id="catalog">Catalog</section></main></body></html>`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      specialist: "functional",
      viewport: { width: 390, height: 844 },
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      interactionExploration: false,
      visualContract: {
        requiredVisible: ["#carousel"],
        requiredAtTop: [{ selector: "#hero", maxTopPx: 120 }],
        order: [{ before: "#carousel", after: "#catalog" }]
      }
    });
    assert.equal(report.evidence.visualContract.passed, true);
    assert.equal(report.evidence.visualContract.failedChecks, 0);
    assert.equal(report.diagnostics.some((item) => item.id.startsWith("FUNC-VISUAL-CONTRACT-")), false);
    assert.equal(report.scoring.passed, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("visual contract rejects malformed selectors and empty assertion sets", () => {
  assert.throws(() => normalizeVisualContract({ requiredVisible: "main" }), /requiredVisible/u);
  assert.throws(() => normalizeVisualContract({ requiredVisible: [] }), /at least one assertion/u);
  assert.throws(() => normalizeVisualContract({ requiredAtTop: [{ selector: "#hero", maxTopPx: 3000 }] }), /maxTopPx/u);
  assert.throws(() => normalizeVisualContract({ requiredVisible: ["#hero"], unexpected: true }), /unsupported field/u);
});
