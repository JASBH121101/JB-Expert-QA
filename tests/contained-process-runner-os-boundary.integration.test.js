import assert from "node:assert/strict";
import test from "node:test";
import {
  mkdtempSync, readlinkSync, readFileSync, rmSync, writeFileSync
} from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createLocalProcessEngineRunner } from "../src/agent/execution-process-runner.js";
import { createLinuxBubblewrapSecurityBoundaryLauncher } from "../src/agent/linux-bubblewrap-security-boundary-launcher.js";
import { recordLinuxBubblewrapRunnerStage } from "./fixtures/os-security-boundary/report-evidence.js";

function listenLoopback() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve({
      server,
      port: server.address().port
    }));
  });
}

test("production local process runner launches the adapter inside Linux Bubblewrap before adapter import", async (t) => {
  if (process.platform !== "linux") {
    t.skip("the production Bubblewrap integration runs on Linux");
    return;
  }

  let launcher;
  try {
    launcher = createLinuxBubblewrapSecurityBoundaryLauncher();
  } catch (error) {
    if (process.env.JBQA_REQUIRE_OS_BOUNDARY_LAB === "1") {
      assert.fail("Bubblewrap must be available for the required OS-boundary integration: " + error.code + " " + error.message);
    }
    t.skip("Bubblewrap is not installed on this developer host");
    return;
  }

  const moduleRoot = mkdtempSync(path.join(os.tmpdir(), "jbqa-adapter-boundary-"));
  const privateRoot = mkdtempSync(path.join(os.tmpdir(), "jbqa-adapter-private-"));
  const modulePath = path.join(moduleRoot, "runner.mjs");
  const fixturePath = path.join(moduleRoot, "fixture-marker.txt");
  const scopeMarkerPath = path.join(moduleRoot, "scope-attached.marker");
  const sentinelPath = path.join(privateRoot, "host-only-sentinel.txt");
  const deniedWritePath = path.join(privateRoot, "host-write-denied.txt");
  const outsideScratchPath = "/tmp/jbqa-outside-scratch-" + process.pid + ".txt";
  const sharedMemoryPath = "/dev/shm/jbqa-outside-scratch-" + process.pid + ".txt";
  const hostUserNamespace = readlinkSync("/proc/self/ns/user");
  const hostPidNamespace = readlinkSync("/proc/self/ns/pid");
  const hostNetworkNamespace = readlinkSync("/proc/self/ns/net");
  const hostUid = process.getuid();
  const hostGid = process.getgid();
  const hostPid = process.pid;
  const previousSecret = process.env.JBQA_HOST_SECRET;
  process.env.JBQA_HOST_SECRET = "synthetic-host-secret-must-not-be-inherited";

  writeFileSync(fixturePath, "fixture-read-allowed", "utf8");
  writeFileSync(sentinelPath, "host-private-sentinel", "utf8");
  writeFileSync(modulePath, `
    import { readFileSync, readlinkSync, writeFileSync } from "node:fs";
    import { join } from "node:path";
    import net from "node:net";

    async function loopbackDenied(port) {
      return await new Promise((resolve) => {
        const socket = net.createConnection({ host: "127.0.0.1", port });
        let settled = false;
        const finish = (value) => {
          if (settled) return;
          settled = true;
          socket.destroy();
          resolve(value);
        };
        socket.once("connect", () => finish(false));
        socket.once("error", () => finish(true));
        setTimeout(() => finish(true), 1200).unref();
      });
    }

    export async function run(input) {
      const result = {
        uid: process.getuid(),
        gid: process.getgid(),
        containerPidOne: process.pid === 1,
        capabilitiesDropped: /^CapEff:\\s+0+$/mu.test(readFileSync("/proc/self/status", "utf8")),
        uidMap: readFileSync("/proc/self/uid_map", "utf8").trim(),
        gidMap: readFileSync("/proc/self/gid_map", "utf8").trim(),
        userNamespace: process.getuid() === 0,
        userNamespacePath: input.hostUserNamespace !== readlinkSync("/proc/self/ns/user"),
        pidNamespacePath: input.hostPidNamespace !== readlinkSync("/proc/self/ns/pid"),
        networkNamespacePath: input.hostNetworkNamespace !== readlinkSync("/proc/self/ns/net"),
        fixtureReadAllowed: readFileSync(input.fixturePath, "utf8") === "fixture-read-allowed",
        scopeAttachedBeforeAdapter: readFileSync(input.scopeMarkerPath, "utf8") === "attached",
        hostEnvironmentSecretNotInherited: process.env.JBQA_HOST_SECRET === undefined,
        scratchDirectorySelected: process.cwd() === "/scratch"
      };

      result.fixtureWriteDenied = (() => {
        try { writeFileSync(input.fixturePath, "must-not-write"); return false; }
        catch { return true; }
      })();
      result.hostSentinelReadDenied = (() => {
        try { readFileSync(input.sentinelPath, "utf8"); return false; }
        catch { return true; }
      })();
      result.hostWriteDenied = (() => {
        try { writeFileSync(input.deniedWritePath, "must-not-write"); return false; }
        catch { return true; }
      })();
      result.outsideScratchWriteDenied = (() => {
        try { writeFileSync(input.outsideScratchPath, "must-not-write"); return false; }
        catch { return true; }
      })();
      result.sharedMemoryWriteDenied = (() => {
        try { writeFileSync(input.sharedMemoryPath, "must-not-write"); return false; }
        catch { return true; }
      })();

      const scratchFile = join(process.cwd(), "scratch-probe.txt");
      writeFileSync(scratchFile, "scratch-write-allowed");
      result.scratchWriteAllowed = readFileSync(scratchFile, "utf8") === "scratch-write-allowed";
      result.hostLoopbackDenied = await loopbackDenied(input.loopbackPort);
      return result;
    }
  `, "utf8");

  const state = { attachedPid: null, closeCalls: 0, terminateCalls: 0 };
  let runner;
  let server;
  try {
    const listener = await listenLoopback();
    server = listener.server;
    runner = createLocalProcessEngineRunner({
      engineId: "jb.test.os-boundary",
      moduleRoot,
      modulePath,
      cwd: moduleRoot,
      timeoutMs: 15000,
      killGraceMs: 100,
      resourceController: Object.freeze({
        getStatus: () => Object.freeze({
          mode: "test-resource-scope",
          available: true,
          enforced: true
        }),
        createScope: () => Object.freeze({
          async attachProcess(pid) {
            state.attachedPid = pid;
            writeFileSync(scopeMarkerPath, "attached", "utf8");
            return Object.freeze({ attached: true, contained: true });
          },
          async terminateAll() {
            state.terminateCalls += 1;
            return Object.freeze({ terminated: true, contained: true });
          },
          getUsage() {
            return Object.freeze({ state: "active", processCount: 1 });
          },
          async close() {
            state.closeCalls += 1;
          }
        })
      }),
      requireResourceContainment: true,
      securityBoundaryLauncher: launcher
    });

    const result = await runner.run({
      fixturePath,
      scopeMarkerPath,
      sentinelPath,
      deniedWritePath,
      outsideScratchPath,
      sharedMemoryPath,
      loopbackPort: listener.port,
      hostUserNamespace,
      hostPidNamespace,
      hostNetworkNamespace,
      hostUid,
      hostGid,
      hostPid
    });

    assert.equal(result.uid, 0);
    assert.equal(result.gid, 0);
    assert.equal(result.containerPidOne, true);
    assert.match(result.uidMap, new RegExp("^0\\s+" + hostUid + "\\s+1$"));
    assert.match(result.gidMap, new RegExp("^0\\s+" + hostGid + "\\s+1$"));
    assert.equal(result.userNamespace, true);
    assert.equal(result.capabilitiesDropped, true);
    assert.notEqual(hostUid, 0, "the host process must run as an unprivileged identity");
    assert.equal(result.userNamespacePath, true);
    assert.equal(result.pidNamespacePath, true);
    assert.equal(result.networkNamespacePath, true);
    assert.equal(result.fixtureReadAllowed, true);
    assert.equal(result.fixtureWriteDenied, true);
    assert.equal(result.hostSentinelReadDenied, true);
    assert.equal(result.hostWriteDenied, true);
    assert.equal(result.outsideScratchWriteDenied, true);
    assert.equal(result.sharedMemoryWriteDenied, true);
    assert.equal(result.scratchDirectorySelected, true);
    assert.equal(result.scratchWriteAllowed, true);
    assert.equal(result.hostEnvironmentSecretNotInherited, true);
    assert.equal(result.hostLoopbackDenied, true);
    assert.equal(result.scopeAttachedBeforeAdapter, true);
    assert.ok(Number.isSafeInteger(state.attachedPid) && state.attachedPid > 0);
    assert.equal(state.closeCalls, 1);
    assert.equal(runner.getStatus().active, false);
    assert.equal(runner.getStatus().securityBoundary.launcher.mode, "linux-bubblewrap");
    if (process.env.JBQA_OS_SECURITY_BOUNDARY_REPORT_PATH) {
      recordLinuxBubblewrapRunnerStage({
        reportPath: process.env.JBQA_OS_SECURITY_BOUNDARY_REPORT_PATH,
        expectedCommit: process.env.GITHUB_SHA,
        evidence: {
          status: "pass",
          platform: "linux",
          launcher: "linux-bubblewrap",
          identityIsolation: result.userNamespace && result.uid === 0 && result.gid === 0,
          filesystemIsolation: result.fixtureWriteDenied && result.hostSentinelReadDenied &&
            result.hostWriteDenied && result.outsideScratchWriteDenied &&
            result.sharedMemoryWriteDenied && result.scratchWriteAllowed,
          networkIsolation: result.networkNamespacePath && result.hostLoopbackDenied,
          processIsolation: result.pidNamespacePath && result.containerPidOne,
          attachBeforeAdapter: result.scopeAttachedBeforeAdapter,
          noUncontainedFallback: true
        }
      });
    }
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (runner) await runner.close().catch(() => undefined);
    await launcher.close().catch(() => undefined);
    if (previousSecret === undefined) delete process.env.JBQA_HOST_SECRET;
    else process.env.JBQA_HOST_SECRET = previousSecret;
    rmSync(moduleRoot, { recursive: true, force: true });
    rmSync(privateRoot, { recursive: true, force: true });
    rmSync(outsideScratchPath, { force: true });
    rmSync(sharedMemoryPath, { force: true });
  }
});


