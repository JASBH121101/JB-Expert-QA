const API_PATH = "/v1/fragrance/search";
const MAX_BODY_BYTES = 4096;
const MAX_RESULTS = 6;
const ENGINE_VERSION = "0.1.1";

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

function fail(status, code, message, headers = {}) {
  return json({ success: false, error: { code, message } }, status, headers);
}

function cleanList(value) {
  return Array.isArray(value)
    ? value.filter(item => typeof item === "string" && item.trim()).map(item => item.trim())
    : [];
}

function toMatch(result, index, dataset) {
  const product = result?.product;
  if (!product || typeof product !== "object" || !product.name || !product.brand) return null;
  const attributes = product.attributes && typeof product.attributes === "object"
    ? product.attributes
    : {};
  const family = attributes.primaryScentFamily
    ?? attributes.scentFamilies?.[0]
    ?? attributes.family
    ?? null;
  const concentration = attributes.concentrationLabel ?? attributes.concentration ?? null;
  const sourceName = dataset.publisher + " — " + dataset.title + " (" + dataset.version + ")";
  return {
    candidateId: String(product.id ?? "jbae-match-" + index),
    id: String(product.id ?? "jbae-match-" + index),
    name: String(product.name),
    brand: String(product.brand),
    attributes: {
      ...(concentration ? { concentration: String(concentration) } : {}),
      ...(family ? { family: String(family), olfactoryFamily: String(family) } : {}),
      topNotes: cleanList(attributes.topNotes),
      middleNotes: cleanList(attributes.middleNotes),
      heartNotes: cleanList(attributes.middleNotes),
      baseNotes: cleanList(attributes.baseNotes),
      ...(typeof attributes.description === "string" && attributes.description.trim()
        ? { description: attributes.description.trim().slice(0, 500) }
        : {}),
    },
    evidence: {
      status: "reported",
      confidence: 0.75,
      source: {
        name: sourceName,
        url: dataset.sourceUrl,
        attribution: dataset.attribution,
        license: dataset.license,
        licenseUrl: dataset.licenseUrl,
        notice: "Scento no respalda ni avala a JBAE o JB Parfums. La CC BY 4.0 se aplica a la base de datos; marcas, imágenes y otros derechos de terceros pueden requerir permisos separados.",
      },
      note: "Dato importado del snapshot fechado de Scento. JBAE no ha verificado independientemente esta afirmación.",
    },
    ranking: {
      score: Number.isFinite(result.score) ? result.score : null,
      matchType: typeof result.matchType === "string" ? result.matchType : null,
      matchedFields: Array.isArray(result.matchedFields) ? result.matchedFields : [],
      explanation: typeof result.explanation === "string" ? result.explanation : null,
    },
  };
}

/**
 * Creates the private HTTP surface used through a Cloudflare Service Binding.
 * No public URL, external research provider, database, or product mutation is used.
 */
export function createJbaeFragranceApi({ index, dataset }) {
  if (!index || typeof index.search !== "function") {
    throw new TypeError("A JBAE CatalogIndex-compatible search index is required");
  }
  if (!dataset || typeof dataset.sourceUrl !== "string" || typeof dataset.attribution !== "string") {
    throw new TypeError("A JBAE fragrance dataset descriptor is required");
  }

  return {
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname !== API_PATH) {
        return fail(404, "not_found", "JBAE route not found.");
      }
      if (request.method !== "POST") {
        return fail(405, "method_not_allowed", "Use POST for fragrance search.", { Allow: "POST" });
      }

      const declaredLength = Number(request.headers.get("Content-Length"));
      if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
        return fail(413, "payload_too_large", "Search payload is too large.");
      }

      let body;
      try {
        const raw = await request.text();
        if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
          return fail(413, "payload_too_large", "Search payload is too large.");
        }
        body = JSON.parse(raw);
      } catch {
        return fail(400, "invalid_json", "A valid JSON object is required.");
      }

      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return fail(400, "invalid_search", "A valid search object is required.");
      }
      const query = typeof body.query === "string" ? body.query.trim() : "";
      const brand = body.brand === undefined ? "" : body.brand;
      const limit = body.limit === undefined ? MAX_RESULTS : body.limit;
      if (query.length < 2 || query.length > 120
        || (brand !== "" && (typeof brand !== "string" || brand.trim().length > 80))
        || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_RESULTS) {
        return fail(400, "invalid_search", "Provide a perfume query (2–120 characters), an optional brand (up to 80 characters), and a result limit from 1 to 6.");
      }

      let ranked;
      try {
        ranked = index.search({
          query,
          domain: "fragrance",
          ...(brand.trim() ? { brand: brand.trim() } : {}),
          limit,
        });
      } catch {
        return fail(400, "invalid_search", "JBAE could not normalize the supplied search.");
      }
      if (!Array.isArray(ranked)) {
        return fail(500, "invalid_engine_result", "JBAE returned an invalid search result.");
      }

      const matches = ranked.map((item, position) => toMatch(item, position, dataset))
        .filter(Boolean)
        .slice(0, MAX_RESULTS);
      return json({
        success: true,
        engine: "JBAE",
        engineVersion: ENGINE_VERSION,
        dataset: {
          title: dataset.title,
          publisher: dataset.publisher,
          version: dataset.version,
          snapshotDate: dataset.snapshotDate,
          license: dataset.license,
          licenseUrl: dataset.licenseUrl,
          sourceUrl: dataset.sourceUrl,
          repositoryUrl: dataset.repositoryUrl,
        },
        attribution: dataset.attribution,
        disclaimer: "Scento no respalda ni avala a JBAE o JB Parfums. La CC BY 4.0 se aplica a la base de datos; marcas, imágenes y otros derechos de terceros pueden requerir permisos separados. Las afirmaciones importadas permanecen como reported y no han sido verificadas independientemente por JBAE.",
        matches,
      });
    },
  };
}
