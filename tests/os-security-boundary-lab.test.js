import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:net";
import {
  existsSync, mkdtempSync, mkdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { createContainmentControllerDispatcher } from "../src/agent/containment-controller-dispatch.js";
import { mergeProductionAdapterEvidence } from "./fixtures/os-security-boundary/report-evidence.js";

const reportPath = process.env.JBQA_OS_SECURITY_BOUNDARY_REPORT_PATH;
let windowsHostBoundaryStatus = "pending";

function writeReport(report) {
  if (!reportPath) return;
  mkdirSync(path.dirname(reportPath), { recursive: true });
  const merged = mergeProductionAdapterEvidence(report, { reportPath });
  writeFileSync(reportPath, JSON.stringify(merged, null, 2) + "\n", { mode: 0o600 });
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

async function runLinuxBoundaryProbe() {
  const fixture = mkdtempSync(path.join(os.tmpdir(), "jbqa-os-fixture-"));
  const scratch = mkdtempSync(path.join(os.tmpdir(), "jbqa-os-scratch-"));
  const privateDir = mkdtempSync(path.join(os.tmpdir(), "jbqa-os-private-"));
  const sentinel = path.join(privateDir, "host-only-sentinel.txt");
  const deniedWrite = path.join(privateDir, "host-write-must-fail.txt");
  writeFileSync(sentinel, "host-only");
  writeFileSync(path.join(fixture, "fixture.txt"), "read-only-fixture");

  const hostUserNs = readlinkSync("/proc/self/ns/user");
  const hostMountNs = readlinkSync("/proc/self/ns/mnt");
  const hostNetNs = readlinkSync("/proc/self/ns/net");
  const hostUid = process.getuid();
  const hostGid = process.getgid();
  const hostPid = process.pid;
  const hostSecretName = "JBQA_HOST_SECRET_" + process.pid;
  const hostSecretValue = "synthetic-" + process.pid;
  const { server, port } = await listenLoopback();

  try {
    const nodePath = realpathSync(process.execPath);
    const args = [
      "--die-with-parent", "--new-session",
      "--unshare-user", "--unshare-pid", "--unshare-net", "--unshare-uts", "--unshare-ipc",
      "--uid", "0", "--gid", "0", "--cap-drop", "ALL",
      "--dir", "/usr", "--ro-bind", "/usr", "/usr"
    ];
    for (const root of ["/lib", "/lib64"]) {
      try {
        const real = realpathSync(root);
        args.push("--dir", root, "--ro-bind", real, root);
      } catch {}
    }
    args.push(
      "--dev", "/dev", "--proc", "/proc",
      "--dir", "/tmp", "--chmod", "555", "/tmp",
      "--dir", "/fixture", "--ro-bind", fixture, "/fixture",
      "--dir", "/scratch", "--bind", scratch, "/scratch",
      "--ro-bind", nodePath, "/node",
      "--chdir", "/fixture", "--clearenv",
      "--setenv", "PATH", "/usr/bin:/bin",
      "--setenv", "HOME", "/scratch",
      "--setenv", "TMPDIR", "/scratch",
      "--setenv", "LANG", "C",
      "--", "/node", "-e"
    );

    const probe = [
      "const fs=require('node:fs'), net=require('node:net');",
      "const hostUid=" + JSON.stringify(hostUid) + ", hostGid=" + JSON.stringify(hostGid) + ";",
      "const hostPid=" + JSON.stringify(hostPid) + ", hostUserNs=" + JSON.stringify(hostUserNs) + ";",
      "const hostMountNs=" + JSON.stringify(hostMountNs) + ", hostNetNs=" + JSON.stringify(hostNetNs) + ";",
      "const sentinel=" + JSON.stringify(sentinel) + ", deniedWrite=" + JSON.stringify(deniedWrite) + ";",
      "const secretName=" + JSON.stringify(hostSecretName) + ", port=" + port + ";",
      "function denied(fn){try{fn();return false;}catch(e){return ['EACCES','EPERM','ENOENT','EROFS','ESRCH'].includes(e.code);}}",
      "async function loopbackDenied(){return await new Promise(resolve=>{const s=net.createConnection({host:'127.0.0.1',port});let done=false;const finish=v=>{if(done)return;done=true;s.destroy();resolve(v);};s.once('connect',()=>finish(false));s.once('error',()=>finish(true));setTimeout(()=>finish(true),1200).unref();});}",
      "(async()=>{",
      "const uid=fs.readFileSync('/proc/self/uid_map','utf8').trim().split(String.fromCharCode(32)).filter(Boolean);",
      "const gid=fs.readFileSync('/proc/self/gid_map','utf8').trim().split(String.fromCharCode(32)).filter(Boolean);",
      "const routes=fs.readFileSync('/proc/net/route','utf8').trim().split(String.fromCharCode(10)).slice(1);",
      "const r={",
      "identityNamespace:fs.readlinkSync('/proc/self/ns/user')!==hostUserNs && process.getuid()===0 && uid[0]==='0' && Number(uid[1])===hostUid && uid[2]==='1' && gid[0]==='0' && Number(gid[1])===hostGid && gid[2]==='1',",
      "mountNamespace:fs.readlinkSync('/proc/self/ns/mnt')!==hostMountNs,",
      "filesystemAllowlist:fs.readFileSync('/fixture/fixture.txt','utf8')==='read-only-fixture',",
      "fixtureWriteDenied:denied(()=>fs.writeFileSync('/fixture/no.txt','x')),",
      "hostSentinelReadDenied:denied(()=>fs.readFileSync(sentinel,'utf8')),",
      "hostCredentialReadDenied:denied(()=>fs.readFileSync('/etc/shadow','utf8')),",
      "hostWriteDenied:denied(()=>fs.writeFileSync(deniedWrite,'x')),",
      "outsideScratchWriteDenied:denied(()=>fs.writeFileSync('/tmp/outside-scratch.txt','x')),",
      "scratchWriteAllowed:false,",
      "networkNamespace:fs.readlinkSync('/proc/self/ns/net')!==hostNetNs,",
      "defaultRouteAbsent:!routes.some(x=>x.trim().split(String.fromCharCode(32)).filter(Boolean)[1]==='00000000'),",
      "hostLoopbackDenied:await loopbackDenied(),",
      "hostProcessHidden:denied(()=>process.kill(hostPid,0)),",
      "hostEnvironmentNotInherited:process.env[secretName]===undefined",
      "};",
      "fs.writeFileSync('/scratch/probe.txt',JSON.stringify(r));",
      "r.scratchWriteAllowed=fs.readFileSync('/scratch/probe.txt','utf8').length>0;",
      "process.stdout.write(JSON.stringify(r));",
      "})().catch(e=>{process.stderr.write(String(e&&e.message||e));process.exitCode=91;});"
    ].join("\n");
    args.push(probe);

    const result = spawnSync("bwrap", args, {
      encoding: "utf8",
      timeout: 20000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
      env: { PATH: process.env.PATH, [hostSecretName]: hostSecretValue }
    });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, "bubblewrap probe failed: " + String(result.stderr || result.stdout).slice(0, 2000));
    const report = JSON.parse(result.stdout.trim());
    for (const [key, value] of Object.entries({
      identityNamespace: true, mountNamespace: true, filesystemAllowlist: true,
      fixtureWriteDenied: true, hostSentinelReadDenied: true, hostCredentialReadDenied: true,
      hostWriteDenied: true, outsideScratchWriteDenied: true, scratchWriteAllowed: true,
      networkNamespace: true, defaultRouteAbsent: true, hostLoopbackDenied: true,
      hostProcessHidden: true, hostEnvironmentNotInherited: true
    })) assert.equal(report[key], value, key + " boundary assertion failed");
    return report;
  } finally {
    server.close();
    rmSync(fixture, { recursive: true, force: true });
    rmSync(scratch, { recursive: true, force: true });
    rmSync(privateDir, { recursive: true, force: true });
  }
}

test("Linux native namespace, filesystem and network boundary", async (t) => {
  if (process.platform !== "linux") {
    t.skip("Linux namespace probe runs on Ubuntu; Windows uses the fail-closed policy check below");
    return;
  }
  const check = spawnSync("bwrap", ["--version"], { encoding: "utf8", timeout: 5000 });
  if (check.error || check.status !== 0) {
    if (process.env.JBQA_REQUIRE_OS_BOUNDARY_LAB === "1") {
      assert.fail("Bubblewrap is mandatory on the Linux certification runner");
    }
    t.skip("Bubblewrap is not installed on this developer host");
    return;
  }
  const checks = await runLinuxBoundaryProbe();
  writeReport({
    schema: "jb.expert-qa.os-security-boundary-lab/v1",
    commit: process.env.GITHUB_SHA ?? null,
    runtime: process.version,
    platform: process.platform,
    architecture: process.arch,
    hostBoundaryProbe: "pass",
    adapterExecutionIntegration: "pending",
    checks,
    scope: { syntheticFixturesOnly: true, malwareSamplesExecuted: false, productionTargetsTested: false, externalNetworkRequests: 0 }
  });
});


async function runWindowsAppContainerProbe() {
  const disposableRoot = process.env.RUNNER_TEMP ?? os.tmpdir();
  const workRoot = mkdtempSync(path.join(disposableRoot, "jbqa-appcontainer-work-"));
  const fixtureDir = path.join(workRoot, "fixture");
  const scratchDir = path.join(workRoot, "scratch");
  const privateDir = mkdtempSync(path.join(os.homedir(), "jbqa-appcontainer-private-"));
  const sentinelPath = path.join(privateDir, "host-only-sentinel.txt");
  const deniedWritePath = path.join(privateDir, "host-write-must-fail.txt");
  const childScriptPath = path.join(fixtureDir, "appcontainer-probe.ps1");
  const resultPath = path.join(scratchDir, "probe-result.json");
  const profileName = "JBQA-" + randomUUID().replace(/-/gu, "");
  mkdirSync(fixtureDir);
  mkdirSync(scratchDir);
  writeFileSync(sentinelPath, "host-only-sentinel");
  writeFileSync(path.join(fixtureDir, "fixture-marker.txt"), "fixture-read-allowed");

  return listenLoopback().then(({ server, port }) => {
    try {
      const powershell = path.join(
        process.env.SystemRoot ?? process.env.WINDIR ?? "C:\\Windows",
        "System32", "WindowsPowerShell", "v1.0", "powershell.exe"
      );
      const scriptPath = fileURLToPath(new URL("./fixtures/os-security-boundary/windows-appcontainer-probe.ps1", import.meta.url));
      const result = spawnSync(powershell, [
        "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath
      ], {
        encoding: "utf8",
        timeout: 60000,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
        env: {
          ...process.env,
          JBQA_PROFILE_NAME: profileName,
          JBQA_WORK_ROOT: workRoot,
          JBQA_FIXTURE: fixtureDir,
          JBQA_SCRATCH: scratchDir,
          JBQA_SENTINEL: sentinelPath,
          JBQA_DENIED_WRITE: deniedWritePath,
          JBQA_RESULT: resultPath,
          JBQA_CHILD_SCRIPT: childScriptPath,
          JBQA_POWERSHELL: powershell,
          JBQA_LOOPBACK_PORT: String(port),
          JBQA_HOST_SECRET: "synthetic-parent-secret"
        }
      });
      if (result.error) throw result.error;
      if (result.status !== 0) {
        throw new Error("Windows AppContainer native boundary probe failed (" + result.status + "): " +
          String(result.stderr || result.stdout).slice(0, 3000));
      }
      const report = JSON.parse(String(result.stdout).trim().split(/\r?\n/u).filter(Boolean).at(-1));
      assert.match(report.appContainerSid, /^S-1-15-2-/u);
      assert.equal(report.identityIsolated, true);
      assert.equal(report.fixtureReadAllowed, true);
      assert.equal(report.fixtureWriteDenied, true);
      assert.equal(report.hostSentinelReadDenied, true);
      assert.equal(report.hostWriteDenied, true);
      assert.equal(report.scratchWriteAllowed, true);
      assert.equal(report.hostLoopbackDenied, true);
      assert.equal(report.hostEnvironmentSecretNotInherited, true);
      return report;
    } finally {
      server.close();
      rmSync(workRoot, { recursive: true, force: true });
      rmSync(privateDir, { recursive: true, force: true });
    }
  });
}

test("Windows native AppContainer identity, filesystem and network boundary", async (t) => {
  if (process.platform !== "win32") {
    t.skip("AppContainer native probe runs on Windows");
    return;
  }
  const checks = await runWindowsAppContainerProbe();
  windowsHostBoundaryStatus = "pass";
  writeReport({
    schema: "jb.expert-qa.os-security-boundary-lab/v1",
    commit: process.env.GITHUB_SHA ?? null,
    runtime: process.version,
    platform: process.platform,
    architecture: process.arch,
    hostBoundaryProbe: "pass",
    adapterExecutionIntegration: "pending",
    checks,
    scope: {
      syntheticFixturesOnly: true,
      malwareSamplesExecuted: false,
      productionTargetsTested: false,
      externalNetworkRequests: 0,
      interpretation: "This validates AppContainer OS boundary behavior only. It does not certify that the production contained-process runner starts adapters in this AppContainer."
    }
  });
});

test("strict OS security boundary policy never falls back when complete prerequisites are missing", () => {
  assert.throws(
    () => createContainmentControllerDispatcher({
      policy: { required: true, allowUncontainedFallback: false, requireOsSecurityBoundary: true },
      capabilityProbeOptions: {
        platform: process.platform,
        exists: () => false,
        readText: () => ""
      }
    }),
    (error) => [
      "OS_SECURITY_BOUNDARY_UNAVAILABLE",
      "LINUX_DELEGATED_ROOT_REQUIRED",
      "LINUX_CGROUP_CAPABILITIES_INCOMPLETE",
      "WINDOWS_JOB_OBJECT_CAPABILITIES_INCOMPLETE"
    ].includes(error?.code)
  );
  if (process.platform === "win32" && windowsHostBoundaryStatus !== "pass") {
    writeReport({
      schema: "jb.expert-qa.os-security-boundary-lab/v1",
      commit: process.env.GITHUB_SHA ?? null,
      runtime: process.version,
      platform: process.platform,
      architecture: process.arch,
      hostBoundaryProbe: "pending",
      adapterExecutionIntegration: "pending",
      strictPolicyFailClosed: "pass",
      scope: {
        appContainerBoundaryVerified: false,
        reason: "Windows AppContainer launch and filesystem/network negative probes did not complete."
      }
    });
  }
});
