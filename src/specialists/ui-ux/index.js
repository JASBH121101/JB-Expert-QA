import { getElements, getElementLabel, isVisible } from "../shared/context.js";

export const uiUxRules = [
  {
    id: "ui-ux.tiny-text",
    specialist: "ui-ux",
    evaluate(context) {
      // The richer browser collector applies semantic thresholds to headings,
      // body copy, controls and supporting labels. Keep this fallback only for
      // contexts that do not include those browser measurements.
      if (Array.isArray(context.layoutIntegrity?.typographyMetrics)) return [];
      const minimum = Number(context.thresholds?.minimumBodyFontPx ?? 14);
      return getElements(context, "textElements")
        .filter((element) => isVisible(element) && Number.isFinite(Number(element.fontSize)) && Number(element.fontSize) < minimum)
        .map((element, index) => ({
          id: `UIUX-001-${index + 1}`,
          title: "Text is below configured minimum size",
          description: `${getElementLabel(element)} uses ${Number(element.fontSize)}px text; configured minimum is ${minimum}px.`,
          severity: Number(element.fontSize) < 10 ? "high" : "medium",
          classification: "warning",
          location: element.selector ?? null,
          evidence: { fontSizePx: Number(element.fontSize), minimumFontSizePx: minimum },
          recommendation: "Increase the text size or verify that the text is intentionally secondary and remains legible."
        }));
    }
  },
  {
    id: "ui-ux.oversized-empty-space",
    specialist: "ui-ux",
    evaluate(context) {
      const pageThreshold = Number(context.thresholds?.largeEmptySpacePx ?? 160);
      const controlThreshold = Number(context.thresholds?.largeControlGapPx ?? 96);
      return getElements(context, "verticalGaps")
        .filter((gap) => {
          const threshold = gap.controlPair === true ? controlThreshold : pageThreshold;
          return isVisible(gap) && Number(gap.height) >= threshold && gap.containsContent !== true;
        })
        .map((gap, index) => {
          const heightPx = Number(gap.height);
          const controlPair = gap.controlPair === true;
          const threshold = controlPair ? controlThreshold : pageThreshold;
          const parent = gap.parentSelector ? " inside " + gap.parentSelector : "";
          const previous = gap.previousSelector ? " after " + gap.previousSelector : "";
          return {
            id: `UIUX-002-${index + 1}`,
            title: controlPair ? "Excessive spacing between adjacent controls" : "Large unexplained vertical gap",
            description: `A vertical gap of ${heightPx}px was measured${parent}${previous} without detected content.`,
            severity: heightPx >= threshold * 1.5 ? "high" : "medium",
            classification: "warning",
            location: gap.selector ?? null,
            evidence: {
              heightPx,
              thresholdPx: threshold,
              controlPair,
              previousSelector: gap.previousSelector ?? null,
              parentSelector: gap.parentSelector ?? null,
              layoutMode: gap.layoutMode ?? "document-flow"
            },
            recommendation: controlPair
              ? "Keep adjacent form and catalogue controls visually grouped. Check margin, padding, flex/grid gap and reserved empty wrappers; large separation interrupts the task flow."
              : "Check margins, padding, min-height, empty containers, and reserved media areas. Confirm the gap is not intentional before changing it."
          };
        });
    }
  },
  {
    id: "ui-ux.small-interactive-target",
    specialist: "ui-ux",
    evaluate(context) {
      const minimum = Number(context.thresholds?.minimumTargetSizePx ?? 24);
      return getElements(context, "interactiveElements")
        .filter((element) => isVisible(element) &&
          Number.isFinite(Number(element.width)) && Number.isFinite(Number(element.height)) &&
          (Number(element.width) < minimum || Number(element.height) < minimum))
        .map((element, index) => ({
          id: `UIUX-003-${index + 1}`,
          title: "Interactive target is unusually small",
          description: `${getElementLabel(element)} measures ${Number(element.width)}×${Number(element.height)}px in ${element.state ?? "the initial page state"}.`,
          severity: "medium",
          classification: "warning",
          location: element.selector ?? null,
          evidence: { widthPx: Number(element.width), heightPx: Number(element.height), configuredMinimumPx: minimum, state: element.state ?? "initial", triggerSelector: element.triggerSelector ?? null, screenshotPath: element.screenshotPath ?? null },
          recommendation: "Increase the clickable or touch area, or provide sufficient spacing around the control."
        }));
    }
  },
  {
    id: "ui-ux.interactive-overlap",
    specialist: "ui-ux",
    evaluate(context) {
      return getElements(context, "interactiveOverlaps")
        .filter((overlap) =>
          Number.isFinite(Number(overlap.overlapPercentOfSmallerTarget)) &&
          Number(overlap.overlapPercentOfSmallerTarget) >= 8
        )
        .map((overlap, index) => {
          const overlapPercent = Number(overlap.overlapPercentOfSmallerTarget);
          const blockedRatio = Number(overlap.blockedSampleRatio);
          const sampleCount = Number(overlap.sampleCount);
          // A single sampled point can be a transient edge/stacking artifact.
          // Require at least the five planned hit-test samples and a majority result
          // before treating an obstruction as a confirmed failure.
          const hasCompleteHitTest = Number.isInteger(sampleCount) && sampleCount >= 5;
          const blocked = hasCompleteHitTest && Boolean(overlap.blockedSelector) &&
            Number.isFinite(blockedRatio) && blockedRatio >= 0.6 && blockedRatio <= 1;
          const severity = blocked && blockedRatio >= 0.6 && overlapPercent >= 25
            ? "high"
            : blocked || overlapPercent >= 25
              ? "medium"
              : "low";
          const location = [overlap.selectorA, overlap.selectorB].filter(Boolean).join(" ↔ ") || null;
          const obstruction = blocked
            ? (overlap.blockingSelector
                ? overlap.blockingSelector + " covers " + overlap.blockedSelector
                : overlap.blockedSelector + " is obscured")
            : overlap.blockedSelector
              ? "Hit-test evidence is incomplete or did not confirm a consistent obstruction"
              : "Neither target consistently blocked the other's hit test";

          return {
            id: "UIUX-004-" + (index + 1),
            title: blocked
              ? "Interactive control is obscured by an overlapping element"
              : "Interactive controls overlap",
            description: (overlap.selectorA || "Control A") + " and " +
              (overlap.selectorB || "Control B") + " intersect by " + overlapPercent +
              "% of the smaller target in " + (overlap.state ?? "the initial page state") + ". " + obstruction + ".",
            severity,
            classification: blocked ? "failure" : "warning",
            location,
            evidence: {
              selectorA: overlap.selectorA ?? null,
              selectorB: overlap.selectorB ?? null,
              overlapAreaPx2: Number(overlap.overlapAreaPx2 ?? 0),
              overlapPercentOfSmallerTarget: overlapPercent,
              blockedSelector: overlap.blockedSelector ?? null,
              blockingSelector: overlap.blockingSelector ?? null,
              blockedSampleRatio: blockedRatio,
              sampleCount: Number(overlap.sampleCount ?? 0),
              positionA: overlap.positionA ?? null,
              positionB: overlap.positionB ?? null,
              zIndexA: overlap.zIndexA ?? null,
              zIndexB: overlap.zIndexB ?? null,
              state: overlap.state ?? "initial",
              triggerSelector: overlap.triggerSelector ?? null,
              screenshotPath: overlap.screenshotPath ?? null
            },
            recommendation: "Separate the controls at this viewport or correct their positioning and stacking order. Check the page in the affected viewport and confirm that every visible control has an unobstructed, independent hit target. Intentional menus and dialogs should not leave background controls interactable."
          };
        });
    }
  }
];
