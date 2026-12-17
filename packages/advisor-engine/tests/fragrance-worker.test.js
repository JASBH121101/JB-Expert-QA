import test from "node:test";
import assert from "node:assert/strict";
import { createFragranceResearchWorker, isRelevantFragranceIdentity, researchFragrances, validateFragranceSearchInput } from "../workers/fragrance-api/src/index.js";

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
    intensity: "strong",
    longevity: "reported",
    projection: "reported",
    sillage: "moderate",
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
  assert.throws(() => validateFragranceSearchInput({ query: "x" }), /una búsqueda de un carácter acompañada de marca/u);
  assert.deepEqual(validateFragranceSearchInput({ query: "Y", brand: "Yves Saint Laurent" }), {
    query: "Y", brand: "Yves Saint Laurent", limit: 6,
  });
  assert.throws(() => validateFragranceSearchInput({ query: "Y" }), /una búsqueda de un carácter acompañada de marca/u);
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
  assert.equal(result.matches.length, 1, "identity results must match the requested perfume name, not just the provider query");
  const match = result.matches.find(item => item.name === "Invictus");
  assert.ok(match, "Invictus must remain selectable");
  assert.equal(match.name, "Invictus");
  assert.equal(match.brand, "Rabanne");
  assert.equal(match.concentration, "EDT");
  assert.deepEqual(match.attributes.topNotes, ["Grapefruit", "Marine notes"]);
  assert.deepEqual(match.attributes.heartNotes, ["Bay leaf", "Jasmine"]);
  assert.deepEqual(match.attributes.baseNotes, ["Guaiac wood", "Oakmoss", "Ambergris"]);
  assert.equal(match.attributes.intensity, "strong");
  assert.equal(match.attributes.projection, "reported");
  assert.equal(match.attributes.sillage, "moderate");
  assert.equal(match.evidence.status, "unconfirmed");
  assert.equal(match.evidence.source.attribution, "Data: 10ML Fragrance Index");
  assert.ok(match.evidence.fields.identity);
  assert.ok(match.evidence.fields.top_notes);
  assert.ok(match.evidence.fields.intensity);
  assert.ok(match.evidence.fields.sillage);
  assert.equal(result.attributionUrl, "https://10ml.com/perfume-api");
});

test("identity relevance accepts known Honor and Glory aliases but rejects partial and unrelated names", () => {
  const candidate = name => ({ evidence: { value: name } });
  const canonical = candidate("Bade'e Al Oud Honor & Glory");
  assert.equal(isRelevantFragranceIdentity(canonical, "Honor & Glory", "Lattafa"), true);
  assert.equal(isRelevantFragranceIdentity(canonical, "Honor y Gloria", "Lattafa"), true);
  assert.equal(isRelevantFragranceIdentity(canonical, "Honour & Glory", "Lattafa"), true);
  assert.equal(isRelevantFragranceIdentity(canonical, "Honor and Glory", "Lattafa"), true);
  assert.equal(isRelevantFragranceIdentity(candidate("Y Eau de Parfum"), "Y", "Yves Saint Laurent"), true);
  assert.equal(isRelevantFragranceIdentity(candidate("Maahir Honor"), "Honor & Glory", "Lattafa"), false);
  assert.equal(isRelevantFragranceIdentity(candidate("Khamrah"), "JBQA perfume nonexistent control 2026", "Lattafa"), false);
});

test("identity research rejects unrelated provider results instead of treating them as a match", async () => {
  const calls = [];
  const source = {
    name: "10ML Fragrance Index",
    url: "https://mcp.10ml.com/api/v1/perfumes/lattafa-khamrah",
    type: "database",
    attribution: "Data: 10ML Fragrance Index",
  };
  const provider = {
    id: "10ml-fragrance-index",
    async search({ field, query }) {
      calls.push({ field, query });
      if (field !== "identity") return [];
      return [
        { id: "lattafa-khamrah", value: "Khamrah", confidence: 0.82, source, observedAt: clock().toISOString() },
        { id: "lattafa-asad", value: "Asad", confidence: 0.82, source: { ...source, url: "https://mcp.10ml.com/api/v1/perfumes/lattafa-asad" }, observedAt: clock().toISOString() },
      ];
    },
  };

  const result = await researchFragrances({
    query: "JBQA perfume nonexistent control 2026",
    brand: "Lattafa",
  }, { provider, clock });

  assert.equal(result.searchStatus, "no_match");
  assert.equal(result.matchedQuery, null);
  assert.deepEqual(result.matches, []);
  assert.ok(result.searchAttempts.length <= 8);
  assert.ok(result.searchAttempts.every(item =>
    item.candidateCount === 0 &&
    item.providerCandidateCount === 2 &&
    item.rejectedCandidateCount === 2,
  ));
  assert.ok(calls.every(item => item.field === "identity"), "attribute research must not run after identity candidates are rejected");
  assert.equal(result.decision, "pending_review");
  assert.equal(result.changesVerifiedData, false);
});

