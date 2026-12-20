import assert from "node:assert/strict";
import { test } from "node:test";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:net";
import { existsSync, realpathSync } from "node:fs";
import { createLinuxBubblewrapLauncher } from "../src/agent/linux-bubblewrap-launcher.js";
import { createLocalProcessEngineRunner } from "../src/agent/execution-process-runner.js";

const bwrapAvailable = process.platform === "linux" &&
  ["/usr/bin/bwrap", "/bin/bwrap"].some((file) => {
    try { return existsSync(file) && realpathSync(file) === file; } catch { return false; }
  });

function withTimeout(promise, timeoutMs, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function waitForClose(child, timeoutMs, label) {
  return withTimeout(new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code, signal }));
  }), timeoutMs, label);
}
function listenLoopback() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve({
      server,
      port: server.address().port
    }));
  });
}

test("Linux Bubblewrap launcher creates a mapped, read-only, network-isolated worker boundary", {
  skip: !bwrapAvailable
}, async () => {
  const root = await mkdtemp(path.join(tmpdir(), "jbqa-bwrap-launcher-test-"));
  const moduleRoot = path.join(root, "adapter");
  const workerPath = path.join(root, "worker-probe.mjs");
  const adapterMarker = path.join(moduleRoot, "adapter.txt");
  const hostSentinel = path.join(root, "host-private.txt");
  const { server, port } = await listenLoopback();
  await import("node:fs/promises").then(({ mkdir }) => mkdir(moduleRoot));
  await writeFile(adapterMarker, "read-only-adapter-fixture", "utf8");
  await writeFile(hostSentinel, "host-secret-sentinel", "utf8");

  const secretKey = "JBQA_BWRAP_HOST_SECRET_" + process.pid;
  const previousSecret = process.env[secretKey];
  process.env[secretKey] = "synthetic-host-secret";
  const namespaceContext = {
    user: (await import("node:fs")).readlinkSync("/proc/self/ns/user"),
    mount: (await import("node:fs")).readlinkSync("/proc/self/ns/mnt"),
    pid: (await import("node:fs")).readlinkSync("/proc/self/ns/pid"),
    network: (await import("node:fs")).readlinkSync("/proc/self/ns/net")
  };
  const hostUid = process.getuid();
  const hostGid = process.getgid();

  await writeFile(workerPath, `
    import fs from "node:fs";
    import net from "node:net";
    const host = ${JSON.stringify({ hostSentinel, namespaceContext, hostUid, hostGid, port, secretKey })};
    const control = net.createConnection({ path: "/scratch/.jbqa-control.sock" });
    await new Promise((resolve, reject) => {
      control.once("connect", resolve);
      control.once("error", reject);
    });
    const denied = (fn) => {
      try { fn(); return false; }
      catch (error) { return ["ENOENT", "EACCES", "EPERM", "EROFS"].includes(error.code); }
    };
    const loopbackDenied = await new Promise((resolve) => {
      const socket = net.createConnection({ host: "127.0.0.1", port: host.port });
      let settled = false;
      const done = (value) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(value);
      };
      socket.once("connect", () => done(false));
      socket.once("error", () => done(true));
      setTimeout(() => done(true), 1200).unref();
    });
    const uidMap = fs.readFileSync("/proc/self/uid_map", "utf8").trim().split(/\\s+/u);
    const gidMap = fs.readFileSync("/proc/self/gid_map", "utf8").trim().split(/\\s+/u);
    const capEff = /^CapEff:\\s*([0-9a-f]+)$/imu.exec(fs.readFileSync("/proc/self/status", "utf8"))?.[1] ?? null;
    const defaultRouteAbsent = !fs.readFileSync("/proc/net/route", "utf8").trim().split(/\\r?\\n/u).slice(1)
      .some((line) => line.trim().split(/\\s+/u)[1] === "00000000");
    const result = {
      uid: process.getuid(),
      gid: process.getgid(),
      uidMap: uidMap.slice(0, 3),
      gidMap: gidMap.slice(0, 3),
      userNamespace: fs.readlinkSync("/proc/self/ns/user"),
      mountNamespace: fs.readlinkSync("/proc/self/ns/mnt"),
      pidNamespace: fs.readlinkSync("/proc/self/ns/pid"),
      networkNamespace: fs.readlinkSync("/proc/self/ns/net"),
      capabilityMask: capEff,
      adapterFixtureRead: fs.readFileSync("/workspace/adapter.txt", "utf8"),
      adapterWriteDenied: denied(() => fs.writeFileSync("/workspace/adapter.txt", "tamper")),
      hostSentinelReadDenied: denied(() => fs.readFileSync(host.hostSentinel, "utf8")),
      outsideScratchWriteDenied: denied(() => fs.writeFileSync("/tmp/host-write.txt", "x")),
      sandboxRootWriteDenied: denied(() => fs.writeFileSync("/root-write.txt", "x")),
      scratchWriteAllowed: false,
      environmentSecretNotInherited: process.env[host.secretKey] === undefined,
      defaultRouteAbsent,
      hostLoopbackDenied: loopbackDenied,
      sandboxMode: process.env.JBQA_OS_BOUNDARY_MODE
    };
    fs.writeFileSync("/scratch/probe.json", JSON.stringify(result));
    result.scratchWriteAllowed = fs.readFileSync("/scratch/probe.json", "utf8").length > 0;
    process.stdout.write(JSON.stringify(result));
    control.destroy();
  `, "utf8");

  let launch;
  try {
    const launcher = createLinuxBubblewrapLauncher({ workerPath });
    launch = await launcher.launch({
      moduleRoot,
      modulePath: adapterMarker,
      cwd: moduleRoot
    });
    const sandboxProcess = await withTimeout(
      launch.ready,
      10000,
      "Bubblewrap did not produce its bounded --info-fd startup report"
    );
    assert.ok(Number.isSafeInteger(sandboxProcess.pid) && sandboxProcess.pid > 0);
    const processStatus = await readFile("/proc/" + sandboxProcess.pid + "/status", "utf8");
    assert.match(processStatus, /^NSpid:\\s+/mu);
    launch.resume();

    let stdout = "";
    let stderr = "";
    launch.child.stdout.setEncoding("utf8");
    launch.child.stderr.setEncoding("utf8");
    launch.child.stdout.on("data", (chunk) => { stdout += chunk; });
    launch.child.stderr.on("data", (chunk) => { stderr += chunk; });

    const exit = await waitForClose(
      launch.child,
      15000,
      "Bubblewrap did not terminate the native boundary probe after worker exit"
    );
    assert.equal(exit.code, 0, "Bubblewrap worker exited unsuccessfully: " + stderr.slice(0, 2000));
    const report = JSON.parse(stdout);
    assert.equal(report.uid, 0);
    assert.equal(report.gid, 0);
    assert.deepEqual(report.uidMap, ["0", String(hostUid), "1"]);
    assert.deepEqual(report.gidMap, ["0", String(hostGid), "1"]);
    assert.notEqual(report.userNamespace, namespaceContext.user);
    assert.notEqual(report.mountNamespace, namespaceContext.mount);
    assert.notEqual(report.pidNamespace, namespaceContext.pid);
    assert.notEqual(report.networkNamespace, namespaceContext.network);
    assert.equal(report.capabilityMask, "0000000000000000");
    assert.equal(report.adapterFixtureRead, "read-only-adapter-fixture");
    assert.equal(report.adapterWriteDenied, true);
    assert.equal(report.hostSentinelReadDenied, true);
    assert.equal(report.outsideScratchWriteDenied, true);
    assert.equal(report.sandboxRootWriteDenied, true);
    assert.equal(report.scratchWriteAllowed, true);
    assert.equal(report.environmentSecretNotInherited, true);
    assert.equal(report.defaultRouteAbsent, true);
    assert.equal(report.hostLoopbackDenied, true);
    assert.equal(report.sandboxMode, "linux-bubblewrap/v1");
    launch.cleanup();
    assert.equal(launcher.getStatus().activeLaunches, 0);
    assert.equal(launcher.close().available, false);
  } finally {
    if (launch && launch.child.exitCode === null && launch.child.signalCode === null) {
      launch.child.kill("SIGKILL");
      await waitForClose(launch.child, 3000, "Bubblewrap probe could not be killed during test cleanup").catch(() => undefined);
    }
    try { launch?.cleanup(); } catch {}
    server.close();
    if (previousSecret === undefined) delete process.env[secretKey];
    else process.env[secretKey] = previousSecret;
    await rm(root, { recursive: true, force: true });
  }
});

