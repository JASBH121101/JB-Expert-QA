# Visual Leakage Guard

The Visual Leakage Guard is an additive deterministic browser measurement that complements existing text clipping, responsive overflow, media/copy geometry, typography, carousel and interaction audits.

## Measurements

For a bounded set of visible DOM surfaces it checks elements escaping an ancestor with hidden or clipped overflow; positioned media, dialogs, menus and interactive surfaces escaping the viewport; and interactive controls whose hit-test points are intercepted by a separate element.

The collector reports geometry, selector references, surface type, edge direction, sample counts and bounded coverage counters. It does not copy page text, URLs, screenshot paths or arbitrary attribute values into its evidence payload.

## Coverage and certification

The default scan cap is 10,000 DOM nodes and 100 findings. A truncated scan is marked inconclusive; the five-level Visual Structure QA level remains PENDING rather than treating partial evidence as a pass. Confirmed surface escapes and pointer obstruction are emitted as high-severity failure findings for interactive, media and overlay surfaces.

The guard runs as part of the existing Playwright audit and is exposed through collectVisualLeakageGuard(page). When safe interaction exploration is enabled, it also runs after each opened toggle, menu, disclosure, drawer or dialog; the finding records the originating interaction state and trigger selector. Missing or truncated state evidence makes the aggregate guard inconclusive. It never modifies styles or DOM state and does not approve visual baselines. The scan is a geometry-based heuristic: intentionally cropped media, custom portals and unusual interaction surfaces may need explicit review rather than a blanket waiver.

## Tests

Run npm run test:visual-leakage.
