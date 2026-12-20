const MAX_FINDINGS_PER_GROUP = 8;

export const erpAdminRules = [
  {
    id: "ui-ux.erp-form-label-coverage",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.erpAdminMetrics;
      if (!metrics || !Array.isArray(metrics.forms)) return [];
      return metrics.forms.flatMap((form, index) => {
        const fields = form.unlabeledFields ?? [];
        if (form.fieldCount < 2 || !fields.length) return [];
        const ratio = fields.length / Math.max(1, form.fieldCount);
        return [{
          id: "UIERP-001-" + (index + 1),
          title: "Administrative form contains fields without persistent labels",
          description: form.selector + " has " + fields.length + " of " + form.fieldCount +
            " measured fields without a visible or programmatic persistent label. Placeholder text alone is not treated as a label.",
          severity: ratio >= 0.5 ? "high" : "medium",
          classification: "warning",
          location: form.selector,
          evidence: {
            kind: "erp-form-label-coverage",
            formSelector: form.selector,
            fieldCount: form.fieldCount,
            unlabeledFieldCount: fields.length,
            unlabeledRatio: Number(ratio.toFixed(3)),
            fields: fields.slice(0, MAX_FINDINGS_PER_GROUP),
            viewport: metrics.viewport ?? context.viewport ?? null
          },
          recommendation: "Add a persistent label for each input, select and textarea. Keep placeholders as examples or formatting hints, not as the only field name; group related fields with clear section headings or fieldsets."
        }];
      });
    }
  },
  {
    id: "ui-ux.erp-form-information-architecture",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.erpAdminMetrics;
      if (!metrics || !Array.isArray(metrics.forms)) return [];
      return metrics.forms.filter((form) =>
        form.fieldCount >= 10 && form.sectionCount < 2
      ).map((form, index) => ({
        id: "UIERP-002-" + (index + 1),
        title: "Long administrative form has little visible section structure",
        description: form.selector + " contains " + form.fieldCount +
          " fields but only " + form.sectionCount + " detected section markers.",
        severity: "info",
        classification: "observation",
        location: form.selector,
        evidence: {
          kind: "erp-form-information-architecture",
          fieldCount: form.fieldCount,
          sectionCount: form.sectionCount,
          actionCount: form.actionCount,
          viewport: metrics.viewport ?? context.viewport ?? null
        },
        recommendation: "Consider grouping the form into task-oriented sections such as general information, commercial details, inventory, accounting and attachments. Use progressive disclosure only when it reduces cognitive load without hiding essential data."
      }));
    }
  },
  {
    id: "ui-ux.erp-form-actions",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.erpAdminMetrics;
      if (!metrics || !Array.isArray(metrics.forms)) return [];
      return metrics.forms.flatMap((form, index) => {
        const actions = form.unlabeledActions ?? [];
        const affectedCount = Number(form.unlabeledActionCount ?? actions.length);
        if (!affectedCount) return [];
        return [{
          id: "UIERP-003-" + (index + 1),
          title: "Administrative form contains an action without a clear name",
          description: form.selector + " contains " + affectedCount +
            " visible action control(s) without text, an accessible name or a title.",
          severity: "medium",
          classification: "warning",
          location: form.selector,
          evidence: {
            kind: "erp-form-action-naming",
            actionCount: form.actionCount,
            affectedSelectors: actions.slice(0, MAX_FINDINGS_PER_GROUP)
          },
          recommendation: "Give every icon-only action an accessible name and a visible tooltip where appropriate. Use specific action labels such as Save product, Add supplier or Cancel instead of ambiguous icons."
        }];
      });
    }
  },
  {
    id: "ui-ux.erp-dashboard-kpi-labels",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.erpAdminMetrics;
      if (!metrics || !Array.isArray(metrics.kpiCards)) return [];
      return metrics.kpiCards.flatMap((card, index) => {
        if (card.labelPresent && card.valuePresent) return [];
        return [{
          id: "UIERP-004-" + (index + 1),
          title: "Dashboard metric card lacks a clear label or value",
          description: card.selector + " was detected as a KPI/statistic card but " +
            (!card.labelPresent && !card.valuePresent ? "has no identifiable label or numeric value."
              : !card.labelPresent ? "has no identifiable metric label." : "has no identifiable metric value."),
          severity: "medium",
          classification: "warning",
          location: card.selector,
          evidence: {
            kind: "erp-dashboard-kpi-structure",
            labelPresent: card.labelPresent,
            valuePresent: card.valuePresent,
            explicitKpiMarker: card.explicit,
            textLength: card.textLength,
            viewport: metrics.viewport ?? context.viewport ?? null
          },
          recommendation: "Give each KPI a concise, unambiguous title and a clearly readable value with units where needed. Keep the metric definition and period understandable without relying on color alone."
        }];
      });
    }
  },
  {
    id: "ui-ux.erp-dashboard-trend-context",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.erpAdminMetrics;
      const cards = metrics?.kpiCards ?? [];
      const withoutTrend = cards.filter((card) => card.trendContextPresent !== true);
      if (cards.length < 3 || withoutTrend.length === 0) return [];
      return [{
        id: "UIERP-005",
        title: "Dashboard KPI cards do not expose comparison context",
        description: withoutTrend.length + " of " + cards.length + " KPI cards have no explicit period or trend comparison in their visible text.",
        severity: "info",
        classification: "observation",
        location: null,
        evidence: {
          kind: "erp-dashboard-trend-context",
          kpiCardCount: cards.length,
          cardsWithoutContext: withoutTrend.length,
          sampledCards: withoutTrend.slice(0, MAX_FINDINGS_PER_GROUP).map((card) => card.selector),
          viewport: metrics.viewport ?? context.viewport ?? null
        },
        recommendation: "Consider adding a meaningful comparison such as versus the previous period, target attainment or trend direction where it helps an administrator act. Do not add trend badges to metrics where comparison would be misleading."
      }];
    }
  },
  {
    id: "ui-ux.erp-table-workflow-tools",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.erpAdminMetrics;
      if (!metrics || !Array.isArray(metrics.tables)) return [];
      return metrics.tables.filter((table) =>
        table.rowCount >= 30 && !table.hasSearch && !table.hasPagination
      ).map((table, index) => ({
        id: "UIERP-006-" + (index + 1),
        title: "Large administrative table has no detected search or pagination",
        description: table.selector + " displays " + table.rowCount +
          " rows without a nearby search control or pagination element detected by the audit.",
        severity: "info",
        classification: "observation",
        location: table.selector,
        evidence: {
          kind: "erp-table-workflow-tools",
          rowCount: table.rowCount,
          columnCount: table.columnCount,
          hasSearch: table.hasSearch,
          hasFilter: table.hasFilter,
          hasPagination: table.hasPagination,
          viewport: metrics.viewport ?? context.viewport ?? null
        },
        recommendation: "Consider server-side pagination, indexed search and task-relevant filters. Preserve sorting and current filter state when navigating pages; confirm that all records remain reachable."
      }));
    }
  },
  {
    id: "ui-ux.erp-table-density",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.erpAdminMetrics;
      if (!metrics || !Array.isArray(metrics.tables)) return [];
      return metrics.tables.filter((table) => table.columnCount >= 10).map((table, index) => ({
        id: "UIERP-007-" + (index + 1),
        title: "Administrative table has high column density",
        description: table.selector + " contains " + table.columnCount +
          " detected columns, which may make scanning and comparison difficult on constrained screens.",
        severity: "info",
        classification: "observation",
        location: table.selector,
        evidence: {
          kind: "erp-table-column-density",
          rowCount: table.rowCount,
          columnCount: table.columnCount,
          widthPx: table.widthPx,
          scrollWidthPx: table.scrollWidthPx,
          clientWidthPx: table.clientWidthPx,
          viewport: metrics.viewport ?? context.viewport ?? null
        },
        recommendation: "Prioritize the fields needed for the current administrative task. Consider optional columns, column chooser, responsive priority, saved views or row details. Keep critical identifiers and status visible."
      }));
    }
  },
  {
    id: "ui-ux.erp-admin-scan-completeness",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.erpAdminMetrics;
      if (!metrics || metrics.status !== "truncated") return [];
      const forms = Array.isArray(metrics.forms) ? metrics.forms : [];
      const tables = Array.isArray(metrics.tables) ? metrics.tables : [];
      const geometryTruncations = forms.filter((form) => form.fieldGeometryTruncated);
      const overlapTruncations = forms.filter((form) => form.overlapPairsTruncated);
      const tableTruncations = tables.filter((table) => table.rowsTruncated || table.columnsTruncated);
      return [{
        id: "UIERP-008",
        title: "ERP/admin structure scan reached a collection limit",
        description: "The bounded scan reached one or more collection limits; form geometry, overlap samples or table rows/columns may be incomplete.",
        severity: "low",
        classification: "inconclusive",
        location: null,
        evidence: {
          kind: "erp-admin-scan-truncated",
          formCount: metrics.formCount,
          formCountObserved: metrics.formCountObserved ?? metrics.formCount,
          fieldsMeasured: metrics.fieldsMeasured,
          fieldsObserved: metrics.fieldsObserved ?? metrics.fieldsMeasured,
          actionsMeasured: metrics.actionsMeasured,
          actionsObserved: metrics.actionsObserved ?? metrics.actionsMeasured,
          kpiCardCount: metrics.kpiCardCount,
          kpiCardCountObserved: metrics.kpiCardCountObserved ?? metrics.kpiCardCount,
          tableCount: metrics.tableCount,
          tableCountObserved: metrics.tableCountObserved ?? metrics.tableCount,
          geometryTruncatedFormCount: geometryTruncations.length,
          overlapPairsTruncatedFormCount: overlapTruncations.length,
          truncatedTableCount: tableTruncations.length,
          geometryTruncations: geometryTruncations.slice(0, 20).map((form) => ({
            selector: form.selector,
            fieldGeometryCount: form.fieldGeometryCount,
            fieldGeometryTotalCount: form.fieldGeometryTotalCount
          })),
          overlapTruncations: overlapTruncations.slice(0, 20).map((form) => ({
            selector: form.selector,
            overlapPairsSampled: form.overlapPairs?.length ?? 0
          })),
          tableTruncations: tableTruncations.slice(0, 20).map((table) => ({
            selector: table.selector,
            rowCountMeasured: table.rowCount,
            rowCountObserved: table.rowCountObserved,
            rowsTruncated: table.rowsTruncated,
            columnCountMeasured: table.columnCount,
            columnCountObserved: table.columnCountObserved,
            columnsTruncated: table.columnsTruncated
          })),
          scanLimits: metrics.scanLimits
        },
        recommendation: "Treat this report as partial. Run the audit against a focused screen or deliberately adjust the bounded limits after profiling; do not interpret an incomplete scan as a clean result."
      }];
    }
  },
  {
    id: "ui-ux.erp-form-field-overlap",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.erpAdminMetrics;
      if (!metrics || !Array.isArray(metrics.forms)) return [];
      return metrics.forms.flatMap((form, index) => {
        const overlaps = form.overlapPairs ?? [];
        if (!overlaps.length) return [];
        return [{
          id: "UIERP-009-" + (index + 1),
          title: "Administrative form fields overlap",
          description: form.selector + " contains " + overlaps.length +
            " pair(s) of rendered input controls whose measured rectangles overlap materially.",
          severity: "high",
          classification: "failure",
          location: form.selector,
          evidence: {
            kind: "erp-form-field-overlap",
            fieldGeometryCount: form.fieldGeometryCount,
            overlapPairs: overlaps.slice(0, MAX_FINDINGS_PER_GROUP),
            viewport: metrics.viewport ?? context.viewport ?? null
          },
          recommendation: "Separate the affected controls in the form layout. Inspect absolute positioning, grid/flex placement, negative margins, fixed widths and responsive breakpoints. Confirm labels and focus targets remain visually distinct."
        }];
      });
    }
  },
  {
    id: "ui-ux.erp-dashboard-card-sizing",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.erpAdminMetrics;
      if (!metrics || !Array.isArray(metrics.kpiCardGroups)) return [];
      return metrics.kpiCardGroups.flatMap((group, index) =>
        (group.sizeAnomalies ?? []).map((item, itemIndex) => ({
          id: "UIERP-010-" + (index + 1) + "-" + (itemIndex + 1),
          title: "Dashboard KPI cards have inconsistent dimensions",
          description: item.selector + " measures " + item.widthPx + "×" + item.heightPx +
            "px, compared with sibling KPI cards in " + group.selector + " (peer median " +
            item.medianWidthPx + "×" + item.medianHeightPx + "px).",
          severity: Math.max(item.widthRatio || 1, item.heightRatio || 1) >= 2 ? "high" : "medium",
          classification: "warning",
          location: item.selector,
          evidence: {
            kind: "erp-dashboard-card-size-outlier",
            groupSelector: group.selector,
            cardCount: group.cardCount,
            measuredWidthPx: item.widthPx,
            measuredHeightPx: item.heightPx,
            medianWidthPx: item.medianWidthPx,
            medianHeightPx: item.medianHeightPx,
            widthRatio: item.widthRatio,
            heightRatio: item.heightRatio,
            reason: item.reason,
            peerCount: item.peerCount,
            viewport: metrics.viewport ?? context.viewport ?? null
          },
          recommendation: "Compare the card's padding, min-height, grid column span, content wrapping and responsive rules with its sibling KPI cards. Preserve intentional featured cards only when their hierarchy is deliberate and remains balanced."
        }))
      );
    }
  },
  {
    id: "ui-ux.erp-table-horizontal-clipping",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.erpAdminMetrics;
      if (!metrics || !Array.isArray(metrics.tables)) return [];
      return metrics.tables.filter((table) => table.containerClippedHorizontally === true)
        .map((table, index) => ({
          id: "UIERP-011-" + (index + 1),
          title: "Administrative table is clipped by its container",
          description: table.selector + " overflows " + table.containerSelector +
            " (" + table.containerScrollWidthPx + "px scroll width versus " +
            table.containerClientWidthPx + "px visible width) while horizontal overflow is " +
            table.containerOverflowX + ".",
          severity: "high",
          classification: "failure",
          location: table.selector,
          evidence: {
            kind: "erp-table-horizontal-clipping",
            containerSelector: table.containerSelector,
            containerWidthPx: table.containerWidthPx,
            containerScrollWidthPx: table.containerScrollWidthPx,
            containerClientWidthPx: table.containerClientWidthPx,
            containerOverflowX: table.containerOverflowX,
            viewport: metrics.viewport ?? context.viewport ?? null
          },
          recommendation: "Do not hide required table columns behind overflow clipping. Use a deliberate horizontal-scroll wrapper, responsive priority columns or a row-details view, and keep the record actions reachable."
        }));
    }
  },

  {
    id: "ui-ux.erp-form-field-size-consistency",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.erpAdminMetrics;
      if (!metrics || !Array.isArray(metrics.forms)) return [];
      return metrics.forms.flatMap((form, formIndex) =>
        (form.fieldSizeAnomalies ?? []).map((item, itemIndex) => ({
          id: "UIERP-012-" + (formIndex + 1) + "-" + (itemIndex + 1),
          title: "Equivalent form fields have inconsistent dimensions",
          description: item.selector + " measures " + item.widthPx + "×" + item.heightPx +
            "px, compared with same-purpose fields in " + form.selector +
            " (median height " + item.medianHeightPx + "px" +
            (item.medianWidthPx === null ? "" : ", same-row median width " + item.medianWidthPx + "px") + ").",
          severity: Math.max(item.heightRatio || 1,
            item.widthRatio === null ? 1 : Math.max(item.widthRatio, 1 / Math.max(item.widthRatio, 0.01))) >= 2
            ? "high" : "medium",
          classification: "warning",
          location: item.selector,
          evidence: {
            kind: "erp-form-field-size-outlier",
            formSelector: form.selector,
            semanticType: item.semanticType,
            measuredWidthPx: item.widthPx,
            measuredHeightPx: item.heightPx,
            medianWidthPx: item.medianWidthPx,
            medianHeightPx: item.medianHeightPx,
            widthRatio: item.widthRatio,
            heightRatio: item.heightRatio,
            reason: item.reason,
            peerCount: item.peerCount,
            sameRowPeerCount: item.sameRowPeerCount,
            viewport: metrics.viewport ?? context.viewport ?? null
          },
          recommendation: "Compare only fields with the same purpose and native type. Review control height, padding, line-height and, for fields on the same row, the grid column and width constraints. Preserve intentional full-width or emphasized fields when the layout makes their role clear."
        }))
      );
    }
  },

  {
    id: "ui-ux.erp-form-action-layout",
    specialist: "ui-ux",
    evaluate(context) {
      const metrics = context.erpAdminMetrics;
      if (!metrics || !Array.isArray(metrics.forms)) return [];
      return metrics.forms.flatMap((form, formIndex) =>
        (form.actionLayoutAnomalies ?? []).map((item, itemIndex) => ({
          id: "UIERP-013-" + (formIndex + 1) + "-" + (itemIndex + 1),
          title: item.heightOutlier
            ? "Form action buttons have inconsistent heights"
            : "Form action buttons are vertically misaligned",
          description: item.selector + " measures " + item.widthPx + "×" + item.heightPx +
            "px and differs from comparable form actions in " + form.selector +
            (item.heightOutlier ? " (peer median height " + item.medianHeightPx + "px)." :
              " (vertical-center offset " + item.alignmentDeltaPx + "px)."),
          severity: item.heightOutlier && item.heightRatio >= 2 ? "high" : "medium",
          classification: "warning",
          location: item.selector,
          evidence: {
            kind: "erp-form-action-layout",
            formSelector: form.selector,
            measuredWidthPx: item.widthPx,
            measuredHeightPx: item.heightPx,
            medianHeightPx: item.medianHeightPx,
            heightRatio: item.heightRatio,
            heightOutlier: item.heightOutlier,
            alignmentDeltaPx: item.alignmentDeltaPx,
            peerCenterYPx: item.peerCenterYPx,
            sameRowPeerCount: item.sameRowPeerCount,
            peerCount: item.peerCount,
            viewport: metrics.viewport ?? context.viewport ?? null
          },
          recommendation: "Align form actions to a consistent control height and shared visual axis. Inspect button padding, min-height, line-height, icon alignment and wrapper alignment. Keep intentionally emphasized actions distinct through color or weight rather than accidental size differences."
        }))
      );
    }
  },
]; 
