import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { auditUrl } from "../../src/adapters/playwright/audit-url.js";

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Performance fast-path fixture</title>
  <script src="/fixture.js"></script>
</head>
<body>
  <main>
    <h1>Performance fixture</h1>
    <img alt="One-pixel fixture" src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=">
    <button id="fixture-action">Fixture action</button>
  </main>
</body>
</html>`;

async function startFixtureServer() {
  const server = createServer((request, response) => {
    if (request.url === "/fixture.js") {
      setTimeout(() => {
        response.writeHead(200, {
          "content-type": "application/javascript; charset=utf-8",
          "cache-control": "no-store"
        });
        response.end("window.performanceFixtureLoaded = true;\\n" + "/* fixture payload */".padEnd(8192, "x"));
      }, 25);
      return;
    }
    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store"
    });
    response.end(html);
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    server,
    url: "http://127.0.0.1:" + server.address().port + "/"
  };
}

const config = {
  profile: "performance-context-regression",
  weights: { performance: 100 },
  thresholds: {
    minimumScore: 0,
    failOnCritical: true,
    largeResourceBytes: 1,
    slowResourceMs: 1,
    largeDomNodeCount: 1
  }
};

test("isolated performance audit uses bounded minimal context and preserves performance evidence", {
  timeout: 30000
}, async () => {
  const fixture = await startFixtureServer();
  try {
    const report = await auditUrl(fixture.url, {
      config,
      specialist: "performance",
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      sameOriginOnly: true
    });

    assert.equal(report.evidence.contextCollection, "performance-minimal");
    assert.deepEqual(report.summary.specialists, ["performance"]);
    assert.equal(report.summary.rulesExecuted, 4);
    assert.equal(report.summary.rulesWithErrors, 0);
    assert.equal(report.evidence.networkDnsPolicy.dnsRevalidatedBeforeEachHttpRequest, true);
    assert.equal(report.evidence.interactionStatesChecked, 0);
    assert.equal(report.evidence.axeScanCompleted, false);
    assert.equal(report.target.pageTitle, "Performance fast-path fixture");
    assert.ok(report.evidence.documentScrollWidth >= report.target.viewport.width);
    assert.ok(report.evidence.documentScrollHeight > 0);
    assert.ok(report.diagnostics.some((item) => item.id.startsWith("PERF-001-")),
      "the minimal collector must preserve resource transfer evidence");
    assert.ok(report.diagnostics.some((item) => item.id.startsWith("PERF-002-")),
      "the minimal collector must preserve resource timing evidence");
    assert.ok(report.diagnostics.some((item) => item.id === "PERF-003-1"),
      "the minimal collector must preserve visible image-dimension evidence");
    assert.ok(report.diagnostics.some((item) => item.id === "PERF-004"),
      "the minimal collector must preserve DOM-size evidence");
  } finally {
    await new Promise((resolve) => fixture.server.close(resolve));
  }
});

test("explicit localization instrumentation keeps the full audit context path", {
  timeout: 30000
}, async () => {
  const fixture = await startFixtureServer();
  try {
    const report = await auditUrl(fixture.url, {
      config,
      specialist: "performance",
      targetLanguage: "en",
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      sameOriginOnly: true
    });

    assert.equal(report.evidence.contextCollection, "full");
    assert.equal(report.evidence.localizationAudit.status, "checked");
    assert.deepEqual(report.summary.specialists, ["performance"]);
    assert.equal(report.summary.rulesExecuted, 4);
    assert.equal(report.summary.rulesWithErrors, 0);
  } finally {
    await new Promise((resolve) => fixture.server.close(resolve));
  }
});
