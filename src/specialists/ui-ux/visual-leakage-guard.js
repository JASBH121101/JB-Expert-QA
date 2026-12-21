export const visualLeakageGuardRules = Object.freeze([
  {
    id: "ui-ux.visual-surface-leakage",
    specialist: "ui-ux",
    evaluate(context) {
      const audit = context.visualLeakageGuard;
      if (!audit || audit.status !== "complete") return [];
      return (audit.findings ?? []).map((item, index) => {
        const interactiveOrMedia = ["interactive", "media", "overlay"].includes(item.surfaceType);
        const criticalGeometry = item.kind === "hit-test-obstruction" ||
          item.kind === "container-escape" && interactiveOrMedia ||
          item.kind === "viewport-escape" && interactiveOrMedia;
        return {
          id: "UIUX-LEAK-" + (index + 1),
          title: item.kind === "hit-test-obstruction" ? "Interactive control is obstructed" :
            item.kind === "viewport-escape" ? "Visual surface escapes the viewport" :
              "Visual surface escapes its clipping container",
          description: item.selector + " (" + item.surfaceType + ") violates the measured " +
            item.kind.replace(/-/g, " ") + " boundary." +
            (item.interactionState ? " in " + item.interactionState : ""),
          severity: criticalGeometry ? "high" : "medium",
          classification: "failure",
          location: item.selector,
          evidence: {
            kind: item.kind,
            surfaceType: item.surfaceType,
            interactionState: item.interactionState ?? null,
            triggerSelector: item.triggerSelector ?? null,
            ancestorSelector: item.ancestorSelector ?? null,
            escapedEdges: item.escapedEdges ?? [],
            blockedSamples: item.blockedSamples ?? null,
            sampleCount: item.sampleCount ?? null,
            blockedRatio: item.blockedRatio ?? null,
            elementRect: item.elementRect ?? null,
            ancestorRect: item.ancestorRect ?? null,
            viewport: item.viewport ?? null
          },
          recommendation: item.kind === "hit-test-obstruction"
            ? "Remove the unintended overlay or stacking context that intercepts pointer input. Verify the control remains clickable in every supported state."
            : "Review the surface dimensions, positioning, clipping ancestor, z-index and responsive constraints. Keep intentional image cropping explicit; do not allow controls, dialogs or menus to be cut off."
        };
      });
    }
  }
]);
