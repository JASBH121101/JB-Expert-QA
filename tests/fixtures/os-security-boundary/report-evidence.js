import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const PRODUCTION_SCHEMA = "jb.expert-qa.os-security-boundary-production-evidence/v1";

function evidencePath(reportPath) {
  return reportPath + ".production.json";
}

function loadEvidence({ reportPath, expectedCommit, platform }) {
  if (typeof reportPath !== "string" || reportPath.length === 0) return null;
  if (typeof expectedCommit !== "string" || expectedCommit.length < 7) {
    throw new Error("Exact commit SHA is required to persist production OS-boundary evidence");
  }
  const path = evidencePath(reportPath);
  let evidence;
  if (existsSync(path)) {
    evidence = JSON.parse(readFileSync(path, "utf8"));
  } else {
    evidence = {
      schema: PRODUCTION_SCHEMA,
      commit: expectedCommit,
      platform,
      productionAdapterStages: {},
      adapterExecutionIntegration: "pending"
    };
  }
  if (evidence?.schema !== PRODUCTION_SCHEMA ||
      evidence.commit !== expectedCommit ||
      evidence.platform !== platform) {
    throw new Error("Production OS-boundary sidecar does not match the expected exact SHA and platform");
  }
  return evidence;
}

function persistEvidence(reportPath, evidence) {
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(evidencePath(reportPath), JSON.stringify(evidence, null, 2) + "\n", { mode: 0o600 });
  // If the host probe has already completed, keep the main report current as well.
  if (existsSync(reportPath)) {
    const hostReport = JSON.parse(readFileSync(reportPath, "utf8"));
    const merged = mergeProductionAdapterEvidence(hostReport, { reportPath });
    writeFileSync(reportPath, JSON.stringify(merged, null, 2) + "\n", { mode: 0o600 });
  }
}

export function recordLinuxBubblewrapRunnerStage({ reportPath, expectedCommit, evidence }) {
  const report = loadEvidence({ reportPath, expectedCommit, platform: "linux" });
  if (!report) return false;
  const required = [
    "identityIsolation",
    "filesystemIsolation",
    "networkIsolation",
    "processIsolation",
    "attachBeforeAdapter",
    "noUncontainedFallback"
  ];
  if (evidence?.status !== "pass" ||
      required.some((key) => evidence[key] !== true)) {
    throw new Error("Linux Bubblewrap runner integration evidence is incomplete");
  }
  report.productionAdapterStages = {
    ...(report.productionAdapterStages ?? {}),
    linuxBubblewrapRunner: { ...evidence }
  };
  persistEvidence(reportPath, report);
  return true;
}

export function recordProductionAdapterIntegration({ reportPath, expectedCommit, platform, evidence }) {
  const report = loadEvidence({ reportPath, expectedCommit, platform });
  if (!report) return false;
  let verifiedEvidence = { ...evidence };
  if (platform === "linux") {
    const stage = report.productionAdapterStages?.linuxBubblewrapRunner;
    const stageRequired = [
      "identityIsolation",
      "filesystemIsolation",
      "networkIsolation",
      "processIsolation",
      "attachBeforeAdapter",
      "noUncontainedFallback"
    ];
    if (stage?.status !== "pass" ||
        stageRequired.some((key) => stage[key] !== true)) {
      throw new Error("Linux production adapter integration cannot pass without complete Bubblewrap runner evidence");
    }
    verifiedEvidence = {
      ...verifiedEvidence,
      identityIsolation: stage.identityIsolation,
      filesystemIsolation: stage.filesystemIsolation,
      networkIsolation: stage.networkIsolation,
      processIsolation: stage.processIsolation,
      attachBeforeAdapter: stage.attachBeforeAdapter,
      noUncontainedFallback: stage.noUncontainedFallback,
      linuxBubblewrapRunnerStageVerified: true
    };
  }
  const common = [
    "identityIsolation",
    "filesystemIsolation",
    "networkIsolation",
    "processIsolation",
    "noUncontainedFallback",
    "cleanupVerified"
  ];
  const platformRequired = platform === "linux"
    ? ["realCgroupV2", "linuxBubblewrapRunnerStageVerified"]
    : ["appContainerTokenVerified", "zeroCapabilities", "jobObjectDescendantContainment"];
  if (verifiedEvidence?.status !== "pass" ||
      common.concat(platformRequired).some((key) => verifiedEvidence[key] !== true)) {
    throw new Error("Production OS boundary integration evidence is incomplete");
  }
  report.adapterExecutionIntegration = "pass";
  report.productionAdapterIntegration = verifiedEvidence;
  persistEvidence(reportPath, report);
  return true;
}

export function mergeProductionAdapterEvidence(hostReport, { reportPath }) {
  if (typeof reportPath !== "string" || reportPath.length === 0) return hostReport;
  const path = evidencePath(reportPath);
  if (!existsSync(path)) return hostReport;
  const evidence = JSON.parse(readFileSync(path, "utf8"));
  if (evidence?.schema !== PRODUCTION_SCHEMA ||
      evidence.commit !== hostReport?.commit ||
      evidence.platform !== hostReport?.platform) {
    throw new Error("Production evidence sidecar does not match the host report exact SHA and platform");
  }
  const merged = {
    ...hostReport,
    ...(evidence.productionAdapterStages
      ? { productionAdapterStages: evidence.productionAdapterStages }
      : {})
  };
  if (evidence.adapterExecutionIntegration === "pass") {
    merged.adapterExecutionIntegration = "pass";
    merged.productionAdapterIntegration = evidence.productionAdapterIntegration;
    merged.scope = {
      ...merged.scope,
      adapterExecutionIntegration: "pass",
      productionAdapterIntegration: "pass",
      interpretation: hostReport.platform === "win32"
        ? "The production contained-process runner launched a synthetic adapter inside a disposable AppContainer; token, filesystem, loopback, Job Object and cleanup evidence passed. No malware samples or external production targets were executed."
        : "The production contained-process runner launched the adapter inside Bubblewrap and its real cgroup v2 scope; namespace, filesystem, network, resource and lifecycle cleanup evidence passed. No malware samples or external production targets were executed."
    };
  }
  return merged;
}
