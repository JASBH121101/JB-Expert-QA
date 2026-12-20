import { fork } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PROTOCOL = "jb-expert-qa.local-process/v1";
const WORKER_BOOTSTRAP = fileURLToPath(new URL("./execution-process-runner-child.js", import.meta.url));
const RESERVED_ROOTS = Object.freeze([
  "/dev", "/proc", "/runner", "/runtime", "/scratch", "/usr", "/lib", "/lib64"
]);

let state = "waiting";
let worker = null;
let requestId = null;
let failureSent = false;
let workerMessageReceived = false;

function exactRecord(value, keys) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) return false;
  const actual = Reflect.ownKeys(value);
  return actual.length === keys.length &&
    actual.every((key) => typeof key === "string" && keys.includes(key));
}

function send(message) {
  if (!process.connected) return;
  try {
    process.send(message, (error) => {
      if (error) process.exit(1);
    });
  } catch {
    process.exit(1);
  }
}

function sendFailure(code) {
  if (failureSent) return;
  failureSent = true;
  send({
    protocol: PROTOCOL,
    type: "failure",
    requestId: requestId ?? "",
    code
  });
}

function within(root, target) {
  const relative = path.posix.relative(root, target);
  return relative !== "" && relative !== ".." &&
    !relative.startsWith("../") && !path.posix.isAbsolute(relative);
}

function ensureDestinationParents(args, destination, existingRoots = []) {
  const normalized = path.posix.normalize(destination);
  if (!normalized.startsWith("/") || normalized === "/") {
    throw new Error("INVALID_SANDBOX_DESTINATION");
  }
  const segments = normalized.split("/").filter(Boolean);
  let current = "";
  const created = [];
  for (let index = 0; index < segments.length - 1; index += 1) {
    current += "/" + segments[index];
    if (existingRoots.some((root) => current === root || within(root, current))) continue;
    args.push("--dir", current);
    created.push(current);
  }
  return created;
}

function validateBoundary(boundary) {
  const keys = [
    "mode", "bwrapPath", "bootstrapDirectory", "bootstrapPath",
    "scratchRoot", "workDirectory"
  ];
  if (!exactRecord(boundary, keys) || boundary.mode !== "linux-bubblewrap") {
    throw new Error("INVALID_SECURITY_BOUNDARY_PROFILE");
  }
  for (const key of ["bwrapPath", "bootstrapDirectory", "bootstrapPath", "scratchRoot", "workDirectory"]) {
    if (typeof boundary[key] !== "string" || !path.isAbsolute(boundary[key])) {
      throw new Error("INVALID_SECURITY_BOUNDARY_PATH");
    }
  }
  const bwrapPath = realpathSync(boundary.bwrapPath);
  const bwrapInfo = lstatSync(bwrapPath);
  if (bwrapInfo.isSymbolicLink() || !bwrapInfo.isFile()) throw new Error("UNSAFE_BUBBLEWRAP_EXECUTABLE");
  const root = realpathSync(boundary.scratchRoot);
  const bootstrapDirectory = realpathSync(boundary.bootstrapDirectory);
  const bootstrapPath = realpathSync(boundary.bootstrapPath);
  const workDirectory = realpathSync(boundary.workDirectory);
  if (!within(root, bootstrapDirectory) || !within(root, bootstrapPath) ||
      !within(root, workDirectory) || !lstatSync(bootstrapPath).isFile() ||
      !lstatSync(bootstrapDirectory).isDirectory() || !lstatSync(workDirectory).isDirectory()) {
    throw new Error("UNSAFE_BOUNDARY_STAGING");
  }
  return Object.freeze({
    mode: boundary.mode,
    bwrapPath,
    bootstrapDirectory,
    bootstrapPath,
    scratchRoot: root,
    workDirectory
  });
}

function buildBubblewrapArguments(message, boundary) {
  const moduleRoot = realpathSync(message.moduleRoot);
  const modulePath = realpathSync(message.modulePath);
  if (["/", "/tmp", "/var/tmp", "/home", "/root", "/var", "/opt", "/etc"].includes(moduleRoot) || RESERVED_ROOTS.some((reserved) =>
    moduleRoot === reserved || within(reserved, moduleRoot) || within(moduleRoot, reserved)
  )) {
    throw new Error("MODULE_ROOT_CONFLICTS_WITH_SANDBOX_RUNTIME");
  }
  if (!within(moduleRoot, modulePath)) throw new Error("MODULE_OUTSIDE_ROOT");

  const runtimePath = realpathSync(process.execPath);
  const runtimeInfo = lstatSync(runtimePath);
  if (runtimeInfo.isSymbolicLink() || !runtimeInfo.isFile()) throw new Error("UNSAFE_NODE_RUNTIME");
  const runtimeDirectory = path.dirname(runtimePath);
  const runtimeName = path.basename(runtimePath);
  const runtimeCommand = "/runtime/" + runtimeName;

  const args = [
    "--die-with-parent",
    "--as-pid-1",
    "--sync-fd", "3",
    "--new-session",
    "--unshare-user",
    "--unshare-pid",
    "--unshare-net",
    "--unshare-uts",
    "--unshare-ipc",
    "--uid", "0",
    "--gid", "0",
    "--cap-drop", "ALL",
    "--dir", "/usr",
    "--ro-bind", "/usr", "/usr"
  ];

  for (const systemDirectory of ["/lib", "/lib64"]) {
    try {
      const source = realpathSync(systemDirectory);
      args.push("--dir", systemDirectory, "--ro-bind", source, systemDirectory);
    } catch {
      // Some distributions do not expose one of these conventional library roots.
    }
  }

  args.push("--dev", "/dev", "--tmpfs", "/dev/shm", "--chmod", "0555", "/dev/shm", "--proc", "/proc");
  args.push("--perms", "0555", "--tmpfs", "/tmp");
  args.push("--dir", "/runtime", "--ro-bind", runtimeDirectory, "/runtime");
  args.push("--dir", "/runner", "--ro-bind", boundary.bootstrapDirectory, "/runner");
  args.push("--dir", "/scratch", "--bind", boundary.workDirectory, "/scratch");

  const readOnlyParents = ensureDestinationParents(args, moduleRoot, ["/usr", "/lib", "/lib64", "/tmp"]);
  for (const parent of readOnlyParents) args.push("--chmod", "0555", parent);
  args.push("--dir", moduleRoot, "--ro-bind", moduleRoot, moduleRoot);
  args.push(
    "--chdir", "/scratch",
    "--clearenv",
    "--setenv", "PATH", "/usr/bin",
    "--setenv", "HOME", "/scratch",
    "--setenv", "TMPDIR", "/scratch",
    "--setenv", "TMP", "/scratch",
    "--setenv", "TEMP", "/scratch",
    "--setenv", "LANG", "C",
    "--setenv", "LC_ALL", "C",
    "--setenv", "NODE_CHANNEL_FD", "3",
    "--setenv", "NODE_CHANNEL_SERIALIZATION_MODE", "json",
    "--",
    runtimeCommand
  );
  return args;
}

