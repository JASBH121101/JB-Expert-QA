var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// cloudflare/worker.js
import perfumesCsv from "./19a62137b045630e690200af033e7bc793134bc6-perfumes.csv";
import housesCsv from "./dc389a08c82d3451ae5d96db3ef36348394e03d3-houses.csv";
import materialsCsv from "./c8e9fd394621fab9887bd92c4c6dab9aa6d46a60-materials.csv";

// src/core/domains.js
var DOMAINS = Object.freeze({
  FRAGRANCE: "fragrance",
  TECHNOLOGY: "technology"
});

// src/core/immutable.js
function cloneValue(value, seen) {
  if (value === null || ["string", "boolean"].includes(typeof value)) return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Product data cannot contain non-finite numbers");
    return value;
  }
  if (typeof value !== "object") {
    throw new TypeError("Product data must contain only JSON-compatible values");
  }
  if (seen.has(value)) throw new TypeError("Product data cannot contain circular references");
  seen.add(value);
  let result;
  if (Array.isArray(value)) {
    result = value.map((item) => cloneValue(item, seen));
  } else {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError("Product data objects must be plain JSON objects");
    }
    result = Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, cloneValue(item, seen)])
    );
  }
  seen.delete(value);
  return Object.freeze(result);
}
__name(cloneValue, "cloneValue");
function cloneAndFreeze(value) {
  return cloneValue(value, /* @__PURE__ */ new WeakSet());
}
__name(cloneAndFreeze, "cloneAndFreeze");
function normalizeEvidenceIds(value, label = "evidenceIds") {
  if (value === void 0 || value === null) return Object.freeze({});
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object keyed by attribute field`);
  }
  const normalized = {};
  for (const [field, ids] of Object.entries(value)) {
    if (!field.trim() || !Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !id.trim())) {
      throw new TypeError(`${label}.${field} must be an array of non-empty evidence IDs`);
    }
    if (new Set(ids).size !== ids.length) {
      throw new TypeError(`${label}.${field} cannot contain duplicate evidence IDs`);
    }
    normalized[field] = Object.freeze(ids.map((id) => id.trim()));
  }
  return Object.freeze(normalized);
}
__name(normalizeEvidenceIds, "normalizeEvidenceIds");

// src/core/evidence.js
var EVIDENCE_STATUSES = Object.freeze({
  VERIFIED: "verified",
  CROSS_CHECKED: "cross_checked",
  REPORTED: "reported",
  UNCONFIRMED: "unconfirmed",
  NOT_FOUND: "not_found",
  UNAVAILABLE: "unavailable"
});
var SOURCE_TYPES = Object.freeze({
  OFFICIAL: "official",
  INDEPENDENT_TEST: "independent_test",
  DATABASE: "database",
  DISTRIBUTOR: "distributor",
  COMMUNITY: "community",
  OTHER: "other"
});
var statusValues = new Set(Object.values(EVIDENCE_STATUSES));
var sourceTypes = new Set(Object.values(SOURCE_TYPES));
var domains = new Set(Object.values(DOMAINS));
var terminalWithoutSource = /* @__PURE__ */ new Set([
  EVIDENCE_STATUSES.NOT_FOUND,
  EVIDENCE_STATUSES.UNAVAILABLE
]);
function requireText(value, field) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${field} must be a non-empty string`);
  }
  return value.trim();
}
__name(requireText, "requireText");
function normalizeHttpUrl(value, field) {
  const raw = requireText(value, field);
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new TypeError(`${field} must be a valid URL`);
  }
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new TypeError(`${field} must be a public HTTP or HTTPS URL`);
  }
  return parsed.href;
}
__name(normalizeHttpUrl, "normalizeHttpUrl");
function validateSource(source) {
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    throw new TypeError("source must be an object");
  }
  const name = requireText(source.name, "source.name");
  const url = normalizeHttpUrl(source.url, "source.url");
  if (!sourceTypes.has(source.type)) throw new TypeError("source.type is not supported");
  const normalized = { name, url, type: source.type };
  if (source.references !== void 0) {
    if (!Array.isArray(source.references) || source.references.length > 20) {
      throw new TypeError("source.references must be an array with at most 20 URLs");
    }
    normalized.references = Object.freeze([...new Set(
      source.references.map((reference, index2) => normalizeHttpUrl(reference, `source.references[${index2}]`))
    )]);
  }
  if (source.license !== void 0) normalized.license = requireText(source.license, "source.license");
  if (source.attribution !== void 0) normalized.attribution = requireText(source.attribution, "source.attribution");
  return Object.freeze(normalized);
}
__name(validateSource, "validateSource");
function createEvidenceRecord(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("Evidence input must be an object");
  }
  const id = requireText(input.id, "id");
  const domain = requireText(input.domain, "domain");
  if (!domains.has(domain)) throw new TypeError("domain is not supported");
  const subjectId = requireText(input.subjectId, "subjectId");
  const field = requireText(input.field, "field");
  if (!statusValues.has(input.status)) throw new TypeError("status is not supported");
  const observedAt = requireText(input.observedAt, "observedAt");
  if (!/^\d{4}-\d{2}-\d{2}T/u.test(observedAt) || Number.isNaN(Date.parse(observedAt))) {
    throw new TypeError("observedAt must be an ISO 8601 date-time");
  }
  const confidence = input.confidence;
  if (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    throw new TypeError("confidence must be a number between 0 and 1");
  }
  const source = terminalWithoutSource.has(input.status) ? input.source == null ? null : validateSource(input.source) : validateSource(input.source);
  return Object.freeze({
    id,
    domain,
    subjectId,
    field,
    value: input.value == null ? null : cloneAndFreeze(input.value),
    status: input.status,
    confidence,
    source,
    observedAt: new Date(observedAt).toISOString(),
    note: input.note == null ? null : String(input.note)
  });
}
__name(createEvidenceRecord, "createEvidenceRecord");

// src/core/evidence-store.js
var comparableStatuses = /* @__PURE__ */ new Set([
  EVIDENCE_STATUSES.VERIFIED,
  EVIDENCE_STATUSES.CROSS_CHECKED,
  EVIDENCE_STATUSES.REPORTED,
  EVIDENCE_STATUSES.UNCONFIRMED
]);
function canonicalValue(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalValue).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalValue(value[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}
__name(canonicalValue, "canonicalValue");
function valueKey(value) {
  if (value === null || value === void 0) return "null";
  if (typeof value === "string") return `string:${value.trim().toLocaleLowerCase()}`;
  return canonicalValue(value);
}
__name(valueKey, "valueKey");
var EvidenceStore = class _EvidenceStore {
  static {
    __name(this, "EvidenceStore");
  }
  #records = /* @__PURE__ */ new Map();
  add(input) {
    const record = createEvidenceRecord(input);
    if (this.#records.has(record.id)) {
      throw new Error(`Evidence id already exists: ${record.id}`);
    }
    this.#records.set(record.id, record);
    return record;
  }
  getById(id) {
    return this.#records.get(id) ?? null;
  }
  query({ domain, subjectId, field } = {}) {
    return Object.freeze(
      [...this.#records.values()].filter(
        (record) => (domain === void 0 || record.domain === domain) && (subjectId === void 0 || record.subjectId === subjectId) && (field === void 0 || record.field === field)
      )
    );
  }
  conflicts({ domain, subjectId, field }) {
    if (!domain || !subjectId || !field) {
      throw new TypeError("domain, subjectId and field are required to inspect conflicts");
    }
    const records = this.query({ domain, subjectId, field }).filter((record) => comparableStatuses.has(record.status) && record.value !== null);
    const groups = /* @__PURE__ */ new Map();
    for (const record of records) {
      const key = valueKey(record.value);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(record);
    }
    if (groups.size < 2) return Object.freeze([]);
    return Object.freeze([...groups.values()].map((group) => Object.freeze([...group])));
  }
  get size() {
    return this.#records.size;
  }
  export() {
    return Object.freeze({
      schemaVersion: 1,
      records: Object.freeze([...this.#records.values()])
    });
  }
  static fromExport(payload) {
    if (!payload || payload.schemaVersion !== 1 || !Array.isArray(payload.records)) {
      throw new TypeError("Unsupported evidence export format");
    }
    const store = new _EvidenceStore();
    for (const record of payload.records) store.add(record);
    return store;
  }
};

// src/core/catalog-identity.js
var MAX_ALIASES = 24;
var IDENTIFIER_FIELDS = Object.freeze([
  "gtin",
  "ean",
  "upc",
  "mpn",
  "manufacturerSku",
  "modelNumber",
  "retailerSku"
]);
var BARCODE_FIELDS = /* @__PURE__ */ new Set(["gtin", "ean", "upc"]);
var VARIANT_FIELDS = Object.freeze([
  "ramGB",
  "storageGB",
  "color",
  "edition",
  "carrier",
  "network",
  "region",
  "condition",
  "finish",
  "volumeMl",
  "concentration",
  "productType",
  "capacity",
  "formulation",
  "packaging"
]);
function optionalText(value, field) {
  if (value === void 0 || value === null) return void 0;
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${field} must be a non-empty string when provided`);
  }
  return value.trim();
}
__name(optionalText, "optionalText");
function scalar(value, field) {
  if (typeof value === "string") return optionalText(value, field);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "boolean") return value;
  if (value === void 0 || value === null) return void 0;
  throw new TypeError(`${field} must be a string, finite number, or boolean`);
}
__name(scalar, "scalar");
function validateBarcode(value, field) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${field} must be a barcode string`);
  }
  const digits = value.replace(/[\s-]/gu, "");
  if (!/^\d+$/u.test(digits) || ![8, 12, 13, 14].includes(digits.length)) {
    throw new TypeError(`${field} must contain 8, 12, 13 or 14 digits`);
  }
  const body = digits.slice(0, -1);
  let sum = 0;
  for (let index2 = 0; index2 < body.length; index2 += 1) {
    const distanceFromRight = body.length - index2 - 1;
    sum += Number(body[index2]) * (distanceFromRight % 2 === 0 ? 3 : 1);
  }
  const checkDigit = (10 - sum % 10) % 10;
  if (checkDigit !== Number(digits.at(-1))) {
    throw new TypeError(`${field} has an invalid barcode check digit`);
  }
  return digits;
}
__name(validateBarcode, "validateBarcode");
function normalizeIdentifiers(input) {
  const raw = input.identifiers ?? {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TypeError("identifiers must be an object");
  }
  const identifiers = {};
  for (const field of IDENTIFIER_FIELDS) {
    const rawValue = raw[field] ?? input[field];
    if (rawValue === void 0 || rawValue === null) continue;
    const value = BARCODE_FIELDS.has(field) ? validateBarcode(rawValue, `identifiers.${field}`) : scalar(rawValue, `identifiers.${field}`);
    if (value !== void 0) identifiers[field] = String(value).trim();
  }
  const unknown = Object.keys(raw).filter((key) => !IDENTIFIER_FIELDS.includes(key));
  if (unknown.length) throw new TypeError(`Unsupported identifiers: ${unknown.join(", ")}`);
  return Object.keys(identifiers).length ? Object.freeze(identifiers) : void 0;
}
__name(normalizeIdentifiers, "normalizeIdentifiers");
function normalizeVariant(input) {
  const raw = input.variant ?? input.variantAttributes ?? {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TypeError("variant must be an object");
  }
  const variant = {};
  for (const field of VARIANT_FIELDS) {
    const value = scalar(raw[field], `variant.${field}`);
    if (value !== void 0) variant[field] = value;
  }
  const unknown = Object.keys(raw).filter((key) => !VARIANT_FIELDS.includes(key));
  if (unknown.length) throw new TypeError(`Unsupported variant fields: ${unknown.join(", ")}`);
  return Object.keys(variant).length ? Object.freeze(variant) : void 0;
}
__name(normalizeVariant, "normalizeVariant");
function normalizeCatalogIdentity(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("Catalog identity input must be an object");
  }
  const brand = optionalText(input.brand, "brand");
  const model = optionalText(input.model, "model");
  const rawAliases = input.aliases ?? [];
  if (!Array.isArray(rawAliases) || rawAliases.length > MAX_ALIASES || rawAliases.some((alias) => typeof alias !== "string" || !alias.trim())) {
    throw new TypeError(`aliases must be an array of at most ${MAX_ALIASES} non-empty strings`);
  }
  const aliases = [...new Set(rawAliases.map((alias) => alias.trim()))];
  const identifiers = normalizeIdentifiers(input);
  const variant = normalizeVariant(input);
  const market = optionalText(input.market ?? input.region, "market");
  const condition = optionalText(input.condition, "condition");
  return {
    ...brand ? { brand } : {},
    ...model ? { model } : {},
    ...aliases.length ? { aliases: Object.freeze(aliases) } : {},
    ...identifiers ? { identifiers } : {},
    ...variant ? { variant } : {},
    ...market ? { market } : {},
    ...condition ? { condition } : {}
  };
}
__name(normalizeCatalogIdentity, "normalizeCatalogIdentity");

