import assert from "node:assert/strict";
import { createServer } from "node:http";
import { performance } from "node:perf_hooks";
import { auditUrl } from "../src/adapters/playwright/audit-url.js";

const iterations = Number(process.env.BENCH_ITERATIONS ?? 3);
if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > 10) {
  throw new Error("BENCH_ITERATIONS must be an integer between 1 and 10");
}

const controls = Array.from({ length: 180 }, (_, index) =>
  "<button class='benchmark-control' style='position:absolute;left:" +
  (index % 30) * 4 + "px;top:" + Math.floor(index / 30) * 4 +
  "px;width:28px;height:28px'>Control " + index + "</button>"
).join("");
const nodes = Array.from({ length: 1800 }, (_, index) =>
  "<div class='benchmark-node'>Synthetic node " + index + "</div>"
).join("");
const html = "<!doctype html><html lang='en'><head><meta charset='utf-8'>" +
  "<title>JB Expert QA performance benchmark</title><script src='/fixture.js'></script>" +
  "</head><body><main><h1>Benchmark fixture</h1>" + controls + nodes +
  "<img alt='fixture' src='data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='>" +
  "</main></body></html>";

const server = createServer((request, response) => {
  if (request.url === "/fixture.js") {
    response.writeHead(200, {
      "content-type": "application/javascript; charset=utf-8",
      "cache-control": "no-store"
    });
    response.end("window.fixtureReady = true;\n" + "/* payload */".padEnd(16384, "x"));
    return;
  }
  response.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store"
  });
  response.end(html);
});

const config = {
  profile: "performance-context-benchmark",
  weights: { performance: 100 },
  thresholds: { minimumScore: 0, failOnCritical: true }
};

function summarize(samples) {
  const sorted = [...samples].sort((left, right) => left - right);
  const percentile = (fraction) => sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
  return {
    meanMs: Number((samples.reduce((sum, value) => sum + value, 0) / samples.length).toFixed(2)),
    medianMs: Number(percentile(0.5).toFixed(2)),
    p95Ms: Number(percentile(0.95).toFixed(2)),
    p99Ms: Number(percentile(0.99).toFixed(2)),
    minMs: Number(sorted[0].toFixed(2)),
    maxMs: Number(sorted.at(-1).toFixed(2))
  };
}

async function runAudit(url, mode) {
  const started = performance.now();
  const report = await auditUrl(url, {
    config,
    specialist: "performance",
    // targetLanguage is deliberately enabled only in the full mode. It requests
    // localization/layout instrumentation and therefore disables the fast path.
    targetLanguage: mode === "full" ? "en" : null,
    timeout: 15000,
    runAxe: false,
    allowPrivateNetworks: true,
    sameOriginOnly: true
  });
  const elapsedMs = performance.now() - started;
  assert.deepEqual(report.summary.specialists, ["performance"]);
  assert.equal(report.summary.rulesExecuted, 4);
  assert.equal(report.summary.rulesWithErrors, 0);
  assert.equal(report.evidence.contextCollection,
    mode === "minimal" ? "performance-minimal" : "full");
  return elapsedMs;
}

try {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";

  // Warm both paths outside the measured sample window.
  await runAudit(url, "minimal");
  await runAudit(url, "full");

  const results = {};
  for (const mode of ["full", "minimal"]) {
    const samples = [];
    for (let index = 0; index < iterations; index += 1) {
      samples.push(await runAudit(url, mode));
    }
    results[mode] = summarize(samples);
  }

  console.log(JSON.stringify({
    benchmark: "JB Expert QA isolated performance context",
    generatedAt: new Date().toISOString(),
    runtime: process.version,
    platform: process.platform + "/" + process.arch,
    iterations,
    fixture: {
      interactiveControls: 180,
      additionalDomNodes: 1800,
      externalServices: false,
      sameOriginOnly: true,
      networkThrottling: false
    },
    results,
    medianSpeedup: Number((results.full.medianMs / results.minimal.medianMs).toFixed(2)),
    interpretation: "Informational only. Compare equivalent Node, browser, OS and runner conditions."
  }, null, 2));
} finally {
  if (server.listening) {
    await new Promise((resolve) => server.close(resolve));
  }
}
