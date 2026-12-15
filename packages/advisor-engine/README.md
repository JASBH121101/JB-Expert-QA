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

## Internal Cloudflare fragrance research service

A private Worker adapter now lives at `workers/fragrance-api/`. It imports the same JBAE `ResearchEngine` and isolated `createTenMlResearchProvider` implementation; it is not a second fragrance engine and does not publish the npm package. It aggregates field-scoped research evidence into the `{ engine: "JBAE", matches: [...] }` service contract used by MAISON JB.

The Worker is configured with `workers_dev = false` and has no public route. It is intended for an internal Cloudflare Service Binding only. It performs bounded read-only research, never writes to JBAE knowledge or the host ERP, and keeps retrieved claims unconfirmed. Host applications must display 10ML attribution and require human review.

The Worker source is not deployed by this change. Deployment, service binding and end-to-end staging verification are separate release gates. The existing `UNLICENSED` package status still blocks public distribution; do not publish the package to npm.

## Independence

JBAE does not import JB Expert QA, JB Security Guard, or JB Malware Engine at runtime. QA tooling may inspect it as a read-only quality gate; JBAE does not require those engines to operate.

## Status

Release candidate 0.1.1 prepared for the signed update channel. It has not been published. Public distribution remains blocked until the package license and distribution channel are explicitly approved and the publisher credentials are configured. The Android host integration and physical-device update validation remain separate release gates.
