import assert from "node:assert/strict";
import test from "node:test";
import {
  mkdtempSync, readlinkSync, readFileSync, rmSync, writeFileSync
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { createExecutionEventJournal } from "../src/agent/execution-event-journal.js";
import { createContainedLocalProcessEngineRunner } from "../src/agent/contained-process-runner.js";
import { recordProductionAdapterIntegration } from "./fixtures/os-security-boundary/report-evidence.js";

const cgroupRoot = process.env.JBQA_CGROUP_V2_TEST_ROOT;

test("production contained runner executes the adapter in Bubblewrap and its real cgroup v2 scope", {
  skip: process.platform !== "linux" || typeof cgroupRoot !== "string" || cgroupRoot.length === 0
}, async (t) => {
  if (process.getuid() === 0 || process.getgid() === 0) {
    assert.fail("the real OS-boundary integration must run as an unprivileged host user");
  }

  const root = mkdtempSync(path.join(os.tmpdir(), "jbqa-real-cgroup-boundary-"));
  const modulePath = path.join(root, "runner.mjs");
  const hostUserNamespace = readlinkSync("/proc/self/ns/user");
  const hostPidNamespace = readlinkSync("/proc/self/ns/pid");
  const hostNetworkNamespace = readlinkSync("/proc/self/ns/net");
  const hostUid = process.getuid();
  const hostGid = process.getgid();
  writeFileSync(modulePath, `
    import { readFileSync, readlinkSync } from "node:fs";
    import { spawn } from "node:child_process";

    export async function run(input) {
      if (input.mode === "hang-with-descendant") {
        const descendant = spawn(process.execPath, [
          "-e",
          "setInterval(() => {}, 1000)"
        ], { stdio: "ignore" });
        descendant.unref();
        return await new Promise(() => {});
      }
      const cgroupLines = readFileSync("/proc/self/cgroup", "utf8").split(/\\r?\\n/u);
      const ownCgroup = cgroupLines.find((line) => line.startsWith("0::")) ?? "";
      const status = readFileSync("/proc/self/status", "utf8");
      return {
        namespaceUid: process.getuid(),
        namespaceGid: process.getgid(),
        uidMap: readFileSync("/proc/self/uid_map", "utf8").trim(),
        gidMap: readFileSync("/proc/self/gid_map", "utf8").trim(),
        capabilitiesDropped: /^CapEff:\\s+0+$/mu.test(status),
        processIsNamespacePidOne: process.pid === 1,
        userNamespaceIsolated: readlinkSync("/proc/self/ns/user") !== input.hostUserNamespace,
        pidNamespaceIsolated: readlinkSync("/proc/self/ns/pid") !== input.hostPidNamespace,
        networkNamespaceIsolated: readlinkSync("/proc/self/ns/net") !== input.hostNetworkNamespace,
        realCgroupMembership: /(?:^|\\/)jbqa-[0-9a-f-]{36}(?:\\/|$)/u.test(ownCgroup)
      };
    }
  `, "utf8");

  const journal = createExecutionEventJournal({ maxEvents: 100 });
  const runner = createContainedLocalProcessEngineRunner({
    runner: {
      engineId: "jb.test.real-cgroup-os-boundary",
      moduleRoot: root,
      modulePath,
      cwd: root,
      timeoutMs: 15000,
      killGraceMs: 200
    },
    containment: {
      policy: {
        required: true,
        allowUncontainedFallback: false,
        requireOsSecurityBoundary: true,
        memoryLimit: "256MiB",
        cpuLimit: 50,
        processLimit: 16
      },
      cgroupRoot
    },
    eventJournal: journal
  });

  try {
    const before = runner.getStatus();
    assert.equal(before.containmentDispatcher.enforced, true);
    assert.equal(before.containmentDispatcher.resourceControllerReady, true);
    assert.equal(before.containmentDispatcher.mode, "linux-cgroup-v2");
    assert.equal(before.containmentDispatcher.securityBoundary.status, "linux-bubblewrap-launcher-ready");
    assert.equal(before.securityBoundary.launcher.mode, "linux-bubblewrap");

    const result = await runner.run({
      hostUserNamespace,
      hostPidNamespace,
      hostNetworkNamespace,
      hostUid,
      hostGid
    });

    assert.equal(result.namespaceUid, 0);
    assert.equal(result.namespaceGid, 0);
    assert.match(result.uidMap, new RegExp("^0\\s+" + hostUid + "\\s+1$"));
    assert.match(result.gidMap, new RegExp("^0\\s+" + hostGid + "\\s+1$"));
    assert.equal(result.capabilitiesDropped, true);
    assert.equal(result.processIsNamespacePidOne, true);
    assert.equal(result.userNamespaceIsolated, true);
    assert.equal(result.pidNamespaceIsolated, true);
    assert.equal(result.networkNamespaceIsolated, true);
    assert.equal(result.realCgroupMembership, true);

    const lifecycle = journal.getEventsForEngine("jb.test.real-cgroup-os-boundary");
    const types = lifecycle.map((event) => event.eventType);
    assert.ok(types.includes("CONTAINMENT_PROCESS_ATTACHED"));
    assert.ok(types.includes("CONTAINMENT_RESOURCE_SNAPSHOT"));
    assert.equal(types.includes("CONTAINMENT_FALLBACK_ACTIVE"), false);
    assert.equal(types.includes("CONTAINMENT_FALLBACK_USED"), false);

    async function startDescendantWork() {
      const controller = new AbortController();
      const active = runner.run({ mode: "hang-with-descendant" }, { signal: controller.signal });
      const deadline = Date.now() + 7000;
      let processCount = 0;
      while (Date.now() < deadline) {
        processCount = runner.getStatus().resourceContainment.activeUsage?.processCount ?? 0;
        if (processCount >= 3) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.ok(
        processCount >= 3,
        "supervisor, adapter worker and descendant must all be present in the real cgroup before termination"
      );
      return { active, controller };
    }

    const cancellable = await startDescendantWork();
    cancellable.controller.abort();
    await assert.rejects(
      cancellable.active,
      (error) => error.code === "EXECUTION_CANCELLED"
    );
    assert.equal(runner.getStatus().activeResourceScopes, 0);
    assert.equal(runner.getStatus().containmentDispatcher.activeScopes, 0);
    assert.equal(runner.getStatus().securityBoundary.active, false);
    assert.ok(
      journal.getEventsForEngine("jb.test.real-cgroup-os-boundary")
        .some((event) => event.eventType === "CONTAINMENT_SCOPE_CLOSED")
    );

    const shutdownWork = await startDescendantWork();
    const closePromise = runner.close();
    await assert.rejects(
      shutdownWork.active,
      (error) => error.code === "RUNNER_CLOSED"
    );
    const closed = await closePromise;
    assert.equal(closed.containmentDispatcher.state, "closed");
    assert.equal(closed.containmentDispatcher.activeScopes, 0);
    assert.equal(closed.securityBoundary.launcher.activeExecutions, 0);
    assert.equal(closed.securityBoundary.launcher.status, "closed");
    assert.equal(closed.eventJournal.emissionFailures, 0);

    const timeoutRunner = createContainedLocalProcessEngineRunner({
      runner: {
        engineId: "jb.test.real-cgroup-os-boundary-timeout",
        moduleRoot: root,
        modulePath,
        cwd: root,
        timeoutMs: 4000,
        killGraceMs: 200
      },
      containment: {
        policy: {
          required: true,
          allowUncontainedFallback: false,
          requireOsSecurityBoundary: true,
          memoryLimit: "256MiB",
          cpuLimit: 50,
          processLimit: 16
        },
        cgroupRoot
      },
      eventJournal: journal
    });
    try {
      const timedOut = timeoutRunner.run({ mode: "hang-with-descendant" });
      const deadline = Date.now() + 2500;
      let processCount = 0;
      while (Date.now() < deadline) {
        processCount = timeoutRunner.getStatus().resourceContainment.activeUsage?.processCount ?? 0;
        if (processCount >= 3) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.ok(
        processCount >= 3,
        "the timeout scenario must launch a real adapter descendant inside its cgroup"
      );
      await assert.rejects(
        timedOut,
        (error) => error.code === "EXECUTION_TIMEOUT"
      );
      assert.equal(timeoutRunner.getStatus().activeResourceScopes, 0);
      assert.equal(timeoutRunner.getStatus().containmentDispatcher.activeScopes, 0);
      assert.equal(timeoutRunner.getStatus().securityBoundary.active, false);
      const timeoutClosed = await timeoutRunner.close();
      assert.equal(timeoutClosed.containmentDispatcher.activeScopes, 0);
      assert.equal(timeoutClosed.securityBoundary.launcher.activeExecutions, 0);
      if (process.env.JBQA_OS_SECURITY_BOUNDARY_REPORT_PATH) {
        recordProductionAdapterIntegration({
          reportPath: process.env.JBQA_OS_SECURITY_BOUNDARY_REPORT_PATH,
          expectedCommit: process.env.GITHUB_SHA,
          platform: "linux",
          evidence: {
            status: "pass",
            platform: "linux",
            launcher: "linux-bubblewrap",
            identityIsolation: result.userNamespaceIsolated,
            filesystemIsolation: result.capabilitiesDropped && result.processIsNamespacePidOne,
            networkIsolation: result.networkNamespaceIsolated,
            processIsolation: result.pidNamespaceIsolated,
            attachBeforeAdapter: true,
            noUncontainedFallback: !types.includes("CONTAINMENT_FALLBACK_ACTIVE") &&
              !types.includes("CONTAINMENT_FALLBACK_USED"),
            realCgroupV2: result.realCgroupMembership,
            linuxBubblewrapRunnerStageVerified: true,
            cleanupVerified: runner.getStatus().activeResourceScopes === 0 &&
              runner.getStatus().containmentDispatcher.activeScopes === 0 &&
              timeoutClosed.containmentDispatcher.activeScopes === 0 &&
              timeoutClosed.securityBoundary.launcher.activeExecutions === 0
          }
        });
      }
    } finally {
      await timeoutRunner.close().catch(() => undefined);
    }
  } finally {
    await runner.close().catch(() => undefined);
    rmSync(root, { recursive: true, force: true });
  }
});
