import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LOCAL_CERTIFICATION_PROFILES } from "../scripts/local-certification.mjs";
import { runIncrementalCertification } from "../scripts/incremental-certification.mjs";
import { planIncrementalCertification, validateEvidenceRecord } from "../src/certification/incremental-planner.js";

const map = {
  version: 3,
  alwaysFullPatterns: ["package.json", "config/**", "src/core/**"],
  components: [
    { id: "inventory", paths: ["src/inventory/**", "tests/inventory/**"], dependsOn: [], tasks: ["inventory-tests"] },
    { id: "catalogue", paths: ["src/catalogue/**"], dependsOn: ["inventory"], tasks: ["catalogue-tests"] },
    { id: "sales", paths: ["src/sales/**"], dependsOn: ["inventory"], tasks: ["sales-tests"] },
    { id: "orders", paths: ["src/orders/**"], dependsOn: ["sales"], tasks: ["orders-tests"] }
  ]
};
const fullTaskIds = ["inventory-tests", "catalogue-tests", "sales-tests", "orders-tests", "auth-tests"];

test("selects directly changed component and all transitive dependents", () => {
  const plan = planIncrementalCertification({
    changedFiles: ["src/inventory/stock.js"],
    map,
    fullTaskIds
  });
  assert.equal(plan.scope, "SELECTIVE");
  assert.deepEqual(plan.affectedComponents, ["catalogue", "inventory", "orders", "sales"]);
  assert.deepEqual(plan.selectedTaskIds, ["inventory-tests", "catalogue-tests", "sales-tests", "orders-tests"]);
  assert.equal(plan.integralCertification, false);
});

test("falls back to full certification for unmapped paths and incomplete impact", () => {
  assert.equal(planIncrementalCertification({ changedFiles: ["src/unknown/x.js"], map, fullTaskIds }).scope, "FULL");
  assert.equal(planIncrementalCertification({ changedFiles: ["src/inventory/stock.js"], map, fullTaskIds, analysisComplete: false }).scope, "FULL");
  assert.equal(planIncrementalCertification({ changedFiles: ["src/inventory/stock.js"], map: { ...map, components: [] }, fullTaskIds }).scope, "FULL");
});

test("global files, changed-file limits and dependency cycles fail closed", () => {
  assert.equal(planIncrementalCertification({ changedFiles: ["package.json"], map, fullTaskIds }).reason, "shared-or-global-file-changed");
  assert.equal(planIncrementalCertification({ changedFiles: ["src/inventory/a.js", "src/inventory/b.js"], map, fullTaskIds, maxChangedFiles: 1 }).scope, "FULL");
  const cyclic = structuredClone(map);
  cyclic.components[0].dependsOn = ["orders"];
  assert.equal(planIncrementalCertification({ changedFiles: ["src/inventory/a.js"], map: cyclic, fullTaskIds }).reason, "impact-map-invalid");
});


test("expands mapped impact using real reverse dependency paths and fails closed on unmapped dependents", () => {
  const expanded = planIncrementalCertification({
    changedFiles: ["src/inventory/stock.js"],
    impactedFiles: ["src/inventory/stock.js", "src/catalogue/list.js"],
    map,
    fullTaskIds
  });
  assert.equal(expanded.scope, "SELECTIVE");
  assert.deepEqual(expanded.affectedComponents, ["catalogue", "inventory", "orders", "sales"]);

  const unsafe = planIncrementalCertification({
    changedFiles: ["src/inventory/stock.js"],
    impactedFiles: ["src/inventory/stock.js", "src/shared/runtime.js"],
    map,
    fullTaskIds
  });
  assert.equal(unsafe.scope, "FULL");
  assert.equal(unsafe.reason, "unmapped-impact-path");
});

test("fails closed when an unrelated component contains an invalid task mapping", () => {
  const malformed = structuredClone(map);
  malformed.components.push({
    id: "unrelated",
    paths: ["src/unrelated/**"],
    dependsOn: [],
    tasks: ["task-that-does-not-exist"]
  });
  const plan = planIncrementalCertification({
    changedFiles: ["src/inventory/stock.js"],
    map: malformed,
    fullTaskIds
  });
  assert.equal(plan.scope, "FULL");
  assert.equal(plan.reason, "impact-map-invalid");
});

