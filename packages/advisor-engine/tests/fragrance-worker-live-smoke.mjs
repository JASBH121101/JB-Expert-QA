import assert from "node:assert/strict";
import { createTenMlResearchProvider } from "../src/research/tenml-provider.js";
import { researchFragrances } from "../workers/fragrance-api/src/index.js";

const provider = createTenMlResearchProvider({
  timeoutMs: 20000,
  minRequestIntervalMs: 1000,
});

const result = await researchFragrances(
  { query: "Honor & Glory", brand: "Lattafa", limit: 6 },
  { provider },
);

assert.equal(result.engine, "JBAE");
assert.equal(result.provider, "10ml-fragrance-index");
assert.equal(result.searchStatus, "matched", JSON.stringify({
  matchedQuery: result.matchedQuery,
  attempts: result.searchAttempts,
  errors: result.fieldErrors,
}));
assert.equal(result.evidenceStatus, "unconfirmed");
assert.equal(result.decision, "pending_review");
assert.equal(result.changesVerifiedData, false);

const matches = result.matches.filter(match => {
  const identity = String(match.name ?? "").toLocaleLowerCase("en");
  const house = String(match.brand ?? "").toLocaleLowerCase("en");
  return identity.includes("honor") && identity.includes("glory") && house.includes("lattafa");
});
assert.ok(matches.length > 0, "Live 10ML search did not return Honor & Glory by Lattafa.");

const match = matches[0];
const attributes = match.attributes ?? {};
for (const field of ["topNotes", "heartNotes", "baseNotes"]) {
  assert.ok(
    Array.isArray(attributes[field]) && attributes[field].length > 0,
    "Live 10ML match is missing " + field + ": " + JSON.stringify(attributes),
  );
}
assert.ok(
  typeof attributes.family === "string" && attributes.family.trim(),
  "Live 10ML match did not include an olfactory family.",
);
assert.ok(
  Array.isArray(attributes.accords) && attributes.accords.length > 0,
  "Live 10ML match did not include main accords.",
);
assert.equal(match.evidence.status, "unconfirmed");
assert.ok(match.evidence.source.url.startsWith("https://mcp.10ml.com/"));
assert.equal(match.evidence.source.attribution, "Data: 10ML Fragrance Index");

console.log(JSON.stringify({
  status: "PASS",
  test: "live 10ML Honor & Glory / Lattafa",
  matchedQuery: result.matchedQuery,
  candidate: {
    name: match.name,
    brand: match.brand,
    concentration: attributes.concentration ?? null,
    family: attributes.family,
    accords: attributes.accords,
    topNotes: attributes.topNotes,
    heartNotes: attributes.heartNotes,
    baseNotes: attributes.baseNotes,
    occasions: attributes.occasions ?? null,
    seasons: attributes.seasons ?? null,
    intensity: attributes.intensity ?? null,
    longevity: attributes.longevity ?? null,
    projection: attributes.projection ?? null,
    sillage: attributes.sillage ?? null,
  },
  evidenceStatus: match.evidence.status,
  source: match.evidence.source,
  searchAttempts: result.searchAttempts,
  fieldErrors: result.fieldErrors,
}, null, 2));