async function cleanupAndExit(code) {
  if (state === "exited") return;
  state = "exited";
  if (worker && worker.exitCode === null && worker.signalCode === null) {
    try { worker.kill("SIGKILL"); } catch {}
  }
  try {
    const boundary = activeBoundary;
    if (boundary?.scratchRoot) {
      const { rmSync } = await import("node:fs");
      rmSync(boundary.scratchRoot, { recursive: true, force: true });
    }
  } catch {
    if (code === 0) code = 1;
  }
  if (process.connected) {
    try { process.disconnect(); } catch {}
  }
  process.exit(code);
}

let activeBoundary = null;

function forwardToWorker(message) {
  if (!worker || !worker.connected) return;
  try {
    worker.send(message, (error) => {
      if (error) sendFailure("PROCESS_IPC_FAILED");
    });
  } catch {
    sendFailure("PROCESS_IPC_FAILED");
  }
}

function startWorker(message) {
  requestId = message.requestId;
  let boundary;
  try {
    boundary = validateBoundary(message.securityBoundary);
    activeBoundary = boundary;
    const workerArgs = buildBubblewrapArguments(message, boundary);
    worker = fork("/runner/execution-process-runner-child.js", [], {
      cwd: boundary.workDirectory,
      env: {
        PATH: "/usr/bin",
        HOME: "/scratch",
        TMPDIR: "/scratch",
        TMP: "/scratch",
        TEMP: "/scratch",
        LANG: "C",
        LC_ALL: "C"
      },
      execPath: boundary.bwrapPath,
      execArgv: workerArgs,
      stdio: ["ignore", "pipe", "pipe", "ipc"],
      serialization: "json",
      windowsHide: true,
      detached: false
    });
    state = "starting";
  } catch {
    sendFailure("OS_BOUNDARY_LAUNCH_FAILED");
    void cleanupAndExit(1);
    return;
  }

  worker.stdout?.on("data", (chunk) => {
    if (process.stdout.writable) process.stdout.write(chunk);
  });
  worker.stderr?.on("data", (chunk) => {
    if (process.stderr.writable) process.stderr.write(chunk);
  });
  worker.on("message", (messageFromWorker) => {
    workerMessageReceived = true;
    if (!messageFromWorker || typeof messageFromWorker !== "object" ||
        messageFromWorker.protocol !== PROTOCOL || messageFromWorker.requestId !== requestId) {
      sendFailure("PROCESS_PROTOCOL_INVALID");
      try { worker.kill("SIGKILL"); } catch {}
      return;
    }
    send(messageFromWorker);
  });
  worker.on("error", () => {
    sendFailure("OS_BOUNDARY_LAUNCH_FAILED");
  });
  worker.on("close", (code) => {
    if (!failureSent && !workerMessageReceived && code !== 0) {
      sendFailure("OS_BOUNDARY_LAUNCH_FAILED");
    }
    void cleanupAndExit(Number.isInteger(code) ? code : 1);
  });
  worker.on("spawn", () => {
    state = "running";
    const initialize = { ...message };
    delete initialize.securityBoundary;
    forwardToWorker(initialize);
  });
}

process.on("message", (message) => {
  if (state === "waiting") {
    const expected = [
      "protocol", "type", "requestId", "engineId", "moduleRoot",
      "modulePath", "exportName", "maxInputBytes", "maxOutputBytes",
      "securityBoundary"
    ];
    if (!exactRecord(message, expected) || message.protocol !== PROTOCOL ||
        message.type !== "initialize" || typeof message.requestId !== "string" ||
        !/^[0-9a-f-]{36}$/iu.test(message.requestId)) {
      requestId = typeof message?.requestId === "string" ? message.requestId : "";
      sendFailure("PROCESS_INIT_INVALID");
      void cleanupAndExit(1);
      return;
    }
    startWorker(message);
    return;
  }

  const allowed = message?.type === "execute"
    ? ["protocol", "type", "requestId", "input"]
    : message?.type === "cancel"
      ? ["protocol", "type", "requestId"]
      : [];
  if (state !== "running" || !allowed.length || !exactRecord(message, allowed) ||
      message.protocol !== PROTOCOL || message.requestId !== requestId) {
    sendFailure("PROCESS_PROTOCOL_INVALID");
    void cleanupAndExit(1);
    return;
  }
  forwardToWorker(message);
});

process.on("disconnect", () => {
  void cleanupAndExit(1);
});
