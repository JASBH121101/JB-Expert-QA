import { readFileSync, writeFileSync } from "node:fs";

function readValidatedHostReport({ reportPath, expectedCommit, platform }) {
  if (typeof reportPath !== "string" || reportPath.length === 0) return null;
  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  if (report?.schema !== "jb.expert-qa.os-security-boundary-lab/v1" ||
      report.platform !== platform ||
      (expectedCommit && report.commit !== expectedCommit) ||
      report.hostBoundaryProbe !== "pass" ||
      report.scope?.syntheticFixturesOnly !== true ||
      report.scope?.malwareSamplesExecuted !== false ||
      report.scope?.productionTargetsTested !== false ||
      report.scope?.externalNetworkRequests !== 0) {
    throw new Error("OS boundary report does not match the expected exact-SHA host-probe evidence");
  }
  return report;
}

function writeReport(reportPath, report) {
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
}

export function recordLinuxBubblewrapRunnerStage({ reportPath, expectedCommit, evidence }) {
  const report = readValidatedHostReport({
    reportPath,
    expectedCommit,
    platform: "linux"
  });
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
  writeReport(reportPath, report);
  return true;
}

export function recordProductionAdapterIntegration({ reportPath, expectedCommit, platform, evidence }) {
  const report = readValidatedHostReport({ reportPath, expectedCommit, platform });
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
  report.scope = {
    ...report.scope,
    adapterExecutionIntegration: "pass",
    productionAdapterIntegration: "pass",
    interpretation: platform === "win32"
      ? "The production contained-process runner launched a synthetic adapter inside a disposable AppContainer; token, filesystem, loopback, Job Object and cleanup evidence passed. No malware samples or external production targets were executed."
      : "The production contained-process runner launched the adapter inside Bubblewrap and its real cgroup v2 scope; namespace, filesystem, network, resource and lifecycle cleanup evidence passed. No malware samples or external production targets were executed."
  };
  writeReport(reportPath, report);
  return true;
}
