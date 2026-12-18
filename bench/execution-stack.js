import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { createAutonomousExecutionEngine } from "../src/agent/autonomous-execution.js";
import { createAutonomousExecutionRuntime } from "../src/agent/execution-runtime.js";
import { createExecutionJobQueue } from "../src/agent/execution-job-queue.js";
import { createExecutionWorker } from "../src/agent/execution-worker.js";
import { createExecutionLifecycleSupervisor } from "../src/agent/execution-supervisor.js";
import { createAutonomousExecutionPollingScheduler } from "../src/agent/execution-polling-scheduler.js";

const MiB = 1024 * 1024;
const outputDir = path.resolve(process.env.BENCH_OUTPUT_DIR ?? "benchmark-results/execution-stack");
const POLL_INTERVAL_MS = 10;
const ACTION_TYPE = "qa.engine.synthetic-benchmark";

function percentile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
}

function summarize(values) {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return {
    meanMs: Number(mean.toFixed(3)),
    medianMs: Number(percentile(values, 0.5).toFixed(3)),
    p95Ms: Number(percentile(values, 0.95).toFixed(3)),
    p99Ms: Number(percentile(values, 0.99).toFixed(3)),
    minMs: Number(Math.min(...values).toFixed(3)),
    maxMs: Number(Math.max(...values).toFixed(3))
  };
}

function createStack({ scenario, jobCount, maxJobsPerTick, actionWorkUnits }) {
  const enqueuedAt = new Map();
  const queueCompletedAt = new Map();
  const endToEndSamples = [];
  const queueWaitSamples = [];
  const actionSamples = [];

  const engine = createAutonomousExecutionEngine({
    actions: [{
      type: ACTION_TYPE,
      risk: "low",
      permissions: ["qa:execute"],
      async execute({ executionId, input, signal }) {
        const started = performance.now();
        const admittedAt = enqueuedAt.get(executionId);
        if (admittedAt === undefined) {
          throw new Error("benchmark execution was not present in the enqueue clock");
        }
        if (signal.aborted) throw signal.reason ?? new Error("benchmark action aborted");
        queueWaitSamples.push(started - admittedAt);

        let checksum = (input.sequence + 1) >>> 0;
        for (let index = 0; index < input.workUnits; index += 1) {
          if ((index & 255) === 0 && signal.aborted) {
            throw signal.reason ?? new Error("benchmark action aborted");
          }
          checksum = (Math.imul(checksum ^ (index + 1), 1664525) + 1013904223) >>> 0;
        }

        const finished = performance.now();
        actionSamples.push(finished - started);
        return {
          sequence: input.sequence,
          workUnits: input.workUnits,
          checksum
        };
      }
    }],
    policy: {
      id: "jb-ecosystem-execution-stack-benchmark",
      grantedPermissions: ["qa:execute"],
      rules: [{ type: ACTION_TYPE, maxRisk: "low", scopes: [] }],
      limits: {
        maxActions: 1,
        maxExecutionMs: 30000,
        maxActionMs: 10000,
        approvalTimeoutMs: 1000,
        maxInputBytes: 4096,
        maxOutputBytes: 4096
      }
    }
  });

  const orchestrator = Object.freeze({
    listEngines: () => Object.freeze([Object.freeze({
      id: "jb.synthetic.execution-stack",
      name: "Synthetic deterministic execution action"
    })]),
    getPolicy: () => engine.getPolicy(),
    verifyLedger: () => engine.verifyLedger(),
    execute: (plan, options) => engine.execute(plan, options)
  });

  const runtime = createAutonomousExecutionRuntime({
    orchestrator,
    enabled: true
  });
  const queue = createExecutionJobQueue({
    maxQueueSize: jobCount + 4,
    maxJobs: jobCount + 8,
    maxAttempts: 1
  });
  // Instrument only the completion boundary; every operation still delegates to the real queue.
  const instrumentedQueue = Object.freeze({
    enqueue: (...args) => queue.enqueue(...args),
    claimNext: (...args) => queue.claimNext(...args),
    complete: (id, result) => {
      const completed = queue.complete(id, result);
      queueCompletedAt.set(id, performance.now());
      return completed;
    },
    fail: (...args) => queue.fail(...args),
    cancel: (...args) => queue.cancel(...args),
    cancelRunning: (...args) => queue.cancelRunning(...args),
    retryFailed: (...args) => queue.retryFailed(...args),
    requeueInterrupted: (...args) => queue.requeueInterrupted(...args),
    failInterrupted: (...args) => queue.failInterrupted(...args),
    getJob: (...args) => queue.getJob(...args),
    listJobs: (...args) => queue.listJobs(...args),
    removeTerminal: (...args) => queue.removeTerminal(...args),
    stats: (...args) => queue.stats(...args),
    close: (...args) => queue.close(...args)
  });
  const worker = createExecutionWorker({
    queue: instrumentedQueue,
    runtime,
    workerId: "ecosystem-bench-worker"
  });
  const supervisor = createExecutionLifecycleSupervisor({
    queue: instrumentedQueue,
    runtime,
    worker,
    supervisorId: "ecosystem-bench-supervisor"
  });
  const scheduler = createAutonomousExecutionPollingScheduler({
    supervisor,
    schedulerId: "ecosystem-bench-" + scenario,
    intervalMs: POLL_INTERVAL_MS,
    maxJobsPerTick
  });

  return {
    engine,
    runtime,
    queue,
    worker,
    supervisor,
    scheduler,
    enqueuedAt,
    queueCompletedAt,
    endToEndSamples,
    queueWaitSamples,
    actionSamples
  };
}

