import { createScentoFragranceLibrary } from "../../src/domains/fragrance/library.js";
import { createScentoResearchProvider, createTenMlResearchProvider } from "../../src/research/providers.js";
import { createJbaeFragranceHandler } from "./handler.mjs";
import { perfumesCsv, housesCsv, materialsCsv } from "./scento-data.generated.js";

const library = createScentoFragranceLibrary({ perfumesCsv, housesCsv, materialsCsv });
const providers = [
  createScentoResearchProvider({ maxProfiles: 6, minRequestIntervalMs: 250, cacheTtlMs: 15 * 60_000 }),
  createTenMlResearchProvider({ maxProfiles: 6, minRequestIntervalMs: 1_000, cacheTtlMs: 5 * 60_000 }),
];
const handle = createJbaeFragranceHandler({ library, providers });

export default { fetch(request) { return handle(request); } };
