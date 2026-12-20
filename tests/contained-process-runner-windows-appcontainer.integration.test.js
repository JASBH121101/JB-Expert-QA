import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createContainedLocalProcessEngineRunner } from "../src/agent/contained-process-runner.js";
import { recordProductionAdapterIntegration } from "./fixtures/os-security-boundary/report-evidence.js";

function isDenied(operation) {
  try {
    operation();
    return false;
  } catch (error) {
    return ["EACCES", "EPERM", "ENOENT", "EROFS"].includes(error?.code);
  }
}

test("production contained runner launches the real adapter in AppContainer and keeps descendants in its Job Object", {
  skip: process.platform !== "win32"
}, async (t) => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-windows-appcontainer-runner-"));
  const privateRoot = await mkdtemp(join(tmpdir(), "jbqa-windows-appcontainer-private-"));
  const modulePath = join(root, "runner.mjs");
  const hostSentinel = join(privateRoot, "host-only-sentinel.txt");
  await writeFile(hostSentinel, "host-only", "utf8");
  await writeFile(modulePath, `
    import { readFileSync, writeFileSync } from "node:fs";
    import { join } from "node:path";
    import { spawn } from "node:child_process";

    export async function run(input) {
      const scratchRoot = process.env.TEMP;
      const scratchProbe = join(scratchRoot, "jbqa-appcontainer-" + process.pid + ".txt");
      writeFileSync(scratchProbe, "scratch-ok");
      const scratchWriteAllowed = readFileSync(scratchProbe, "utf8") === "scratch-ok";

      const descendant = spawn(process.execPath, [
        "-e",
        "setInterval(() => {}, 1000)"
      ], { stdio: "ignore", windowsHide: true });
      descendant.unref();

      await new Promise((resolve) => setTimeout(resolve, input.holdMs));
      return {
        appContainerTokenVerified: process.env.JBQA_APP_CONTAINER_TOKEN_VERIFIED === "1",
        appContainerCapabilityCount: process.env.JBQA_APP_CONTAINER_CAPABILITY_COUNT,
        appContainerSidValid: /^S-1-15-2-(?:[0-9]+-)*[0-9]+$/.test(process.env.JBQA_APP_CONTAINER_SID || ""),
        hostSentinelReadDenied: isDenied(() => readFileSync(input.hostSentinel, "utf8")),
        originalHostModuleReadDenied: isDenied(() => readFileSync(input.hostModulePath, "utf8")),
        stagedWorkspaceWriteDenied: isDenied(() => writeFileSync(process.env.JBQA_APP_CONTAINER_WORKSPACE_ROOT + "/must-not-write.txt", "x")),
        scratchWriteAllowed,
        descendantPid: descendant.pid,
        processId: process.pid
      };
    }

    function isDenied(operation) {
      try { operation(); return false; }
      catch (error) { return ["EACCES", "EPERM", "ENOENT", "EROFS"].includes(error && error.code); }
    }
  `, "utf8");

  const runner = createContainedLocalProcessEngineRunner({
    runner: {
      engineId: "jb.test.windows-appcontainer-production",
      moduleRoot: root,
      modulePath,
      cwd: root,
      timeoutMs: 180000,
      killGraceMs: 250
    },
    containment: {
      policy: {
        required: true,
        allowUncontainedFallback: false,
        requireOsSecurityBoundary: true,
        memoryLimit: "512MiB",
        cpuLimit: 50,
        processLimit: 16
      }
    }
  });

  try {
    const before = runner.getStatus();
    assert.equal(before.containmentDispatcher.mode, "windows-job-object");
    assert.equal(before.containmentDispatcher.enforced, true);
    assert.equal(before.containmentDispatcher.securityBoundary.mode, "windows-appcontainer");
    assert.equal(before.containmentDispatcher.securityBoundary.required, true);
    assert.equal(before.containmentDispatcher.securityBoundary.identityIsolation, false);
    assert.equal(before.containmentDispatcher.securityBoundary.filesystemIsolation, false);
    assert.equal(before.containmentDispatcher.securityBoundary.networkIsolation, false);
    assert.equal(before.containmentDispatcher.securityBoundary.processIsolation, false);

    const active = runner.run({
      hostSentinel,
      hostModulePath: modulePath,
      holdMs: 4000
    });
    let settled = null;
    const tracked = active.then(
      (value) => { settled = { value }; return settled; },
      (error) => {
        t.diagnostic("Sanitized AppContainer preparation/launch code: " +
          (error?.cause?.code ?? error?.code ?? "UNKNOWN") +
          (error?.cause?.cleanupCode ? "; cleanup=" + error.cause.cleanupCode : ""));
        settled = { error };
        return settled;
      }
    );

    const deadline = Date.now() + 150000;
    let processCount = 0;
    while (Date.now() < deadline && settled === null) {
      processCount = runner.getStatus().resourceContainment.activeUsage?.processCount ?? 0;
      if (processCount >= 4) break;
      await Promise.race([
        tracked,
        new Promise((resolve) => setTimeout(resolve, 50))
      ]);
    }
    if (settled?.error) {
      const cause = settled.error.cause?.code ?? settled.error.code ?? "UNKNOWN";
      const cleanup = settled.error.cause?.cleanupCode;
      assert.fail("AppContainer adapter startup failed; sanitized cause=" + cause +
        (cleanup ? "; cleanup=" + cleanup : ""));
    }
    assert.ok(
      processCount >= 4,
      "the Job Object must account for the host broker, PowerShell launcher, AppContainer adapter and its child process"
    );

    let completionTimer;
    const completed = await Promise.race([
      tracked,
      new Promise((_, reject) => {
        completionTimer = setTimeout(
          () => reject(new Error("AppContainer adapter did not finish after the active Job Object tree was observed")),
          15000
        );
      })
    ]).finally(() => clearTimeout(completionTimer));
    assert.equal(completed.error, undefined,
      "AppContainer adapter launch failed; sanitized cause=" + (completed.error?.cause?.code ?? "UNKNOWN"));

    const result = completed.value;
    assert.equal(result.appContainerTokenVerified, true);
    assert.equal(result.appContainerCapabilityCount, "0");
    assert.equal(result.appContainerSidValid, true);
    assert.equal(result.hostSentinelReadDenied, true);
    assert.equal(result.originalHostModuleReadDenied, true);
    assert.equal(result.stagedWorkspaceWriteDenied, true);
    assert.equal(result.scratchWriteAllowed, true);
    assert.ok(Number.isSafeInteger(result.descendantPid) && result.descendantPid > 0);
    assert.ok(Number.isSafeInteger(result.processId) && result.processId > 0);

    const dispatchBoundary = runner.getStatus().containmentDispatcher.securityBoundary;
    assert.equal(dispatchBoundary.status, "verified-for-last-execution");
    assert.equal(dispatchBoundary.identityIsolation, true);
    assert.equal(dispatchBoundary.filesystemIsolation, true);
    assert.equal(dispatchBoundary.networkIsolation, true);
    assert.equal(dispatchBoundary.processIsolation, true);
    const boundary = runner.getStatus().securityBoundary;
    assert.equal(boundary.launcher.attestedExecutions, 1);
    assert.equal(boundary.launcher.lastExecutionStatus, "pass");
    assert.equal(runner.getStatus().activeResourceScopes, 0);
    assert.equal(runner.getStatus().containmentDispatcher.activeScopes, 0);

    const closed = await runner.close();
    assert.equal(closed.containmentDispatcher.activeScopes, 0);
    assert.equal(closed.securityBoundary.launcher.activeExecutions, 0);
    assert.equal(closed.securityBoundary.launcher.state, "closed");
    assert.equal(closed.eventJournal.emissionFailures, 0);
    if (process.env.JBQA_OS_SECURITY_BOUNDARY_REPORT_PATH) {
      recordProductionAdapterIntegration({
        reportPath: process.env.JBQA_OS_SECURITY_BOUNDARY_REPORT_PATH,
        expectedCommit: process.env.GITHUB_SHA,
        platform: "win32",
        evidence: {
          status: "pass",
          platform: "win32",
          launcher: "windows-appcontainer",
          identityIsolation: dispatchBoundary.identityIsolation,
          filesystemIsolation: dispatchBoundary.filesystemIsolation &&
            result.hostSentinelReadDenied && result.originalHostModuleReadDenied &&
            result.stagedWorkspaceWriteDenied && result.scratchWriteAllowed,
          networkIsolation: dispatchBoundary.networkIsolation,
          processIsolation: dispatchBoundary.processIsolation,
          noUncontainedFallback: true,
          appContainerTokenVerified: result.appContainerTokenVerified &&
            result.appContainerSidValid && result.appContainerCapabilityCount === "0",
          zeroCapabilities: result.appContainerCapabilityCount === "0",
          jobObjectDescendantContainment: Number.isSafeInteger(result.descendantPid) &&
            result.descendantPid > 0 &&
            runner.getStatus().resourceContainment.activeUsage === null,
          cleanupVerified: runner.getStatus().activeResourceScopes === 0 &&
            runner.getStatus().containmentDispatcher.activeScopes === 0 &&
            closed.securityBoundary.launcher.activeExecutions === 0 &&
            closed.eventJournal.emissionFailures === 0,
          attestedExecutions: boundary.launcher.attestedExecutions
        }
      });
    }
  } finally {
    await runner.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true });
    await rm(privateRoot, { recursive: true, force: true });
  }
});
