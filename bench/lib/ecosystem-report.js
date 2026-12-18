function readNumber(source, keys) {
  for (const key of keys) {
    const value = source?.[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}

function putIfDefined(target, key, value) {
  if (value !== undefined) target[key] = value;
}

function normalizeCase(engineId, source) {
  const latencyMs = {};
  const latencyFields = {
    mean: ["meanMs", "averageMsPerFile"],
    median: ["medianMs", "medianMsPerFile"],
    p95: ["p95Ms", "p95MsPerFile"],
    p99: ["p99Ms", "p99MsPerFile"],
    min: ["minMs", "minMsPerFile"],
    max: ["maxMs", "maxMsPerFile"]
  };
  for (const [name, aliases] of Object.entries(latencyFields)) {
    putIfDefined(latencyMs, name, readNumber(source, aliases));
  }

  const throughput = [];
  const throughputFields = [
    ["ruleEvaluationsPerSecond", "rule evaluations/s"],
    ["scannedMiBPerSecond", "MiB/s"],
    ["MiBPerSecond", "MiB/s"],
    ["uploadsPerSecond", "uploads/s"],
    ["filesPerSecond", "files/s"],
    ["jobsPerSecond", "jobs/s"],
    ["operationsPerSecond", "operations/s"]
  ];
  for (const [field, unit] of throughputFields) {
    const value = readNumber(source, [field]);
    if (value !== undefined) throughput.push({ metric: field, value, unit });
  }

  const memoryBefore = source.memoryBefore;
  const memoryAfter = source.memoryAfter;
  const memoryMiB = {};
  const memoryFields = {
    rssBefore: [source.rssBeforeMiB, memoryBefore?.rssMiB],
    rssAfter: [source.rssAfterMiB, memoryAfter?.rssMiB],
    rssPeak: [source.rssPeakMiB],
    rssPeakDelta: [source.rssPeakDeltaMiB],
    rssDelta: [source.rssDeltaMiB],
    heapUsedDelta: [source.heapUsedDeltaMiB],
    heapUsedBefore: [memoryBefore?.heapUsedMiB],
    heapUsedAfter: [memoryAfter?.heapUsedMiB],
    externalBefore: [memoryBefore?.externalMiB],
    externalAfter: [memoryAfter?.externalMiB]
  };
  for (const [name, candidates] of Object.entries(memoryFields)) {
    const value = candidates.find((candidate) =>
      typeof candidate === "number" && Number.isFinite(candidate)
    );
    putIfDefined(memoryMiB, name, value);
  }

  const cpuMs = {};
  putIfDefined(cpuMs, "user", readNumber(source, ["cpuUserMs"]));
  putIfDefined(cpuMs, "system", readNumber(source, ["cpuSystemMs"]));

  const workload = {};
  for (const key of [
    "ruleCount", "sourceBytes", "fixtureBytes", "iterations", "signatureCount",
    "concurrency", "batches", "operationsPerSample", "inputMessages",
    "operationsPerIteration", "jobCount", "maxJobsPerTick",
    "schedulerIntervalMs", "actionWorkUnits", "ticks", "completedJobs", "failedJobs"
  ]) {
    putIfDefined(workload, key, source[key]);
  }

  const actionTiming = {};
  for (const [target, sourceKey] of [
    ["queueWaitMs", "queueWait"],
    ["actionExecutionMs", "actionExecution"]
  ]) {
    const sourceTiming = source[sourceKey];
    if (!sourceTiming || typeof sourceTiming !== "object") continue;
    const normalizedTiming = {};
    for (const key of ["meanMs", "medianMs", "p95Ms", "p99Ms", "minMs", "maxMs"]) {
      const value = readNumber(sourceTiming, [key]);
      putIfDefined(normalizedTiming, key.replace(/Ms$/u, ""), value);
    }
    if (Object.keys(normalizedTiming).length) actionTiming[target] = normalizedTiming;
  }

  const measurements = {
    latencyMs,
    throughput,
    ...actionTiming
  };
  if (Object.keys(cpuMs).length) measurements.cpuMs = cpuMs;
  if (Object.keys(memoryMiB).length) measurements.memoryMiB = memoryMiB;

  const measured = [];
  if (Object.keys(latencyMs).length) measured.push("latency");
  if (throughput.length) measured.push("throughput");
  if (Object.keys(cpuMs).length) measured.push("cpu");
  if (Object.keys(memoryMiB).length) measured.push("memory");

  return {
    engine: engineId,
    scenario: String(source.name ?? "unnamed"),
    status: source.status ?? "measured",
    measurements,
    measurementCoverage: measured,
    workload,
    ...(source.findingsPerAudit !== undefined
      ? { findingsPerAudit: source.findingsPerAudit } : {}),
    ...(source.verdict !== undefined ? { verdict: source.verdict } : {})
  };
}

function sourceCases(report) {
  if (Array.isArray(report.cases)) return report.cases;
  if (report.results && typeof report.results === "object") {
    return Object.entries(report.results).map(([name, values]) => ({
      name,
      ...values
    }));
  }
  throw new TypeError("benchmark report must contain cases[] or results{}");
}

function normalizeRunResources(report) {
  const resources = report.resources;
  if (!resources || typeof resources !== "object") return null;

  const cpuMs = {};
  putIfDefined(cpuMs, "user", readNumber(resources, ["cpuUserMs"]));
  putIfDefined(cpuMs, "system", readNumber(resources, ["cpuSystemMs"]));

  const memoryMiB = {};
  for (const [name, field] of [
    ["rssBefore", "rssBeforeMiB"],
    ["rssAfter", "rssAfterMiB"],
    ["rssPeak", "rssPeakMiB"],
    ["rssPeakDelta", "rssPeakDeltaMiB"],
    ["heapUsedDelta", "heapUsedDeltaMiB"]
  ]) {
    putIfDefined(memoryMiB, name, readNumber(resources, [field]));
  }

  const normalized = {};
  if (Object.keys(cpuMs).length) normalized.cpuMs = cpuMs;
  if (Object.keys(memoryMiB).length) normalized.memoryMiB = memoryMiB;
  return Object.keys(normalized).length ? normalized : null;
}

function normalizeSource(source) {
  if (!source || typeof source.id !== "string" ||
      typeof source.report !== "object" || source.report === null) {
    throw new TypeError("each benchmark source requires an id and report object");
  }
  const cases = sourceCases(source.report);
  if (cases.length === 0) {
    throw new TypeError("benchmark source " + source.id + " has no measured cases");
  }

  const comparisons = [];
  const speedup = readNumber(source.report, ["medianSpeedup"]);
  if (speedup !== undefined) {
    comparisons.push({
      name: "full-to-minimal median latency ratio",
      value: speedup,
      unit: "x"
    });
  }

  const normalized = {
    id: source.id,
    name: String(source.report.benchmark ?? source.id),
    generatedAt: source.report.generatedAt ?? null,
    runtime: source.report.runtime ?? null,
    scope: {
      configuration: source.report.configuration ?? null,
      fixture: source.report.fixture ?? null,
      interpretation: source.report.interpretation ?? null,
      externalServices: source.report.configuration?.externalServices ??
        source.report.fixture?.externalServices ?? null,
      thresholds: source.report.configuration?.thresholds ??
        source.report.configuration?.performanceThresholds ?? null
    },
    comparisons,
    setupMetrics: source.report.engineInitialization ?? null,
    cases: cases.map((item) => normalizeCase(source.id, item))
  };
  const runResources = normalizeRunResources(source.report);
  if (runResources) normalized.runResources = runResources;
  return normalized;
}

export function createEcosystemReport({
  generatedAt = new Date().toISOString(),
  git = {},
  runner = {},
  sources
} = {}) {
  if (!Array.isArray(sources) || sources.length === 0) {
    throw new TypeError("sources must be a non-empty array");
  }

  const engines = sources.map(normalizeSource);
  const scenarioCount = engines.reduce((sum, engine) => sum + engine.cases.length, 0);
  return {
    schema: "jb.performance.ecosystem/v1",
    schemaVersion: 1,
    generatedAt,
    git: {
      commit: git.commit ?? null,
      ref: git.ref ?? null,
      runId: git.runId ?? null,
      workflow: git.workflow ?? null
    },
    runner: {
      node: runner.node ?? process.version,
      v8: runner.v8 ?? process.versions.v8,
      platform: runner.platform ?? process.platform,
      architecture: runner.architecture ?? process.arch,
      cpuModel: runner.cpuModel ?? null,
      logicalCpus: runner.logicalCpus ?? null
    },
    summary: {
      enginesMeasured: engines.length,
      scenariosMeasured: scenarioCount,
      status: "completed",
      thresholds: "informational only; no machine-dependent pass/fail limits"
    },
    engines
  };
}

function display(value, digits = 2) {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toFixed(digits)
    : "—";
}

export function renderEcosystemMarkdown(report) {
  const lines = [
    "# JB engines — ecosystem performance report",
    "",
    "- Generated: " + report.generatedAt,
    "- Commit: " + (report.git.commit ?? "local"),
    "- Ref: " + (report.git.ref ?? "local"),
    "- Node: " + report.runner.node,
    "- Runtime: " + report.runner.platform + " / " + report.runner.architecture,
    "- CPU: " + (report.runner.cpuModel ?? "not reported") +
      " (" + (report.runner.logicalCpus ?? "unknown") + " logical CPUs)",
    "- Engines measured: " + report.summary.enginesMeasured,
    "- Scenarios measured: " + report.summary.scenariosMeasured,
    "",
    "| Engine | Scenario | Median E2E | p95 E2E | Queue wait | Action | Throughput | Peak RSS |",
    "|---|---|---:|---:|---:|---:|---:|---:|"
  ];

  for (const engine of report.engines) {
    for (const item of engine.cases) {
      const latency = item.measurements.latencyMs;
      const throughput = item.measurements.throughput
        .map((metric) => display(metric.value) + " " + metric.unit)
        .join("; ");
      const queueWait = item.measurements.queueWaitMs?.median;
      const actionExecution = item.measurements.actionExecutionMs?.median;
      const peak = item.measurements.memoryMiB?.rssPeak;
      lines.push(
        "| " + engine.id + " | " + item.scenario + " | " +
        display(latency.median) + " ms | " + display(latency.p95) + " ms | " +
        (queueWait !== undefined ? display(queueWait) + " ms" : "—") + " | " +
        (actionExecution !== undefined ? display(actionExecution) + " ms" : "—") + " | " +
        (throughput || "—") +
        " | " + (peak !== undefined ? display(peak) + " MiB" : "—") + " |"
      );
    }
  }

  const runResourceEngines = report.engines.filter((engine) => engine.runResources);
  if (runResourceEngines.length) {
    lines.push(
      "",
      "## Run-level resources",
      "",
      "| Engine | CPU user | CPU system | RSS peak | Heap delta |",
      "|---|---:|---:|---:|---:|"
    );
    for (const engine of runResourceEngines) {
      const cpu = engine.runResources.cpuMs ?? {};
      const memory = engine.runResources.memoryMiB ?? {};
      lines.push(
        "| " + engine.id + " | " + display(cpu.user) + " ms | " +
        display(cpu.system) + " ms | " + display(memory.rssPeak) + " MiB | " +
        display(memory.heapUsedDelta) + " MiB |"
      );
    }
  }

  lines.push(
    "",
    "## Measurement contract",
    "",
    "This report normalizes only metrics emitted by each engine benchmark. A dash means that the source benchmark did not measure that metric; values are never inferred or filled with zero.",
    "",
    "The engine-specific scope and fixture descriptions remain available in ecosystem-benchmark.json. Synthetic fixtures, in-memory adapters, warm-cache settings and omitted external-service latency must not be interpreted as production traffic.",
    "",
    "Results are informational. Compare only runs with equivalent runner image, Node/V8 version, architecture, workload, fixture and cache state. No automatic regression threshold is applied across unlike runners.",
    ""
  );
  return lines.join("\n");
}
