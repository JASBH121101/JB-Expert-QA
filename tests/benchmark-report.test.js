import test from "node:test";
import assert from "node:assert/strict";
import {
  createEcosystemReport,
  renderEcosystemMarkdown
} from "../bench/lib/ecosystem-report.js";

test("ecosystem report normalizes latency, throughput, CPU and memory aliases", () => {
  const report = createEcosystemReport({
    git: { commit: "abc123", ref: "main" },
    sources: [{
      id: "expert-qa",
      report: {
        benchmark: "Expert QA",
        generatedAt: "2026-12-18T00:00:00.000Z",
        cases: [{
          name: "128-rules",
          meanMs: 1.2,
          medianMs: 1.1,
          p95Ms: 1.8,
          p99Ms: 1.9,
          ruleEvaluationsPerSecond: 1200,
          scannedMiBPerSecond: 50,
          cpuUserMs: 2.5,
          cpuSystemMs: 0.5,
          rssBeforeMiB: 40,
          rssAfterMiB: 43,
          rssPeakMiB: 44,
          heapUsedDeltaMiB: 1.2,
          ruleCount: 128,
          status: "passed"
        }]
      }
    }]
  });

  assert.equal(report.schema, "jb.performance.ecosystem/v1");
  assert.equal(report.summary.enginesMeasured, 1);
  assert.equal(report.summary.scenariosMeasured, 1);
  const item = report.engines[0].cases[0];
  assert.equal(item.measurements.latencyMs.median, 1.1);
  assert.equal(item.measurements.throughput[0].unit, "rule evaluations/s");
  assert.equal(item.measurements.throughput.length, 2);
  assert.equal(item.measurements.throughput[1].unit, "MiB/s");
  assert.deepEqual(item.measurements.cpuMs, { user: 2.5, system: 0.5 });
  assert.equal(item.measurements.memoryMiB.rssPeak, 44);
  assert.equal(item.workload.ruleCount, 128);
});

test("ecosystem report adapts performance audit full/minimal cases", () => {
  const report = createEcosystemReport({
    sources: [{
      id: "performance-qa",
      report: {
        benchmark: "Browser context",
        resources: { cpuUserMs: 3.2, cpuSystemMs: 0.8, rssPeakMiB: 71.5, heapUsedDeltaMiB: 2.1 },
        medianSpeedup: 1.6,
        results: {
          full: { meanMs: 18.2, medianMs: 17.4, p95Ms: 22.1, p99Ms: 22.1 },
          minimal: { meanMs: 11.4, medianMs: 10.9, p95Ms: 12.8, p99Ms: 12.8 }
        }
      }
    }]
  });

  const engine = report.engines[0];
  assert.equal(engine.cases.length, 2);
  assert.equal(engine.cases[0].scenario, "full");
  assert.equal(engine.cases[1].measurements.latencyMs.median, 10.9);
  assert.deepEqual(engine.comparisons, [{
    name: "full-to-minimal median latency ratio",
    value: 1.6,
    unit: "x"
  }]);
  assert.deepEqual(engine.runResources, {
    cpuMs: { user: 3.2, system: 0.8 },
    memoryMiB: { rssPeak: 71.5, heapUsedDelta: 2.1 }
  });
});

test("report omits metrics that the source did not measure instead of inventing zeros", () => {
  const report = createEcosystemReport({
    sources: [{
      id: "browser",
      report: {
        results: { minimal: { medianMs: 9.2 } }
      }
    }]
  });
  const item = report.engines[0].cases[0];
  assert.deepEqual(item.measurements, {
    latencyMs: { median: 9.2 },
    throughput: []
  });
  assert.deepEqual(item.measurementCoverage, ["latency"]);
  assert.equal(Object.hasOwn(item.measurements, "cpuMs"), false);
  assert.equal(Object.hasOwn(item.measurements, "memoryMiB"), false);
});

test("markdown summary labels missing values and includes the schema contract", () => {
  const report = createEcosystemReport({
    git: { commit: "abc123" },
    sources: [{
      id: "language-qa",
      report: { cases: [{ name: "catalog-500", medianMs: 2.2 }] }
    }]
  });
  const markdown = renderEcosystemMarkdown(report);
  assert.match(markdown, /language-qa/);
  assert.match(markdown, /catalog-500/);
  assert.match(markdown, /—/);
  assert.match(markdown, /never inferred or filled with zero/);
});


test("ecosystem report includes the scheduler-to-engine execution stack workload", () => {
  const report = createEcosystemReport({
    sources: [{
      id: "execution-stack",
      report: {
        benchmark: "Autonomous execution lifecycle",
        configuration: {
          scheduler: "real",
          worker: "real",
          runtime: "enabled"
        },
        cases: [{
          name: "queue-24-batch-4",
          medianMs: 7.2,
          p95Ms: 9.1,
          p99Ms: 9.8,
          jobsPerSecond: 130.2,
          queueWait: { meanMs: 5.1, medianMs: 4.9, p95Ms: 8.2, p99Ms: 8.2, minMs: 3.2, maxMs: 8.2 },
          actionExecution: { meanMs: 1.1, medianMs: 1.0, p95Ms: 1.8, p99Ms: 1.8, minMs: 0.8, maxMs: 1.8 },
          jobCount: 24,
          maxJobsPerTick: 4,
          schedulerIntervalMs: 10,
          actionWorkUnits: 2500,
          ticks: 6,
          completedJobs: 24,
          failedJobs: 0,
          cpuUserMs: 12.1,
          cpuSystemMs: 1.4,
          rssBeforeMiB: 60,
          rssAfterMiB: 61,
          rssPeakMiB: 62,
          heapUsedDeltaMiB: 0.8,
          status: "passed"
        }]
      }
    }]
  });

  const item = report.engines[0].cases[0];
  assert.equal(item.measurements.latencyMs.median, 7.2);
  assert.equal(item.measurements.throughput[0].unit, "jobs/s");
  assert.equal(item.measurements.queueWaitMs.median, 4.9);
  assert.equal(item.measurements.actionExecutionMs.median, 1.0);
  assert.equal(item.workload.jobCount, 24);
  assert.equal(item.workload.maxJobsPerTick, 4);
  assert.equal(item.workload.actionWorkUnits, 2500);
  assert.equal(item.measurements.memoryMiB.rssPeak, 62);
});
