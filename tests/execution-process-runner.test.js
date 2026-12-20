import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalProcessEngineRunner, isSafeWindowsAppContainerEnvironmentValue } from "../src/agent/execution-process-runner.js";
import { isWindowsAppContainerParentMessage, isWindowsAppContainerWorkerMessage } from "../src/agent/windows-appcontainer-process-broker.js";
import { createQaEngineOrchestrator, getQaEngineActionType, QA_ENGINE_EXECUTION_PERMISSION } from "../src/engine-registry/orchestrator.js";
import { createQaEngineRegistry } from "../src/engine-registry/index.js";
import { createExecutionJobQueue } from "../src/agent/execution-job-queue.js";
import { createExecutionWorker } from "../src/agent/execution-worker.js";
import { createExecutionLifecycleSupervisor } from "../src/agent/execution-supervisor.js";

test("Windows AppContainer environment validation accepts Windows paths and rejects control characters", () => {
  assert.equal(isSafeWindowsAppContainerEnvironmentValue("C:\\Windows\\System32"), true);
  assert.equal(isSafeWindowsAppContainerEnvironmentValue("C:\\Program Files\\nodejs;C:\\Windows\\System32"), true);
  assert.equal(isSafeWindowsAppContainerEnvironmentValue("safe\0value"), false);
  assert.equal(isSafeWindowsAppContainerEnvironmentValue("safe\rvalue"), false);
  assert.equal(isSafeWindowsAppContainerEnvironmentValue("safe\nvalue"), false);
  assert.equal(isSafeWindowsAppContainerEnvironmentValue("x".repeat(65537)), false);
});

test("Windows AppContainer broker validates parent requests and worker responses separately", () => {
  const protocol = "jb-expert-qa.local-process/v1";
  for (const type of ["initialize", "execute", "cancel"]) {
    assert.equal(isWindowsAppContainerParentMessage({ protocol, type }), true);
    assert.equal(isWindowsAppContainerWorkerMessage({ protocol, type }), false);
  }
  for (const type of ["ready", "result", "failure"]) {
    assert.equal(isWindowsAppContainerWorkerMessage({ protocol, type }), true);
    assert.equal(isWindowsAppContainerParentMessage({ protocol, type }), false);
  }
  assert.equal(isWindowsAppContainerParentMessage({ protocol: "wrong", type: "initialize" }), false);
  assert.equal(isWindowsAppContainerWorkerMessage({ protocol: "wrong", type: "ready" }), false);
  assert.equal(isWindowsAppContainerWorkerMessage(null), null);
});

test("process runner cleans boundary staging when returned execution metadata is invalid", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-invalid-boundary-"));
  const modulePath = join(root, "runner.mjs");
  await writeFile(modulePath, "export async function run() { return { unexpected: true }; }", "utf8");
  const state = { cleanupCalls: 0, recordFailureCalls: 0, closeCalls: 0 };
  const securityBoundaryLauncher = Object.freeze({
    async createExecution() {
      return Object.freeze({
        launchMode: "unsupported-boundary-mode",
        execArgv: Object.freeze([]),
        async cleanup() { state.cleanupCalls += 1; }
      });
    },
    getStatus() { return Object.freeze({ mode: "test-boundary", available: true }); },
    recordFailure() { state.recordFailureCalls += 1; },
    async close() { state.closeCalls += 1; }
  });
  const resourceController = Object.freeze({
    getStatus() { return Object.freeze({ mode: "test-resource-controller", available: true, enforced: true }); },
    createScope() {
      throw new Error("resource scope must not be created before boundary validation");
    }
  });
  const runner = createLocalProcessEngineRunner({
    engineId: "jb.test.invalid-boundary",
    moduleRoot: root,
    modulePath,
    cwd: root,
    requireResourceContainment: true,
    resourceController,
    securityBoundaryLauncher
  });
  try {
    await assert.rejects(
      runner.run({ value: "must-not-start" }),
      (error) => error.code === "SECURITY_BOUNDARY_PREPARE_FAILED" &&
        error.cause?.code === "SECURITY_BOUNDARY_MODE_UNSUPPORTED"
    );
    assert.equal(state.cleanupCalls, 1);
    assert.equal(state.recordFailureCalls, 1);
    assert.equal(runner.getStatus().startedProcesses, 0);
    assert.equal(runner.getStatus().active, false);
    await runner.close();
    assert.equal(state.closeCalls, 1);
  } finally {
    await runner.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  }
});

