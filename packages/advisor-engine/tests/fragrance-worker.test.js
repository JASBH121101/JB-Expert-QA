import test from "node:test";
import assert from "node:assert/strict";
import { createFragranceResearchWorker, researchFragrances, validateFragranceSearchInput } from "../workers/fragrance-api/src/index.js";

const fragranceResults = [
  {
    id: "invictus-edt-2013",
    name: "Invictus",
    house: "Rabanne",
    concentration: "EDT",
    family: "Woody Aquatic",
    gender: "Masculine",
    pyramid: {
      top: ["Grapefruit", "Marine notes"],
      heart: ["Bay leaf", "Jasmine"],
      base: ["Guaiac wood", "Oakmoss", "Ambergris"],
    },
    accords: ["woody", "aquatic", "fresh"],
    occasions: ["day", "casual"],
    seasons: ["spring", "summer"],
    styles: ["fresh"],
    longevity: "reported",
    projection: "reported",
  },
  {
    id: "light-blue-edt",
    name: "Light Blue",
    house: "Dolce&Gabbana",
    concentration: "EDT",
    family: "Citrus Aromatic",
    pyramid: { top: ["Sicilian lemon"], heart: ["Jasmine"], base: ["Cedar"] },
  },
];

function fakeFetchFactory({ results = fragranceResults, status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method });
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: () => null },
      async json() { return { results }; },
    };
  };
  return { fetchImpl, calls };
}

const clock = () => new Date("2026-12-15T00:00:00.000Z");

test("validates the bounded perfume search contract", () => {
  assert.deepEqual(validateFragranceSearchInput({ query: "Invictus", brand: "Rabanne", limit: 3 }), {
    query: "Invictus", brand: "Rabanne", limit: 3,
  });
  assert.throws(() => validateFragranceSearchInput({ query: "x" }), /entre 2 y 120/u);
  assert.throws(() => validateFragranceSearchInput({ query: "Invictus", limit: 7 }), /entre 1 y 6/u);
  assert.throws(() => validateFragranceSearchInput({ query: "Invictus", brand: 12 }), /marca/u);
});

test("JBAE research aggregates one perfume's fields with independent unconfirmed evidence", async () => {
  const { fetchImpl, calls } = fakeFetchFactory();
  const worker = createFragranceResearchWorker({ fetchImpl, clock });
  const response = await worker.fetch(new Request("https://jbae.internal/v1/fragrance/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: "Invictus", brand: "Rabanne" }),
  }));
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.engine, "JBAE");
  assert.equal(result.evidenceStatus, "unconfirmed");
  assert.equal(result.decision, "pending_review");
  assert.equal(result.changesVerifiedData, false);
  assert.equal(calls.length, 1, "the detailed provider search should be served from the JBAE provider cache for subsequent fields");
  assert.equal(result.brandHint, "Rabanne");
  assert.equal(result.matches.length, 2, "brand hints must not discard legitimate brand aliases");
  const match = result.matches.find(item => item.name === "Invictus");
  assert.ok(match, "Invictus must remain selectable");
  assert.equal(match.name, "Invictus");
  assert.equal(match.brand, "Rabanne");
  assert.equal(match.concentration, "EDT");
  assert.deepEqual(match.attributes.topNotes, ["Grapefruit", "Marine notes"]);
  assert.deepEqual(match.attributes.heartNotes, ["Bay leaf", "Jasmine"]);
  assert.deepEqual(match.attributes.baseNotes, ["Guaiac wood", "Oakmoss", "Ambergris"]);
  assert.equal(match.evidence.status, "unconfirmed");
  assert.equal(match.evidence.source.attribution, "Data: 10ML Fragrance Index");
  assert.ok(match.evidence.fields.identity);
  assert.ok(match.evidence.fields.top_notes);
  assert.equal(result.attributionUrl, "https://10ml.com/perfume-api");
});

test("Worker rejects malformed bodies and unsupported routes without contacting the provider", async () => {
  const { fetchImpl, calls } = fakeFetchFactory();
  const worker = createFragranceResearchWorker({ fetchImpl, clock });
  const invalid = await worker.fetch(new Request("https://jbae.internal/v1/fragrance/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: "x" }),
  }));
  assert.equal(invalid.status, 400);
  const missing = await worker.fetch(new Request("https://jbae.internal/nope", { method: "POST" }));
  assert.equal(missing.status, 404);
  const method = await worker.fetch(new Request("https://jbae.internal/v1/fragrance/search", { method: "GET" }));
  assert.equal(method.status, 405);
  assert.equal(calls.length, 0);
});

test("upstream provider failure returns a controlled error and never stages or writes candidates", async () => {
  const { fetchImpl } = fakeFetchFactory({ status: 503 });
  const worker = createFragranceResearchWorker({ fetchImpl, clock });
  const response = await worker.fetch(new Request("https://jbae.internal/v1/fragrance/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: "Invictus" }),
  }));
  const result = await response.json();
  assert.equal(response.status, 502);
  assert.equal(result.code, "fragrance_research_unavailable");
  assert.match(result.error, /No se importó ni guardó/u);
});

test("research result is limited to selected fragrance identity and never invents missing notes", async () => {
  const sparse = [{
    id: "minimal-fragrance",
    name: "Minimal",
    house: "House",
    concentration: "EDP",
  }];
  const { fetchImpl } = fakeFetchFactory({ results: sparse });
  const result = await researchFragrances({ query: "Minimal" }, {
    provider: (await import("../src/research/tenml-provider.js")).createTenMlResearchProvider({
      fetchImpl, clock, minRequestIntervalMs: 0,
    }),
    clock,
  });
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].name, "Minimal");
  assert.equal(result.matches[0].attributes.topNotes, undefined);
  assert.equal(result.matches[0].attributes.heartNotes, undefined);
  assert.equal(result.matches[0].attributes.baseNotes, undefined);
});
