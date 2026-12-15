import test from "node:test";
import assert from "node:assert/strict";
import { createJbaeFragranceHandler } from "../worker/src/handler.mjs";

const sample = {
  id: "scento:sample",
  name: "Sample Perfume",
  brand: "Sample House",
  attributes: {
    primaryScentFamily: "Floral",
    concentrationLabel: "Eau de Parfum",
    topNotes: ["Bergamot"],
    middleNotes: ["Jasmine"],
    baseNotes: ["Vanilla"],
    sourceUrl: "https://www.scento.com/perfumes/sample",
    sourceLicense: "CC BY 4.0",
    sourceAttribution: "Scento — https://www.scento.com/perfume-database",
  },
};
function request(body, options = {}) {
  const method = options.method ?? "POST";
  return new Request("https://jbae.internal/v1/fragrance/search", {
    method,
    headers: { "Content-Type": options.contentType ?? "application/json" },
    body: method === "POST" ? JSON.stringify(body) : undefined,
  });
}
test("local Scento snapshot returns provenance and reported status without auto-saving", async () => {
  const handler = createJbaeFragranceHandler({ library: { searchPerfumes: () => [sample] }, providers: [] });
  const response = await handler(request({ query: "Sample Perfume", providers: [] }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.engine, "JBAE");
  assert.equal(result.matches[0].name, "Sample Perfume");
  assert.deepEqual(result.matches[0].fields.topNotes, ["Bergamot"]);
  assert.equal(result.matches[0].evidenceByField.topNotes.status, "reported");
  assert.equal(result.matches[0].sources[0].license, "CC BY 4.0");
  assert.equal(result.decision, "pending_review");
  assert.equal(result.autoSaved, false);
  assert.equal(result.changesVerifiedData, false);
});
test("external candidates are wrapped by ResearchEngine and remain unconfirmed", async () => {
  const evidenceBase = {
    id: "layton",
    confidence: 0.82,
    source: {
      name: "10ML Fragrance Index",
      url: "https://mcp.10ml.com/api/v1/perfumes/layton",
      type: "database",
      attribution: "Data: 10ML Fragrance Index",
      license: "free commercial use",
    },
    observedAt: "2026-12-15T00:00:00.000Z",
    note: "reported by provider",
  };
  const provider = {
    id: "10ml-fragrance-index",
    search: async ({ field }) => {
      const values = {
        identity: "Layton",
        brand: "Parfums de Marly",
        notes: { top: ["Apple"], heart: ["Lavender"], base: ["Vanilla"] },
      };
      return Object.hasOwn(values, field) ? [{ ...evidenceBase, value: values[field] }] : [];
    },
  };
  const handler = createJbaeFragranceHandler({
    library: { searchPerfumes: () => [] },
    providers: [provider],
    clock: () => new Date("2026-12-15T00:00:00.000Z"),
  });
  const response = await handler(request({ query: "Layton", providers: ["10ml-fragrance-index"] }));
  const result = await response.json();
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].name, "Layton");
  assert.equal(result.matches[0].brand, "Parfums de Marly");
  assert.deepEqual(result.matches[0].fields.heartNotes, ["Lavender"]);
  assert.equal(result.matches[0].evidenceByField.identity.status, "unconfirmed");
  assert.equal(result.matches[0].candidateStatus, "pending_review");
  assert.equal(result.autoSaved, false);
});
test("rejects unsafe or ambiguous request shapes and non-POST methods", async () => {
  const handler = createJbaeFragranceHandler({ library: { searchPerfumes: () => [] }, providers: [] });
  assert.equal((await handler(request({ query: "x" }))).status, 400);
  assert.equal((await handler(request({ query: "test", providers: ["wikidata"] }))).status, 400);
  assert.equal((await handler(request({ query: "test" }, { contentType: "text/plain" }))).status, 415);
  assert.equal((await handler(request({}, { method: "GET" }))).status, 405);
});
test("provider failure does not discard local catalogue matches or leak upstream errors", async () => {
  const provider = { id: "scento-perfume-api", search: async () => { throw new Error("secret upstream detail"); } };
  const handler = createJbaeFragranceHandler({ library: { searchPerfumes: () => [sample] }, providers: [provider] });
  const result = await (await handler(request({ query: "Sample Perfume", providers: ["scento-perfume-api"] }))).json();
  assert.equal(result.matches.length, 1);
  assert.equal(result.providers[0].status, "error");
  assert.equal(result.matches[0].name, "Sample Perfume");
  assert.equal(JSON.stringify(result).includes("secret upstream detail"), false);
});
