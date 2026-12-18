# QA Finding Classification

## Purpose

Finding severity and finding classification answer different questions.

- **Severity** describes the impact if the finding is a real defect.
- **Classification** describes how the evidence should be interpreted.

The classification vocabulary is:

| Classification | Meaning | Score impact | Certification impact |
| --- | --- | --- | --- |
| `failure` | A defect is supported by direct, reproducible evidence. | Applies the configured severity penalty. | A critical failure blocks when `failOnCritical` is enabled. |
| `warning` | A heuristic or partial signal deserves review, but does not prove a defect. | No severity penalty. | Does not block a pass by itself. |
| `observation` | A measured or contextual note with no asserted defect. | No severity penalty. | Does not block a pass by itself. |
| `inconclusive` | Required evidence is insufficient to determine whether the check passed or failed. | No severity penalty. | Always blocks a clean pass and requires review. |

An inconclusive result is not a pass and is not silently converted into a failure. It remains explicitly visible and prevents certification until the missing evidence is resolved or the check is rerun with adequate coverage.

## Backward compatibility

Existing rules and integrations that omit `classification` retain their historical behavior: `createDiagnostic()` and `calculateScore()` interpret the finding as `failure`.

This is intentionally fail-closed. A finding cannot become non-penalizing merely because an older producer does not know the classification field.

New producers must use one of the four supported values. Unsupported values are rejected.

## Scoring rules

Only `failure` findings contribute severity penalties. Only a `failure` with `critical` severity triggers the configured critical gate. Findings from an unweighted specialist block scoring only when classified as `failure`.

Any `inconclusive` finding blocks certification independently of the numeric score. The score may remain 100 because no confirmed defect has been penalized, but `passed` must be false and `blockedByInconclusive` must be true.

The scoring result exposes `classificationCounts` for all four categories. The audit summary exposes the same counts for quick inspection.

## Visual QA classification policy

The current Visual QA rules use conservative classifications:

| Rule / signal | Classification | Rationale |
| --- | --- | --- |
| Very small text, measured body typography, small target size | `warning` | Size thresholds are useful signals but do not cover every intentional design or applicable exception. |
| Large vertical empty space | `warning` | Space can be intentional; geometry alone does not prove a broken layout. |
| Geometric interactive overlap or an isolated/weak hit-test signal | `warning` | The boxes intersect, but fewer than 60% of the five sampled hit-test points confirm obstruction. |
| Interactive overlap with majority hit-test obstruction | `failure` | Browser hit testing confirms obstruction in at least three of five valid sampled points (60%); fewer than five samples remain a warning. |
| Phrase-based opposite-language match | `warning` | Phrase matching is high-confidence but cannot judge every context or loanword. |
| Missing document language, with localization audit skipped | `inconclusive` | Localization coverage cannot be established from the current evidence. |
| Measured text/component contrast below its applicable ratio | `failure` | The foreground/background colors and ratio were resolved and measured. |
| Self-clipped text with deliberate ellipsis or line clamp | `warning` | Truncation may be intentional and needs contextual review. |
| Other measured self-clipping and ancestor clipping | `failure` | Content is geometrically cut off. |
| Wrong responsive composition direction or missing composition side | `failure` | The marked layout does not match its declared responsive direction. |
| Column/stack proportions or alignment outside advisory ranges | `warning` | These proportion thresholds are heuristic. Reversed DOM order is valid when the geometric axis is correct; excessive horizontal column separation (over max(48px, 10% of the pair width)) is reported as a warning, not a direction failure. |
| Carousel hidden-slide visibility violation or mismatch against an explicitly declared active-slide count | `failure` | Hidden/aria-hidden/inert slides must not remain exposed; an explicit data-qa-carousel-active-count contract is measured directly. A carousel with multiple visible slides and no declared active count is a warning, not a confirmed defect. |
| Language text-direction mismatch | `failure` | The selected language direction and computed document direction disagree. |
| Measured document scroll width beyond the viewport | `failure` | The page itself has horizontal overflow, measured from the document dimensions. |
| A visible element crossing a viewport edge or a fixed-width element on mobile, without measured document overflow | `warning` | The element may be intentionally contained in a horizontal scroller, carousel, or off-canvas region; its geometry alone does not prove page overflow. |
| Primary container width heuristic and theme transition drift | `warning` | These signals can be deliberate or affected by dynamic UI state. |

This policy changes classification, not collection coverage or configured measurement thresholds. Warnings remain in reports and are not deleted. Deterministic failure gates, browser evidence, axe coverage, baseline completeness and rule execution errors remain active.

## Dashboard and retained history

The local dashboard persists each finding classification and the per-run classification counts. Current-snapshot analytics aggregate classifications separately from severity. A high-severity warning alone produces an observations state, not `REVIEW_REQUIRED`; only confirmed high/critical failures activate that severity-based review gate. Inconclusive snapshots are surfaced as `INCONCLUSIVE` and always require review. Existing history records that lack the field retain the legacy `failure` interpretation.

## Reports

JSON reports retain the `classification` field on each diagnostic and include classification counts. HTML and Markdown reports show classification beside severity and distinguish:

- `PASS`
- `PASS WITH WARNINGS`
- `PASS WITH OBSERVATIONS`
- `PASS WITH WARNINGS AND OBSERVATIONS`
- `INCONCLUSIVE — REVIEW REQUIRED`
- `REVIEW REQUIRED`

An inconclusive diagnostic or incomplete requested coverage must never be presented as a clean pass.
