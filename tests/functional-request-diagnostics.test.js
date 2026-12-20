import assert from "node:assert/strict";
import test from "node:test";
import { functionalRules } from "../src/specialists/functional/index.js";

const failedRequestRule = functionalRules.find((rule) => rule.id === "functional.failed-request");

test("CSP-blocked requests identify the resource type and retain actionable policy evidence", () => {
  const [finding] = failedRequestRule.evaluate({
    failedRequests: [{
      url: "https://fonts.example.test/family.css",
      resourceType: "font",
      failureText: "csp"
    }]
  });
  assert.equal(finding.title, "Resource blocked by Content Security Policy");
  assert.equal(finding.classification, "warning");
  assert.equal(finding.severity, "low");
  assert.match(finding.description, /font resource request/u);
  assert.equal(finding.evidence.resourceType, "font");
  assert.equal(finding.evidence.policyBlocked, true);
  assert.match(finding.recommendation, /exact trusted origin/u);
});

test("Chromium ERR_BLOCKED_BY_CSP is treated as an advisory policy block", () => {
  const [finding] = failedRequestRule.evaluate({
    failedRequests: [{
      url: "https://assets.example.test/site.css",
      resourceType: "stylesheet",
      failureText: "net::ERR_BLOCKED_BY_CSP"
    }]
  });
  assert.equal(finding.classification, "warning");
  assert.equal(finding.title, "Resource blocked by Content Security Policy");
  assert.equal(finding.evidence.resourceType, "stylesheet");
});

test("ordinary failed requests preserve generic network diagnostics", () => {
  const [finding] = failedRequestRule.evaluate({
    failedRequests: [{
      url: "https://api.example.test/products",
      resourceType: "fetch",
      failureText: "net::ERR_CONNECTION_RESET"
    }]
  });
  assert.equal(finding.title, "Network request failed");
  assert.equal(finding.classification, "failure");
  assert.equal(finding.severity, "medium");
  assert.match(finding.description, /fetch resource request/u);
  assert.equal(finding.evidence.policyBlocked, false);
});

test("browser cancellations and client-side request blocks remain excluded", () => {
  const findings = failedRequestRule.evaluate({
    failedRequests: [
      { failureText: "net::ERR_ABORTED", resourceType: "document" },
      { failureText: "net::ERR_BLOCKED_BY_CLIENT", resourceType: "image" }
    ]
  });
  assert.deepEqual(findings, []);
});
