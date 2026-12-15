# JBAE Fragrance Advisor Worker

Internal Cloudflare Worker adapter for MAISON JB. It imports the local @jb/advisor-engine source directly from this monorepo; it does not publish or copy the package.

## Endpoint

- POST /v1/fragrance/search
- JSON body: query (required), brand (optional), limit (1–8), providers (optional).
- Providers: scento-perfume-api and 10ml-fragrance-index.
- Search the local Scento snapshot first; live providers add candidates with field-level sources.
- Online results remain unconfirmed/pending_review; snapshot data remains reported. No automatic save or verification.

## Build and test

From repository root run:

    npm --workspace @jb/advisor-engine run build:fragrance-worker-data
    node --test packages/advisor-engine/tests/fragrance-worker.test.js
    cd packages/advisor-engine/worker
    npx wrangler dev

The generated src/scento-data.generated.js is ignored by Git. Build it before Wrangler bundles the Worker. It embeds the dated CC BY 4.0 snapshot and retains attribution.

## Cloudflare

Worker name: jbae-fragrance-advisor. workers_dev is disabled; do not attach a public route. MAISON JB should call it only through a Cloudflare Service Binding. Deployment remains separate from code review and production rollout.

## Evidence and source policy

JBAE ResearchEngine creates unconfirmed candidates with field-level source, confidence, timestamp and note. Human review is required before applying them. Scento snapshot entries are reported, not verified; snapshot date 2026-10-29 and attribution are retained. 10ML attribution is returned with matching results. The Worker does not use Open Beauty Facts for perfume, technology providers, prices, images or stock, and does not infer missing notes or performance.