test("rejects stale, partial or skipped evidence for reuse", () => {
  const record = {
    schemaVersion: 1, status: "PASS", taskId: "inventory-tests", fingerprint: "abc",
    environmentFingerprint: "env", mapVersion: 3, headSha: "abcdef1234567",
    integralCertification: false,
    tap: { found: true, complete: true, tests: 4, passed: 4, failed: 0, skipped: 0, cancelled: 0, todo: 0 }
  };
  assert.equal(validateEvidenceRecord(record, {
    taskId: "inventory-tests", fingerprint: "abc", environmentFingerprint: "env", mapVersion: 3
  }), true);
  assert.equal(validateEvidenceRecord({ ...record, tap: { ...record.tap, skipped: 1, passed: 3 } }, {
    taskId: "inventory-tests", fingerprint: "abc", environmentFingerprint: "env", mapVersion: 3
  }), false);
  assert.equal(validateEvidenceRecord({ ...record, fingerprint: "changed" }, {
    taskId: "inventory-tests", fingerprint: "abc", environmentFingerprint: "env", mapVersion: 3
  }), false);
});
test("repository impact map is valid JSON and maps only real full-profile certification tasks", async () => {
  const raw = await readFile(new URL("../config/incremental-certification-map.json", import.meta.url), "utf8");
  const repositoryMap = JSON.parse(raw);
  const taskIds = LOCAL_CERTIFICATION_PROFILES.full.map((task) => task.id);
  const ids = new Set(repositoryMap.components.map((component) => component.id));
  assert.ok(ids.has("project-audit"));
  assert.ok(ids.has("visual-qa"));
  assert.ok(ids.has("local-certification"));
  for (const component of repositoryMap.components) {
    for (const taskId of component.tasks) assert.ok(taskIds.includes(taskId), "unknown mapped task: " + taskId);
  }
  const plan = planIncrementalCertification({
    changedFiles: ["src/adapters/playwright/visual-leakage-guard.js"],
    map: repositoryMap,
    fullTaskIds: taskIds,
    analysisComplete: true
  });
  assert.equal(plan.scope, "SELECTIVE");
  assert.ok(plan.selectedTaskIds.includes("visual-leakage-guard"));
  assert.ok(plan.selectedTaskIds.includes("visual-qa-contracts"));
});
test("incremental orchestrator runs only affected tasks when static coverage is complete", async () => {
  const reportDirectory = await mkdtemp(join(tmpdir(), "jbqa-incremental-selective-"));
  const cwd = fileURLToPath(new URL("../", import.meta.url));
  let auditCalls = 0;
  let certificationOptions = null;
  try {
    const report = await runIncrementalCertification({
      changedFiles: ["src/adapters/playwright/visual-leakage-guard.js"],
      cwd,
      reportDirectory,
      headSha: null,
      auditProjectFn: async (_root, options) => {
        auditCalls += 1;
        assert.deepEqual(options.changedFiles, ["src/adapters/playwright/visual-leakage-guard.js"]);
        return { analysisScope: { complete: true, changeImpact: { status: "complete", impactedModules: [] } } };
      },
      runCertificationFn: async (options) => {
        certificationOptions = options;
        return {
          checks: options.taskIds.map((id) => ({
            id, title: id, npmScript: "test:" + id, evidenceMode: "tap", status: "PASS",
            testSummary: { found: true, complete: true, tests: 2, passed: 2, failed: 0, skipped: 0, cancelled: 0, todo: 0 }
          })),
          startedAt: new Date().toISOString(),
          durationMs: 1
        };
      }
    });
    assert.equal(auditCalls, 1);
    assert.deepEqual(certificationOptions.taskIds, ["visual-qa-contracts", "visual-leakage-guard"]);
    assert.equal(report.certificationScope, "SELECTIVE");
    assert.equal(report.integralCertification, false);
    assert.equal(report.result, "PASSED");
    assert.equal(report.summary.total, 2);
  } finally {
    await rm(reportDirectory, { recursive: true, force: true });
  }
});

test("incremental orchestrator forces the full profile when static impact coverage is incomplete", async () => {
  const reportDirectory = await mkdtemp(join(tmpdir(), "jbqa-incremental-full-"));
  const cwd = fileURLToPath(new URL("../", import.meta.url));
  let certificationOptions = null;
  try {
    const report = await runIncrementalCertification({
      changedFiles: ["src/adapters/playwright/visual-leakage-guard.js"],
      cwd,
      reportDirectory,
      headSha: null,
      auditProjectFn: async () => ({
        analysisScope: { complete: false, changeImpact: { status: "partial", impactedModules: [] } }
      }),
      runCertificationFn: async (options) => {
        certificationOptions = options;
        return {
          checks: LOCAL_CERTIFICATION_PROFILES.full.map((task) => ({
            id: task.id, title: task.title, npmScript: task.npmScript, evidenceMode: task.evidenceMode,
            status: "PASS",
            testSummary: task.evidenceMode === "tap"
              ? { found: true, complete: true, tests: 2, passed: 2, failed: 0, skipped: 0, cancelled: 0, todo: 0 }
              : null
          })),
          startedAt: new Date().toISOString(),
          durationMs: 1
        };
      }
    });
    assert.equal(certificationOptions.taskIds, null);
    assert.equal(report.certificationScope, "FULL");
    assert.equal(report.integralCertification, true);
    assert.equal(report.result, "PASSED");
    assert.equal(report.summary.total, LOCAL_CERTIFICATION_PROFILES.full.length);
  } finally {
    await rm(reportDirectory, { recursive: true, force: true });
  }
});
