import perfumesCsv from "../data/fragrance/sources/scento-2026-10-29/perfumes.csv";
import housesCsv from "../data/fragrance/sources/scento-2026-10-29/houses.csv";
import materialsCsv from "../data/fragrance/sources/scento-2026-10-29/materials.csv";
import { createScentoFragranceLibrary, SCENTO_DATASET } from "../src/domains/fragrance/library.js";
import { CatalogIndex } from "../src/knowledge/catalog-index.js";
import { createJbaeFragranceApi } from "./search.mjs";

// Build one immutable, isolate-local index from JBAE's pinned offline dataset.
// Imported Scento claims remain "reported"; this adapter does not upgrade evidence.
const library = createScentoFragranceLibrary({
  perfumesCsv,
  housesCsv,
  materialsCsv,
});
const index = new CatalogIndex(library.perfumes);

export default createJbaeFragranceApi({
  index,
  dataset: SCENTO_DATASET,
});
