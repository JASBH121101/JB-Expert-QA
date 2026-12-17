import { ResearchEngine } from "../../../src/research/research-engine.js";
import { createTenMlResearchProvider } from "../../../src/research/tenml-provider.js";

const SEARCH_FIELDS = Object.freeze([
  "identity",
  "house",
  "concentration",
  "family",
  "top_notes",
  "heart_notes",
  "base_notes",
  "accords",
  "audience",
  "character",
  "occasions",
  "seasons",
  "styles",
  "intensity",
  "longevity",
  "projection",
  "sillage",
]);
const MAX_PROFILES = 6;
const MAX_QUERY_LENGTH = 120;
const MAX_PROVIDER_QUERY_LENGTH = 200;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function normalizeText(value) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/gu, "")
    .toLocaleLowerCase("en").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function uniqueQueries(values) {
  const seen = new Set();
  return values.filter(value => {
    const query = String(value ?? "").replace(/\s+/gu, " ").trim();
    if (query.length < 2 || query.length > MAX_PROVIDER_QUERY_LENGTH) return false;
    const key = normalizeText(query);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 8);
}

/**
 * Builds bounded, conservative query variants. These variants improve discovery only:
 * returned candidate identity is always the source identity and still requires human review.
 */
export function buildFragranceSearchQueries(query, brand = "") {
  const original = String(query ?? "").trim();
  const house = String(brand ?? "").trim();
  const forms = [original];

  // Translate only narrow connector and known-language variants; do not fuzzy-merge records.
  forms.push(original.replace(/\s*&\s*/gu, " and "));
  forms.push(original.replace(/\s*&\s*/gu, " y "));
  forms.push(original.replace(/\b(?:and|y)\b/giu, "&"));
  forms.push(original.replace(/\bglory\b/giu, match => match[0] === match[0].toUpperCase() ? "Gloria" : "gloria"));
  forms.push(original.replace(/\bgloria\b/giu, match => match[0] === match[0].toUpperCase() ? "Glory" : "glory"));
  forms.push(original.replace(/\bhonor\b/giu, match => match[0] === match[0].toUpperCase() ? "Honour" : "honour"));
  forms.push(original.replace(/\bhonour\b/giu, match => match[0] === match[0].toUpperCase() ? "Honor" : "honor"));

  const candidates = [];
  for (const form of forms) {
    if (house) candidates.push(form + " " + house);
  }
  candidates.push(...forms);

  return Object.freeze(uniqueQueries(candidates));
}

async function createSubjectId(query, brand) {
  const bytes = new TextEncoder().encode(normalizeText(query + "|" + brand));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const token = [...new Uint8Array(digest)].slice(0, 12)
    .map(value => value.toString(16).padStart(2, "0")).join("");
  return "search-" + token;
}

function sourceRecordId(candidate) {
  try {
    const url = new URL(candidate.evidence.source.url);
    const id = decodeURIComponent(url.pathname.split("/").filter(Boolean).at(-1) || "");
    return id || null;
  } catch {
    return null;
  }
}

const IDENTITY_STOP_WORDS = new Set([
  "a", "al", "and", "by", "de", "eau", "edc", "edp", "edt",
  "for", "fragrance", "fragrances", "of", "parfum", "perfume", "perfumes", "the",
]);

function canonicalIdentityTokens(value) {
  const tokens = normalizeText(value).split(" ").filter(Boolean).map(token => {
    if (token === "honour") return "honor";
    if (token === "gloria") return "glory";
    return token;
  });
  return tokens.filter((token, index) => {
    // "and"/"y" are connectors only between name tokens. Preserve them in
    // edge positions because a real fragrance identity may be the single name "Y".
    const isInternalConnector = (token === "and" || token === "y") &&
      index > 0 && index < tokens.length - 1;
    return !isInternalConnector && !IDENTITY_STOP_WORDS.has(token);
  });
}

/**
 * Keep provider results only when their source identity overlaps the requested
 * perfume name. Brand hints are removed from the query side: house similarity
 * alone must never turn an unrelated perfume into an identity match.
 */
export function isRelevantFragranceIdentity(candidate, query, brand = "") {
  const identity = candidate?.evidence?.value;
  if (typeof identity !== "string" || !identity.trim()) return false;
  const brandTokens = new Set(canonicalIdentityTokens(brand));
  const queryTokens = [...new Set(canonicalIdentityTokens(query))]
    .filter(token => !brandTokens.has(token));
  if (queryTokens.length === 0) return false;

  const identityTokens = new Set(canonicalIdentityTokens(identity));
  const matchedCount = queryTokens.filter(token => identityTokens.has(token)).length;
  const requiredCount = Math.min(2, queryTokens.length);
  return matchedCount >= requiredCount && matchedCount / queryTokens.length >= 0.5;
}

function candidateField(candidate) {
  const evidence = candidate.evidence;
  return Object.freeze({
    value: evidence.value,
    status: evidence.status,
    confidence: evidence.confidence,
    source: evidence.source,
    observedAt: evidence.observedAt,
    note: evidence.note,
    assessment: candidate.assessment,
    candidateId: candidate.candidateId,
  });
}

function buildMatch(record) {
  const fields = record.fields;
  const name = fields.identity?.value;
  const brand = fields.house?.value;
  if (typeof name !== "string" || !name.trim() ||
      typeof brand !== "string" || !brand.trim()) return null;

  const firstEvidence = fields.identity;
  const attributes = {
    ...(fields.concentration ? { concentration: fields.concentration.value } : {}),
    ...(fields.family ? { family: fields.family.value, olfactoryFamily: fields.family.value } : {}),
    ...(fields.top_notes ? { topNotes: fields.top_notes.value } : {}),
    ...(fields.heart_notes ? { heartNotes: fields.heart_notes.value } : {}),
    ...(fields.base_notes ? { baseNotes: fields.base_notes.value } : {}),
    ...(fields.accords ? { accords: fields.accords.value } : {}),
    ...(fields.audience ? { audience: fields.audience.value } : {}),
    ...(fields.character ? { character: fields.character.value } : {}),
    ...(fields.occasions ? { occasions: fields.occasions.value } : {}),
    ...(fields.seasons ? { seasons: fields.seasons.value } : {}),
    ...(fields.styles ? { styles: fields.styles.value } : {}),
    ...(fields.intensity ? { intensity: fields.intensity.value } : {}),
    ...(fields.longevity ? { longevity: fields.longevity.value } : {}),
    ...(fields.projection ? { projection: fields.projection.value } : {}),
    ...(fields.sillage ? { sillage: fields.sillage.value } : {}),
  };
  const evidences = Object.freeze(Object.fromEntries(
    Object.entries(fields).map(([field, item]) => [field, item]),
  ));
  return Object.freeze({
    candidateId: firstEvidence.candidateId,
    id: record.id,
    name: name.trim(),
    brand: brand.trim(),
    concentration: typeof attributes.concentration === "string" ? attributes.concentration : "",
    attributes: Object.freeze(attributes),
    evidence: Object.freeze({
      status: "unconfirmed",
      confidence: firstEvidence.confidence,
      source: firstEvidence.source,
      fields: evidences,
      note: "Cada campo procede de una consulta de investigación JBAE y conserva su evidencia. Toda la información recuperada permanece sin confirmar hasta revisión humana.",
    }),
  });
}

export function validateFragranceSearchInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("El cuerpo de búsqueda debe ser un objeto.");
  }
  const query = typeof input.query === "string" ? input.query.trim() : "";
  const brand = input.brand === undefined ? "" : typeof input.brand === "string" ? input.brand.trim() : null;
  const limit = input.limit === undefined ? MAX_PROFILES : input.limit;
  if (brand === null || brand.length > 80) {
    throw new TypeError("La marca debe contener como máximo 80 caracteres.");
  }
  if (query.length < 1 || query.length > MAX_QUERY_LENGTH || (query.length === 1 && !brand)) {
    throw new TypeError("El perfume debe contener entre 2 y 120 caracteres, salvo una búsqueda de un carácter acompañada de marca.");
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PROFILES) {
    throw new TypeError("El límite debe ser un entero entre 1 y 6.");
  }
  return Object.freeze({ query, brand, limit });
}

