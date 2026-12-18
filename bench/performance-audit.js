import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { auditUrl } from "../src/adapters/playwright/audit-url.js";

const MiB = 1024 * 1024;
const iterations = Number(process.env.BENCH_ITERATIONS ?? 3);
const outputDir = path.resolve(process.env.BENCH_OUTPUT_DIR ?? "benchmark-results/performance-qa");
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
    meanMs: Number((samples.reduce((sum, value) => sum + value, 0) / samples.length).toFixed(3)),
    medianMs: Number(percentile(0.5).toFixed(3)),
    p95Ms: Number(percentile(0.95).toFixed(3)),
    p99Ms: Number(percentile(0.99).toFixed(3)),
    minMs: Number(sorted[0].toFixed(3)),
    maxMs: Number(sorted.at(-1).toFixed(3))
  };
}

async function runAudit(url, mode) {
  const started = performance.now();
  const report = await auditUrl(url, {
    config,
    specialist: "performance",
    // targetLanguage deliberately disables the minimal collection fast path.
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

  const memoryBefore = process.memoryUsage();
  const cpuBefore = process.cpuUsage();
  let peakRssBytes = memoryBefore.rss;
  const sampler = setInterval(() => {
    peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);
  }, 10);
  const results = {};

  try {
    for (const mode of ["full", "minimal"]) {
      const samples = [];
      for (let index = 0; index < iterations; index += 1) {
        samples.push(await runAudit(url, mode));
      }
      results[mode] = summarize(samples);
    }
  } finally {
    clearInterval(sampler);
  }

  peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);
  const cpu = process.cpuUsage(cpuBefore);
  const memoryAfter = process.memoryUsage();
  const cpus = os.cpus();
  const report = {
    benchmark: "JB Expert QA isolated performance context",
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    ci: {
      commit: process.env.GITHUB_SHA ?? null,
      ref: process.env.GITHUB_REF_NAME ?? null,
      runId: process.env.GITHUB_RUN_ID ?? null,
      runner: process.env.RUNNER_NAME ?? null
    },
    runtime: {
      node: process.version,
      v8: process.versions.v8,
      platform: process.platform,
      architecture: process.arch,
      cpuModel: cpus[0]?.model ?? "unknown",
      logicalCpus: cpus.length
    },
    configuration: {
      iterationsPerMode: iterations,
      warmupAuditsPerMode: 1,
      thresholds: "informational only",
      externalServices: false
    },
    fixture: {
      interactiveControls: 180,
      additionalDomNodes: 1800,
      localHttpServer: true,
      externalServices: false,
      sameOriginOnly: true,
      networkThrottling: false,
      browser: "Playwright Chromium"
    },
    results,
    medianSpeedup: Number((results.full.medianMs / results.minimal.medianMs).toFixed(3)),
    resources: {
      cpuUserMs: Number((cpu.user / 1000).toFixed(2)),
      cpuSystemMs: Number((cpu.system / 1000).toFixed(2)),
      rssBeforeMiB: Number((memoryBefore.rss / MiB).toFixed(2)),
      rssAfterMiB: Number((memoryAfter.rss / MiB).toFixed(2)),
      rssPeakMiB: Number((peakRssBytes / MiB).toFixed(2)),
      rssPeakDeltaMiB: Number(((peakRssBytes - memoryBefore.rss) / MiB).toFixed(2)),
      heapUsedDeltaMiB: Number(((memoryAfter.heapUsed - memoryBefore.heapUsed) / MiB).toFixed(2))
    },
    interpretation: "Informational only. The report measures the Node process and local synthetic browser fixture; compare equivalent Node, browser, OS and runner conditions."
  };

  const summary = [
    "# JB Expert QA browser performance benchmark",
    "",
    "- Generated: " + report.generatedAt,
    "- Commit: " + (report.ci.commit ?? "local"),
    "- Runtime: " + report.runtime.node + " / " + report.runtime.platform + " / " + report.runtime.architecture,
    "- CPU: " + report.runtime.cpuModel + " (" + report.runtime.logicalCpus + " logical CPUs)",
    "",
    "| Mode | Median | p95 | p99 |",
    "|---|---:|---:|---:|",
    "| Full context | " + results.full.medianMs + " ms | " + results.full.p95Ms + " ms | " + results.full.p99Ms + " ms |",
    "| Minimal context | " + results.minimal.medianMs + " ms | " + results.minimal.p95Ms + " ms | " + results.minimal.p99Ms + " ms |",
    "",
    "Full/minimal median ratio: " + report.medianSpeedup + "x",
    "",
    "Node-process resource measurements are reported separately from Chromium child-process resource consumption; this script does not attribute per-browser-process CPU/RSS.",
    ""
  ].join("\n");

  await mkdir(outputDir, { recursive: true });
  await writeFile(path.join(outputDir, "performance-qa-benchmark.json"), JSON.stringify(report, null, 2) + "\n");
  await writeFile(path.join(outputDir, "summary.md"), summary);
  console.log(JSON.stringify(report, null, 2));
} finally {
  if (server.listening) {
    await new Promise((resolve) => server.close(resolve));
  }
}
