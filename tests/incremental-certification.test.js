import assert from "node:assert/strict";
import test from "node:test";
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