// src/domains/fragrance/adapter.js
var PRODUCT_TYPES = /* @__PURE__ */ new Set([
  "perfume",
  "body_mist",
  "body_spray",
  "traditional_attar",
  "concentrated_perfume_oil",
  "attar_labelled_perfume_oil",
  "body_oil",
  "lotion_cream",
  "decant",
  "manufacturer_sample",
  "travel_spray",
  // Legacy values remain readable; new catalog entries should use explicit types above.
  "attar_oil",
  "body_lotion"
]);
var PERFUME_CONCENTRATION_TYPES = /* @__PURE__ */ new Set(["perfume", "decant", "manufacturer_sample", "travel_spray"]);
var INTENSITY_LEVELS = /* @__PURE__ */ new Set(["soft", "moderate", "strong", "very_strong"]);
var PROJECTION_LEVELS = /* @__PURE__ */ new Set(["close", "moderate", "strong", "very_strong"]);
var SILLAGE_LEVELS = /* @__PURE__ */ new Set(["low", "moderate", "strong", "very_strong"]);
var CONCENTRATIONS = /* @__PURE__ */ new Set(["extrait", "parfum", "edp", "edt", "edc", "not_applicable"]);
var SCORE_FIELDS = /* @__PURE__ */ new Set([
  "sillageScore",
  "versatilityScore",
  "climateSuitabilityScore",
  "occasionFitScore",
  "projectionBalanceScore",
  "projectionDiscretionScore",
  "freshnessScore",
  "sweetnessBalanceScore",
  "scentComplexityScore"
]);
var POSITIVE_FIELDS = /* @__PURE__ */ new Set([
  "volumeMl",
  "longevityHours",
  "longevityMinHours",
  "longevityMaxHours",
  "projectionDurationMinHours",
  "projectionDurationMaxHours",
  "projectionMeters",
  "priceUSD",
  "priceNIO"
]);
var LIST_FIELDS = /* @__PURE__ */ new Set(["scentFamilies", "topNotes", "middleNotes", "baseNotes", "accords"]);
function normalizeVolume(value) {
  if (value === void 0 || value === null) return void 0;
  if (typeof value === "number") return value;
  if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.value !== "number" || !Number.isFinite(value.value) || typeof value.unit !== "string") throw new TypeError("volume must be a finite number or { value, unit }");
  const unit = value.unit.trim().toLowerCase();
  if (unit === "ml") return value.value;
  if (["l", "liter", "litre"].includes(unit)) return value.value * 1e3;
  throw new TypeError("volume unit must be mL or L");
}
__name(normalizeVolume, "normalizeVolume");
function normalizeHourRange(range, fieldName) {
  if (range === void 0 || range === null) return {};
  if (!range || typeof range !== "object" || Array.isArray(range) || typeof range.min !== "number" || typeof range.max !== "number" || !Number.isFinite(range.min) || !Number.isFinite(range.max) || range.min <= 0 || range.max <= range.min) {
    throw new TypeError(fieldName + " must contain positive finite min/max hours with max >= min, with a positive interval width");
  }
  return { min: range.min, max: range.max };
}
__name(normalizeHourRange, "normalizeHourRange");
function normalizeLevel(value, field, allowed) {
  if (value === void 0 || value === null) return void 0;
  if (typeof value !== "string" || !allowed.has(value.trim().toLowerCase())) {
    throw new TypeError(field + " must be one of: " + [...allowed].join(", "));
  }
  return value.trim().toLowerCase();
}
__name(normalizeLevel, "normalizeLevel");
function normalizeList(value, field) {
  if (value === void 0 || value === null) return void 0;
  const items = Array.isArray(value) ? value : [value];
  if (items.some((item) => typeof item !== "string" || !item.trim())) throw new TypeError(`${field} must contain only non-empty strings`);
  return [...new Set(items.map((item) => item.trim()))];
}
__name(normalizeList, "normalizeList");
function normalizeFragranceProduct(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Fragrance product must be an object");
  const id = typeof input.id === "string" && input.id.trim() ? input.id.trim() : null;
  const name = typeof input.name === "string" && input.name.trim() ? input.name.trim() : null;
  if (!id || !name) throw new TypeError("Fragrance product requires id and name");
  const productType = String(input.productType ?? "").trim().toLowerCase();
  if (!PRODUCT_TYPES.has(productType)) throw new TypeError("productType must be a supported explicit fragrance format");
  if (input.domain !== void 0 && input.domain !== DOMAINS.FRAGRANCE) throw new TypeError("Fragrance adapter cannot normalize another domain");
  if (!input.attributes || typeof input.attributes !== "object" || Array.isArray(input.attributes)) throw new TypeError("Fragrance product attributes must be an object");
  const attributes = { ...input.attributes };
  if (attributes.volume !== void 0 && attributes.volumeMl !== void 0) throw new TypeError("Provide either volumeMl or volume with a unit, not both");
  if (attributes.volume !== void 0) attributes.volumeMl = normalizeVolume(attributes.volume);
  delete attributes.volume;
  if (attributes.longevityRange !== void 0) {
    if (attributes.longevityMinHours !== void 0 || attributes.longevityMaxHours !== void 0) {
      throw new TypeError("Provide either longevityRange or longevityMinHours/longevityMaxHours");
    }
    const range = normalizeHourRange(attributes.longevityRange, "longevityRange");
    attributes.longevityMinHours = range.min;
    attributes.longevityMaxHours = range.max;
  }
  delete attributes.longevityRange;
  if (attributes.projectionDurationRange !== void 0) {
    if (attributes.projectionDurationMinHours !== void 0 || attributes.projectionDurationMaxHours !== void 0) {
      throw new TypeError("Provide either projectionDurationRange or projectionDurationMinHours/projectionDurationMaxHours");
    }
    const range = normalizeHourRange(attributes.projectionDurationRange, "projectionDurationRange");
    attributes.projectionDurationMinHours = range.min;
    attributes.projectionDurationMaxHours = range.max;
  }
  delete attributes.projectionDurationRange;
  if (attributes.concentration !== void 0) {
    const concentration = String(attributes.concentration).trim().toLowerCase();
    if (!CONCENTRATIONS.has(concentration)) throw new TypeError("Unsupported fragrance concentration");
    if (!PERFUME_CONCENTRATION_TYPES.has(productType) && concentration !== "not_applicable") {
      throw new TypeError("Body mist, body spray, attar/oil and body lotion must not inherit perfume concentration");
    }
    attributes.concentration = concentration;
  }
  for (const field of POSITIVE_FIELDS) {
    const value = attributes[field];
    if (value === void 0 || value === null) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || ["volumeMl", "priceUSD", "priceNIO"].includes(field) && value === 0) {
      throw new TypeError(`${field} must be a valid non-negative number`);
    }
  }
  for (const [minField, maxField, label] of [
    ["longevityMinHours", "longevityMaxHours", "longevityRange"],
    ["projectionDurationMinHours", "projectionDurationMaxHours", "projectionDurationRange"]
  ]) {
    const hasMin = attributes[minField] !== void 0 && attributes[minField] !== null;
    const hasMax = attributes[maxField] !== void 0 && attributes[maxField] !== null;
    if (hasMin !== hasMax) throw new TypeError(label + " requires both minimum and maximum bounds");
    if (hasMin && attributes[minField] <= 0) {
      throw new TypeError(label + " minimum must be greater than zero");
    }
    if (hasMin && attributes[maxField] <= attributes[minField]) {
      throw new TypeError(label + " maximum must be greater than its minimum");
    }
  }
  if (attributes.intensityLevel !== void 0) {
    attributes.intensityLevel = normalizeLevel(attributes.intensityLevel, "intensityLevel", INTENSITY_LEVELS);
  }
  if (attributes.projectionLevel !== void 0) {
    attributes.projectionLevel = normalizeLevel(attributes.projectionLevel, "projectionLevel", PROJECTION_LEVELS);
  }
  if (attributes.sillageLevel !== void 0) {
    attributes.sillageLevel = normalizeLevel(attributes.sillageLevel, "sillageLevel", SILLAGE_LEVELS);
  }
  if (attributes.parentFragranceId !== void 0) {
    if (typeof attributes.parentFragranceId !== "string" || !attributes.parentFragranceId.trim()) {
      throw new TypeError("parentFragranceId must be a non-empty string");
    }
    attributes.parentFragranceId = attributes.parentFragranceId.trim();
  }
  if (productType === "decant") {
    if (!attributes.parentFragranceId) {
      throw new TypeError("A decant must reference its canonical parentFragranceId");
    }
    if (!(attributes.volumeMl > 0)) {
      throw new TypeError("A decant must specify a positive volumeMl");
    }
  }
  for (const field of SCORE_FIELDS) {
    const value = attributes[field];
    if (value === void 0 || value === null) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) throw new TypeError(`${field} must be between 0 and 100`);
  }
  for (const field of LIST_FIELDS) {
    if (attributes[field] !== void 0) attributes[field] = normalizeList(attributes[field], field);
  }
  return Object.freeze({
    id,
    name,
    domain: DOMAINS.FRAGRANCE,
    productType,
    ...normalizeCatalogIdentity(input),
    attributes: cloneAndFreeze(attributes),
    evidenceIds: normalizeEvidenceIds(input.evidenceIds, "Fragrance evidenceIds")
  });
}
__name(normalizeFragranceProduct, "normalizeFragranceProduct");
var FRAGRANCE_PRODUCT_TYPES = Object.freeze([...PRODUCT_TYPES]);
var FRAGRANCE_CONCENTRATIONS = Object.freeze([...CONCENTRATIONS]);

