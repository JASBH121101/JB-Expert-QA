import assert from "node:assert/strict";
import test from "node:test";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createExecutionEventJournal } from "../src/agent/execution-event-journal.js";
import { createContainedLocalProcessEngineRunner } from "../src/agent/contained-process-runner.js";

const linuxCgroupRoot = process.env.JBQA_CGROUP_V2_TEST_ROOT;
const supportedHost = process.platform === "win32" ||
  (process.platform === "linux" && typeof linuxCgroupRoot === "string" && linuxCgroupRoot.length > 0);

test("native containment dispatcher integrates with the contained runner and lifecycle journal", {
  skip: !supportedHost
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-native-containment-dispatch-"));
  const modulePath = join(root, "runner.mjs");
  await writeFile(modulePath, `
    export async function run(input) {
      return { value: input.value, pid: process.pid };
    }
  `, "utf8");

  const journal = createExecutionEventJournal({ maxEvents: 100 });
  const containment = {
    policy: {
      required: true,
      memoryLimit: "256MiB",
      cpuLimit: 50,
      processLimit: 16
    },
    ...(process.platform === "linux" ? { cgroupRoot: linuxCgroupRoot } : {})
  };
  const runner = createContainedLocalProcessEngineRunner({
    runner: {
      engineId: "jb.test.native-containment",
      moduleRoot: root,
      modulePath,
      cwd: root,
      timeoutMs: 10000,
      killGraceMs: 250
    },
    containment,
    eventJournal: journal
  });

  try {
    const before = runner.getStatus();
    const expectedMode = process.platform === "win32"
      ? "windows-job-object"
      : "linux-cgroup-v2";

    assert.equal(before.containmentDispatcher.state, "ready");
    assert.equal(before.containmentDispatcher.platform, process.platform);
    assert.equal(before.containmentDispatcher.mode, expectedMode);
    assert.equal(before.containmentDispatcher.available, true);
    assert.equal(before.containmentDispatcher.enforced, true);
    assert.equal(before.containmentDispatcher.resourceControllerReady, true);
    assert.equal(before.containmentDispatcher.securityBoundary.status, "resource-limits-only");
    assert.equal(before.containmentDispatcher.securityBoundary.identityIsolation, false);
    assert.equal(before.containmentDispatcher.securityBoundary.filesystemIsolation, false);
    assert.equal(before.containmentDispatcher.securityBoundary.networkIsolation, false);
    assert.equal(before.containmentDispatcher.required, true);

    const result = await runner.run({ value: "payload-redaction-probe-84c2" });
    assert.deepEqual(result, {
      value: "payload-redaction-probe-84c2",
      pid: result.pid
    });
    assert.ok(Number.isSafeInteger(result.pid) && result.pid > 0);

    const lifecycle = journal.getEventsForEngine("jb.test.native-containment");
    const lifecycleTypes = lifecycle.map((event) => event.eventType);
    assert.ok(lifecycleTypes.includes("CONTAINMENT_CONTROLLER_READY"));
    assert.ok(lifecycleTypes.includes("CONTAINMENT_SCOPE_CREATED"));
    assert.ok(lifecycleTypes.includes("CONTAINMENT_PROCESS_ATTACHED"));
    assert.ok(lifecycleTypes.includes("CONTAINMENT_SCOPE_CLOSED"));
    assert.equal(lifecycleTypes.includes("CONTAINMENT_FALLBACK_ACTIVE"), false);
    assert.equal(lifecycleTypes.includes("CONTAINMENT_FALLBACK_USED"), false);

    const scopeCreated = lifecycle.find((event) =>
      event.eventType === "CONTAINMENT_SCOPE_CREATED"
    );
    assert.ok(scopeCreated?.executionId);
    const correlated = journal.getEventsForExecution(scopeCreated.executionId);
    assert.deepEqual(
      correlated.map((event) => event.eventType),
      [
        "CONTAINMENT_SCOPE_CREATED",
        "CONTAINMENT_PROCESS_ATTACHED",
        "CONTAINMENT_RESOURCE_SNAPSHOT",
        "CONTAINMENT_SCOPE_CLOSED"
      ],
      "correlated containment evidence: " + JSON.stringify(correlated)
    );
    const resourceSnapshot = correlated.find((event) =>
      event.eventType === "CONTAINMENT_RESOURCE_SNAPSHOT"
    );
    assert.equal(resourceSnapshot.memoryLimitBytes, 268435456);
    assert.equal(resourceSnapshot.cpuLimitPercent, 50);
    assert.equal(resourceSnapshot.processLimit, 16);
    assert.ok(Number.isSafeInteger(resourceSnapshot.cpuUsageMicros));
    assert.ok(Number.isSafeInteger(resourceSnapshot.processCount));
    assert.equal(Object.hasOwn(resourceSnapshot, "pid"), false);
    assert.equal(Object.hasOwn(resourceSnapshot, "attachedPid"), false);

    const closed = await runner.close();
    assert.equal(closed.containmentDispatcher.state, "closed");
    assert.equal(closed.containmentDispatcher.activeScopes, 0);
    assert.equal(closed.eventJournal.emissionFailures, 0);
    assert.equal(
      journal.getEventsByType("CONTAINMENT_CONTROLLER_CLOSED", {
        engineId: "jb.test.native-containment"
      }).length,
      1
    );

    const serialized = JSON.stringify(journal.listEvents());
    assert.equal(serialized.includes("payload-redaction-probe-84c2"), false);
    assert.equal(journal.listEvents().some((event) => Object.hasOwn(event, "pid")), false);
  } finally {
    await runner.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  }
});


test("production contained-runner factory fails closed before worker startup when OS-boundary prerequisites are unavailable", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-required-os-boundary-"));
  const modulePath = join(root, "runner.mjs");
  const importMarker = join(root, "adapter-imported.marker");
  await writeFile(modulePath, `
    import { writeFileSync } from "node:fs";
    writeFileSync(${JSON.stringify(importMarker)}, "imported");
    export async function run() { return { mustNotRun: true }; }
  `, "utf8");

  let capabilityProbeCalls = 0;
  try {
    assert.throws(
      () => createContainedLocalProcessEngineRunner({
        runner: {
          engineId: "jb.test.os-boundary-required",
          moduleRoot: root,
          modulePath,
          cwd: root
        },
        containment: {
          policy: {
            required: true,
            allowUncontainedFallback: false,
            requireOsSecurityBoundary: true
          },
          capabilityProbeOptions: {
            platform: process.platform,
            exists() {
              capabilityProbeCalls += 1;
              return true;
            },
            readText() {
              capabilityProbeCalls += 1;
              return "cpu memory pids";
            }
          }
        }
      }),
      (error) => [
        "OS_SECURITY_BOUNDARY_UNAVAILABLE",
        "LINUX_DELEGATED_ROOT_REQUIRED",
        "LINUX_CGROUP_CAPABILITIES_INCOMPLETE",
        "WINDOWS_JOB_OBJECT_CAPABILITIES_INCOMPLETE"
      ].includes(error?.code)
    );

    assert.ok(
      capabilityProbeCalls >= 0 && capabilityProbeCalls <= 8,
      "capability discovery must remain bounded"
    );
    await assert.rejects(
      access(importMarker),
      (error) => error?.code === "ENOENT"
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
