import test from "node:test";
import assert from "node:assert/strict";
import { createJbaeFragranceApi } from "../cloudflare/search.mjs";

const dataset = Object.freeze({
  title: "Scento Perfume Database",
  publisher: "Scento",
  version: "2026.10.29",
  snapshotDate: "2026-10-29",
  license: "CC BY 4.0",
  licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
  sourceUrl: "https://www.scento.com/perfume-database",
  repositoryUrl: "https://github.com/Scento-com/perfume-dataset",
  attribution: "Scento — https://www.scento.com/perfume-database",
});
const product = Object.freeze({
  id: "scento:invictus-2013",
  name: "Invictus",
  brand: "Rabanne",
  attributes: {
    concentration: "edp",
    concentrationLabel: "Eau de Parfum",
    primaryScentFamily: "woody",
    topNotes: ["grapefruit", "marine notes"],
    middleNotes: ["bay leaf"],
    baseNotes: ["ambergris", "guaiac wood"],
    description: "A test description.",
  },
});

function createApi(ranked = [{ product, score: 900, matchType: "exact", matchedFields: ["name"], explanation: "Exact match in name." }]) {
  const calls = [];
  const api = createJbaeFragranceApi({
    dataset,
    index: { search(options) { calls.push(options); return ranked; } },
  });
  return { api, calls };
}

test("serves a bounded JBAE fragrance search with source and reported evidence", async () => {
  const { api, calls } = createApi();
  const response = await api.fetch(new Request("https://jbae.internal/v1/fragrance/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: "Invictus", brand: "Rabanne", limit: 6 }),
  }));
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.engine, "JBAE");
  assert.equal(payload.engineVersion, "0.1.1");
  assert.equal(payload.matches.length, 1);
  assert.equal(payload.matches[0].name, "Invictus");
  assert.equal(payload.matches[0].brand, "Rabanne");
  assert.equal(payload.matches[0].attributes.heartNotes[0], "bay leaf");
  assert.equal(payload.matches[0].evidence.status, "reported");
  assert.equal(payload.matches[0].evidence.source.name, "Scento — Scento Perfume Database (2026.10.29)");
  assert.equal(payload.attribution, dataset.attribution);
  assert.equal(payload.dataset.licenseUrl, dataset.licenseUrl);
  assert.equal(payload.dataset.repositoryUrl, dataset.repositoryUrl);
  assert.match(payload.disclaimer, /Scento no respalda ni avala/u);
  assert.match(payload.disclaimer, /permisos separados/u);
  assert.equal(payload.matches[0].evidence.source.license, dataset.license);
  assert.equal(payload.matches[0].evidence.source.licenseUrl, dataset.licenseUrl);
  assert.match(payload.matches[0].evidence.source.notice, /Scento no respalda ni avala/u);
  assert.match(payload.matches[0].evidence.note, /no ha verificado independientemente/u);
  assert.deepEqual(calls[0], { query: "Invictus", domain: "fragrance", brand: "Rabanne", limit: 6 });
});

test("returns no matches without fabricating fallback candidates", async () => {
  const { api } = createApi([]);
  const response = await api.fetch(new Request("https://jbae.internal/v1/fragrance/search", {
    method: "POST",
    body: JSON.stringify({ query: "No Such Perfume" }),
  }));
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(payload.matches, []);
});

test("rejects methods other than POST", async () => {
  const { api } = createApi();
  const response = await api.fetch(new Request("https://jbae.internal/v1/fragrance/search"));
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("Allow"), "POST");
});

test("rejects unknown paths", async () => {
  const { api } = createApi();
  const response = await api.fetch(new Request("https://jbae.internal/other"));
  assert.equal(response.status, 404);
});

test("validates query, brand and bounded result limit before searching", async () => {
  const { api, calls } = createApi();
  const response = await api.fetch(new Request("https://jbae.internal/v1/fragrance/search", {
    method: "POST",
    body: JSON.stringify({ query: "I", brand: 3, limit: 50 }),
  }));
  assert.equal(response.status, 400);
  assert.equal(calls.length, 0);
});

test("enforces a payload size limit", async () => {
  const { api } = createApi();
  const response = await api.fetch(new Request("https://jbae.internal/v1/fragrance/search", {
    method: "POST",
    body: JSON.stringify({ query: "Invictus", ignored: "x".repeat(5000) }),
  }));
  assert.equal(response.status, 413);
});
