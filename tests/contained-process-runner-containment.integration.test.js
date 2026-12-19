import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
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
    await runner?.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  }
});


test("Linux strict OS boundary launches adapter only after namespace and filesystem attestation", {
  skip: process.platform !== "linux" ||
    !linuxCgroupRoot ||
    process.env.JBQA_OS_BOUNDARY_RUNNER_INTEGRATION !== "1"
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-linux-os-boundary-runner-"));
  const modulePath = join(root, "runner.mjs");
  const source = [
    'import { readFileSync, writeFileSync, unlinkSync } from "node:fs";',
    'export async function run() {',
    '  const marker = "/workspace/.jbqa-adapter-write-" + process.pid;',
    '  let moduleWriteDenied = false;',
    '  try { writeFileSync(marker, "no", { flag: "wx" }); }',
    '  catch (error) { moduleWriteDenied = ["EACCES", "EPERM", "EROFS"].includes(error.code); }',
    '  finally { try { unlinkSync(marker); } catch {} }',
    '  const scratchFile = "/scratch/adapter-" + process.pid;',
    '  writeFileSync(scratchFile, "ok", { flag: "wx" });',
    '  const scratchWriteAllowed = readFileSync(scratchFile, "utf8") === "ok";',
    '  unlinkSync(scratchFile);',
    '  const routes = readFileSync("/proc/net/route", "utf8").trim().split("\\n").slice(1);',
    '  return { uid: process.getuid(), cwd: process.cwd(), moduleWriteDenied, scratchWriteAllowed,',
    '    noDefaultRoute: !routes.some(line => line.trim().split(/\\s+/)[1] === "00000000") };',
    '}'
  ].join("\n");
  await writeFile(modulePath, source, "utf8");

  const previousSecret = process.env.JBQA_BOUNDARY_TEST_SECRET;
  process.env.JBQA_BOUNDARY_TEST_SECRET = "must-not-enter-sandbox";
  let runner;
  try {
    runner = createContainedLocalProcessEngineRunner({
      runner: {
        engineId: "jb.test.linux-os-boundary",
        moduleRoot: root,
        modulePath,
        cwd: root,
        timeoutMs: 15000,
        killGraceMs: 500
      },
      containment: {
        cgroupRoot: linuxCgroupRoot,
        policy: {
          required: true,
          allowUncontainedFallback: false,
          requireOsSecurityBoundary: true,
          memoryLimit: "256MiB",
          cpuLimit: 50,
          processLimit: 16
        }
      }
    });

    const result = await runner.run({ probe: "strict-os-boundary" });
    assert.deepEqual(result, {
      uid: 0,
      cwd: "/workspace",
      moduleWriteDenied: true,
      scratchWriteAllowed: true,
      noDefaultRoute: true
    });
    const status = runner.getStatus().containmentDispatcher;
    assert.equal(status.securityBoundary.status, "verified-for-last-execution");
    assert.equal(status.securityBoundary.identityIsolation, true);
    assert.equal(status.securityBoundary.filesystemIsolation, true);
    assert.equal(status.securityBoundary.networkIsolation, true);
    assert.equal(status.securityBoundary.processIsolation, true);
    assert.equal(status.securityBoundary.attestedExecutions, 1);
  } finally {
    await runner.close().catch(() => undefined);
    if (previousSecret === undefined) delete process.env.JBQA_BOUNDARY_TEST_SECRET;
    else process.env.JBQA_BOUNDARY_TEST_SECRET = previousSecret;
    await rm(root, { recursive: true, force: true });
  }
});