test("one-character perfume identities are searchable only with a disambiguating brand", async () => {
  const calls = [];
  const source = {
    name: "10ML Fragrance Index",
    url: "https://mcp.10ml.com/api/v1/perfumes/ysl-y-eau-de-parfum",
    type: "database",
    attribution: "Data: 10ML Fragrance Index",
  };
  const provider = {
    id: "10ml-fragrance-index",
    async search({ field, query }) {
      calls.push({ field, query });
      if (query !== "Y Yves Saint Laurent") return [];
      if (field === "identity") {
        return [{ id: "ysl-y-eau-de-parfum", value: "Y", confidence: 0.82, source, observedAt: clock().toISOString() }];
      }
      if (field === "house") {
        return [{ id: "ysl-y-eau-de-parfum", value: "Yves Saint Laurent", confidence: 0.82, source, observedAt: clock().toISOString() }];
      }
      return [];
    },
  };
  const result = await researchFragrances({ query: "Y", brand: "Yves Saint Laurent" }, { provider, clock });
  assert.equal(result.version, "0.1.4");
  assert.equal(result.searchStatus, "matched");
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].name, "Y");
  assert.equal(result.matches[0].brand, "Yves Saint Laurent");
  assert.equal(result.matches[0].evidence.status, "unconfirmed");
  assert.ok(calls.some(item => item.field === "house" && item.query === "Y Yves Saint Laurent"));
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
  assert.equal(result.matches[0].attributes.intensity, undefined);
  assert.equal(result.matches[0].attributes.sillage, undefined);
});


test("search variants include bounded English and Spanish connectors and honor/glory spelling aliases", async () => {
  const { buildFragranceSearchQueries } = await import("../workers/fragrance-api/src/index.js");
  const english = buildFragranceSearchQueries("Honor & Glory", "Lattafa");
  const spanish = buildFragranceSearchQueries("Honor y Gloria", "Lattafa");
  assert.ok(english.includes("Honor & Glory Lattafa"));
  assert.ok(english.includes("Honor and Glory Lattafa"));
  assert.ok(english.includes("Honor & Gloria Lattafa"));
  assert.ok(spanish.includes("Honor y Gloria Lattafa"));
  assert.ok(spanish.includes("Honor y Glory Lattafa"));
  assert.ok(english.length <= 8 && spanish.length <= 8);
  assert.equal(new Set(english.map(value => value.normalize("NFD").replace(/[\u0300-\u036f]/gu, "").toLowerCase())).size, english.length);
});

test("research retries only zero-result identity variants and returns the source identity with unconfirmed evidence", async () => {
  const calls = [];
  const source = {
    name: "10ML Fragrance Index",
    url: "https://mcp.10ml.com/api/v1/perfumes/honor-glory-lattafa",
    type: "database",
    attribution: "Data: 10ML Fragrance Index",
    license: "10ML API terms: free commercial use and caching with visible attribution",
  };
  const provider = {
    id: "10ml-fragrance-index",
    async search({ field, query }) {
      calls.push({ field, query });
      if (field === "identity" && query === "Honor and Glory Lattafa") {
        return [{ id: "honor-glory-lattafa", value: "Honor & Glory", confidence: 0.92, source, observedAt: clock().toISOString() }];
      }
      if (field === "house" && query === "Honor and Glory Lattafa") {
        return [{ id: "honor-glory-lattafa", value: "Lattafa", confidence: 0.92, source, observedAt: clock().toISOString() }];
      }
      return [];
    },
  };
  const result = await researchFragrances({ query: "Honor & Glory", brand: "Lattafa" }, { provider, clock });
  assert.equal(result.searchStatus, "matched");
  assert.equal(result.matchedQuery, "Honor and Glory Lattafa");
  assert.deepEqual(result.searchAttempts.map(item => item.candidateCount), [0, 1]);
  assert.deepEqual(result.searchAttempts.map(item => item.query), ["Honor & Glory Lattafa", "Honor and Glory Lattafa"]);
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].name, "Honor & Glory");
  assert.equal(result.matches[0].brand, "Lattafa");
  assert.equal(result.matches[0].evidence.status, "unconfirmed");
  assert.equal(result.decision, "pending_review");
  assert.equal(result.changesVerifiedData, false);
  assert.ok(calls.some(item => item.field === "house" && item.query === result.matchedQuery));
});

test("Spanish honor y gloria lookup can recover the original English source identity without renaming it", async () => {
  const source = {
    name: "10ML Fragrance Index",
    url: "https://mcp.10ml.com/api/v1/perfumes/honor-glory-lattafa",
    type: "database",
    attribution: "Data: 10ML Fragrance Index",
  };
  const provider = {
    id: "10ml-fragrance-index",
    async search({ field, query }) {
      if (query !== "Honor y Glory Lattafa") return [];
      if (field === "identity") return [{ id: "honor-glory-lattafa", value: "Honor & Glory", confidence: 0.9, source, observedAt: clock().toISOString() }];
      if (field === "house") return [{ id: "honor-glory-lattafa", value: "Lattafa", confidence: 0.9, source, observedAt: clock().toISOString() }];
      return [];
    },
  };
  const result = await researchFragrances({ query: "Honor y Gloria", brand: "Lattafa" }, { provider, clock });
  assert.equal(result.searchStatus, "matched");
  assert.equal(result.matchedQuery, "Honor y Glory Lattafa");
  assert.equal(result.matches[0].name, "Honor & Glory");
  assert.equal(result.matches[0].brand, "Lattafa");
  assert.equal(result.matches[0].evidence.status, "unconfirmed");
});

test("no-match fallback is bounded and never creates or verifies a fragrance record", async () => {
  const calls = [];
  const provider = {
    id: "10ml-fragrance-index",
    async search({ field, query }) {
      calls.push({ field, query });
      return [];
    },
  };
  const result = await researchFragrances({ query: "Unknown perfume", brand: "Unknown house" }, { provider, clock });
  assert.equal(result.searchStatus, "no_match");
  assert.equal(result.matchedQuery, null);
  assert.ok(result.searchAttempts.length <= 8);
  assert.ok(calls.every(item => item.field === "identity"));
  assert.deepEqual(result.matches, []);
  assert.equal(result.decision, "pending_review");
  assert.equal(result.changesVerifiedData, false);
});
