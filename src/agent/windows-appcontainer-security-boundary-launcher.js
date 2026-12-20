import { createServer } from "node:net";
import { createWindowsAppContainerSecurityBoundary } from "./windows-appcontainer-security-boundary.js";

export class WindowsAppContainerSecurityBoundaryLauncherError extends Error {
  constructor(code, message, cause) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "WindowsAppContainerSecurityBoundaryLauncherError";
    this.code = code;
  }
}

/**
 * Creates a host-owned loopback probe and a Windows AppContainer launcher.
 * The probe exists only to provide positive evidence that an AppContainer
 * worker cannot connect back to a listening host-local TCP endpoint.
 */
export function createWindowsAppContainerSecurityBoundaryLauncher() {
  if (process.platform !== "win32") {
    throw new WindowsAppContainerSecurityBoundaryLauncherError(
      "UNSUPPORTED_PLATFORM",
      "the production AppContainer launcher is available only on Windows"
    );
  }

  let closed = false;
  let server = null;
  let boundary = null;
  let initialization = null;

  async function ensureReady() {
    if (closed) {
      throw new WindowsAppContainerSecurityBoundaryLauncherError(
        "LAUNCHER_CLOSED",
        "the Windows AppContainer launcher is closed"
      );
    }
    if (boundary) return boundary;
    if (initialization) return initialization;

    initialization = (async () => {
      const probe = createServer((socket) => socket.destroy());
      try {
        await new Promise((resolve, reject) => {
          const onError = (error) => {
            probe.removeListener("listening", onListening);
            reject(error);
          };
          const onListening = () => {
            probe.removeListener("error", onError);
            resolve();
          };
          probe.once("error", onError);
          probe.once("listening", onListening);
          probe.listen(0, "127.0.0.1");
        });
        const address = probe.address();
        if (!address || typeof address === "string" || !Number.isInteger(address.port) ||
            address.port < 1 || address.port > 65535) {
          throw new Error("NETWORK_PROBE_BIND_FAILED");
        }
        boundary = createWindowsAppContainerSecurityBoundary({
          networkProbePort: address.port
        });
        server = probe;
        return boundary;
      } catch (error) {
        try { probe.close(); } catch {}
        initialization = null;
        throw new WindowsAppContainerSecurityBoundaryLauncherError(
          "NETWORK_PROBE_UNAVAILABLE",
          "the host loopback verification endpoint could not be prepared",
          error
        );
      }
    })();
    return initialization;
  }

  async function createExecution(input) {
    const activeBoundary = await ensureReady();
    return activeBoundary.createExecution(input);
  }

  function recordAttestation(report) {
    return boundary?.recordAttestation(report) === true;
  }

  function recordFailure() {
    boundary?.recordFailure();
  }

  function getStatus() {
    const current = boundary?.getStatus();
    return Object.freeze({
      schemaVersion: 1,
      platform: "win32",
      mode: "windows-appcontainer",
      state: closed ? "closed" : current ? "ready" : initialization ? "starting" : "uninitialized",
      available: !closed,
      accepting: !closed,
      networkProbeReady: server?.listening === true,
      activeExecutions: current?.activeExecutions ?? 0,
      attestedExecutions: current?.attestedExecutions ?? 0,
      failedExecutions: current?.failedExecutions ?? 0,
      lastExecutionStatus: current?.lastExecutionStatus ?? "not-run"
    });
  }

  async function close() {
    if (closed) return getStatus();
    if ((boundary?.getStatus().activeExecutions ?? 0) !== 0) {
      throw new WindowsAppContainerSecurityBoundaryLauncherError(
        "ACTIVE_BOUNDARY_EXECUTIONS",
        "the AppContainer launcher cannot close while executions remain active"
      );
    }
    if (boundary) boundary.close();
    closed = true;
    const failures = [];
    if (server?.listening) {
      try {
        await new Promise((resolve, reject) => {
          server.close((error) => error ? reject(error) : resolve());
        });
      } catch (error) {
        failures.push(error);
      }
    }
    server = null;
    if (failures.length) {
      throw new WindowsAppContainerSecurityBoundaryLauncherError(
        "BOUNDARY_CLEANUP_FAILED",
        "Windows AppContainer launcher resources could not be fully closed",
        failures.length === 1 ? failures[0] : new AggregateError(failures)
      );
    }
    return getStatus();
  }

  return Object.freeze({
    createExecution,
    recordAttestation,
    recordFailure,
    getStatus,
    close
  });
}