export async function researchFragrances(input, { provider, clock = () => new Date() } = {}) {
  const normalized = validateFragranceSearchInput(input);
  if (!provider || typeof provider.search !== "function" || provider.id !== "10ml-fragrance-index") {
    throw new TypeError("Se requiere el proveedor JBAE 10ML Fragrance Index.");
  }
  const createResearchEngine = () => new ResearchEngine({
    providers: [provider],
    clock,
    maxPendingCandidates: normalized.limit * SEARCH_FIELDS.length,
  });
  let researchEngine = null;
  const searchQueries = buildFragranceSearchQueries(normalized.query, normalized.brand);
  const subjectId = await createSubjectId(normalized.query, normalized.brand);
  const records = new Map();
  const fieldErrors = [];
  const searchAttempts = [];
  let matchedQuery = "";
  let identityResult = null;

  // Retry only a bounded sequence of aliases when identity returns zero candidates.
  // A transport/provider exception is recorded and stops retries to avoid hammering an unavailable source.
  for (const searchQuery of searchQueries) {
    try {
      // Each alias attempt gets an isolated evidence accumulator. The same source
      // record may legitimately appear for multiple query variants; duplicate
      // evidence IDs must not turn a later no-match into a provider failure.
      const attemptEngine = createResearchEngine();
      const result = await attemptEngine.research({
        domain: "fragrance",
        subjectId,
        field: "identity",
        query: searchQuery,
        providerId: provider.id,
        limit: normalized.limit,
      });
      const relevantCandidates = result.candidates.filter(candidate =>
        isRelevantFragranceIdentity(candidate, normalized.query, normalized.brand),
      );
      searchAttempts.push({
        query: searchQuery,
        candidateCount: relevantCandidates.length,
        providerCandidateCount: result.candidateCount,
        rejectedCandidateCount: result.candidateCount - relevantCandidates.length,
      });
      if (relevantCandidates.length > 0) {
        matchedQuery = searchQuery;
        researchEngine = attemptEngine;
        identityResult = Object.freeze({
          ...result,
          candidateCount: relevantCandidates.length,
          candidates: Object.freeze(relevantCandidates),
        });
        break;
      }
    } catch (error) {
      fieldErrors.push({
        field: "identity",
        query: searchQuery,
        message: error instanceof Error ? error.message : "Identity research failed.",
      });
      // A provider outage is not a genuine no-match. Fail closed so the host can
      // report an unavailable research source instead of misleading the user.
      throw error;
    }
  }

  if (identityResult) {
    for (const candidate of identityResult.candidates) {
      const id = sourceRecordId(candidate);
      if (!id) continue;
      if (!records.has(id)) records.set(id, { id, fields: {} });
      records.get(id).fields.identity = candidateField(candidate);
    }

    // Subsequent field research uses the exact query variant that identified the record.
    for (const field of SEARCH_FIELDS.slice(1)) {
      try {
        const result = await researchEngine.research({
          domain: "fragrance",
          subjectId,
          field,
          query: matchedQuery,
          providerId: provider.id,
          limit: normalized.limit,
        });
        for (const candidate of result.candidates) {
          const id = sourceRecordId(candidate);
          if (!id) continue;
          if (!records.has(id)) records.set(id, { id, fields: {} });
          records.get(id).fields[field] = candidateField(candidate);
        }
      } catch (error) {
        fieldErrors.push({ field, query: matchedQuery, message: error instanceof Error ? error.message : "Field research failed." });
        if (field === "house") {
          // House is part of identity disambiguation; preserve the candidate only if its house is retrieved.
          continue;
        }
      }
    }
  }


  const matches = [...records.values()].map(buildMatch).filter(Boolean);

  const result = Object.freeze({
    engine: "JBAE",
    version: "0.1.4",
    provider: provider.id,
    query: normalized.query,
    matchedQuery: matchedQuery || null,
    searchAttempts: Object.freeze(searchAttempts),
    searchStatus: matches.length ? "matched" : "no_match",
    brandHint: normalized.brand || null,
    matches: Object.freeze(matches.slice(0, normalized.limit)),
    attribution: "Data: 10ML Fragrance Index",
    attributionUrl: "https://10ml.com/perfume-api",
    evidenceStatus: "unconfirmed",
    decision: "pending_review",
    changesVerifiedData: false,
    fieldErrors: Object.freeze(fieldErrors),
    disclaimer: "Los datos del proveedor son candidatos no confirmados. Compará marca, nombre, versión y concentración; revisá cada campo antes de aplicarlo al formulario. JBAE no valida automáticamente duración, proyección ni estela.",
  });
  return result;
}

export function createFragranceResearchWorker({
  fetchImpl = globalThis.fetch,
  clock = () => new Date(),
  provider: suppliedProvider,
} = {}) {
  const provider = suppliedProvider ?? createTenMlResearchProvider({
    fetchImpl,
    clock,
    maxProfiles: MAX_PROFILES,
    timeoutMs: 12_000,
    cacheTtlMs: 5 * 60_000,
    minRequestIntervalMs: 1_000,
  });

  return Object.freeze({
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname !== "/v1/fragrance/search") return json({ error: "Ruta no encontrada." }, 404);
      if (request.method !== "POST") return json({ error: "Método no permitido." }, 405);

      let input;
      try {
        input = await request.json();
      } catch {
        return json({ error: "El cuerpo debe ser JSON válido." }, 400);
      }
      try {
        const result = await researchFragrances(input, { provider, clock });
        return json(result, 200);
      } catch (error) {
        if (error instanceof TypeError) return json({ error: error.message }, 400);
        return json({
          error: "JBAE no pudo completar la investigación. No se importó ni guardó ningún dato.",
          code: "fragrance_research_unavailable",
        }, 502);
      }
    },
  });
}

export default createFragranceResearchWorker();
