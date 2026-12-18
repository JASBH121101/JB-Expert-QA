import assert from "node:assert/strict";
import test from "node:test";
import { QUICK_VIEWPORTS, resolveVisualAuditProfile } from "../src/cli-profiles.js";

test("quick visual profile checks mobile and desktop in one light theme", () => {
  const profile = resolveVisualAuditProfile("quick");
  assert.equal(profile.viewportMode, "quick");
  assert.deepEqual(profile.themes, ["light"]);
  assert.equal(profile.interactionExploration, false);
  assert.deepEqual(profile.viewports, QUICK_VIEWPORTS);
  assert.deepEqual(QUICK_VIEWPORTS.map(({ width }) => width), [390, 1365]);
});

test("standard visual profile uses the canonical mobile, tablet and desktop matrix", () => {
  const profile = resolveVisualAuditProfile("standard");
  assert.equal(profile.viewportMode, "default");
  assert.deepEqual(profile.themes, ["light"]);
  assert.equal(profile.interactionExploration, false);
  assert.equal(profile.viewports, null);
});

test("full visual profile preserves the sixteen-viewport dual-theme interaction audit", () => {
  const profile = resolveVisualAuditProfile("full");
  assert.equal(profile.viewportMode, "full");
  assert.deepEqual(profile.themes, ["light", "dark"]);
  assert.equal(profile.interactionExploration, true);
  assert.equal(profile.viewports, null);
});

test("unknown visual profiles fail explicitly", () => {
  assert.throws(() => resolveVisualAuditProfile("fastest"), /quick, standard or full/u);
});
