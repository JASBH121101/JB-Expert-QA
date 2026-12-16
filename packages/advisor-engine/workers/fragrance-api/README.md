# JBAE Fragrance Research Worker

Private, internal Cloudflare Worker adapter for the JB Advisor Engine fragrance research provider.

## Purpose

Expose JBAE fragrance research to trusted backend Workers through the **`JBAE_FRAGRANCE` Cloudflare Service Binding**. The configured Worker name is `jbae-fragrance`, matching MAISON JB `wrangler.api.toml`. The Worker is configured with `workers_dev = false`; it does not publish a public `workers.dev` endpoint or add a public route. The host API remains responsible for user authentication, RBAC, same-origin checks and request rate limiting.

## Endpoint

`POST /v1/fragrance/search`

Request:

```json
{
  "query": "Invictus",
  "brand": "Rabanne",
  "limit": 6
}
```

- `query`: required, 2–120 characters.
- `brand`: optional, up to 80 characters.
- `limit`: optional integer from 1 to 6.

The resolver performs up to eight bounded query variants when identity search returns zero candidates. It tries original text and narrow connector/name variants (`&`, `and`, `y`, `glory`/`gloria`, `honor`/`honour`), with and without the brand. It reports `matchedQuery` and `searchAttempts`; it never renames or combines source identities.
- `brand`: optional, up to 80 characters.
- `limit`: optional integer from 1 to 6.

The response contract is `{ "engine": "JBAE", "version": "0.1.2", "matches": [...] }`. Each result contains the original fragrance identity, brand/house, concentration when present, olfactory attributes, and field-scoped evidence records.

## Evidence and safety

- Research uses JBAE `ResearchEngine` and `createTenMlResearchProvider`; it does not reimplement the provider parser.
- Identity, house, concentration, family, note pyramid, accords, audience, editorial profile, intensity and sillage fields are requested separately through JBAE research. Intensity and sillage are emitted only when the source actually supplies them; otherwise they remain absent.
- JBAE marks every fetched result `unconfirmed` and `pending_review`; retrieval never verifies a claim or writes to a knowledge store.
- Missing notes and attributes remain missing. Only source-returned values are emitted; intensity and sillage are not invented when the provider does not return them. Alias matching changes the lookup query only and does not alter the identity from the source record.
- The Worker performs no writes to MAISON JB, Neon, R2 or a JBAE knowledge store.
- Results retain source links, per-field evidence, observed timestamps, assessment and provider candidate identifiers.
- Search requests are bounded to six profiles and use the provider's five-minute in-memory cache.

## Attribution

Every host UI that displays imported 10ML data must visibly show **Data: 10ML Fragrance Index** and link to [10ML Perfume API](https://10ml.com/perfume-api). The provider terms allow free commercial use and caching subject to that visible attribution. Provider/editorial claims remain unconfirmed; do not present longevity or projection values as independent test results.

## Local tests

From the monorepo root:

```bash
node --test packages/advisor-engine/tests/fragrance-worker.test.js
node --test packages/advisor-engine/tests/*.test.js
```

The tests use a synthetic 10ML response fixture; they do not make live API requests or contact production systems.

## Deployment gate

This source is not deployed by this PR. Before deployment:
1. Confirm ownership and license status of the private JBAE code. The package currently declares `UNLICENSED`; do not publish it to npm or distribute it as a public package.
2. Build and test the Worker bundle with the repository's pinned Wrangler toolchain.
3. Deploy this Worker privately with no public route.
4. Add a `JBAE_FRAGRANCE` Service Binding to the MAISON JB staging Worker configuration.
5. Run an authenticated staging smoke test and confirm it returns only unconfirmed candidates.
6. Only after staging QA passes should a production binding be considered.

The MAISON JB API must not fall back to a public URL if the service binding is unavailable.
