import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  createEcosystemReport,
  renderEcosystemMarkdown
} from "./lib/ecosystem-report.js";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputRoot = path.resolve(
  process.env.ECOSYSTEM_BENCH_OUTPUT_DIR ?? "benchmark-results/ecosystem"
);

const benchmarks = [
  {
    id: "expert-qa",
    script: "bench/run.js",
    directory: "expert-qa",
    report: "expert-qa-benchmark.json",
    environment: { BENCH_ITERATIONS: process.env.ECOSYSTEM_EXPERT_ITERATIONS ?? "8" }
  },
  {
    id: "performance-qa",
    script: "bench/performance-audit.js",
    directory: "performance-qa",
    report: "performance-qa-benchmark.json",
    environment: { BENCH_ITERATIONS: process.env.ECOSYSTEM_BROWSER_ITERATIONS ?? "2" }
  },
  {
    id: "language-qa",
    script: "bench/language-qa.js",
    directory: "language-qa",
    report: "language-qa-benchmark.json",
    environment: {
      JB_LANGUAGE_QA_BENCH_ITERATIONS: process.env.ECOSYSTEM_LANGUAGE_ITERATIONS ?? "20"
    },
    languageOutput: true
  },
  {
    id: "security-guard",
    script: "bench/security-guard.js",
    directory: "security-guard",
    report: "security-guard-benchmark.json",
    environment: { BENCH_ITERATIONS: process.env.ECOSYSTEM_GUARD_ITERATIONS ?? "8" }
  },
  {
    id: "execution-stack",
    script: "bench/execution-stack.js",
    directory: "execution-stack",
    report: "execution-stack-benchmark.json",
    environment: {}
  },
  {
    id: "malware-engine",
    script: "packages/malware-engine/bench/run.js",
    directory: "malware-engine",
    report: "malware-engine-benchmark.json",
    environment: { BENCH_ITERATIONS: process.env.ECOSYSTEM_MALWARE_ITERATIONS ?? "3" }
  }
];

function runBenchmark(benchmark, directory) {
  const scriptPath = path.join(repositoryRoot, benchmark.script);
  const env = {
    ...process.env,
    ...benchmark.environment,
    BENCH_OUTPUT_DIR: directory
  };
  if (benchmark.languageOutput) {
    env.JB_LANGUAGE_QA_BENCHMARK_OUTPUT_DIR = directory;
  }

  process.stdout.write("\n[ecosystem-benchmark] Running " + benchmark.id + "\n");
  const result = spawnSync(process.execPath, [scriptPath], {
    cwd: repositoryRoot,
    env,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024
  });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write(result.stdout ?? "");
    process.stderr.write(result.stderr ?? "");
    throw new Error(
      benchmark.id + " benchmark failed with exit code " +
      String(result.status) + (result.signal ? " (signal " + result.signal + ")" : "")
    );
  }
  process.stdout.write("[ecosystem-benchmark] " + benchmark.id + " completed\n");
}

async function readJson(filePath) {
  let content;
  try {
    content = await readFile(filePath, "utf8");
  } catch (error) {
    throw new Error("Missing benchmark report " + filePath + ": " + error.message);
  }
  try {
    return JSON.parse(content);
  } catch (error) {
    throw new Error("Invalid JSON benchmark report " + filePath + ": " + error.message);
  }
}

await mkdir(outputRoot, { recursive: true });

const sources = [];
for (const benchmark of benchmarks) {
  const directory = path.join(outputRoot, benchmark.directory);
  await mkdir(directory, { recursive: true });
  const reportPath = path.join(directory, benchmark.report);
  await rm(reportPath, { force: true });
  runBenchmark(benchmark, directory);
  sources.push({
    id: benchmark.id,
    report: await readJson(reportPath)
  });
}

const cpus = os.cpus();
const ecosystem = createEcosystemReport({
  git: {
    commit: process.env.GITHUB_SHA ?? null,
    ref: process.env.GITHUB_REF_NAME ?? null,
    runId: process.env.GITHUB_RUN_ID ?? null,
    workflow: process.env.GITHUB_WORKFLOW ?? null
  },
  runner: {
    node: process.version,
    v8: process.versions.v8,
    platform: process.platform,
    architecture: process.arch,
    cpuModel: cpus[0]?.model ?? "unknown",
    logicalCpus: cpus.length
  },
  sources
});

const summary = renderEcosystemMarkdown(ecosystem);
await writeFile(
  path.join(outputRoot, "ecosystem-benchmark.json"),
  JSON.stringify(ecosystem, null, 2) + "\n"
);
await writeFile(path.join(outputRoot, "summary.md"), summary + "\n");

process.stdout.write("\n" + summary + "\n");
process.stdout.write(
  "[ecosystem-benchmark] Completed " + ecosystem.summary.enginesMeasured +
  " engines and " + ecosystem.summary.scenariosMeasured + " scenarios.\n"
);