// src/domains/technology/adapter.js
var DEVICE_TYPES = /* @__PURE__ */ new Set([
  "smartphone",
  "tablet",
  "laptop",
  "desktop",
  "workstation",
  "console",
  "handheld_console",
  "television",
  "monitor",
  "projector",
  "smartwatch",
  "fitness_tracker",
  "headphones",
  "earbuds",
  "speaker",
  "camera",
  "router",
  "network_device",
  "printer",
  "accessory",
  "other"
]);
var SCORE_FIELDS2 = /* @__PURE__ */ new Set([
  "performanceScore",
  "cameraScore",
  "videoScore",
  "displayScore",
  "gamingScore",
  "productivityScore",
  "portabilityScore",
  "thermalStabilityScore",
  "efficiencyScore",
  "buildQualityScore",
  "audioScore",
  "connectivityScore",
  "repairabilityScore",
  "valueScore"
]);
var POSITIVE_FIELDS2 = /* @__PURE__ */ new Set([
  "ramGB",
  "storageGB",
  "batteryCapacityMah",
  "batteryCapacityWh",
  "batteryLifeHours",
  "displaySizeInches",
  "refreshRateHz",
  "displayBrightnessNits",
  "chargingPowerW",
  "weightGrams",
  "softwareSupportYears",
  "priceUSD",
  "priceNIO",
  "cpuCores",
  "gpuComputeUnits",
  "cameraMegapixels",
  "videoResolutionMP",
  "maxVideoFPS",
  "speakerPowerW",
  "wirelessRangeMeters",
  "portsCount",
  "fanCount",
  "memoryBandwidthGBs",
  "ssdReadMBps",
  "ssdWriteMBps"
]);
var STRING_FIELDS = /* @__PURE__ */ new Set([
  "processor",
  "chipset",
  "cpuModel",
  "gpu",
  "gpuModel",
  "operatingSystem",
  "displayTechnology",
  "displayResolution",
  "aspectRatio",
  "panelType",
  "cameraSystem",
  "frontCamera",
  "rearCamera",
  "audioCodec",
  "bluetoothVersion",
  "wifiStandard",
  "networkGeneration",
  "waterResistance",
  "buildMaterial",
  "keyboardType",
  "stylusType",
  "storageType",
  "memoryType",
  "powerSupply",
  "portsDescription",
  "manufacturerModel",
  "modelNumber"
]);
var STRING_ARRAY_FIELDS = /* @__PURE__ */ new Set([
  "networkBands",
  "connectivity",
  "ports",
  "hdrFormats",
  "audioCodecs",
  "supportedPlatforms",
  "compatibleDevices",
  "cameraFeatures",
  "simTypes",
  "wirelessStandards",
  "supportedResolutions",
  "colors"
]);
var BOOLEAN_FIELDS = /* @__PURE__ */ new Set([
  "has5G",
  "expandableStorage",
  "stylusSupport",
  "keyboardSupport",
  "touchscreen",
  "removableBattery",
  "rayTracing",
  "variableRefreshRate",
  "hasWebcam",
  "hasMicrophone",
  "hasNoiseCancellation",
  "waterResistant",
  "supportsWirelessCharging",
  "supportsExternalGPU"
]);
function quantity(value, field, units, factor) {
  if (value === void 0 || value === null) return void 0;
  if (typeof value === "number") return value;
  if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.value !== "number" || !Number.isFinite(value.value) || typeof value.unit !== "string") {
    throw new TypeError(`${field} must be a finite number or { value, unit }`);
  }
  const unit = value.unit.trim().toLowerCase();
  if (!Object.hasOwn(factor, unit) || !units.includes(unit)) {
    throw new TypeError(`${field} unit must be one of: ${units.join(", ")}`);
  }
  return value.value * factor[unit];
}
__name(quantity, "quantity");
function assertAliasChoice(attributes, canonical, aliases) {
  const present = aliases.filter((alias) => attributes[alias] !== void 0 && attributes[alias] !== null);
  if (attributes[canonical] !== void 0 && present.length > 0) {
    throw new TypeError(`Provide either ${canonical} or its unit-aware alias, not both`);
  }
  if (present.length > 1) throw new TypeError(`Provide only one alias for ${canonical}`);
}
__name(assertAliasChoice, "assertAliasChoice");
function normalizeUnits(input) {
  const attributes = { ...input };
  const aliases = [
    ["ramGB", "ram"],
    ["storageGB", "storage"],
    ["batteryCapacityMah", "batteryCapacity"],
    ["batteryCapacityWh", "batteryCapacity"],
    ["displaySizeInches", "displaySize"],
    ["weightGrams", "weight"],
    ["refreshRateHz", "refreshRate"],
    ["displayBrightnessNits", "brightness"],
    ["chargingPowerW", "chargingPower"]
  ];
  for (const [canonical, alias] of aliases) assertAliasChoice(attributes, canonical, [alias]);
  if (attributes.ram !== void 0) attributes.ramGB = quantity(attributes.ram, "ram", ["gb"], { gb: 1 });
  if (attributes.storage !== void 0) attributes.storageGB = quantity(attributes.storage, "storage", ["gb", "tb"], { gb: 1, tb: 1024 });
  if (attributes.batteryCapacity !== void 0) {
    const raw = attributes.batteryCapacity;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new TypeError("batteryCapacity must include a value and an explicit unit");
    }
    const unit = String(raw.unit).trim().toLowerCase();
    if (unit === "mah") attributes.batteryCapacityMah = quantity(raw, "batteryCapacity", ["mah"], { mah: 1 });
    else if (unit === "wh") attributes.batteryCapacityWh = quantity(raw, "batteryCapacity", ["wh"], { wh: 1 });
    else throw new TypeError("batteryCapacity unit must be mAh or Wh");
  }
  if (attributes.displaySize !== void 0) attributes.displaySizeInches = quantity(attributes.displaySize, "displaySize", ["in", "inch", "inches", "cm"], { in: 1, inch: 1, inches: 1, cm: 1 / 2.54 });
  if (attributes.weight !== void 0) attributes.weightGrams = quantity(attributes.weight, "weight", ["g", "kg"], { g: 1, kg: 1e3 });
  if (attributes.refreshRate !== void 0) attributes.refreshRateHz = quantity(attributes.refreshRate, "refreshRate", ["hz"], { hz: 1 });
  if (attributes.brightness !== void 0) attributes.displayBrightnessNits = quantity(attributes.brightness, "brightness", ["nit", "nits"], { nit: 1, nits: 1 });
  if (attributes.chargingPower !== void 0) attributes.chargingPowerW = quantity(attributes.chargingPower, "chargingPower", ["w"], { w: 1 });
  for (const alias of ["ram", "storage", "batteryCapacity", "displaySize", "weight", "refreshRate", "brightness", "chargingPower"]) delete attributes[alias];
  return attributes;
}
__name(normalizeUnits, "normalizeUnits");
function validateAttributeTypes(attributes) {
  for (const field of STRING_FIELDS) {
    const value = attributes[field];
    if (value !== void 0 && value !== null && (typeof value !== "string" || !value.trim())) {
      throw new TypeError(`${field} must be a non-empty string`);
    }
  }
  for (const field of STRING_ARRAY_FIELDS) {
    const value = attributes[field];
    if (value !== void 0 && (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim()))) {
      throw new TypeError(`${field} must be an array of non-empty strings`);
    }
  }
  for (const field of BOOLEAN_FIELDS) {
    const value = attributes[field];
    if (value !== void 0 && typeof value !== "boolean") throw new TypeError(`${field} must be a boolean`);
  }
}
__name(validateAttributeTypes, "validateAttributeTypes");
function normalizeTechnologyProduct(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Technology product must be an object");
  const id = typeof input.id === "string" && input.id.trim() ? input.id.trim() : null;
  const name = typeof input.name === "string" && input.name.trim() ? input.name.trim() : null;
  if (!id || !name) throw new TypeError("Technology product requires id and name");
  const deviceType = String(input.deviceType ?? "").trim().toLowerCase();
  if (!DEVICE_TYPES.has(deviceType)) throw new TypeError("deviceType is not supported");
  if (input.domain !== void 0 && input.domain !== DOMAINS.TECHNOLOGY) throw new TypeError("Technology adapter cannot normalize another domain");
  if (!input.attributes || typeof input.attributes !== "object" || Array.isArray(input.attributes)) throw new TypeError("Technology product attributes must be an object");
  const attributes = normalizeUnits(input.attributes);
  validateAttributeTypes(attributes);
  for (const field of POSITIVE_FIELDS2) {
    const value = attributes[field];
    if (value === void 0 || value === null) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new TypeError(`${field} must be a positive finite number`);
  }
  for (const field of SCORE_FIELDS2) {
    const value = attributes[field];
    if (value === void 0 || value === null) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) throw new TypeError(`${field} must be between 0 and 100`);
  }
  return Object.freeze({
    id,
    name,
    domain: DOMAINS.TECHNOLOGY,
    deviceType,
    ...normalizeCatalogIdentity(input),
    attributes: cloneAndFreeze(attributes),
    evidenceIds: normalizeEvidenceIds(input.evidenceIds, "Technology evidenceIds")
  });
}
__name(normalizeTechnologyProduct, "normalizeTechnologyProduct");
var TECHNOLOGY_DEVICE_TYPES = Object.freeze([...DEVICE_TYPES]);

// src/knowledge/migrations.js
function normalizeCatalogProduct(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("Catalog product must be an object");
  }
  if (input.domain === DOMAINS.FRAGRANCE) return normalizeFragranceProduct(input);
  if (input.domain === DOMAINS.TECHNOLOGY) return normalizeTechnologyProduct(input);
  throw new TypeError("Catalog product domain is unsupported");
}
__name(normalizeCatalogProduct, "normalizeCatalogProduct");

