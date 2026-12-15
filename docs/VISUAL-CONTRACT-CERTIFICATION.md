# Visual Contract Certification

## Purpose

The Visual QA engine now supports explicit, deterministic UI contracts in addition to general layout, responsive, interaction, and accessibility analysis.

A contract is a JSON object with three optional assertion groups:

- `requiredVisible`: CSS selectors that must resolve to visible elements.
- `requiredAtTop`: elements whose top edge must remain within a declared viewport offset.
- `order`: DOM-order relationships; `before` must precede `after`.

Example:

```json
{
  "requiredVisible": ["#hero [data-carousel]", "#hero .active-slide"],
  "requiredAtTop": [{ "selector": "#hero [data-carousel]", "maxTopPx": 220 }],
  "order": [{ "before": "#hero [data-carousel]", "after": "#catalog" }]
}
```

## Execution

The browser CLI accepts `--visual-contract=path/to/contract.json`. The contract is evaluated in each viewport/theme pair when a matrix audit runs.

Failed assertions produce critical functional findings. They make the viewport fail and therefore prevent a PASS certification. Malformed contracts, empty contracts, unsupported keys, excessive selectors, and unsafe offsets are rejected before browser execution.

The Visual QA registry adapter accepts the same `visualContract` command field and reports:

- `visualContractComplete`: evidence was present for every requested viewport/theme.
- `visualContractPassed`: every assertion passed in every requested viewport/theme.

An absent or incomplete contract result is not treated as a pass.

## Boundaries

Contracts inspect the rendered DOM, visibility, geometry, and document order. They do not authenticate, mutate application data, update screenshot baselines, or click controls. Use the existing bounded interaction exploration or a dedicated read-only browser audit for functional navigation checks.

A visual contract is one component of certification; it does not replace security, functional, accessibility, regression, compatibility, or ecosystem-level certification.

## Release gate

Do not merge a change that introduces a required visual contract until the corresponding viewport/theme matrix has completed and its contract evidence is PASS. A green unit-test job alone is not a visual certification.
