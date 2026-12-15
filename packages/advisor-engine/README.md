# JB Advisor Engine

**Understand. Compare. Recommend.**

JB Advisor Engine (JBAE) is an independently versioned, provider-agnostic advisory engine for fragrance and personal technology.

## Domains

- **Fragrance Advisor:** product normalization, scent-profile matching, customer-intent parsing, performance evidence handling and recommendations.
- **Tech Advisor:** device normalization, structured comparison, category-aware scoring and recommendations.

## Architecture

JBAE separates deterministic advisor orchestration, research providers, evidence records and trust policy, comparison, recommendations, product identity matching, and versioned local knowledge. The Capacitor SQLite adapter is an integration adapter; the host Android application installs and configures its native SQLite plugin.

## Offline fragrance dataset

The package includes the Scento Perfume Database snapshot dated 2026-10-29 under CC BY 4.0, with attribution and source notes in `data/fragrance/sources/scento-2026-10-29/`. The included builder creates a normalized local knowledge snapshot and quality/coverage reports:

```bash
npm run build:fragrance-library
```

Imported source claims remain marked as reported; bundling the dataset does not mean JBAE independently verified every claim.

## Trust and autonomy

- Retrieved facts enter as unconfirmed candidates, never as verified facts.
- Research ingestion does not overwrite verified knowledge.
- Human approval is required to stage candidates or change trusted facts and policies.
- Missing values remain missing; unsupported evidence is not invented.
- Price currencies and units are not silently converted.
- Paid APIs and external model services are not required by the core engine.

## Installation and use

Node.js 22 or newer. The core package has no runtime third-party dependencies.

```js
import { AdvisorCore, DOMAINS, ResearchEngine, compareProducts } from "@jb/advisor-engine";
```

The advisor ranks only supplied candidate products. Live discovery is performed separately through explicitly configured research providers.

## Development

From the monorepo root: `npm install`, `npm test`, `npm run check`. From this package directory: `npm test` and `npm run check`.

## Independence

JBAE does not import JB Expert QA, JB Security Guard, or JB Malware Engine at runtime. QA tooling may inspect it as a read-only quality gate; JBAE does not require those engines to operate.


## Private Cloudflare Worker integration

The package now exposes a minimal internal HTTP adapter at `cloudflare/worker.js` for MAISON JB to call through a Cloudflare Service Binding:

- Worker name: `jbae-fragrance`.
- Internal route: `POST /v1/fragrance/search`.
- Public `workers.dev` hostname and preview URLs are disabled. The Worker is intended to be invoked through an explicit Service Binding in the same Cloudflare account.
- The adapter imports the JBAE package source directly. It does not copy or fork the matching/indexing implementation into MAISON JB.
- Search uses the pinned offline Scento snapshot. Imported claims remain `reported`; the dataset source, snapshot date, repository URL, CC BY 4.0 license URL and attribution are carried in every response. The payload also states that Scento does not endorse JBAE or JB Parfums, and that JBAE has not independently verified the imported claims.
- No paid API, AI inference provider, database, npm publication or external live-research provider is required for this initial integration.

From the repository root, use the installed Wrangler CLI with `packages/advisor-engine/wrangler.toml` as the config. Deployment is a separate release step and must occur only after the JBAE and MAISON JB checks pass. The MAISON JB caller binds `JBAE_FRAGRANCE` to the deployed Worker name `jbae-fragrance`.

### Ownership and distribution

The package metadata remains `UNLICENSED`. This records that no public redistribution license has been granted; it is not a blocker to the owner's internal use or integration of this code. The JBAE package is not published to npm by this integration. The bundled Scento dataset has separate source terms (CC BY 4.0), which are preserved through attribution and evidence status.

## Status

Release candidate 0.1.1 prepared for the signed update channel. The private Cloudflare fragrance adapter is an optional internal deployment surface; it does not publish the package or alter the JBAE core release status. Android host integration and physical-device update validation remain separate release gates.