// src/domains/fragrance/library.js
var SCENTO_DATASET = Object.freeze({
  title: "Scento Perfume Database",
  publisher: "Scento",
  version: "2026.10.29",
  snapshotDate: "2026-10-29",
  observedAt: "2026-10-29T00:00:00.000Z",
  license: "CC BY 4.0",
  licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
  sourceUrl: "https://www.scento.com/perfume-database",
  repositoryUrl: "https://github.com/Scento-com/perfume-dataset",
  attribution: "Scento \u2014 https://www.scento.com/perfume-database"
});
var CONCENTRATION_MAP = Object.freeze({
  "eau-de-parfum": "edp",
  "eau-de-toilette": "edt",
  "eau-de-cologne": "edc",
  "extrait": "extrait",
  "parfum": "parfum"
});
var SOURCE_ONLY_FIELDS = /* @__PURE__ */ new Set([
  "sourceUrl",
  "sourceDataset",
  "sourceDatasetVersion",
  "sourceLicense",
  "sourceAttribution"
]);
function requireText2(value, field) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(field + " must be a non-empty string");
  }
  return value.trim();
}
__name(requireText2, "requireText");
function parseCsvRecords(input) {
  if (typeof input !== "string" || input.length === 0) {
    throw new TypeError("CSV input must be a non-empty string");
  }
  const source = input.charCodeAt(0) === 65279 ? input.slice(1) : input;
  const rows = [];
  let row = [];
  let value = "";
  let quoted = false;
  for (let index2 = 0; index2 < source.length; index2 += 1) {
    const character = source[index2];
    if (quoted) {
      if (character === '"' && source[index2 + 1] === '"') {
        value += '"';
        index2 += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        value += character;
      }
      continue;
    }
    if (character === '"') {
      if (value.length !== 0) {
        throw new TypeError("Malformed CSV: quote inside an unquoted field");
      }
      quoted = true;
    } else if (character === ",") {
      row.push(value);
      value = "";
    } else if (character === "\n") {
      row.push(value.replace(/\r$/u, ""));
      rows.push(row);
      row = [];
      value = "";
    } else {
      value += character;
    }
  }
  if (quoted) throw new TypeError("Malformed CSV: unterminated quoted field");
  if (value.length > 0 || row.length > 0) {
    row.push(value.replace(/\r$/u, ""));
    rows.push(row);
  }
  const headers = rows.shift();
  if (!headers || headers.length === 0) throw new TypeError("CSV header is missing");
  const normalizedHeaders = headers.map((header) => header.trim());
  if (normalizedHeaders.some((header) => !header)) throw new TypeError("CSV contains an empty header");
  if (new Set(normalizedHeaders).size !== normalizedHeaders.length) {
    throw new TypeError("CSV contains duplicate headers");
  }
  return rows.filter((record) => record.some((field) => field !== "")).map((record, rowIndex) => {
    if (record.length > normalizedHeaders.length) {
      throw new TypeError("CSV row " + (rowIndex + 2) + " has more values than headers");
    }
    return Object.fromEntries(normalizedHeaders.map((header, columnIndex) => [
      header,
      record[columnIndex] ?? ""
    ]));
  });
}
__name(parseCsvRecords, "parseCsvRecords");
function splitList(value) {
  if (typeof value !== "string" || !value.trim()) return [];
  return [...new Set(value.split(";").map((item) => item.trim()).filter(Boolean))];
}
__name(splitList, "splitList");
function optionalInteger(value, field) {
  if (value === void 0 || value === null || value === "") return void 0;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new TypeError(field + " must be an integer when supplied");
  return parsed;
}
__name(optionalInteger, "optionalInteger");
function optionalText2(value) {
  return typeof value === "string" && value.trim() ? value.trim() : void 0;
}
__name(optionalText2, "optionalText");
function mapConcentration(rawValue) {
  const raw = optionalText2(rawValue);
  if (!raw) return void 0;
  const key = raw.toLowerCase().replace(/[\s_]+/gu, "-");
  return CONCENTRATION_MAP[key];
}
__name(mapConcentration, "mapConcentration");
function normalizePerfumeRow(row, evidenceStore) {
  const sourceId = requireText2(row.id, "perfume.id");
  const name = requireText2(row.name, "perfume.name");
  const house = requireText2(row.house, "perfume.house");
  const sourceUrl = requireText2(row.url, "perfume.url");
  let parsedUrl;
  try {
    parsedUrl = new URL(sourceUrl);
  } catch {
    throw new TypeError("perfume.url must be a valid HTTP(S) URL");
  }
  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    throw new TypeError("perfume.url must be a valid HTTP(S) URL");
  }
  const attributes = {};
  const put = /* @__PURE__ */ __name((field, value) => {
    if (value !== void 0 && value !== null && value !== "") attributes[field] = value;
  }, "put");
  const rawConcentration = optionalText2(row.concentration);
  const concentration = mapConcentration(rawConcentration);
  put("concentration", concentration);
  put("concentrationLabel", rawConcentration);
  put("releaseYear", optionalInteger(row.year, "perfume.year"));
  put("houseId", optionalText2(row.house_id));
  const perfumers = splitList(row.perfumers);
  const families = [
    optionalText2(row.family),
    optionalText2(row.secondary_family)
  ].filter(Boolean);
  const characterTraits = splitList(row.character);
  const seasons = splitList(row.seasons);
  const timesOfDay = splitList(row.times_of_day);
  const topNotes = splitList(row.top_notes);
  const middleNotes = splitList(row.heart_notes);
  const baseNotes = splitList(row.base_notes);
  const allNotes = splitList(row.notes);
  if (perfumers.length) put("perfumers", perfumers);
  if (families.length) {
    put("scentFamilies", families);
    put("primaryScentFamily", families[0]);
    if (families[1]) put("secondaryScentFamily", families[1]);
    put("scentFamilySystem", "Scento 14-family classification");
  }
  if (characterTraits.length) put("characterTraits", characterTraits);
  if (seasons.length) put("seasons", seasons);
  if (timesOfDay.length) put("timesOfDay", timesOfDay);
  if (topNotes.length) put("topNotes", topNotes);
  if (middleNotes.length) put("middleNotes", middleNotes);
  if (baseNotes.length) put("baseNotes", baseNotes);
  if (allNotes.length) put("allNotes", allNotes);
  put("description", optionalText2(row.description));
  put("sourcePopularityRank", optionalInteger(row.popularity_rank, "perfume.popularity_rank"));
  put("sourceUrl", parsedUrl.href);
  put("sourceDataset", SCENTO_DATASET.title);
  put("sourceDatasetVersion", SCENTO_DATASET.version);
  put("sourceLicense", SCENTO_DATASET.license);
  put("sourceAttribution", SCENTO_DATASET.attribution);
  const evidenceIds = {};
  if (evidenceStore) {
    for (const [field, value] of Object.entries(attributes)) {
      if (SOURCE_ONLY_FIELDS.has(field) || field === "scentFamilySystem") continue;
      const evidenceId = "scento-2026-10-29:" + sourceId + ":" + field;
      evidenceStore.add({
        id: evidenceId,
        domain: "fragrance",
        subjectId: "scento:" + sourceId,
        field,
        value,
        status: EVIDENCE_STATUSES.REPORTED,
        confidence: 0.75,
        source: {
          name: "Scento Perfume Database (2026-10-29)",
          url: parsedUrl.href,
          type: SOURCE_TYPES.DATABASE,
          license: SCENTO_DATASET.license,
          attribution: SCENTO_DATASET.attribution
        },
        observedAt: SCENTO_DATASET.observedAt,
        note: "Imported from the dated Scento snapshot. JBAE has not independently re-checked this claim; retain as reported until cross-checked."
      });
      evidenceIds[field] = [evidenceId];
    }
  }
  return normalizeFragranceProduct({
    id: "scento:" + sourceId,
    domain: "fragrance",
    name,
    brand: house,
    model: name,
    productType: "perfume",
    variant: {
      productType: "perfume",
      ...rawConcentration ? { concentration: rawConcentration } : {}
    },
    attributes,
    evidenceIds
  });
}
__name(normalizePerfumeRow, "normalizePerfumeRow");
function mapHouseRow(row) {
  const founded = optionalInteger(row.founded, "house.founded");
  const perfumeCount = optionalInteger(row.perfume_count, "house.perfume_count");
  return Object.freeze({
    id: requireText2(row.id, "house.id"),
    name: requireText2(row.name, "house.name"),
    ...optionalText2(row.country) ? { country: row.country.trim() } : {},
    ...founded !== void 0 ? { founded } : {},
    ...optionalText2(row.type) ? { type: row.type.trim() } : {},
    ...optionalText2(row.portrait) ? { portrait: row.portrait.trim() } : {},
    ...perfumeCount !== void 0 ? { perfumeCount } : {},
    ...optionalText2(row.url) ? { sourceUrl: row.url.trim() } : {}
  });
}
__name(mapHouseRow, "mapHouseRow");
function mapMaterialRow(row) {
  return Object.freeze({
    id: requireText2(row.id, "material.id"),
    name: requireText2(row.name, "material.name"),
    aliases: Object.freeze(splitList(row.aliases)),
    ...optionalText2(row.material_family) ? { family: row.material_family.trim() } : {},
    ...optionalText2(row.origin) ? { origin: row.origin.trim() } : {},
    ...optionalText2(row.smell) ? { smell: row.smell.trim() } : {},
    ...optionalText2(row.url) ? { sourceUrl: row.url.trim() } : {}
  });
}
__name(mapMaterialRow, "mapMaterialRow");
function searchText(value) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/gu, "").toLowerCase().trim();
}
__name(searchText, "searchText");
function validateLimit(limit, defaultValue = 25) {
  const value = limit ?? defaultValue;
  if (!Number.isSafeInteger(value) || value < 1 || value > 200) {
    throw new TypeError("limit must be an integer between 1 and 200");
  }
  return value;
}
__name(validateLimit, "validateLimit");
function countDistribution(values, limit = 30) {
  const counts = /* @__PURE__ */ new Map();
  for (const rawValue of values) {
    const value = optionalText2(rawValue);
    if (!value) continue;
    const key = searchText(value);
    if (!key) continue;
    const current = counts.get(key);
    if (current) current.count += 1;
    else counts.set(key, { value, count: 1 });
  }
  return Object.freeze([...counts.values()].sort(
    (left, right) => right.count - left.count || left.value.localeCompare(right.value)
  ).slice(0, limit).map((item) => Object.freeze(item)));
}
__name(countDistribution, "countDistribution");
function buildCoverageReport(perfumes, houses, materials) {
  const fieldDefinitions = [
    { field: "releaseYear", label: "Release year", present: /* @__PURE__ */ __name((a) => Number.isSafeInteger(a.releaseYear), "present") },
    { field: "perfumers", label: "Perfumer credits", present: /* @__PURE__ */ __name((a) => Array.isArray(a.perfumers) && a.perfumers.length > 0, "present") },
    { field: "concentrationLabel", label: "Concentration label", present: /* @__PURE__ */ __name((a) => Boolean(a.concentrationLabel), "present") },
    { field: "scentFamilies", label: "Scent family", present: /* @__PURE__ */ __name((a) => Array.isArray(a.scentFamilies) && a.scentFamilies.length > 0, "present") },
    { field: "characterTraits", label: "Character traits", present: /* @__PURE__ */ __name((a) => Array.isArray(a.characterTraits) && a.characterTraits.length > 0, "present") },
    { field: "seasons", label: "Season tags", present: /* @__PURE__ */ __name((a) => Array.isArray(a.seasons) && a.seasons.length > 0, "present") },
    { field: "timesOfDay", label: "Time-of-day tags", present: /* @__PURE__ */ __name((a) => Array.isArray(a.timesOfDay) && a.timesOfDay.length > 0, "present") },
    { field: "topNotes", label: "Top notes", present: /* @__PURE__ */ __name((a) => Array.isArray(a.topNotes) && a.topNotes.length > 0, "present") },
    { field: "middleNotes", label: "Heart notes", present: /* @__PURE__ */ __name((a) => Array.isArray(a.middleNotes) && a.middleNotes.length > 0, "present") },
    { field: "baseNotes", label: "Base notes", present: /* @__PURE__ */ __name((a) => Array.isArray(a.baseNotes) && a.baseNotes.length > 0, "present") },
    { field: "allNotes", label: "All-notes list", present: /* @__PURE__ */ __name((a) => Array.isArray(a.allNotes) && a.allNotes.length > 0, "present") },
    { field: "description", label: "Description", present: /* @__PURE__ */ __name((a) => Boolean(a.description), "present") }
  ];
  const total = perfumes.length;
  const fieldCoverage = Object.freeze(fieldDefinitions.map(({ field, label, present }) => {
    const presentCount = perfumes.reduce((count, product) => count + (present(product.attributes) ? 1 : 0), 0);
    return Object.freeze({
      field,
      label,
      present: presentCount,
      missing: total - presentCount,
      coveragePercent: total === 0 ? 0 : Math.round(presentCount / total * 1e3) / 10
    });
  }));
  const completePyramids = perfumes.filter(
    (item) => item.attributes.topNotes?.length && item.attributes.middleNotes?.length && item.attributes.baseNotes?.length
  ).length;
  const noteValues = perfumes.flatMap((item) => {
    const notes = [
      ...item.attributes.topNotes ?? [],
      ...item.attributes.middleNotes ?? [],
      ...item.attributes.baseNotes ?? []
    ];
    return [...new Map(notes.map((note) => [searchText(note), note]).filter(([key]) => key)).values()];
  });
  const report = {
    schemaVersion: 1,
    dataset: Object.freeze({
      title: SCENTO_DATASET.title,
      version: SCENTO_DATASET.version,
      snapshotDate: SCENTO_DATASET.snapshotDate,
      license: SCENTO_DATASET.license,
      sourceUrl: SCENTO_DATASET.sourceUrl,
      repositoryUrl: SCENTO_DATASET.repositoryUrl
    }),
    totals: Object.freeze({
      perfumes: total,
      houses: houses.length,
      materials: materials.length
    }),
    notePyramid: Object.freeze({
      complete: completePyramids,
      incompleteOrMissing: total - completePyramids,
      coveragePercent: total === 0 ? 0 : Math.round(completePyramids / total * 1e3) / 10
    }),
    fieldCoverage,
    distributions: Object.freeze({
      concentrations: countDistribution(perfumes.map((item) => item.attributes.concentrationLabel), 20),
      primaryFamilies: countDistribution(perfumes.map((item) => item.attributes.primaryScentFamily), 20),
      secondaryFamilies: countDistribution(perfumes.map((item) => item.attributes.secondaryScentFamily), 20),
      houses: countDistribution(perfumes.map((item) => item.brand), 30),
      mostCommonNotes: countDistribution(noteValues, 30)
    }),
    interpretation: "Coverage measures source-field presence only. It does not measure factual accuracy, quality, performance or independent verification."
  };
  return Object.freeze(report);
}
__name(buildCoverageReport, "buildCoverageReport");
function createSearchableLibrary(perfumes, houses, materials) {
  const houseById = new Map(houses.map((house) => [house.id, house]));
  const perfumeById = new Map(perfumes.map((perfume) => [perfume.id, perfume]));
  function searchPerfumes({ query, house, family, note, concentration, limit } = {}) {
    const q = searchText(query);
    const houseQuery = searchText(house);
    const familyQuery = searchText(family);
    const noteQuery = searchText(note);
    const concentrationQuery = searchText(concentration);
    const max = validateLimit(limit);
    const matches = perfumes.filter((perfume) => {
      const attributes = perfume.attributes;
      const notes = attributes.allNotes ?? [];
      const families = attributes.scentFamilies ?? [];
      const queryFields = [
        perfume.name,
        perfume.brand,
        perfume.model,
        attributes.description,
        ...families,
        ...notes,
        ...attributes.characterTraits ?? [],
        ...attributes.perfumers ?? []
      ];
      if (q && !queryFields.some((value) => searchText(value).includes(q))) return false;
      if (houseQuery && !searchText(perfume.brand).includes(houseQuery)) return false;
      if (familyQuery && !families.some((value) => searchText(value).includes(familyQuery))) return false;
      if (noteQuery && !notes.some((value) => searchText(value).includes(noteQuery))) return false;
      if (concentrationQuery && !searchText(attributes.concentration).includes(concentrationQuery) && !searchText(attributes.concentrationLabel).includes(concentrationQuery)) return false;
      return true;
    });
    matches.sort((left, right) => {
      const leftRank = left.attributes.sourcePopularityRank ?? Number.MAX_SAFE_INTEGER;
      const rightRank = right.attributes.sourcePopularityRank ?? Number.MAX_SAFE_INTEGER;
      return leftRank - rightRank || left.name.localeCompare(right.name);
    });
    return Object.freeze(matches.slice(0, max));
  }
  __name(searchPerfumes, "searchPerfumes");
  function searchHouses({ query, country, limit } = {}) {
    const q = searchText(query);
    const c = searchText(country);
    const max = validateLimit(limit);
    return Object.freeze(houses.filter(
      (house) => (!q || searchText([house.name, house.type, house.portrait].join(" ")).includes(q)) && (!c || searchText(house.country).includes(c))
    ).slice(0, max));
  }
  __name(searchHouses, "searchHouses");
  function searchMaterials({ query, family, origin, limit } = {}) {
    const q = searchText(query);
    const f = searchText(family);
    const o = searchText(origin);
    const max = validateLimit(limit);
    return Object.freeze(materials.filter(
      (material) => (!q || searchText([material.name, material.smell, ...material.aliases].join(" ")).includes(q)) && (!f || searchText(material.family).includes(f)) && (!o || searchText(material.origin).includes(o))
    ).slice(0, max));
  }
  __name(searchMaterials, "searchMaterials");
  function compareSetOverlap(leftValues, rightValues) {
    const left = new Map(leftValues.map((value) => [searchText(value), value]).filter(([key]) => key));
    const right = new Set(rightValues.map(searchText).filter(Boolean));
    const union = /* @__PURE__ */ new Set([...left.keys(), ...right]);
    const sharedKeys = [...left.keys()].filter((key) => right.has(key));
    return {
      score: union.size === 0 ? 0 : sharedKeys.length / union.size,
      shared: sharedKeys.map((key) => left.get(key))
    };
  }
  __name(compareSetOverlap, "compareSetOverlap");
  function findSimilarPerfumes(idOrName, { limit } = {}) {
    const key = searchText(idOrName);
    if (!key) return Object.freeze([]);
    const source = perfumeById.get(idOrName) ?? perfumeById.get("scento:" + idOrName) ?? perfumes.find((item) => searchText(item.name) === key);
    if (!source) return Object.freeze([]);
    const max = validateLimit(limit, 10);
    const sourceAttributes = source.attributes;
    const sourceNotes = sourceAttributes.allNotes ?? [...sourceAttributes.topNotes ?? [], ...sourceAttributes.middleNotes ?? [], ...sourceAttributes.baseNotes ?? []];
    const dimensions = [
      { key: "notes", weight: 0.65, values: sourceNotes },
      { key: "families", weight: 0.2, values: sourceAttributes.scentFamilies ?? [] },
      { key: "character", weight: 0.1, values: sourceAttributes.characterTraits ?? [] },
      { key: "seasons", weight: 0.05, values: sourceAttributes.seasons ?? [] }
    ];
    const ranked = [];
    for (const candidate of perfumes) {
      if (candidate.id === source.id) continue;
      const candidateAttributes = candidate.attributes;
      const candidateNotes = candidateAttributes.allNotes ?? [...candidateAttributes.topNotes ?? [], ...candidateAttributes.middleNotes ?? [], ...candidateAttributes.baseNotes ?? []];
      const candidateValues = {
        notes: candidateNotes,
        families: candidateAttributes.scentFamilies ?? [],
        character: candidateAttributes.characterTraits ?? [],
        seasons: candidateAttributes.seasons ?? []
      };
      let weightedScore = 0;
      let availableWeight = 0;
      const shared = { notes: [], families: [], character: [], seasons: [] };
      for (const dimension of dimensions) {
        const otherValues = candidateValues[dimension.key];
        if (!dimension.values.length || !otherValues.length) continue;
        const overlap = compareSetOverlap(dimension.values, otherValues);
        weightedScore += overlap.score * dimension.weight;
        availableWeight += dimension.weight;
        shared[dimension.key] = overlap.shared;
      }
      const matchReasons = Object.entries(shared).filter(([, values]) => values.length > 0).map(([dimension]) => dimension);
      if (!availableWeight || !matchReasons.length) continue;
      ranked.push({
        product: candidate,
        similarityScore: Math.round(weightedScore / availableWeight * 100),
        sharedNotes: Object.freeze(shared.notes),
        sharedFamilies: Object.freeze(shared.families),
        sharedCharacterTraits: Object.freeze(shared.character),
        sharedSeasons: Object.freeze(shared.seasons),
        matchReasons: Object.freeze(matchReasons),
        method: "weighted-jaccard-v1",
        caveat: "Profile overlap is a discovery signal, not proof of smell equivalence, clone identity or equal performance."
      });
    }
    ranked.sort(
      (left, right) => right.similarityScore - left.similarityScore || (left.product.attributes.sourcePopularityRank ?? Number.MAX_SAFE_INTEGER) - (right.product.attributes.sourcePopularityRank ?? Number.MAX_SAFE_INTEGER) || left.product.name.localeCompare(right.product.name)
    );
    return Object.freeze(ranked.slice(0, max).map((item) => Object.freeze(item)));
  }
  __name(findSimilarPerfumes, "findSimilarPerfumes");
  return Object.freeze({
    coverageReport: buildCoverageReport(perfumes, houses, materials),
    metadata: Object.freeze({
      ...SCENTO_DATASET,
      perfumeCount: perfumes.length,
      houseCount: houses.length,
      materialCount: materials.length,
      perfumesWithCompleteNotePyramid: perfumes.filter(
        (item) => item.attributes.topNotes?.length && item.attributes.middleNotes?.length && item.attributes.baseNotes?.length
      ).length,
      perfumesWithoutConcentration: perfumes.filter(
        (item) => !item.attributes.concentrationLabel
      ).length,
      perfumesWithoutCompleteNotePyramid: perfumes.filter(
        (item) => !item.attributes.topNotes?.length || !item.attributes.middleNotes?.length || !item.attributes.baseNotes?.length
      ).length
    }),
    perfumes,
    houses,
    materials,
    findPerfume(idOrName) {
      const key = searchText(idOrName);
      if (!key) return null;
      const exact = perfumeById.get(idOrName) ?? perfumeById.get("scento:" + idOrName);
      if (exact) return exact;
      return perfumes.find((item) => searchText(item.name) === key) ?? null;
    },
    findHouse(idOrName) {
      const key = searchText(idOrName);
      if (!key) return null;
      const exact = houseById.get(idOrName);
      return exact ?? houses.find(
        (item) => searchText(item.name) === key || searchText(item.id) === key
      ) ?? null;
    },
    findMaterial(idOrName) {
      const key = searchText(idOrName);
      if (!key) return null;
      return materials.find(
        (item) => searchText(item.id) === key || searchText(item.name) === key || item.aliases.some((alias) => searchText(alias) === key)
      ) ?? null;
    },
    searchPerfumes,
    searchHouses,
    searchMaterials,
    findSimilarPerfumes
  });
}
__name(createSearchableLibrary, "createSearchableLibrary");
function buildLibrary({ perfumesCsv: perfumesCsv2, housesCsv: housesCsv2, materialsCsv: materialsCsv2, withEvidence }) {
  const perfumeRows = parseCsvRecords(perfumesCsv2);
  const houseRows = parseCsvRecords(housesCsv2);
  const materialRows = parseCsvRecords(materialsCsv2);
  const evidenceStore = withEvidence ? new EvidenceStore() : null;
  const products = perfumeRows.map((row) => normalizePerfumeRow(row, evidenceStore));
  const ids = /* @__PURE__ */ new Set();
  for (const product of products) {
    if (ids.has(product.id)) throw new Error("Duplicate Scento perfume ID: " + product.id);
    ids.add(product.id);
  }
  const houses = houseRows.map(mapHouseRow);
  const materials = materialRows.map(mapMaterialRow);
  if (new Set(houses.map((item) => item.id)).size !== houses.length) {
    throw new Error("Scento house catalog contains duplicate IDs");
  }
  if (new Set(materials.map((item) => item.id)).size !== materials.length) {
    throw new Error("Scento material catalog contains duplicate IDs");
  }
  return {
    library: createSearchableLibrary(products, houses, materials),
    evidence: evidenceStore
  };
}
__name(buildLibrary, "buildLibrary");
function createScentoFragranceLibrary(options = {}) {
  return buildLibrary({ ...options, withEvidence: false }).library;
}
__name(createScentoFragranceLibrary, "createScentoFragranceLibrary");

