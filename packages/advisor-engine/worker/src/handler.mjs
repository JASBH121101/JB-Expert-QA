import { ResearchEngine } from "../../src/research/research-engine.js";
import { DOMAINS } from "../../src/core/domains.js";

const PROVIDER_FIELDS = Object.freeze({
  "scento-perfume-api": ["identity", "brand", "family", "concentration", "notes", "accords", "seasons"],
  "10ml-fragrance-index": ["identity", "brand", "family", "concentration", "notes", "accords", "seasons", "occasions", "longevity", "projection", "styles"],
});
const MAX_QUERY_LENGTH = 120;
const MAX_LIMIT = 8;

function text(value, field, max = MAX_QUERY_LENGTH) {
  if (typeof value !== "string") throw new TypeError(field + " must be a string");
  const clean = value.trim().replace(/\s+/gu, " ");
  if (clean.length < 2 || clean.length > max) throw new TypeError(field + " must contain 2 to " + max + " characters");
  return clean;
}
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
function normalize(value) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/gu, "").toLowerCase().replace(/[^a-z0-9]+/gu, " ").trim();
}
function notesToFields(value) {
  if (Array.isArray(value)) return { keyNotes: value };
  if (!value || typeof value !== "object") return {};
  const pyramid = value.pyramid && typeof value.pyramid === "object" ? value.pyramid : value;
  const result = {};
  const top = pyramid.top ?? pyramid.topNotes;
  const heart = pyramid.heart ?? pyramid.middle ?? pyramid.middleNotes ?? pyramid.heartNotes;
  const base = pyramid.base ?? pyramid.baseNotes;
  if (Array.isArray(top) && top.length) result.topNotes = top;
  if (Array.isArray(heart) && heart.length) result.heartNotes = heart;
  if (Array.isArray(base) && base.length) result.baseNotes = base;
  if (!Object.keys(result).length && Array.isArray(pyramid.keyNotes) && pyramid.keyNotes.length) result.keyNotes = pyramid.keyNotes;
  return result;
}
function createProfileAccumulator(providerId, evidence) {
  return {
    id: providerId + ":" + encodeURIComponent(evidence.source.url),
    providerId, name: "", brand: "", fields: {}, evidenceByField: {}, sources: [],
    candidateStatus: "pending_review", changesVerifiedData: false,
  };
}
function applyCandidate(profile, field, evidence) {
  const value = evidence.value;
  if (field === "identity") profile.name = String(value);
  else if (field === "brand") profile.brand = String(value);
  else if (field === "family") profile.fields.olfactoryFamily = value;
  else if (field === "concentration") profile.fields.concentrationLabel = value;
  else if (field === "notes") {
    const mapped = notesToFields(value);
    Object.assign(profile.fields, mapped);
    for (const key of Object.keys(mapped)) profile.evidenceByField[key] = evidence;
  } else if (field === "accords") profile.fields.accords = value;
  else if (field === "seasons") profile.fields.seasons = value;
  else if (field === "occasions") profile.fields.occasions = value;
  else if (field === "styles") profile.fields.characterTraits = value;
  else if (field === "longevity") profile.fields.reportedLongevity = value;
  else if (field === "projection") profile.fields.reportedProjection = value;
  profile.evidenceByField[field] = evidence;
  if (!profile.sources.some(item => item.url === evidence.source.url)) profile.sources.push(evidence.source);
}
async function searchProvider(provider, query, limit, clock) {
  const fields = PROVIDER_FIELDS[provider.id];
  const engine = new ResearchEngine({ providers: [provider], clock, maxPendingCandidates: 160 });
  const bySource = new Map();
  let candidateCount = 0;
  let successfulFields = 0;
  for (const field of fields) {
    try {
      const result = await engine.research({
        domain: DOMAINS.FRAGRANCE,
        subjectId: "maison-jb-search:" + normalize(query).replace(/\s+/gu, "-").slice(0, 80),
        field, query, providerId: provider.id, limit,
      });
      successfulFields += 1;
      candidateCount += result.candidateCount;
      for (const candidate of result.candidates) {
        const evidence = candidate.evidence;
        const sourceUrl = evidence.source?.url;
        if (!sourceUrl) continue;
        let profile = bySource.get(sourceUrl);
        if (!profile) { profile = createProfileAccumulator(provider.id, evidence); bySource.set(sourceUrl, profile); }
        applyCandidate(profile, field, evidence);
      }
    } catch {
      // An unsupported or unavailable field does not erase the other successful fields.
    }
  }
  const profiles = [...bySource.values()].filter(profile => profile.name);
  return { providerId: provider.id, status: profiles.length ? "found" : successfulFields ? "no_results" : "error", candidateCount, profiles };
}
function localProfiles(library, query, brand, limit) {
  const rows = library.searchPerfumes({ query: query || undefined, house: brand || undefined, limit });
  return rows.map(product => {
    const attributes = product.attributes ?? {};
    const source = {
      name: "Scento Perfume Database (snapshot " + (attributes.sourceDatasetVersion || "2026.10.29") + ")",
      url: attributes.sourceUrl,
      type: "database",
      license: attributes.sourceLicense || "CC BY 4.0",
      attribution: attributes.sourceAttribution || "Scento — https://www.scento.com/perfume-database",
    };
    const fields = {};
    const evidenceByField = {};
    const copy = (sourceKey, targetKey = sourceKey) => {
      const value = attributes[sourceKey];
      if (value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length)) return;
      fields[targetKey] = value;
      evidenceByField[targetKey] = {
        value, status: "reported", confidence: 0.75, source,
        observedAt: "2026-10-29T00:00:00.000Z",
        note: "Dato del snapshot Scento con fecha fija; JBAE no lo ha verificado de forma independiente.",
      };
    };
    copy("primaryScentFamily", "olfactoryFamily");
    copy("concentrationLabel");
    copy("topNotes");
    copy("middleNotes", "heartNotes");
    copy("baseNotes");
    copy("characterTraits", "accords");
    copy("seasons");
    copy("timesOfDay");
    copy("description");
    return {
      id: product.id, providerId: "scento-snapshot", name: product.name, brand: product.brand,
      fields, evidenceByField, sources: [source], candidateStatus: "reported", changesVerifiedData: false,
    };
  });
}
function validateRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new TypeError("El cuerpo debe ser un objeto JSON.");
  const query = text(body.query, "query");
  const brand = body.brand === undefined || body.brand === null || body.brand === "" ? "" : text(body.brand, "brand", 80);
  const limit = body.limit ?? 6;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw new TypeError("limit debe ser un entero entre 1 y " + MAX_LIMIT + ".");
  const requestedProviders = body.providers ?? Object.keys(PROVIDER_FIELDS);
  if (!Array.isArray(requestedProviders) || requestedProviders.length > 2 || requestedProviders.some(id => !Object.hasOwn(PROVIDER_FIELDS, id))) {
    throw new TypeError("providers contiene un proveedor no permitido.");
  }
  return { query, brand, limit, providers: [...new Set(requestedProviders)] };
}
export function createJbaeFragranceHandler({ library, providers = [], clock = () => new Date() } = {}) {
  if (!library || typeof library.searchPerfumes !== "function") throw new TypeError("library must implement searchPerfumes()");
  if (!Array.isArray(providers) || providers.some(provider => !provider || typeof provider.search !== "function" || !Object.hasOwn(PROVIDER_FIELDS, provider.id))) {
    throw new TypeError("Only the configured JBAE fragrance research providers are allowed.");
  }
  return async function handle(request) {
    const url = new URL(request.url);
    if (url.pathname !== "/v1/fragrance/search") return json({ error: "Ruta no encontrada." }, 404);
    if (request.method !== "POST") return json({ error: "Método no permitido." }, 405);
    if (!(request.headers.get("Content-Type") || "").toLowerCase().includes("application/json")) return json({ error: "Se requiere Content-Type application/json." }, 415);
    let body;
    try { body = await request.json(); } catch { return json({ error: "JSON no válido." }, 400); }
    let input;
    try { input = validateRequest(body); } catch (error) { return json({ error: error.message }, 400); }
    const query = input.brand ? input.brand + " " + input.query : input.query;
    const local = localProfiles(library, input.query, input.brand, input.limit);
    const providerResults = [];
    for (const providerId of input.providers) {
      const provider = providers.find(item => item.id === providerId);
      if (!provider) {
        providerResults.push({ providerId, status: "unavailable", candidateCount: 0, error: "Proveedor no configurado." });
        continue;
      }
      try {
        providerResults.push(await searchProvider(provider, query, input.limit, clock));
      } catch {
        providerResults.push({ providerId, status: "error", candidateCount: 0, error: "La consulta externa no está disponible." });
      }
    }
    const all = [...local, ...providerResults.flatMap(item => item.profiles ?? [])];
    const merged = new Map();
    for (const profile of all) {
      const key = [normalize(profile.name), normalize(profile.brand), normalize(profile.fields.concentrationLabel ?? "")].join("|");
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, { ...profile, sources: [...profile.sources], evidenceByField: { ...profile.evidenceByField }, fields: { ...profile.fields } });
      } else {
        Object.assign(existing.fields, Object.fromEntries(Object.entries(profile.fields).filter(([field]) => !Object.hasOwn(existing.fields, field))));
        Object.assign(existing.evidenceByField, Object.fromEntries(Object.entries(profile.evidenceByField).filter(([field]) => !Object.hasOwn(existing.evidenceByField, field))));
        for (const source of profile.sources) if (!existing.sources.some(item => item.url === source.url)) existing.sources.push(source);
      }
    }
    const matches = [...merged.values()].slice(0, input.limit * 3);
    return json({
      engine: "JBAE", query, candidateCount: matches.length, matches,
      providers: providerResults.map(({ providerId, status, candidateCount, error }) => ({ providerId, status, candidateCount, ...(error ? { error } : {}) })),
      decision: "pending_review", changesVerifiedData: false, autoSaved: false,
      attribution: ["Scento snapshot: CC BY 4.0; retain source attribution.", "10ML results: Data: 10ML Fragrance Index."],
      caveat: "Los perfiles son referencias reportadas o candidatos no confirmados. Revisá la coincidencia, la versión y cada fuente antes de aplicar los datos. JBAE no modifica ni guarda productos.",
    });
  };
}
