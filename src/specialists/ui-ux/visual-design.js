export const visualDesignRules = [
  {
    id: "ui-ux.component-size-consistency",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.visualDesignMetrics;
      if (!metrics || !Array.isArray(metrics.groups)) return [];
      return metrics.groups.flatMap((group, groupIndex) =>
        (group.sizeOutliers ?? []).map((item, itemIndex) => ({
          id: "UIUX-022-" + (groupIndex + 1) + "-" + (itemIndex + 1),
          title: "Interface components have inconsistent dimensions",
          description: item.selector + " measures " + item.widthPx + "×" + item.heightPx +
            "px, while comparable " + group.category + " components in " + group.selector +
            " have a median size of " + group.medianWidthPx + "×" + group.medianHeightPx + "px.",
          severity: Math.max(Number(item.widthRatio) || 1, Number(item.heightRatio) || 1) >= 2.1
            ? "high" : "medium",
          classification: "warning",
          location: item.selector,
          evidence: {
            kind: "same-group-component-size-outlier",
            groupSelector: group.selector,
            groupKind: group.groupKind,
            category: group.category,
            componentCount: group.componentCount,
            measuredWidthPx: item.widthPx,
            measuredHeightPx: item.heightPx,
            medianWidthPx: item.medianWidthPx,
            medianHeightPx: item.medianHeightPx,
            widthRatio: item.widthRatio,
            heightRatio: item.heightRatio,
            reason: item.reason,
            viewport: metrics.viewport ?? context.viewport ?? null
          },
          recommendation: "Compare this control with its peers in the same form, filter bar or action group. Check height, padding, line-height, min-height, width constraints and flex/grid stretching. Keep intentional primary actions or full-width fields, but make the size difference explicit and consistent."
        }))
      );
    }
  },
  {
    id: "ui-ux.component-row-alignment",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.visualDesignMetrics;
      if (!metrics || !Array.isArray(metrics.groups)) return [];
      return metrics.groups.flatMap((group, groupIndex) =>
        (group.alignmentOutliers ?? []).map((item, itemIndex) => ({
          id: "UIUX-023-" + (groupIndex + 1) + "-" + (itemIndex + 1),
          title: "Interface controls are vertically misaligned",
          description: item.selector + " is offset by " + item.deltaPx +
            "px from the median vertical center of comparable controls in " + group.selector + ".",
          severity: item.deltaPx >= 24 ? "high" : "medium",
          classification: "warning",
          location: item.selector,
          evidence: {
            kind: "same-row-control-alignment",
            groupSelector: group.selector,
            groupKind: group.groupKind,
            category: group.category,
            centerYPx: item.centerYPx,
            peerCenterYPx: item.peerCenterYPx,
            deltaPx: item.deltaPx,
            tolerancePx: item.tolerancePx,
            peerCount: item.peerCount,
            viewport: metrics.viewport ?? context.viewport ?? null
          },
          recommendation: "Align equivalent controls on the same visual axis. Inspect flex/grid align-items, margins, line-height, intrinsic control styles and wrapper heights at the affected viewport. Check the rendered row before changing shared styles."
        }))
      );
    }
  },
  {
    id: "ui-ux.component-column-alignment",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.visualDesignMetrics;
      if (!metrics || !Array.isArray(metrics.groups)) return [];
      return metrics.groups.flatMap((group, groupIndex) =>
        (group.columnAlignmentOutliers ?? []).map((item, itemIndex) => ({
          id: "UIUX-026-" + (groupIndex + 1) + "-" + (itemIndex + 1),
          title: "Form controls are horizontally misaligned",
          description: item.selector + " begins " + item.deltaPx +
            "px away from the repeated left edge of comparable fields in " + group.selector + ".",
          severity: item.deltaPx >= 24 ? "high" : "medium",
          classification: "warning",
          location: item.selector,
          evidence: {
            kind: "same-column-field-alignment",
            groupSelector: group.selector,
            groupKind: group.groupKind,
            leftPx: item.leftPx,
            peerLeftPx: item.peerLeftPx,
            deltaPx: item.deltaPx,
            tolerancePx: item.tolerancePx,
            peerCount: item.peerCount,
            viewport: metrics.viewport ?? context.viewport ?? null
          },
          recommendation: "Check the form grid, wrapper padding, margins, grid-column placement and width constraints. Compare fields that belong to the same vertical column; do not force distinct form columns onto one alignment line."
        }))
      );
    }
  },
  {
    id: "ui-ux.oversized-control",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.visualDesignMetrics;
      if (!metrics || !Array.isArray(metrics.oversizedControls)) return [];
      return metrics.oversizedControls.map((item, index) => ({
        id: "UIUX-024-" + (index + 1),
        title: "Interactive control is unusually tall",
        description: item.selector + " is " + item.heightPx +
          "px tall, exceeding the viewport-relative advisory threshold of " + item.thresholdPx + "px.",
        severity: item.viewportHeightRatio >= 0.18 ? "high" : "medium",
        classification: "warning",
        location: item.selector,
        evidence: {
          kind: "oversized-interactive-control",
          category: item.category,
          widthPx: item.widthPx,
          heightPx: item.heightPx,
          thresholdPx: item.thresholdPx,
          viewportHeightPx: item.viewportHeightPx,
          viewportHeightRatio: item.viewportHeightRatio,
          groupSelector: item.groupSelector,
          viewport: metrics.viewport ?? context.viewport ?? null
        },
        recommendation: "Review the control's rendered height, padding, min-height, line-height and parent alignment. Compare it with other controls in the same task area. Do not shrink intentional large touch targets or primary actions without checking usability."
      }));
    }
  },
  {
    id: "ui-ux.overlay-geometry",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.visualDesignMetrics;
      if (!metrics || !Array.isArray(metrics.overlayMetrics)) return [];
      return metrics.overlayMetrics.flatMap((overlay, index) => {
        const menuLike = overlay.menuLike === true;
        const clipped = menuLike && Array.isArray(overlay.outsideViewportEdges) &&
          overlay.outsideViewportEdges.length > 0;
        if (!clipped && !(menuLike && overlay.oversized === true)) return [];
        const edges = (overlay.outsideViewportEdges ?? []).join(", ");
        return [{
          id: "UIUX-027-" + (index + 1),
          title: clipped ? "Open menu extends beyond the visible viewport" : "Open menu occupies an unusually large viewport area",
          description: clipped
            ? overlay.selector + " extends beyond the viewport on the " + edges + " edge(s)."
            : overlay.selector + " occupies " + Math.round(Number(overlay.areaRatio || 0) * 100) +
              "% of the viewport (" + overlay.widthPx + "×" + overlay.heightPx + "px).",
          severity: clipped ? "high" : "medium",
          classification: clipped ? "failure" : "warning",
          location: overlay.selector,
          evidence: {
            kind: "menu-overlay-geometry",
            role: overlay.role,
            widthPx: overlay.widthPx,
            heightPx: overlay.heightPx,
            viewportWidthPx: overlay.viewportWidthPx,
            viewportHeightPx: overlay.viewportHeightPx,
            widthRatio: overlay.widthRatio,
            heightRatio: overlay.heightRatio,
            areaRatio: overlay.areaRatio,
            outsideViewportEdges: overlay.outsideViewportEdges,
            scrollWidthPx: overlay.scrollWidthPx,
            clientWidthPx: overlay.clientWidthPx,
            scrollHeightPx: overlay.scrollHeightPx,
            clientHeightPx: overlay.clientHeightPx
          },
          recommendation: clipped
            ? "Reposition the menu relative to its trigger, constrain its maximum height to the available viewport space, and provide internal scrolling where needed. Verify keyboard focus and pointer access to every menu item."
            : "Review whether the menu needs to occupy this much of the viewport. Consider a bounded max-width/max-height, internal scrolling and a layout that keeps the triggering context visible. Large menus may be intentional, so confirm the interaction before changing it."
        }];
      });
    }
  },
  {
    id: "ui-ux.visual-design-scan-completeness",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.visualDesignMetrics;
      if (!metrics || metrics.status !== "truncated") return [];
      return [{
        id: "UIUX-025",
        title: "Visual design scan reached its collection limit",
        description: "The audit measured " + Number(metrics.componentsMeasured || 0) +
          " visual components from " + Number(metrics.candidatesFound || 0) +
          " candidates before reaching a configured collection limit." +
          (metrics.filterToolbarScan?.status === "truncated"
            ? " Filter-toolbar coverage is also partial (" +
              Number(metrics.filterToolbarScan.toolbarsMeasured || 0) + " toolbars and " +
              Number(metrics.filterToolbarScan.controlsMeasured || 0) + " controls measured)."
            : "") + " Unmeasured controls may remain.",
        severity: "low",
        classification: "inconclusive",
        location: null,
        evidence: {
          kind: "visual-design-scan-truncated",
          candidatesFound: metrics.candidatesFound,
          componentsMeasured: metrics.componentsMeasured,
          groupsMeasured: metrics.groupsMeasured,
          filterToolbarScan: metrics.filterToolbarScan ?? null,
          scanLimits: metrics.scanLimits
        },
        recommendation: "Reduce the number of controls in the audited document or increase the bounded scan limits deliberately, then repeat the audit. Do not treat this partial measurement as a complete visual-design pass."
      }];
    }
  },
  {
    id: "ui-ux.filter-toolbar-layout",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.visualDesignMetrics;
      if (!metrics || !Array.isArray(metrics.filterToolbars)) return [];
      return metrics.filterToolbars.flatMap((toolbar, toolbarIndex) => [
        ...(toolbar.sizeAnomalies ?? []).map((item, itemIndex) => ({
          id: "UIUX-028-" + (toolbarIndex + 1) + "-" + (itemIndex + 1),
          title: "Comparable filters have inconsistent dimensions",
          description: item.selector + " measures " + item.widthPx + "×" + item.heightPx +
            "px, compared with same-purpose " + item.semanticType + " peers in " +
            toolbar.selector + " (same-row width median " +
            (item.medianWidthPx === null ? "not available" : item.medianWidthPx + "px") +
            ", peer height median " + item.medianHeightPx + "px).",
          severity: Math.max(Number(item.widthRatio) || 1, Number(item.heightRatio) || 1,
            1 / Math.max(Number(item.widthRatio) || 1, 0.01),
            1 / Math.max(Number(item.heightRatio) || 1, 0.01)) >= 2.2 ? "high" : "medium",
          classification: "warning",
          location: item.selector,
          evidence: {
            kind: "filter-toolbar-peer-size-anomaly",
            toolbarSelector: toolbar.selector,
            groupKind: toolbar.groupKind,
            semanticType: item.semanticType,
            measuredWidthPx: item.widthPx,
            measuredHeightPx: item.heightPx,
            medianWidthPx: item.medianWidthPx,
            medianHeightPx: item.medianHeightPx,
            widthRatio: item.widthRatio,
            heightRatio: item.heightRatio,
            reason: item.reason,
            peerCount: item.peerCount,
            sameRowPeerCount: item.sameRowPeerCount ?? 0,
            rowIndex: item.rowIndex ?? null,
            viewport: metrics.viewport ?? context.viewport ?? null
          },
          recommendation: "Review height against same-purpose peers and width only against same-purpose controls on the same visual row. Different control types such as search, date and select filters are intentionally compared separately; responsive wrapping is not itself an error."
        })),
        ...(toolbar.alignmentAnomalies ?? []).map((item, itemIndex) => ({
          id: "UIUX-029-" + (toolbarIndex + 1) + "-" + (itemIndex + 1),
          title: "Filter toolbar controls are vertically misaligned",
          description: item.selector + " has a vertical-center offset of " + item.deltaPx +
            "px from the toolbar peer center in " + toolbar.selector + ".",
          severity: item.deltaPx >= 24 ? "high" : "medium",
          classification: "warning",
          location: item.selector,
          evidence: {
            kind: "filter-toolbar-row-alignment",
            toolbarSelector: toolbar.selector,
            centerYPx: item.centerYPx,
            peerCenterYPx: item.peerCenterYPx,
            deltaPx: item.deltaPx,
            tolerancePx: item.tolerancePx,
            peerCount: item.peerCount,
            rowIndex: item.rowIndex ?? null,
            viewport: metrics.viewport ?? context.viewport ?? null
          },
          recommendation: "Align the controls on a shared visual axis. Inspect wrapper height, align-items, margins, line-height and intrinsic input styles at this viewport."
        })),
        ...(toolbar.clipped ? [{
          id: "UIUX-030-" + (toolbarIndex + 1),
          title: "Filter toolbar content is clipped horizontally",
          description: toolbar.selector + " contains controls wider than its visible content area (" +
            toolbar.scrollWidthPx + "px scroll width versus " + toolbar.clientWidthPx + "px client width).",
          severity: "high",
          classification: "failure",
          location: toolbar.selector,
          evidence: {
            kind: "filter-toolbar-horizontal-clipping",
            scrollWidthPx: toolbar.scrollWidthPx,
            clientWidthPx: toolbar.clientWidthPx,
            overflowX: toolbar.overflowX,
            outOfBoundsControls: toolbar.outOfBoundsControls,
            viewport: metrics.viewport ?? context.viewport ?? null
          },
          recommendation: "Remove unintended min-width constraints, allow the toolbar to wrap at narrow widths or use a deliberate horizontal-scroll container. Ensure filter controls remain reachable and are not hidden behind overflow clipping."
        }] : [])
      ]);
    }
  },
];
