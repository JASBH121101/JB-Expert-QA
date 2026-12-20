import assert from "node:assert/strict";
import { test } from "node:test";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:net";
import { existsSync, realpathSync } from "node:fs";
import { createLinuxBubblewrapLauncher } from "../src/agent/linux-bubblewrap-launcher.js";

const bwrapAvailable = process.platform === "linux" &&
  ["/usr/bin/bwrap", "/bin/bwrap"].some((file) => {
    try { return existsSync(file) && realpathSync(file) === file; } catch { return false; }
  });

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
      scratchWriteAllowed: false,
      environmentSecretNotInherited: process.env[host.secretKey] === undefined,
      defaultRouteAbsent,
      hostLoopbackDenied: loopbackDenied,
      sandboxMode: process.env.JBQA_OS_BOUNDARY_MODE
    };
    fs.writeFileSync("/scratch/probe.json", JSON.stringify(result));
    result.scratchWriteAllowed = fs.readFileSync("/scratch/probe.json", "utf8").length > 0;
    process.stdout.write(JSON.stringify(result));
  `, "utf8");

  let launch;
  try {
    const launcher = createLinuxBubblewrapLauncher({ workerPath });
    launch = launcher.launch({
      moduleRoot,
      modulePath: adapterMarker,
      cwd: moduleRoot
    });

    let stdout = "";
    let stderr = "";
    launch.child.stdout.setEncoding("utf8");
    launch.child.stderr.setEncoding("utf8");
    launch.child.stdout.on("data", (chunk) => { stdout += chunk; });
    launch.child.stderr.on("data", (chunk) => { stderr += chunk; });

    const exit = await new Promise((resolve, reject) => {
      launch.child.once("error", reject);
      launch.child.once("close", (code, signal) => resolve({ code, signal }));
    });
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
      await new Promise((resolve) => launch.child.once("close", resolve));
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
    assert.throws(
      () => launcher.launch({ moduleRoot, modulePath, cwd: root }),
      (error) => error.code === "SANDBOX_LAUNCH_FAILED"
    );
  } finally {
    launcher.close();
    await rm(root, { recursive: true, force: true });
  }
});