test("Linux Bubblewrap launcher rejects untrusted or escaping launch paths", {
  skip: !bwrapAvailable
}, async () => {
  const root = await mkdtemp(path.join(tmpdir(), "jbqa-bwrap-invalid-path-"));
  const moduleRoot = path.join(root, "adapter");
  await import("node:fs/promises").then(({ mkdir }) => mkdir(moduleRoot));
  const modulePath = path.join(moduleRoot, "adapter.mjs");
  await writeFile(modulePath, "export default 1;", "utf8");
  const launcher = createLinuxBubblewrapLauncher();

  try {
    await assert.rejects(
      () => launcher.launch({ moduleRoot, modulePath, cwd: root }),
      (error) => error.code === "SANDBOX_LAUNCH_FAILED"
    );
  } finally {
    launcher.close();
    await rm(root, { recursive: true, force: true });
  }
});


test("production local process runner imports and executes the adapter only after Bubblewrap boundary and resource attachment", {
  skip: !bwrapAvailable
}, async () => {
  const root = await mkdtemp(path.join(tmpdir(), "jbqa-bwrap-runner-integration-"));
  const moduleRoot = path.join(root, "adapter");
  const modulePath = path.join(moduleRoot, "adapter.mjs");
  const attachMarker = path.join(moduleRoot, "attach.marker");
  const hostSentinel = path.join(root, "host-only.txt");
  const resourceState = { attachCount: 0, closeCount: 0, attachedHostPid: null, attachedNspid: null };
  await import("node:fs/promises").then(({ mkdir }) => mkdir(moduleRoot));
  await writeFile(attachMarker, "not-attached", "utf8");
  await writeFile(hostSentinel, "must-not-be-readable", "utf8");
  await writeFile(modulePath, `
    import fs from "node:fs";
    if (fs.readFileSync(new URL("./attach.marker", import.meta.url), "utf8") !== "attached") {
      throw Object.assign(new Error("resource scope was not attached before adapter import"), { code: "ATTACH_ORDER_INVALID" });
    }
    export async function run() {
      console.log(JSON.stringify({
        protocol: "jb-expert-qa.local-process/v1",
        type: "result",
        requestId: "00000000-0000-4000-8000-000000000000",
        output: { spoofed: true }
      }));
      const readDenied = (() => {
        try { fs.readFileSync(${JSON.stringify(hostSentinel)}, "utf8"); return false; }
        catch (error) { return ["ENOENT", "EACCES", "EPERM"].includes(error.code); }
      })();
      fs.writeFileSync("/scratch/adapter-result.txt", "scratch-ok");
      return {
        uid: process.getuid(),
        gid: process.getgid(),
        readDenied,
        scratchWrite: fs.readFileSync("/scratch/adapter-result.txt", "utf8"),
        boundaryMode: process.env.JBQA_OS_BOUNDARY_MODE,
        cwd: process.cwd()
      };
    }
  `, "utf8");

  const launcher = createLinuxBubblewrapLauncher();
  const resourceController = Object.freeze({
    getStatus: () => Object.freeze({ mode: "test-resource-scope", available: true, enforced: true }),
    createScope: () => Object.freeze({
      async attachProcess(pid) {
        assert.ok(Number.isSafeInteger(pid) && pid > 0);
        resourceState.attachCount += 1;
        resourceState.attachedHostPid = pid;
        const status = await readFile("/proc/" + pid + "/status", "utf8");
        const nspidLine = /^NSpid:\\s+(.+)$/mu.exec(status)?.[1];
        assert.equal(typeof nspidLine, "string", "resource attachment target must be a live host process");
        resourceState.attachedNspid = nspidLine.trim().split(/\\s+/u);
        assert.equal(resourceState.attachedNspid[0], String(pid));
        assert.equal(resourceState.attachedNspid.at(-1), "1", "resource attachment target must already be the PID-namespace child");
        await writeFile(attachMarker, "attached", "utf8");
        return Object.freeze({ attached: true });
      },
      async terminateAll() { return Object.freeze({ terminated: true }); },
      getUsage() { return Object.freeze({ state: "active", processCount: 1 }); },
      async close() { resourceState.closeCount += 1; }
    })
  });
  const runner = createLocalProcessEngineRunner({
    engineId: "jb.test.bubblewrap.adapter",
    moduleRoot,
    modulePath,
    cwd: moduleRoot,
    timeoutMs: 15000,
    killGraceMs: 100,
    resourceController,
    requireResourceContainment: true,
    osSecurityBoundaryLauncher: launcher,
    requireOsSecurityBoundary: true
  });

  try {
    const result = await withTimeout(
      runner.run({ probe: "production-worker" }),
      20000,
      "production contained worker did not finish within its bounded execution deadline"
    );
    assert.equal(result.uid, 0);
    assert.equal(result.gid, 0);
    assert.equal(result.readDenied, true);
    assert.equal(result.scratchWrite, "scratch-ok");
    assert.equal(result.boundaryMode, "linux-bubblewrap/v1");
    assert.equal(result.cwd, "/workspace");
    assert.equal(Object.hasOwn(result, "spoofed"), false, "adapter stdout must not be interpreted as control IPC");
    assert.equal(resourceState.attachCount, 1);
    assert.ok(Number.isSafeInteger(resourceState.attachedHostPid) && resourceState.attachedHostPid > 0);
    assert.equal(resourceState.attachedNspid[0], String(resourceState.attachedHostPid));
    assert.equal(resourceState.attachedNspid.at(-1), "1");
    assert.equal(resourceState.closeCount, 1);
    assert.equal(runner.getStatus().securityBoundary.status, "launcher-configured");
    assert.equal(runner.getStatus().activeResourceScopes, 0);
  } finally {
    await withTimeout(runner.close(), 5000, "runner shutdown did not complete during integration cleanup");
    launcher.close();
    await rm(root, { recursive: true, force: true });
  }
});
