import assert from "node:assert/strict";
import test from "node:test";
import { fork } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { readlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const WORKER = fileURLToPath(new URL("../src/agent/execution-process-runner-child.js", import.meta.url));
const PROTOCOL = "jb-expert-qa.local-process/v1";

test("worker rejects a missing OS user namespace before importing adapter code", {
  skip: process.platform !== "linux"
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "jbqa-boundary-negative-"));
  const modulePath = join(root, "adapter.mjs");
  const markerPath = join(root, "adapter-imported.txt");
  await writeFile(modulePath, [
    'import { writeFileSync } from "node:fs";',
    "writeFileSync(" + JSON.stringify(markerPath) + ', "imported");',
    "export function run() { return { unexpected: true }; }"
  ].join("\n"), "utf8");

  const requestId = "fa8a7bb2-1063-4fae-9536-4a9eafc9a742";
  const hostUid = Math.max(1, process.getuid?.() ?? 1);
  const hostGid = Math.max(1, process.getgid?.() ?? 1);
  const expectation = {
    schemaVersion: 1,
    platform: "linux",
    hostUserNamespace: readlinkSync("/proc/self/ns/user"),
    hostMountNamespace: readlinkSync("/proc/self/ns/mnt"),
    hostPidNamespace: readlinkSync("/proc/self/ns/pid"),
    hostNetworkNamespace: readlinkSync("/proc/self/ns/net"),
    hostUid,
    hostGid,
    hostPid: process.pid,
    moduleRoot: root,
    scratchRoot: "/scratch"
  };

  const child = fork(WORKER, [], {
    cwd: root,
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: tmpdir(), TMPDIR: tmpdir() },
    execArgv: [],
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    serialization: "json",
    windowsHide: true
  });

  try {
    const exited = new Promise((resolve) => child.once("exit", resolve));
    const failure = new Promise((resolve, reject) => {
      child.once("message", (message) => {
        if (message?.type === "failure") resolve(message);
        else reject(new Error("worker returned an unexpected message"));
      });
      child.once("error", reject);
      child.once("exit", (code) => {
        if (code === 0) reject(new Error("worker unexpectedly exited successfully"));
      });
    });

    child.send({
      protocol: PROTOCOL,
      type: "initialize",
      requestId,
      engineId: "jb.test.boundary-negative",
      moduleRoot: root,
      modulePath,
      exportName: "run",
      maxInputBytes: 4096,
      maxOutputBytes: 4096,
      securityBoundary: expectation
    });

    const message = await failure;
    assert.equal(message.code, "OS_SECURITY_BOUNDARY_IDENTITY_FAILED");
    await exited;
    await assert.rejects(readFile(markerPath, "utf8"), (error) => error.code === "ENOENT");
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await rm(root, { recursive: true, force: true });
  }
});