async function runCase({ name, jobCount, maxJobsPerTick, actionWorkUnits }) {
  const setupStarted = performance.now();
  const stack = createStack({
    scenario: name,
    jobCount,
    maxJobsPerTick,
    actionWorkUnits
  });
  const setupMs = performance.now() - setupStarted;
  const jobIds = [];

  for (let index = 0; index < jobCount; index += 1) {
    const jobId = "exec-bench-" + name + "-" + String(index).padStart(4, "0");
    stack.enqueuedAt.set(jobId, performance.now());
    const job = stack.supervisor.enqueue({
      id: "plan-" + name + "-" + index,
      actions: [{
        id: "action-" + name + "-" + index,
        type: ACTION_TYPE,
        input: { sequence: index, workUnits: actionWorkUnits }
      }]
    }, { id: jobId });
    assert.equal(job.state, "queued");
    jobIds.push(jobId);
  }

  const memoryBefore = process.memoryUsage();
  const cpuBefore = process.cpuUsage();
  let peakRssBytes = memoryBefore.rss;
  const sampler = setInterval(() => {
    peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);
  }, 5);
  const started = performance.now();
  const timeoutAt = Date.now() + 60000;

  try {
    stack.scheduler.start();
    while (true) {
      const jobs = jobIds.map((id) => stack.supervisor.getJob(id));
      if (jobs.some((job) => job === null)) {
        throw new Error(name + ": supervisor lost a benchmark queue job");
      }
      const failed = jobs.filter((job) => job.state !== "completed" &&
        job.state !== "queued" && job.state !== "running");
      if (failed.length) {
        throw new Error(name + ": benchmark jobs ended unexpectedly: " +
          failed.map((job) => job.state).join(","));
      }
      if (jobs.every((job) => job.state === "completed")) break;
      if (Date.now() >= timeoutAt) {
        throw new Error(name + ": execution stack benchmark exceeded 60 seconds");
      }
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
  } finally {
    await stack.scheduler.stop();
    clearInterval(sampler);
  }

  const elapsedMs = performance.now() - started;
  peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);
  const cpu = process.cpuUsage(cpuBefore);
  const memoryAfter = process.memoryUsage();
  const jobs = jobIds.map((id) => stack.supervisor.getJob(id));
  assert.equal(jobs.filter((job) => job.state === "completed").length, jobCount);
  for (const id of jobIds) {
    const completedAt = stack.queueCompletedAt.get(id);
    const admittedAt = stack.enqueuedAt.get(id);
    assert.equal(typeof completedAt, "number", name + ": queue completion timing missing");
    assert.equal(typeof admittedAt, "number", name + ": enqueue timing missing");
    stack.endToEndSamples.push(completedAt - admittedAt);
  }
  assert.equal(stack.endToEndSamples.length, jobCount);
  assert.equal(stack.queueWaitSamples.length, jobCount);
  assert.equal(stack.actionSamples.length, jobCount);

  const ledger = await stack.runtime.verifyLedger();
  assert.equal(ledger.valid, true, "real autonomous engine ledger must verify");
  const schedulerStatus = stack.scheduler.getStatus();
  assert.equal(schedulerStatus.processedJobs, jobCount);
  assert.equal(schedulerStatus.failedJobs, 0);
  const queueStats = stack.queue.stats();
  assert.equal(queueStats.completed, jobCount);
  assert.equal(queueStats.failed, 0);

  await stack.scheduler.close();

  return {
    name,
    jobCount,
    maxJobsPerTick,
    schedulerIntervalMs: POLL_INTERVAL_MS,
    actionWorkUnits,
    iterations: jobCount,
    ...summarize(stack.endToEndSamples),
    queueWait: summarize(stack.queueWaitSamples),
    actionExecution: summarize(stack.actionSamples),
    setupMs: Number(setupMs.toFixed(3)),
    elapsedMs: Number(elapsedMs.toFixed(3)),
    jobsPerSecond: Number((jobCount / (elapsedMs / 1000)).toFixed(2)),
    ticks: schedulerStatus.ticks,
    completedJobs: queueStats.completed,
    failedJobs: queueStats.failed,
    cpuUserMs: Number((cpu.user / 1000).toFixed(2)),
    cpuSystemMs: Number((cpu.system / 1000).toFixed(2)),
    rssBeforeMiB: Number((memoryBefore.rss / MiB).toFixed(2)),
    rssAfterMiB: Number((memoryAfter.rss / MiB).toFixed(2)),
    rssPeakMiB: Number((peakRssBytes / MiB).toFixed(2)),
    rssPeakDeltaMiB: Number(((peakRssBytes - memoryBefore.rss) / MiB).toFixed(2)),
    heapUsedDeltaMiB: Number(((memoryAfter.heapUsed - memoryBefore.heapUsed) / MiB).toFixed(2)),
    status: "passed"
  };
}