// src/core/product-matching.js
var UNIVERSAL_IDENTIFIERS = Object.freeze(["gtin", "ean", "upc"]);
var MANUFACTURER_IDENTIFIERS = Object.freeze(["mpn", "manufacturerSku", "modelNumber"]);
var VARIANT_FIELDS2 = Object.freeze([
  "ramGB",
  "storageGB",
  "color",
  "edition",
  "carrier",
  "network",
  "region",
  "condition",
  "finish",
  "concentration",
  "volumeMl",
  "formulation",
  "packaging"
]);
var CAPACITY_FACTORS = Object.freeze({ mb: 1 / 1024, gb: 1, tb: 1024 });
var VOLUME_FACTORS = Object.freeze({ ml: 1, l: 1e3 });
function normalizeText(value) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("en").replace(/\b\d+(?:\.\d+)?\s*(?:gb|tb|mb)\b/gu, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/gu, " ");
}
__name(normalizeText, "normalizeText");
function normalizeIdentifier(value) {
  return String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/gu, "");
}
__name(normalizeIdentifier, "normalizeIdentifier");
function canonicalBarcode(value) {
  if (value === void 0 || value === null || value === "") return null;
  if (typeof value !== "string") return null;
  let digits = value.replace(/[\s-]/gu, "");
  if (!/^\d+$/u.test(digits) || ![8, 12, 13, 14].includes(digits.length)) return null;
  const body = digits.slice(0, -1);
  let sum = 0;
  for (let index2 = 0; index2 < body.length; index2 += 1) {
    const distanceFromRight = body.length - index2 - 1;
    sum += Number(body[index2]) * (distanceFromRight % 2 === 0 ? 3 : 1);
  }
  if ((10 - sum % 10) % 10 !== Number(digits.at(-1))) return null;
  while (digits.length > 12 && digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}
__name(canonicalBarcode, "canonicalBarcode");
function collectUniversalIdentifiers(product) {
  return UNIVERSAL_IDENTIFIERS.flatMap((field) => {
    const raw = product.identifiers?.[field] ?? product[field];
    const canonical = canonicalBarcode(raw);
    return canonical ? [{ field, value: canonical }] : [];
  });
}
__name(collectUniversalIdentifiers, "collectUniversalIdentifiers");
function tokenSimilarity(left, right) {
  const a = new Set(normalizeText(left).split(" ").filter(Boolean));
  const b = new Set(normalizeText(right).split(" ").filter(Boolean));
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection += 1;
  return 2 * intersection / (a.size + b.size);
}
__name(tokenSimilarity, "tokenSimilarity");
function category(product) {
  return product.domain === DOMAINS.TECHNOLOGY ? product.deviceType ?? null : product.productType ?? null;
}
__name(category, "category");
function normalizeCapacity(field, value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^([\d,]+(?:\.\d+)?)\s*(mb|gb|tb)?$/iu);
  if (!match) return null;
  const amount = Number(match[1].replace(/,/gu, ""));
  const unit = (match[2] ?? (field === "volumeMl" ? "ml" : "gb")).toLowerCase();
  return Number.isFinite(amount) && CAPACITY_FACTORS[unit] !== void 0 ? amount * CAPACITY_FACTORS[unit] : null;
}
__name(normalizeCapacity, "normalizeCapacity");
function normalizeVolume2(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^([\d,]+(?:\.\d+)?)\s*(ml|l)?$/iu);
  if (!match) return null;
  const amount = Number(match[1].replace(/,/gu, ""));
  const unit = (match[2] ?? "ml").toLowerCase();
  return Number.isFinite(amount) ? amount * VOLUME_FACTORS[unit] : null;
}
__name(normalizeVolume2, "normalizeVolume");
function canonicalVariantValue(field, value) {
  if (["ramGB", "storageGB"].includes(field)) {
    const normalized2 = normalizeCapacity(field, value);
    if (normalized2 !== null) return `number:${normalized2.toFixed(4)}`;
  }
  if (field === "volumeMl") {
    const normalized2 = normalizeVolume2(value);
    if (normalized2 !== null) return `number:${normalized2.toFixed(4)}`;
  }
  let normalized = normalizeText(value);
  if (field === "color") normalized = normalized.replace(/\bgrey\b/gu, "gray");
  if (field === "concentration") {
    const aliases = /* @__PURE__ */ new Map([
      ["eau de parfum", "edp"],
      ["eau parfum", "edp"],
      ["edp", "edp"],
      ["eau de toilette", "edt"],
      ["eau toilette", "edt"],
      ["edt", "edt"],
      ["eau de cologne", "edc"],
      ["eau cologne", "edc"],
      ["edc", "edc"]
    ]);
    normalized = aliases.get(normalized) ?? normalized;
  }
  return normalized;
}
__name(canonicalVariantValue, "canonicalVariantValue");
function variantValue(product, field) {
  return product.variant?.[field] ?? product.attributes?.[field] ?? product[field] ?? void 0;
}
__name(variantValue, "variantValue");
function internalVariantConflicts(product) {
  const conflicts = [];
  for (const field of VARIANT_FIELDS2) {
    const values = [
      product.variant?.[field],
      product.attributes?.[field],
      product[field]
    ].filter((value) => value !== void 0 && value !== null && value !== "");
    const normalized = new Set(values.map((value) => canonicalVariantValue(field, value)));
    if (normalized.size > 1) conflicts.push(field);
  }
  return conflicts;
}
__name(internalVariantConflicts, "internalVariantConflicts");
function compareVariants(left, right) {
  const conflicts = [];
  const comparable = [];
  for (const field of VARIANT_FIELDS2) {
    const a = variantValue(left, field);
    const b = variantValue(right, field);
    if (a === void 0 || a === null || a === "" || b === void 0 || b === null || b === "") continue;
    comparable.push(field);
    if (canonicalVariantValue(field, a) !== canonicalVariantValue(field, b)) conflicts.push(field);
  }
  return { conflicts, comparable };
}
__name(compareVariants, "compareVariants");
function identifierValue(product, field) {
  const value = product.identifiers?.[field] ?? product[field];
  return value === void 0 || value === null || value === "" ? null : normalizeIdentifier(value);
}
__name(identifierValue, "identifierValue");
function sharedIdentifier(left, right) {
  const leftBarcodes = collectUniversalIdentifiers(left);
  const rightBarcodes = collectUniversalIdentifiers(right);
  for (const a of leftBarcodes) {
    for (const b of rightBarcodes) {
      if (a.value === b.value) {
        return {
          field: a.field === b.field ? a.field : `${a.field}/${b.field}`,
          kind: "universal",
          value: a.value
        };
      }
    }
  }
  for (const field of MANUFACTURER_IDENTIFIERS) {
    const a = identifierValue(left, field), b = identifierValue(right, field);
    if (a && b && a === b) return { field, kind: "manufacturer", value: a };
  }
  return null;
}
__name(sharedIdentifier, "sharedIdentifier");
function conflictingManufacturerIdentifiers(left, right) {
  return MANUFACTURER_IDENTIFIERS.filter((field) => {
    const a = identifierValue(left, field), b = identifierValue(right, field);
    return Boolean(a && b && a !== b);
  });
}
__name(conflictingManufacturerIdentifiers, "conflictingManufacturerIdentifiers");
function hasUniversalIdentifierConflict(left, right) {
  const a = collectUniversalIdentifiers(left);
  const b = collectUniversalIdentifiers(right);
  if (!a.length || !b.length) return false;
  return !a.some((leftItem) => b.some((rightItem) => leftItem.value === rightItem.value));
}
__name(hasUniversalIdentifierConflict, "hasUniversalIdentifierConflict");
function hasInternalUniversalIdentifierConflict(product) {
  const values = collectUniversalIdentifiers(product).map((item) => item.value);
  return new Set(values).size > 1;
}
__name(hasInternalUniversalIdentifierConflict, "hasInternalUniversalIdentifierConflict");
function modelText(product) {
  const value = product.model ?? product.name;
  let model = normalizeText(value);
  const brand = normalizeText(product.brand);
  if (brand && model.startsWith(`${brand} `)) model = model.slice(brand.length + 1);
  return model;
}
__name(modelText, "modelText");
function validateProduct(product, label) {
  if (!product || typeof product !== "object" || Array.isArray(product)) {
    throw new TypeError(`${label} must be an object`);
  }
  if (typeof product.id !== "string" || !product.id.trim()) {
    throw new TypeError(`${label}.id must be a non-empty string`);
  }
  if (!Object.values(DOMAINS).includes(product.domain)) {
    throw new TypeError(`${label}.domain is unsupported`);
  }
  if (typeof product.name !== "string" || !product.name.trim()) {
    throw new TypeError(`${label}.name must be a non-empty string`);
  }
  for (const field of ["attributes", "identifiers", "variant"]) {
    if (product[field] !== void 0 && product[field] !== null && (typeof product[field] !== "object" || Array.isArray(product[field]))) {
      throw new TypeError(`${label}.${field} must be an object`);
    }
  }
  if (product.aliases !== void 0 && (!Array.isArray(product.aliases) || product.aliases.some((alias) => typeof alias !== "string" || !alias.trim()))) {
    throw new TypeError(`${label}.aliases must be an array of non-empty strings`);
  }
  for (const field of VARIANT_FIELDS2) {
    const values = [
      product.variant?.[field],
      product.attributes?.[field],
      product[field]
    ].filter((value) => value !== void 0 && value !== null);
    if (values.some(
      (value) => typeof value !== "string" && typeof value !== "number" || typeof value === "string" && !value.trim() || typeof value === "number" && !Number.isFinite(value)
    )) {
      throw new TypeError(`${label} variant field ${field} must be a non-empty string or finite number`);
    }
  }
  for (const field of UNIVERSAL_IDENTIFIERS) {
    const value = product.identifiers?.[field] ?? product[field];
    if (value !== void 0 && value !== null && value !== "" && !canonicalBarcode(value)) {
      throw new TypeError(`${label}.identifiers.${field} must be a valid GTIN/EAN/UPC barcode`);
    }
  }
  for (const field of MANUFACTURER_IDENTIFIERS) {
    const value = product.identifiers?.[field] ?? product[field];
    if (value !== void 0 && value !== null && value !== "" && (typeof value !== "string" && typeof value !== "number" || !normalizeIdentifier(value))) {
      throw new TypeError(`${label}.identifiers.${field} must be a non-empty identifier`);
    }
  }
  for (const field of ["brand", "model", "market", "deviceType", "productType"]) {
    const value = product[field];
    if (value !== void 0 && value !== null && typeof value !== "string") {
      throw new TypeError(`${label}.${field} must be a string when provided`);
    }
  }
  return product;
}
__name(validateProduct, "validateProduct");
function rejected(left, right, reason, conflict, reviewRequired = false) {
  return Object.freeze({
    leftId: left.id,
    rightId: right.id,
    score: 0,
    matchType: "no_match",
    sameVariant: false,
    matchedIdentifier: null,
    comparableVariantFields: Object.freeze([]),
    variantConflicts: Object.freeze([]),
    reasons: Object.freeze([reason]),
    conflicts: Object.freeze(Array.isArray(conflict) ? conflict : [conflict]),
    reviewRequired
  });
}
__name(rejected, "rejected");
function matchProducts(leftInput, rightInput) {
  const left = validateProduct(leftInput, "left");
  const right = validateProduct(rightInput, "right");
  const leftCategory = category(left);
  const rightCategory = category(right);
  if (left.domain !== right.domain) return rejected(left, right, "Different product domains.", "domain");
  if (leftCategory && rightCategory && leftCategory !== rightCategory) {
    return rejected(left, right, "Different product categories.", "category");
  }
  if (leftCategory && !rightCategory || !leftCategory && rightCategory) {
    return rejected(left, right, "Category is missing on one candidate.", "category_missing", true);
  }
  const leftBrand = normalizeText(left.brand);
  const rightBrand = normalizeText(right.brand);
  if (leftBrand && rightBrand && leftBrand !== rightBrand) {
    return rejected(left, right, "Brand mismatch.", "brand");
  }
  const leftInternalConflicts = internalVariantConflicts(left);
  const rightInternalConflicts = internalVariantConflicts(right);
  if (leftInternalConflicts.length || rightInternalConflicts.length || hasInternalUniversalIdentifierConflict(left) || hasInternalUniversalIdentifierConflict(right)) {
    const conflicts2 = [
      ...leftInternalConflicts.map((field) => `left.${field}`),
      ...rightInternalConflicts.map((field) => `right.${field}`),
      ...hasInternalUniversalIdentifierConflict(left) ? ["left.universal_identifier"] : [],
      ...hasInternalUniversalIdentifierConflict(right) ? ["right.universal_identifier"] : []
    ];
    return rejected(
      left,
      right,
      "A candidate contains inconsistent variant or identity values.",
      conflicts2,
      true
    );
  }
  const identifierConflicts = conflictingManufacturerIdentifiers(left, right);
  if (identifierConflicts.length) {
    return rejected(
      left,
      right,
      "Conflicting manufacturer identifiers.",
      identifierConflicts,
      true
    );
  }
  const identifier = sharedIdentifier(left, right);
  const universalConflict = hasUniversalIdentifierConflict(left, right);
  const variants = compareVariants(left, right);
  const sameBrand = Boolean(leftBrand && rightBrand && leftBrand === rightBrand);
  const leftModel = modelText(left);
  const rightModel = modelText(right);
  const modelSimilarity = tokenSimilarity(leftModel, rightModel);
  const exactModel = Boolean(leftModel && rightModel && leftModel === rightModel);
  const exactName = normalizeText(left.name) === normalizeText(right.name);
  const aliases = [...left.aliases ?? [], left.name];
  const aliasMatch = aliases.some(
    (value) => normalizeText(value) === normalizeText(right.name) || (right.aliases ?? []).some((alias) => normalizeText(value) === normalizeText(alias))
  );
  let score = 0;
  const reasons = [];
  if (identifier?.kind === "universal") {
    score = 100;
    reasons.push(`Exact ${identifier.field.toUpperCase()} barcode match.`);
  } else if (identifier?.kind === "manufacturer") {
    score = 98;
    reasons.push(`Exact manufacturer identifier match (${identifier.field}).`);
  } else {
    if (sameBrand) {
      score += 18;
      reasons.push("Brand matches.");
    }
    if (exactModel) {
      score += 72;
      reasons.push("Normalized model matches exactly.");
    } else if (modelSimilarity >= 0.8) {
      score += Math.round(62 * modelSimilarity);
      reasons.push("Model names have strong token similarity.");
    } else if (modelSimilarity >= 0.55) {
      score += Math.round(48 * modelSimilarity);
      reasons.push("Model names have partial token similarity.");
    } else if (exactName || aliasMatch) {
      score += 60;
      reasons.push("Product name or registered alias matches.");
    } else {
      const nameSimilarity = tokenSimilarity(left.name, right.name);
      if (nameSimilarity >= 0.75) {
        score += Math.round(48 * nameSimilarity);
        reasons.push("Product names have token similarity.");
      }
    }
    if (leftCategory && rightCategory) {
      score += 10;
      reasons.push("Product category matches.");
    }
  }
  const conflicts = [...variants.conflicts];
  if (universalConflict) {
    conflicts.push("universal_identifier");
    reasons.push("Universal product barcodes differ; only a family-level match can be returned.");
  }
  const sameMarket = !left.market || !right.market || normalizeText(left.market) === normalizeText(right.market);
  if (!sameMarket) {
    conflicts.push("market");
    reasons.push("Market/region differs; regional SKU compatibility needs review.");
  }
  if (variants.conflicts.length) {
    reasons.push(`Variant attributes differ: ${variants.conflicts.join(", ")}.`);
  }
  score = Math.min(100, score);
  const familyMatch = score >= 65;
  const variantKnown = variants.comparable.length > 0 || Boolean(identifier);
  const sameVariant = familyMatch && variants.conflicts.length === 0 && sameMarket && !universalConflict && Boolean(identifier || score >= 85 && variants.comparable.length > 0 && (exactModel || modelSimilarity >= 0.95));
  let matchType = "no_match";
  if (sameVariant) matchType = identifier ? "exact_variant" : "same_variant";
  else if (familyMatch) matchType = "same_product_family";
  else if (score >= 45) matchType = "possible";
  else score = 0;
  if (!sameVariant && familyMatch && !variants.conflicts.length && !variantKnown) {
    reasons.push("Core model looks compatible, but variant details are insufficient to confirm an exact SKU.");
  }
  if (sameVariant) reasons.push("No conflicting variant attributes were found.");
  return Object.freeze({
    leftId: left.id,
    rightId: right.id,
    score,
    matchType,
    sameVariant,
    matchedIdentifier: identifier ? identifier.field : null,
    comparableVariantFields: Object.freeze(variants.comparable),
    variantConflicts: Object.freeze(variants.conflicts),
    reasons: Object.freeze(reasons),
    conflicts: Object.freeze(conflicts),
    reviewRequired: !sameVariant || !identifier || !sameMarket || universalConflict
  });
}
__name(matchProducts, "matchProducts");
function findProductMatches({ product: productInput, candidates, minScore = 45, limit = 10 } = {}) {
  const product = validateProduct(productInput, "product");
  if (!Array.isArray(candidates)) throw new TypeError("candidates must be an array");
  if (!Number.isFinite(minScore) || minScore < 0 || minScore > 100) {
    throw new TypeError("minScore must be between 0 and 100");
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
    throw new TypeError("limit must be between 1 and 50");
  }
  const matches = [];
  const seen = /* @__PURE__ */ new Set();
  for (const candidate of candidates) {
    const normalized = validateProduct(candidate, "candidate");
    if (normalized.id === product.id || seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    const match = matchProducts(product, normalized);
    if (match.score >= minScore && match.matchType !== "no_match") matches.push(match);
  }
  matches.sort(
    (a, b) => b.score - a.score || Number(b.sameVariant) - Number(a.sameVariant) || a.rightId.localeCompare(b.rightId, "en")
  );
  return Object.freeze(matches.slice(0, limit));
}
__name(findProductMatches, "findProductMatches");

// src/knowledge/catalog-index.js
var SEARCHABLE_ATTRIBUTES = Object.freeze({
  [DOMAINS.FRAGRANCE]: Object.freeze([
    "scentFamilies",
    "topNotes",
    "middleNotes",
    "baseNotes",
    "accords",
    "perfumer",
    "concentration"
  ]),
  [DOMAINS.TECHNOLOGY]: Object.freeze([
    "chipset",
    "processor",
    "operatingSystem",
    "networkBands",
    "displayType",
    "graphics",
    "manufacturer"
  ])
});
var MAX_LIMIT = 50;
function normalizeText2(value) {
  return String(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("en").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
__name(normalizeText2, "normalizeText");
function tokens(value) {
  return normalizeText2(value).split(/\s+/u).filter(Boolean);
}
__name(tokens, "tokens");
function asStrings(value) {
  if (typeof value === "string" || typeof value === "number") return [String(value)];
  if (Array.isArray(value)) return value.flatMap(asStrings);
  return [];
}
__name(asStrings, "asStrings");
function collectFields(product) {
  const fields = [
    ["id", product.id, 1e3],
    ["model", product.model, 950],
    ["name", product.name, 900],
    ["aliases", product.aliases ?? [], 860],
    ["brand", product.brand, 820],
    ["productType", product.productType, 280],
    ["deviceType", product.deviceType, 280]
  ];
  const allowed = SEARCHABLE_ATTRIBUTES[product.domain] ?? [];
  for (const key of allowed) {
    if (Object.hasOwn(product.attributes, key)) fields.push([`attributes.${key}`, product.attributes[key], 180]);
  }
  return fields.flatMap(([field, value, weight]) => asStrings(value).map((text) => ({ field, text, normalized: normalizeText2(text), weight }))).filter((item) => item.normalized);
}
__name(collectFields, "collectFields");
function identityKey(product) {
  return [
    product.domain,
    normalizeText2(product.brand ?? ""),
    normalizeText2(product.model ?? product.name),
    normalizeText2(product.productType ?? product.deviceType ?? "")
  ].join("|");
}
__name(identityKey, "identityKey");
function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
__name(compareText, "compareText");
var CatalogIndex = class {
  static {
    __name(this, "CatalogIndex");
  }
  #products;
  #entries;
  constructor(products = []) {
    if (!Array.isArray(products)) throw new TypeError("Catalog products must be an array");
    const ids = /* @__PURE__ */ new Set();
    this.#products = products.map(normalizeCatalogProduct);
    for (const product of this.#products) {
      if (ids.has(product.id)) throw new Error(`Duplicate catalog product ID: ${product.id}`);
      ids.add(product.id);
    }
    this.#entries = this.#products.map((product) => ({ product, fields: collectFields(product) }));
  }
  get size() {
    return this.#products.length;
  }
  search({ query, domain, brand, productType, deviceType, limit = 10 } = {}) {
    if (typeof query !== "string" || !query.trim()) throw new TypeError("Catalog search query is required");
    if (domain !== void 0 && !Object.values(DOMAINS).includes(domain)) throw new TypeError("Unsupported catalog domain");
    if (brand !== void 0 && (typeof brand !== "string" || !brand.trim())) throw new TypeError("brand filter must be non-empty");
    if (productType !== void 0 && (typeof productType !== "string" || !productType.trim())) throw new TypeError("productType filter must be non-empty");
    if (deviceType !== void 0 && (typeof deviceType !== "string" || !deviceType.trim())) throw new TypeError("deviceType filter must be non-empty");
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      throw new TypeError(`Catalog result limit must be between 1 and ${MAX_LIMIT}`);
    }
    const normalizedQuery = normalizeText2(query);
    const queryTokens = tokens(query);
    if (!normalizedQuery || queryTokens.length > 12) {
      throw new TypeError("Catalog search query must contain between 1 and 12 searchable terms");
    }
    const results = [];
    for (const entry of this.#entries) {
      const { product, fields } = entry;
      if (domain && product.domain !== domain) continue;
      if (brand && normalizeText2(product.brand ?? "") !== normalizeText2(brand)) continue;
      if (productType && product.productType !== productType) continue;
      if (deviceType && product.deviceType !== deviceType) continue;
      const exact = fields.find((field) => field.normalized === normalizedQuery);
      let score = exact?.weight ?? 0;
      const matchedFields = new Set(exact ? [exact.field] : []);
      if (!exact) {
        let complete = true;
        for (const token of queryTokens) {
          const candidate = fields.filter((field) => field.normalized.split(" ").some((part) => part === token || part.startsWith(token)));
          if (candidate.length === 0) {
            complete = false;
            break;
          }
          candidate.sort((a, b) => b.weight - a.weight || compareText(a.field, b.field));
          score += candidate[0].weight * (candidate[0].normalized === token ? 1 : 0.72);
          matchedFields.add(candidate[0].field);
        }
        if (!complete) continue;
      }
      results.push({
        product,
        score,
        matchedFields: Object.freeze([...matchedFields].sort(compareText)),
        matchType: exact ? "exact" : "token",
        explanation: exact ? `Exact match in ${exact.field}.` : `All query terms matched in: ${[...matchedFields].sort(compareText).join(", ")}.`
      });
    }
    results.sort((a, b) => Number(b.matchType === "exact") - Number(a.matchType === "exact") || b.score - a.score || compareText(a.product.id, b.product.id));
    return Object.freeze(results.slice(0, limit).map((result) => Object.freeze(result)));
  }
  findMatches(product, { minScore = 45, limit = 10 } = {}) {
    const normalized = normalizeCatalogProduct(product);
    return findProductMatches({
      product: normalized,
      candidates: this.#products,
      minScore,
      limit
    });
  }
  findPotentialDuplicates() {
    const groups = /* @__PURE__ */ new Map();
    for (const product of this.#products) {
      const key = identityKey(product);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(product);
    }
    return Object.freeze([...groups.entries()].filter(([, products]) => products.length > 1).map(([identity, products]) => Object.freeze({
      identity,
      productIds: Object.freeze(products.map((product) => product.id).sort(compareText)),
      count: products.length,
      reviewRequired: true
    })).sort((a, b) => compareText(a.identity, b.identity)));
  }
};

// cloudflare/search.mjs
var API_PATH = "/v1/fragrance/search";
var MAX_BODY_BYTES = 4096;
var MAX_RESULTS = 6;
var ENGINE_VERSION = "0.1.1";
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers
    }
  });
}
__name(json, "json");
function fail(status, code, message, headers = {}) {
  return json({ success: false, error: { code, message } }, status, headers);
}
__name(fail, "fail");
function cleanList(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim()) : [];
}
__name(cleanList, "cleanList");
function toMatch(result, index2, dataset) {
  const product = result?.product;
  if (!product || typeof product !== "object" || !product.name || !product.brand) return null;
  const attributes = product.attributes && typeof product.attributes === "object" ? product.attributes : {};
  const family = attributes.primaryScentFamily ?? attributes.scentFamilies?.[0] ?? attributes.family ?? null;
  const concentration = attributes.concentrationLabel ?? attributes.concentration ?? null;
  const sourceName = dataset.publisher + " \u2014 " + dataset.title + " (" + dataset.version + ")";
  return {
    candidateId: String(product.id ?? "jbae-match-" + index2),
    id: String(product.id ?? "jbae-match-" + index2),
    name: String(product.name),
    brand: String(product.brand),
    attributes: {
      ...concentration ? { concentration: String(concentration) } : {},
      ...family ? { family: String(family), olfactoryFamily: String(family) } : {},
      topNotes: cleanList(attributes.topNotes),
      middleNotes: cleanList(attributes.middleNotes),
      heartNotes: cleanList(attributes.middleNotes),
      baseNotes: cleanList(attributes.baseNotes),
      ...typeof attributes.description === "string" && attributes.description.trim() ? { description: attributes.description.trim().slice(0, 500) } : {}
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
        notice: "Scento no respalda ni avala a JBAE o JB Parfums. La CC BY 4.0 se aplica a la base de datos; marcas, im\xE1genes y otros derechos de terceros pueden requerir permisos separados."
      },
      note: "Dato importado del snapshot fechado de Scento. JBAE no ha verificado independientemente esta afirmaci\xF3n."
    },
    ranking: {
      score: Number.isFinite(result.score) ? result.score : null,
      matchType: typeof result.matchType === "string" ? result.matchType : null,
      matchedFields: Array.isArray(result.matchedFields) ? result.matchedFields : [],
      explanation: typeof result.explanation === "string" ? result.explanation : null
    }
  };
}
__name(toMatch, "toMatch");
function createJbaeFragranceApi({ index: index2, dataset }) {
  if (!index2 || typeof index2.search !== "function") {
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
      const brand = body.brand === void 0 ? "" : body.brand;
      const limit = body.limit === void 0 ? MAX_RESULTS : body.limit;
      if (query.length < 2 || query.length > 120 || brand !== "" && (typeof brand !== "string" || brand.trim().length > 80) || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_RESULTS) {
        return fail(400, "invalid_search", "Provide a perfume query (2\u2013120 characters), an optional brand (up to 80 characters), and a result limit from 1 to 6.");
      }
      let ranked;
      try {
        ranked = index2.search({
          query,
          domain: "fragrance",
          ...brand.trim() ? { brand: brand.trim() } : {},
          limit
        });
      } catch {
        return fail(400, "invalid_search", "JBAE could not normalize the supplied search.");
      }
      if (!Array.isArray(ranked)) {
        return fail(500, "invalid_engine_result", "JBAE returned an invalid search result.");
      }
      const matches = ranked.map((item, position) => toMatch(item, position, dataset)).filter(Boolean).slice(0, MAX_RESULTS);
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
          repositoryUrl: dataset.repositoryUrl
        },
        attribution: dataset.attribution,
        disclaimer: "Scento no respalda ni avala a JBAE o JB Parfums. La CC BY 4.0 se aplica a la base de datos; marcas, im\xE1genes y otros derechos de terceros pueden requerir permisos separados. Las afirmaciones importadas permanecen como reported y no han sido verificadas independientemente por JBAE.",
        matches
      });
    }
  };
}
__name(createJbaeFragranceApi, "createJbaeFragranceApi");

// cloudflare/worker.js
var library = createScentoFragranceLibrary({
  perfumesCsv,
  housesCsv,
  materialsCsv
});
var index = new CatalogIndex(library.perfumes);
var worker_default = createJbaeFragranceApi({
  index,
  dataset: SCENTO_DATASET
});
export {
  worker_default as default
};
//# sourceMappingURL=worker.js.map