async function fixture(source, options = {}) {
  const root = await mkdtemp(join(tmpdir(), "jbqa-process-runner-"));
  const modulePath = join(root, "runner.mjs");
  await writeFile(modulePath, source, "utf8");
  const runner = createLocalProcessEngineRunner({
    engineId: "jb.test.process",
    moduleRoot: root,
    modulePath,
    cwd: root,
    timeoutMs: options.timeoutMs ?? 5000,
    killGraceMs: options.killGraceMs ?? 100,
    maxInputBytes: options.maxInputBytes ?? 32768,
    maxOutputBytes: options.maxOutputBytes ?? 32768,
    ...(options.resourceController === undefined ? {} : {
      resourceController: typeof options.resourceController === "function"
        ? options.resourceController(root)
        : options.resourceController
    }),
    ...(options.requireResourceContainment === undefined ? {} : {
      requireResourceContainment: options.requireResourceContainment
    })
  });
  return {
    root,
    runner,
    async cleanup() {
      await runner.close();
      await rm(root, { recursive: true, force: true });
    }
  };
}

async function waitForMarker(markerPath, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (!existsSync(markerPath) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return existsSync(markerPath);
}

function makePolicy() {
  return {
    id: "process-runner-test-policy",
    grantedPermissions: [QA_ENGINE_EXECUTION_PERMISSION],
    rules: [{ type: getQaEngineActionType("jb.test.process"), maxRisk: "high", requireApproval: true }],
    limits: {
      maxActions: 1,
      maxExecutionMs: 5000,
      maxActionMs: 4000,
      approvalTimeoutMs: 1000,
      maxInputBytes: 32768,
      maxOutputBytes: 32768
    }
  };
}

function makePlan(value) {
  return {
    id: "process-plan",
    actions: [{
      id: "process-action",
      type: getQaEngineActionType("jb.test.process"),
      input: { value }
    }]
  };
}


test("AppContainer stdio control channel executes the adapter after initialization", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-appcontainer-stdio-"));
  const modulePath = join(root, "runner.mjs");
  const workerPath = fileURLToPath(new URL("../src/agent/execution-process-runner-child.js", import.meta.url));
  const protocol = "jb-expert-qa.local-process/v1";
  const requestId = "00000000-0000-4000-8000-000000000001";
  await writeFile(modulePath, `
    export async function run(input, { signal }) {
      return { tripled: input.value * 3, wasAborted: signal.aborted };
    }
  `, "utf8");

  const child = spawn(process.execPath, [workerPath], {
    cwd: root,
    env: { ...process.env, JBQA_APP_CONTAINER_STDIO: "1" },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const iterator = lines[Symbol.asyncIterator]();
  child.stderr.on("data", () => undefined);
  const closed = new Promise((resolve) => {
    child.once("close", (code, signal) => resolve({ code, signal }));
  });

  async function readMessage(label) {
    let timer;
    const next = await Promise.race([
      iterator.next(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Timed out waiting for AppContainer " + label)), 5000);
      })
    ]).finally(() => clearTimeout(timer));
    assert.equal(next.done, false, "AppContainer worker closed before " + label);
    return JSON.parse(next.value);
  }

  t.after(async () => {
    lines.close();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await rm(root, { recursive: true, force: true });
  });

  child.stdin.write(JSON.stringify({
    protocol,
    type: "initialize",
    requestId,
    engineId: "jb.test.appcontainer-stdio",
    moduleRoot: root,
    modulePath,
    exportName: "run",
    maxInputBytes: 32768,
    maxOutputBytes: 32768
  }) + "\n");

  assert.deepEqual(await readMessage("ready"), {
    protocol,
    type: "ready",
    requestId,
    engineId: "jb.test.appcontainer-stdio"
  });

  child.stdin.write(JSON.stringify({
    protocol,
    type: "execute",
    requestId,
    input: { value: 14 }
  }) + "\n");

  assert.deepEqual(await readMessage("result"), {
    protocol,
    type: "result",
    requestId,
    output: { tripled: 42, wasAborted: false }
  });

  let closeTimer;
  const exit = await Promise.race([
    closed,
    new Promise((_, reject) => {
      closeTimer = setTimeout(() => reject(new Error("AppContainer worker did not exit after returning its result")), 5000);
    })
  ]).finally(() => clearTimeout(closeTimer));
  assert.equal(exit.code, 0);
  assert.equal(exit.signal, null);
});

test("local process runner invokes a trusted module and returns bounded JSON output", async () => {
  const item = await fixture(`
    export async function run(input, { signal }) {
      return { doubled: input.value * 2, wasAborted: signal.aborted };
    }
  `);
  try {
    assert.equal(item.runner.getStatus().state, "ready");
    assert.equal(item.runner.getStatus().startedProcesses, 0);
    const output = await item.runner.run({ value: 21 });
    assert.deepEqual(output, { doubled: 42, wasAborted: false });
    const status = item.runner.getStatus();
    assert.equal(status.startedProcesses, 1);
    assert.equal(status.completedProcesses, 1);
    assert.equal(status.active, false);
  } finally {
    await item.cleanup();
  }
});

test("local process runner isolates module failures and does not expose raw error messages", async () => {
  const item = await fixture(`
    export async function run() {
      const error = new Error("private adapter detail should not cross IPC");
      error.code = "ADAPTER_FAILED";
      throw error;
    }
  `);
  try {
    await assert.rejects(
      item.runner.run({ value: "x" }),
      (error) => error.code === "ADAPTER_FAILED" &&
        !error.message.includes("private adapter detail")
    );
    assert.equal(item.runner.getStatus().failedProcesses, 1);
    assert.equal(item.runner.getStatus().active, false);
  } finally {
    await item.cleanup();
  }
});

test("local process runner applies its configured output byte limit in the child", async () => {
  const item = await fixture(`
    export async function run() {
      return { large: "x".repeat(2048) };
    }
  `, { maxOutputBytes: 128 });
  try {
    await assert.rejects(
      item.runner.run({ value: "bounded-output" }),
      (error) => error.code === "PAYLOAD_LIMIT"
    );
    assert.equal(item.runner.getStatus().failedProcesses, 1);
    assert.equal(item.runner.getStatus().active, false);
  } finally {
    await item.cleanup();
  }
});

test("local process runner force-terminates a non-cooperative adapter at its deadline", async () => {
  const item = await fixture(`
    import { writeFileSync } from "node:fs";
    export async function run() {
      writeFileSync("adapter-started.marker", "started");
      setInterval(() => {}, 1000);
      return await new Promise(() => {});
    }
  `, { timeoutMs: 3000, killGraceMs: 60 });
  try {
    const active = item.runner.run({ value: "hang" });
    assert.equal(
      await waitForMarker(join(item.root, "adapter-started.marker"), 2500),
      true,
      "adapter must be running before its execution deadline is tested"
    );
    await assert.rejects(
      active,
      (error) => error.code === "EXECUTION_TIMEOUT"
    );
    const status = item.runner.getStatus();
    assert.equal(status.active, false);
    assert.equal(status.timedOutProcesses, 1);
    assert.equal(status.forcedTerminations, 1);
  } finally {
    await item.cleanup();
  }
});

test("external AbortSignal cancels the child and a runner rejects overlapping invocations", async () => {
  const item = await fixture(`
    export async function run(_input, { signal }) {
      await new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(Object.assign(new Error("cancelled"), { code: "ABORTED" })), { once: true });
      });
      return { unreachable: true };
    }
  `, { timeoutMs: 5000, killGraceMs: 500 });
  try {
    const controller = new AbortController();
    const active = item.runner.run({ value: "wait" }, { signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 80));
    await assert.rejects(item.runner.run({ value: "overlap" }), (error) => error.code === "RUNNER_BUSY");
    controller.abort();
    await assert.rejects(active, (error) => error.code === "EXECUTION_CANCELLED");
    assert.equal(item.runner.getStatus().cancelledProcesses, 1);
    assert.equal(item.runner.getStatus().active, false);
  } finally {
    await item.cleanup();
  }
});

test("runner close force-terminates active work and permanently stops admission", async () => {
  const item = await fixture(`
    import { writeFileSync } from "node:fs";
    export async function run() {
      writeFileSync("adapter-started.marker", "started");
      setInterval(() => {}, 1000);
      return await new Promise(() => {});
    }
  `, { timeoutMs: 5000, killGraceMs: 60 });
  try {
    const active = item.runner.run({ value: "close" });
    assert.equal(
      await waitForMarker(join(item.root, "adapter-started.marker"), 4500),
      true,
      "adapter must be running before runner shutdown is tested"
    );
    await item.runner.close();
    await assert.rejects(active, (error) => error.code === "RUNNER_CLOSED");
    assert.equal(item.runner.getStatus().state, "closed");
    assert.equal(item.runner.getStatus().active, false);
    assert.equal(item.runner.getStatus().forcedTerminations, 1);
    await assert.rejects(item.runner.run({ value: "late" }), (error) => error.code === "RUNNER_CLOSED");
  } finally {
    await item.cleanup();
  }
});

test("resource containment is required when explicitly configured", () => {
  assert.throws(
    () => createLocalProcessEngineRunner({
      engineId: "jb.test.process",
      moduleRoot: "/tmp",
      modulePath: "/tmp/runner.mjs",
      requireResourceContainment: true
    }),
    (error) => error.code === "RESOURCE_CONTAINMENT_REQUIRED"
  );
});

test("process runner attaches the child to its OS resource scope before adapter initialization", async () => {
  const state = { attachCalls: 0, closeCalls: 0, terminateCalls: 0, attachedPid: null };
  const item = await fixture(`
    import { readFileSync } from "node:fs";
    export async function run() {
      return { attachedBeforeAdapter: readFileSync("scope-attached.marker", "utf8") === "attached" };
    }
  `, {
    requireResourceContainment: true,
    resourceController: (root) => Object.freeze({
      getStatus: () => Object.freeze({ mode: "test-cgroup-provider", available: true, enforced: true }),
      createScope: ({ engineId, requestId }) => {
        assert.equal(engineId, "jb.test.process");
        assert.match(requestId, /^[0-9a-f-]{36}$/iu);
        return Object.freeze({
          async attachProcess(pid) {
            await new Promise((resolve) => setTimeout(resolve, 20));
            state.attachCalls += 1;
            state.attachedPid = pid;
            writeFileSync(join(root, "scope-attached.marker"), "attached");
          },
          terminateAll() { state.terminateCalls += 1; },
          getUsage() { return Object.freeze({ state: "active", processCount: 1 }); },
          async close() { state.closeCalls += 1; }
        });
      }
    })
  });
  try {
    assert.equal(item.runner.getStatus().resourceContainment.required, true);
    assert.equal(item.runner.getStatus().resourceContainment.configured, true);
    assert.equal(item.runner.getStatus().resourceContainment.controller.enforced, true);
    const result = await item.runner.run({ value: "bounded" });
    assert.deepEqual(result, { attachedBeforeAdapter: true });
    assert.equal(state.attachCalls, 1);
    assert.ok(Number.isSafeInteger(state.attachedPid) && state.attachedPid > 0);
    assert.equal(state.closeCalls, 1);
  } finally {
    await item.cleanup();
  }
});

test("process runner fails closed when resource attachment fails before adapter import", async () => {
  const state = { attachCalls: 0, terminateCalls: 0, closeCalls: 0 };
  const item = await fixture(`
    import { writeFileSync } from "node:fs";
    import { dirname, join } from "node:path";
    import { fileURLToPath } from "node:url";
    writeFileSync(join(dirname(fileURLToPath(import.meta.url)), "adapter-imported.marker"), "imported");
    export async function run() { return { shouldNotRun: true }; }
  `, {
    requireResourceContainment: true,
    resourceController: () => Object.freeze({
      getStatus: () => Object.freeze({ mode: "test-cgroup-provider", available: true, enforced: true }),
      createScope: () => Object.freeze({
        async attachProcess() {
          state.attachCalls += 1;
          throw Object.assign(new Error("sensitive cgroup path detail"), { code: "CGROUP_ATTACH_DENIED" });
        },
        async terminateAll() {
          state.terminateCalls += 1;
          return { terminated: true, contained: true };
        },
        getUsage() { return Object.freeze({ state: "active", processCount: 1 }); },
        async close() { state.closeCalls += 1; }
      })
    })
  });

  try {
    await assert.rejects(
      item.runner.run({ value: "must-not-import" }),
      (error) => error.code === "RESOURCE_ATTACH_FAILED" &&
        !error.message.includes("sensitive cgroup path detail")
    );
    assert.equal(state.attachCalls, 1);
    assert.equal(state.closeCalls, 1);
    assert.equal(existsSync(join(item.root, "adapter-imported.marker")), false);
    assert.equal(item.runner.getStatus().active, false);
    assert.equal(item.runner.getStatus().activeResourceScopes, 0);
  } finally {
    await item.cleanup();
  }
});

test("process runner kills the entire resource scope after cooperative grace expires", async () => {
  const state = { attachCalls: 0, closeCalls: 0, terminateCalls: 0 };
  const item = await fixture(`
    import { writeFileSync } from "node:fs";
    import { join } from "node:path";
    export async function run() {
      writeFileSync(join(process.cwd(), "adapter-started.marker"), "started");
      setInterval(() => {}, 1000);
      return await new Promise(() => {});
    }
  `, {
    timeoutMs: 5000,
    killGraceMs: 60,
    requireResourceContainment: true,
    resourceController: () => Object.freeze({
      getStatus: () => Object.freeze({ mode: "test-cgroup-provider", available: true, enforced: true }),
      createScope: () => Object.freeze({
        attachProcess() { state.attachCalls += 1; },
        terminateAll() { state.terminateCalls += 1; },
        getUsage() { return Object.freeze({ state: "active", processCount: 1 }); },
        async close() { state.closeCalls += 1; }
      })
    })
  });
  try {
    const controller = new AbortController();
    const active = item.runner.run({ value: "hang" }, { signal: controller.signal });
    const deadline = Date.now() + 5000;
    while (state.attachCalls === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(state.attachCalls, 1);
    const startedMarker = join(item.root, "adapter-started.marker");
    const startedDeadline = Date.now() + 5000;
    while (!existsSync(startedMarker) && Date.now() < startedDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(existsSync(startedMarker), true, "adapter must be executing before cancellation");
    controller.abort();
    await assert.rejects(active, (error) => error.code === "EXECUTION_CANCELLED");
    assert.equal(state.terminateCalls, 1);
    assert.equal(state.closeCalls, 1);
    assert.equal(item.runner.getStatus().resourceContainment.activeUsage, null);
  } finally {
    await item.cleanup();
  }
});

test("runner validates host module boundaries and rejects unsafe configuration", async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-process-root-"));
  const outside = await mkdtemp(join(tmpdir(), "jbqa-process-outside-"));
  const modulePath = join(outside, "runner.mjs");
  try {
    await writeFile(modulePath, "export function run() { return {}; }", "utf8");
    assert.throws(
      () => createLocalProcessEngineRunner({
        engineId: "jb.test.process",
        moduleRoot: root,
        modulePath
      }),
      (error) => error.code === "MODULE_OUTSIDE_ROOT"
    );
    assert.throws(
      () => createLocalProcessEngineRunner({
        engineId: "../unsafe",
        moduleRoot: root,
        modulePath
      }),
      (error) => error.code === "INVALID_ENGINE_ID"
    );
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("parent orchestrator policy and human approval gate process startup", async () => {
  const item = await fixture(`
    export async function run(input) {
      return { accepted: input.value };
    }
  `);
  try {
    const registry = createQaEngineRegistry();
    registry.register({
      id: "jb.test.process",
      name: "Process Test",
      version: "1.0.0",
      category: "audit",
      targetType: "payload",
      executionMode: "local-process",
      capabilities: ["process-isolated"],
      run: item.runner.run
    });
    registry.seal();

    const denied = createQaEngineOrchestrator({
      registry,
      policy: makePolicy()
    });
    const blocked = await denied.execute(makePlan("denied"));
    assert.equal(blocked.status, "blocked");
    assert.equal(item.runner.getStatus().startedProcesses, 0);

    const approved = createQaEngineOrchestrator({
      registry,
      policy: makePolicy(),
      requestApproval: async () => ({ approved: true, approvalId: "approval-process-1" })
    });
    const result = await approved.execute(makePlan("allowed"));
    assert.equal(result.status, "succeeded");
    assert.deepEqual(result.actions[0].output, { accepted: "allowed" });
    assert.equal(item.runner.getStatus().startedProcesses, 1);
  } finally {
    await item.cleanup();
  }
});


test("supervisor aborts a non-cooperative child and closes it before queue persistence", async () => {
  const item = await fixture(`
    export async function run() {
      setInterval(() => {}, 1000);
      return await new Promise(() => {});
    }
  `, { timeoutMs: 10000, killGraceMs: 80 });

  try {
    const queue = createExecutionJobQueue();
    const runtime = Object.freeze({
      getStatus: () => Object.freeze({ enabled: true, state: "ready" }),
      execute: async (input, options) => item.runner.run(input, { signal: options.signal }),
      close: async () => undefined
    });
    const worker = createExecutionWorker({ queue, runtime });
    const supervisor = createExecutionLifecycleSupervisor({
      queue,
      runtime,
      worker,
      processRunners: [item.runner]
    });

    supervisor.enqueue({ value: "hang" }, { id: "isolated-shutdown-job" });
    supervisor.start();
    const active = supervisor.runNext();

    const deadline = Date.now() + 5000;
    while (!item.runner.getStatus().active && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(item.runner.getStatus().active, true);

    await supervisor.close({ abortActive: true });
    const cancelled = await active;
    assert.equal(cancelled.state, "cancelled");
    assert.equal(item.runner.getStatus().state, "closed");
    assert.equal(item.runner.getStatus().active, false);
    assert.equal(supervisor.getStatus().processRunners[0].state, "closed");
    assert.equal(queue.stats().running, 0);
  } finally {
    await item.cleanup();
  }
});
