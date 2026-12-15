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
  "longevity",
  "projection",
]);
const MAX_PROFILES = 6;
const MAX_QUERY_LENGTH = 120;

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
    ...(fields.longevity ? { longevity: fields.longevity.value } : {}),
    ...(fields.projection ? { projection: fields.projection.value } : {}),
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
  if (query.length < 2 || query.length > MAX_QUERY_LENGTH) {
    throw new TypeError("El perfume debe contener entre 2 y 120 caracteres.");
  }
  if (brand === null || brand.length > 80) {
    throw new TypeError("La marca debe contener como máximo 80 caracteres.");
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
  const researchEngine = new ResearchEngine({
    providers: [provider],
    clock,
    maxPendingCandidates: normalized.limit * SEARCH_FIELDS.length,
  });
  const searchQuery = [normalized.query, normalized.brand].filter(Boolean).join(" ");
  const subjectId = await createSubjectId(normalized.query, normalized.brand);
  const records = new Map();
  const fieldErrors = [];

  // ResearchEngine validates each field and creates independent unconfirmed evidence records.
  // The provider's bounded cache means the detailed 10ML search is fetched once for this query.
  for (const field of SEARCH_FIELDS) {
    try {
      const result = await researchEngine.research({
        domain: "fragrance",
        subjectId,
        field,
        query: searchQuery,
        providerId: provider.id,
        limit: normalized.limit,
      });
      if (field === "identity" && result.candidateCount === 0) break;
      for (const candidate of result.candidates) {
        const id = sourceRecordId(candidate);
        if (!id) continue;
        if (!records.has(id)) records.set(id, { id, fields: {} });
        records.get(id).fields[field] = candidateField(candidate);
      }
    } catch (error) {
      fieldErrors.push({ field, message: error instanceof Error ? error.message : "Field research failed." });
      if (field === "identity" || field === "house") {
        // Identity fields are essential; fail fast rather than repeat a failing upstream request.
        throw error;
      }
    }
  }

  // The optional brand is included in the provider query, but it is not a hard
  // filter: houses are sometimes normalized differently by fragrance databases
  // (for example "Paco Rabanne" versus "Rabanne"). Let the admin compare candidates.
  const matches = [...records.values()].map(buildMatch).filter(Boolean);

  const result = Object.freeze({
    engine: "JBAE",
    version: "0.1.1",
    provider: provider.id,
    query: normalized.query,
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