const cases = [];
for (const scenario of [
  { name: "queue-24-batch-4", jobCount: 24, maxJobsPerTick: 4, actionWorkUnits: 2500 },
  { name: "queue-48-batch-8", jobCount: 48, maxJobsPerTick: 8, actionWorkUnits: 2500 }
]) {
  cases.push(await runCase(scenario));
}

const cpus = os.cpus();
const report = {
  benchmark: "JB autonomous execution lifecycle end-to-end benchmark",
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
    scheduler: "real createAutonomousExecutionPollingScheduler",
    supervisor: "real createExecutionLifecycleSupervisor",
    worker: "real createExecutionWorker",
    queue: "real in-memory execution job queue",
    runtime: "real explicitly enabled AutonomousExecutionRuntime",
    engine: "real AutonomousExecutionEngine with a deterministic synthetic action",
    externalServices: false,
    persistence: false,
    thresholds: "informational only"
  },
  interpretation: "Measures scheduler → queue → worker → runtime → autonomous engine using a deterministic synthetic action. It is a local in-process orchestration benchmark, not a real website audit, production workload, persistent queue test, or external-service benchmark.",
  cases
};

const summary = [
  "# JB autonomous execution lifecycle benchmark",
  "",
  "- Generated: " + report.generatedAt,
  "- Commit: " + (report.ci.commit ?? "local"),
  "- Runtime: " + report.runtime.node + " / " + report.runtime.platform + " / " + report.runtime.architecture,
  "- CPU: " + report.runtime.cpuModel + " (" + report.runtime.logicalCpus + " logical CPUs)",
  "",
  "| Scenario | Jobs | Batch | Median E2E | p95 E2E | Jobs/sec | Ticks | Peak RSS |",
  "|---|---:|---:|---:|---:|---:|---:|---:|"
];
for (const item of report.cases) {
  summary.push(
    "| " + item.name + " | " + item.jobCount + " | " + item.maxJobsPerTick +
    " | " + item.medianMs + " ms | " + item.p95Ms + " ms | " +
    item.jobsPerSecond + " | " + item.ticks + " | " + item.rssPeakMiB + " MiB |"
  );
}
summary.push(
  "",
  "Each job traverses the actual in-memory queue, single-concurrency worker, enabled runtime, supervisor and autonomous execution engine. The registered action is deterministic synthetic CPU work.",
  "",
  "Results are informational. Compare only equivalent runner images, Node/V8 versions, action work units and batch/interval settings.",
  ""
);

await mkdir(outputDir, { recursive: true });
await writeFile(path.join(outputDir, "execution-stack-benchmark.json"), JSON.stringify(report, null, 2) + "\n");
await writeFile(path.join(outputDir, "summary.md"), summary.join("\n"));
console.log(JSON.stringify(report, null, 2));
