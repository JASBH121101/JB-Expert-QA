# JBAE Fragrance Research Worker

Private, internal Cloudflare Worker adapter for the JB Advisor Engine fragrance research provider.

## Purpose

Expose JBAE fragrance research to trusted backend Workers through the **`JBAE_FRAGRANCE` Cloudflare Service Binding**. The configured Worker name is `jbae-fragrance`. The Worker has `workers_dev = false`: it has no public `workers.dev` endpoint or public route. The host API remains responsible for authentication, RBAC, same-origin checks and request rate limiting.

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

- `query`: required, 2–120 characters; a single-character name is accepted only when a brand is supplied to disambiguate it.
- `brand`: optional, up to 80 characters.
- `limit`: optional integer from 1 to 6.

The resolver performs up to eight bounded query variants when identity search returns zero relevant candidates. It tries original text and narrow connector/name variants (`&`, `and`, `y`, `glory`/`gloria`, `honor`/`honour`), with and without the brand. Each provider result is checked against the requested perfume name before a match is accepted; a brand-only or unrelated catalog hit is rejected. `searchAttempts` reports provider, accepted and rejected candidate counts. Alias queries never rename or combine source identities.

The response contract is `{ "engine": "JBAE", "version": "0.1.4", "matches": [...] }`. Each result contains the source fragrance identity, brand/house, concentration when present, olfactory attributes and field-scoped evidence records.

## Evidence and safety

- Research uses JBAE `ResearchEngine` and `createTenMlResearchProvider`; it does not reimplement the provider parser.
- Identity, house, concentration, family, note pyramid, accords, audience, editorial profile, intensity and sillage fields are requested separately through JBAE research. Intensity and sillage are emitted only when the source actually supplies them; otherwise they remain absent.
- Every fetched result remains `unconfirmed` and `pending_review`. Retrieval does not verify a claim or write to a knowledge store.
- Missing notes and attributes remain missing. Alias matching changes the lookup query only and does not alter the identity from the source record.
- Identity relevance compares normalized name tokens with the requested perfume, canonicalizing `honour`/`honor` and `gloria`/`glory`. The optional brand tokens are excluded from name scoring so a popular brand cannot cause unrelated products to pass. Partial one-token overlap is insufficient for multi-token perfume names. Single-character perfume names such as `Y` are allowed only with a brand hint; an unqualified one-character search is rejected.
- Rejected identity candidates are diagnostic counts only; attributes are not researched unless at least one relevant identity candidate survives.
- The Worker performs no writes to MAISON JB, Neon, R2 or a JBAE knowledge store.
- Results retain source links, per-field evidence, observed timestamps, source assessment and provider candidate identifiers.
- Search requests are bounded to six profiles and use the provider's five-minute in-memory cache.

## Attribution

Every host UI that displays imported 10ML data must visibly show **Data: 10ML Fragrance Index** and link to [10ML Perfume API](https://10ml.com/perfume-api). Provider/editorial claims remain unconfirmed; do not present longevity or projection values as independent test results.

## Local tests

From the monorepo root:

```bash
node --test packages/advisor-engine/tests/fragrance-worker.test.js
node --test packages/advisor-engine/tests/*.test.js
```

The worker contract tests use a synthetic 10ML response fixture. They do not make live provider requests.

## Merge and deployment status

- PR [#326](https://github.com/JASBH121101/JB-Expert-QA/pull/326) is merged into `main` at `6653e856d3f7df7f274f86316d2d3534dc346b88`.
- Follow-up PR [#328](https://github.com/JASBH121101/JB-Expert-QA/pull/328) adds the identity relevance gate after a live negative control exposed unrelated Lattafa results being accepted as matches. It is merged; all six associated workflows passed.
- Follow-up PR [#329](https://github.com/JASBH121101/JB-Expert-QA/pull/329) allows a single-character perfume name only when the brand is present. It adds a `Y` / Yves Saint Laurent contract test; CI and deployment remain pending.
- The six associated GitHub Actions workflows completed with `success`, including the JBAE Worker contract tests, Wrangler dry-run, Security QA and JB Engines Certification.
- Cloudflare Worker `jbae-fragrance` is deployed privately. Active version: `9c31d9fa-f4da-4450-9b48-4e0fcc9e6456`, receiving 100% of traffic. The currently deployed module contains the PR #326 implementation and reports contract version `0.1.2`. PR #328 contract version `0.1.3` is deployed privately and verified against positive aliases and a negative control. PR #329 proposes `0.1.4`; it is not deployed until its workflows pass and a private staging deployment is verified.
- `workers.dev` and preview URLs remain disabled; no public route was added.
- MAISON JB staging Worker `perfumeria-jb-stage` has the `JBAE_FRAGRANCE` Service Binding pointing to `jbae-fragrance` in the `production` environment. Its deployed API route is `POST /api/admin/advisor/fragrance-search`.

## Remaining certification gate

The authenticated end-to-end smoke test from the actual MAISON JB Admin is still pending. A real Admin session is required to verify the browser-to-staging API request and inspect the returned live provider evidence. Until that succeeds, this integration is **deployed but not end-to-end certified**.

The MAISON JB API must fail closed if the service binding is unavailable; it must not fall back to a public URL. No result may be applied to a product automatically: human review and preservation of manually edited fields remain mandatory.
