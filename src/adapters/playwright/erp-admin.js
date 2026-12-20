export const ERP_ADMIN_LIMITS = Object.freeze({
  maxForms: 80,
  maxFields: 800,
  maxActions: 500,
  maxKpiCards: 120,
  maxTables: 60,
  maxFieldGeometryPerForm: 80,
  maxOverlapPairsPerForm: 20,
  maxRowsPerTable: 500,
  maxColumnsPerTable: 80
});

export async function collectErpAdminMetrics(page) {
  if (!page || typeof page.evaluate !== "function") {
    throw new TypeError("collectErpAdminMetrics requires a Playwright page");
  }

  return page.evaluate((limits) => {
    const visible = (element) => {
      if (!element || element.getAttribute("aria-hidden") === "true") return false;
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" &&
        Number(style.opacity) !== 0 && rect.width > 0 && rect.height > 0;
    };
    const text = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    const selectorFor = (element) => {
      if (element.id) return "#" + CSS.escape(element.id);
      const testId = element.getAttribute("data-testid");
      if (testId) return "[data-testid=\"" + CSS.escape(testId) + "\"]";
      const classes = [...(element.classList ?? [])].slice(0, 2)
        .filter((name) => /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(name));
      return element.tagName.toLowerCase() +
        (classes.length ? "." + classes.join(".") : "");
    };
    const fieldSelector = "input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='reset']),select,textarea";
    const hasPersistentLabel = (element) => {
      const ariaLabel = element.getAttribute("aria-label")?.trim();
      if (ariaLabel) return true;
      const labelledBy = (element.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/).filter(Boolean)
        .map((id) => text(document.getElementById(id))).filter(Boolean);
      if (labelledBy.length) return true;
      if (element.labels && [...element.labels].some((label) => text(label))) return true;
      const wrappingLabel = element.closest("label");
      return Boolean(wrappingLabel && text(wrappingLabel));
    };
    const actionName = (element) =>
      element.getAttribute("aria-label")?.trim() ||
      element.getAttribute("title")?.trim() ||
      element.value?.trim?.() ||
      text(element);

    const formNodes = [...document.querySelectorAll("form,[role='form']")];
    const forms = [];
    let fieldsMeasured = 0;
    let actionsMeasured = 0;
    let fieldsObserved = 0;
    let actionsObserved = 0;
    let truncated = formNodes.length > limits.maxForms;
    for (const form of formNodes.slice(0, limits.maxForms)) {
      if (!visible(form)) continue;
      const fieldNodes = [...form.querySelectorAll(fieldSelector)].filter(visible);
      fieldsObserved += fieldNodes.length;
      const fields = fieldNodes.slice(0, Math.max(0, limits.maxFields - fieldsMeasured));
      fieldsMeasured += fields.length;
      if (fieldNodes.length > fields.length) truncated = true;
      const unlabeledNodes = fields.filter((field) => !hasPersistentLabel(field));
      const unlabeledFields = unlabeledNodes.slice(0, 20).map((field) => ({
          selector: selectorFor(field),
          type: field.tagName.toLowerCase() === "input"
            ? (field.getAttribute("type") || "text").toLowerCase()
            : field.tagName.toLowerCase(),
          required: field.required === true || field.getAttribute("aria-required") === "true",
          hasPlaceholder: Boolean(field.getAttribute("placeholder")?.trim())
        }));
      const actionNodes = [...form.querySelectorAll(
        "button,input[type='submit'],input[type='button'],[role='button']"
      )].filter(visible);
      actionsObserved += actionNodes.length;
      const actions = actionNodes.slice(0, Math.max(0, limits.maxActions - actionsMeasured));
      actionsMeasured += actions.length;
      if (actionNodes.length > actions.length) truncated = true;
      const unlabeledActionNodes = actions.filter((action) => !actionName(action));

      const actionGeometry = actions.map((action) => {
        const rect = action.getBoundingClientRect();
        return {
          selector: selectorFor(action),
          widthPx: Math.round(rect.width),
          heightPx: Math.round(rect.height),
          leftPx: Math.round(rect.left),
          topPx: Math.round(rect.top),
          rightPx: Math.round(rect.right),
          centerYPx: Math.round(rect.top + rect.height / 2)
        };
      });
      const actionLayoutAnomalies = [];
      for (const action of actionGeometry) {
        const peers = actionGeometry.filter((peer) => peer !== action);
        if (!peers.length) continue;
        const peerHeights = peers.map((peer) => peer.heightPx).sort((a,b) => a-b);
        const medianHeightPx = peerHeights.length % 2
          ? peerHeights[Math.floor(peerHeights.length / 2)]
          : (peerHeights[peerHeights.length / 2 - 1] + peerHeights[peerHeights.length / 2]) / 2;
        const heightRatio = medianHeightPx > 0 ? action.heightPx / medianHeightPx : 1;
        const heightOutlier = Math.abs(action.heightPx - medianHeightPx) >= 12 &&
          (heightRatio >= 1.45 || heightRatio <= 0.69);
        const sameRowPeers = peers.filter((peer) =>
          Math.abs(peer.topPx - action.topPx) <= Math.max(8, Math.max(peer.heightPx, action.heightPx) * 0.25)
        );
        let alignmentDeltaPx = 0;
        let peerCenterYPx = action.centerYPx;
        if (sameRowPeers.length) {
          const centers = sameRowPeers.map((peer) => peer.centerYPx).sort((a,b) => a-b);
          peerCenterYPx = centers.length % 2
            ? centers[Math.floor(centers.length / 2)]
            : (centers[centers.length / 2 - 1] + centers[centers.length / 2]) / 2;
          alignmentDeltaPx = Math.abs(action.centerYPx - peerCenterYPx);
        }
        if (heightOutlier || (sameRowPeers.length > 0 && alignmentDeltaPx > 8)) {
          actionLayoutAnomalies.push({
            selector: action.selector,
            widthPx: action.widthPx,
            heightPx: action.heightPx,
            medianHeightPx: Number(medianHeightPx.toFixed(2)),
            heightRatio: Number(heightRatio.toFixed(2)),
            heightOutlier,
            alignmentDeltaPx: Number(alignmentDeltaPx.toFixed(2)),
            peerCenterYPx: Number(peerCenterYPx.toFixed(2)),
            sameRowPeerCount: sameRowPeers.length,
            peerCount: peers.length
          });
        }
      }

      const unlabeledActions = unlabeledActionNodes.slice(0, 12).map((action) => selectorFor(action));

      const geometryCandidates = fields.filter((field) =>
        !field.matches("input[type='checkbox'],input[type='radio'],input[type='file'],input[type='color']")
      );
      const fieldGeometryTruncated = geometryCandidates.length > limits.maxFieldGeometryPerForm;
      if (fieldGeometryTruncated) truncated = true;
      const geometryNodes = geometryCandidates.slice(0, limits.maxFieldGeometryPerForm);
      const fieldGeometry = geometryNodes.map((field) => {
        const rect = field.getBoundingClientRect();
        return {
          selector: selectorFor(field),
          type: field.tagName.toLowerCase() === "input"
            ? (field.getAttribute("type") || "text").toLowerCase()
            : field.tagName.toLowerCase(),
          leftPx: Math.round(rect.left),
          topPx: Math.round(rect.top),
          rightPx: Math.round(rect.right),
          bottomPx: Math.round(rect.bottom),
          widthPx: Math.round(rect.width),
          heightPx: Math.round(rect.height)
        };
      });
      const overlapPairs = [];
      let overlapPairsTruncated = false;
      for (let leftIndex = 0; leftIndex < fieldGeometry.length && !overlapPairsTruncated; leftIndex += 1) {
        for (let rightIndex = leftIndex + 1;
          rightIndex < fieldGeometry.length && !overlapPairsTruncated; rightIndex += 1) {
          const left = fieldGeometry[leftIndex];
          const right = fieldGeometry[rightIndex];
          const overlapWidth = Math.max(0, Math.min(left.rightPx, right.rightPx) -
            Math.max(left.leftPx, right.leftPx));
          const overlapHeight = Math.max(0, Math.min(left.bottomPx, right.bottomPx) -
            Math.max(left.topPx, right.topPx));
          const overlapArea = overlapWidth * overlapHeight;
          const smallerArea = Math.min(left.widthPx * left.heightPx, right.widthPx * right.heightPx);
          const overlapRatio = smallerArea > 0 ? overlapArea / smallerArea : 0;
          if (overlapArea >= 24 && overlapRatio >= 0.12) {
            if (overlapPairs.length >= limits.maxOverlapPairsPerForm) {
              overlapPairsTruncated = true;
              truncated = true;
              break;
            }
            overlapPairs.push({
              firstSelector: left.selector,
              secondSelector: right.selector,
              overlapWidthPx: overlapWidth,
              overlapHeightPx: overlapHeight,
              overlapRatio: Number(overlapRatio.toFixed(3))
            });
          }
        }
      }


      const semanticGroups = new Map();
      for (const field of fieldGeometry) {
        if (field.type === "textarea") continue;
        const semanticType = field.type === "select" ? "select"
          : ["date", "datetime-local", "month", "week"].includes(field.type) ? "date"
            : ["number", "range"].includes(field.type) ? "numeric"
              : ["email", "url", "tel", "search", "password"].includes(field.type) ? field.type
                : "text";
        if (!semanticGroups.has(semanticType)) semanticGroups.set(semanticType, []);
        semanticGroups.get(semanticType).push({ ...field, semanticType });
      }
      const fieldSizeAnomalies = [];
      for (const [semanticType, members] of semanticGroups) {
        if (members.length < 2) continue;
        for (const field of members) {
          const peers = members.filter((peer) => peer !== field);
          const peerHeights = peers.map((peer) => peer.heightPx).sort((a,b) => a-b);
          const medianHeightPx = peerHeights.length % 2
            ? peerHeights[Math.floor(peerHeights.length / 2)]
            : (peerHeights[peerHeights.length / 2 - 1] + peerHeights[peerHeights.length / 2]) / 2;
          const heightRatio = medianHeightPx > 0 ? field.heightPx / medianHeightPx : 1;
          const heightOutlier = Math.abs(field.heightPx - medianHeightPx) >= 12 &&
            (heightRatio >= 1.45 || heightRatio <= 0.69);
          const sameRowPeers = peers.filter((peer) =>
            Math.abs(peer.topPx - field.topPx) <= Math.max(8, Math.max(peer.heightPx, field.heightPx) * 0.25)
          );
          let widthOutlier = false;
          let medianWidthPx = null;
          let widthRatio = null;
          if (sameRowPeers.length) {
            const peerWidths = sameRowPeers.map((peer) => peer.widthPx).sort((a,b) => a-b);
            medianWidthPx = peerWidths.length % 2
              ? peerWidths[Math.floor(peerWidths.length / 2)]
              : (peerWidths[peerWidths.length / 2 - 1] + peerWidths[peerWidths.length / 2]) / 2;
            widthRatio = medianWidthPx > 0 ? field.widthPx / medianWidthPx : 1;
            widthOutlier = Math.abs(field.widthPx - medianWidthPx) >= 72 &&
              (widthRatio >= 2 || widthRatio <= 0.5);
          }
          if (heightOutlier || widthOutlier) {
            fieldSizeAnomalies.push({
              selector: field.selector,
              semanticType,
              widthPx: field.widthPx,
              heightPx: field.heightPx,
              medianWidthPx: medianWidthPx === null ? null : Number(medianWidthPx.toFixed(2)),
              medianHeightPx: Number(medianHeightPx.toFixed(2)),
              widthRatio: widthRatio === null ? null : Number(widthRatio.toFixed(2)),
              heightRatio: Number(heightRatio.toFixed(2)),
              reason: heightOutlier && widthOutlier ? "combined-size-outlier"
                : heightOutlier ? "height-outlier" : "same-row-width-outlier",
              peerCount: peers.length,
              sameRowPeerCount: sameRowPeers.length
            });
          }
        }
      }

      const sections = [...form.querySelectorAll(
        "fieldset,[data-form-section],[data-qa-form-section],[role='group'],legend,h2,h3,h4"
      )].filter(visible);
      forms.push({
        selector: selectorFor(form),
        fieldCount: fields.length,
        unlabeledFieldCount: unlabeledNodes.length,
        unlabeledFields,
        sectionCount: sections.length,
        actionCount: actions.length,
        unlabeledActionCount: unlabeledActionNodes.length,
        unlabeledActions,
        actionGeometry,
        actionLayoutAnomalies,
        fieldGeometryCount: fieldGeometry.length,
        fieldGeometryTotalCount: geometryCandidates.length,
        fieldGeometryTruncated,
        fieldGeometry,
        fieldSizeAnomalies,
        overlapPairs,
        overlapPairsTruncated
      });
    }

    const kpiSelector = "[data-kpi],[data-stat],[data-qa-kpi],[class*='kpi-card'],[class*='metric-card'],[class*='stat-card'],[class*='dashboard-stat']";
    const kpiNodes = [...document.querySelectorAll(kpiSelector)];
    if (kpiNodes.length > limits.maxKpiCards) truncated = true;
    const kpiCardItems = kpiNodes.slice(0, limits.maxKpiCards).filter(visible)
      .filter((element) => !element.querySelector(kpiSelector))
      .map((element) => {
        const heading = [...element.querySelectorAll(
          "h1,h2,h3,h4,h5,h6,[data-kpi-label],[data-label],.label,.title,.name"
        )].filter(visible).map(text).find(Boolean) ?? "";
        const ariaLabel = element.getAttribute("aria-label")?.trim() ?? "";
        const label = heading || ariaLabel || element.getAttribute("data-kpi-label")?.trim() || "";
        const content = text(element);
        const numericValue = [...element.querySelectorAll(
          "[data-value],output,strong,b,.value,.metric-value"
        )].filter(visible).map(text).find((value) =>
          /\d/.test(value) || /[$€£%]/.test(value)
        ) ?? (/[+-]?\d[\d,.]*(?:\s?%|\s?(?:USD|NIO|C\$|\$))?/i.test(content) ? content : "");
        const hasTrend = /\b(vs\.?|versus|compared|previous|last|mes anterior|semana anterior|año anterior|periodo|últimos|últimas)\b|[+-]\s?\d+(?:[.,]\d+)?\s?%/i.test(content);
        const rect = element.getBoundingClientRect();
        let container = element.parentElement;
        for (let depth = 0; depth < 3 && container; depth += 1) {
          const containedCards = [...container.querySelectorAll(kpiSelector)]
            .filter((candidate) => !candidate.querySelector(kpiSelector) && visible(candidate));
          if (containedCards.length >= 2) break;
          container = container.parentElement;
        }
        const containerRect = container?.getBoundingClientRect();
        return {
          selector: selectorFor(element),
          labelPresent: Boolean(label),
          valuePresent: Boolean(numericValue),
          trendContextPresent: hasTrend,
          explicit: element.hasAttribute("data-kpi") ||
            element.hasAttribute("data-stat") || element.hasAttribute("data-qa-kpi"),
          textLength: content.length,
          widthPx: Math.round(rect.width),
          heightPx: Math.round(rect.height),
          leftPx: Math.round(rect.left),
          topPx: Math.round(rect.top),
          centerYPx: Math.round(rect.top + rect.height / 2),
          containerSelector: container ? selectorFor(container) : null,
          containerWidthPx: containerRect ? Math.round(containerRect.width) : null,
          _containerElement: container
        };
      });
    const kpiGroupsByContainer = new Map();
    for (const card of kpiCardItems) {
      if (!card._containerElement) continue;
      if (!kpiGroupsByContainer.has(card._containerElement)) {
        kpiGroupsByContainer.set(card._containerElement, []);
      }
      kpiGroupsByContainer.get(card._containerElement).push(card);
    }
    const kpiCardGroups = [];
    for (const [container, cards] of kpiGroupsByContainer) {
      if (cards.length < 2) continue;
      const sizeAnomalies = [];
      for (const card of cards) {
        const peers = cards.filter((peer) => peer !== card);
        const sortedWidths = peers.map((peer) => peer.widthPx).sort((a,b) => a-b);
        const sortedHeights = peers.map((peer) => peer.heightPx).sort((a,b) => a-b);
        const medianWidthPx = sortedWidths.length % 2
          ? sortedWidths[Math.floor(sortedWidths.length / 2)]
          : (sortedWidths[sortedWidths.length / 2 - 1] + sortedWidths[sortedWidths.length / 2]) / 2;
        const medianHeightPx = sortedHeights.length % 2
          ? sortedHeights[Math.floor(sortedHeights.length / 2)]
          : (sortedHeights[sortedHeights.length / 2 - 1] + sortedHeights[sortedHeights.length / 2]) / 2;
        const widthRatio = medianWidthPx > 0 ? card.widthPx / medianWidthPx : 1;
        const heightRatio = medianHeightPx > 0 ? card.heightPx / medianHeightPx : 1;
        const widthOutlier = Math.abs(card.widthPx - medianWidthPx) >= 48 && widthRatio >= 1.8;
        const heightOutlier = Math.abs(card.heightPx - medianHeightPx) >= 14 && heightRatio >= 1.45;
        if (widthOutlier || heightOutlier) {
          sizeAnomalies.push({
            selector: card.selector,
            widthPx: card.widthPx,
            heightPx: card.heightPx,
            medianWidthPx: Number(medianWidthPx.toFixed(2)),
            medianHeightPx: Number(medianHeightPx.toFixed(2)),
            widthRatio: Number(widthRatio.toFixed(2)),
            heightRatio: Number(heightRatio.toFixed(2)),
            reason: widthOutlier && heightOutlier ? "combined-size-outlier"
              : widthOutlier ? "width-outlier" : "height-outlier",
            peerCount: peers.length
          });
        }
      }
      const rect = container.getBoundingClientRect();
      kpiCardGroups.push({
        selector: selectorFor(container),
        cardCount: cards.length,
        widthPx: Math.round(rect.width),
        heightPx: Math.round(rect.height),
        sizeAnomalies
      });
    }
    const kpiCards = kpiCardItems.map(({ _containerElement, ...card }) => card);

    const tableNodes = [...document.querySelectorAll("table,[role='grid'],[data-table]")];
    if (tableNodes.length > limits.maxTables) truncated = true;
    const tables = tableNodes.slice(0, limits.maxTables).filter(visible).map((table) => {
      const rowNodes = table.querySelectorAll("tbody tr,[role='row']");
      const rowsTruncated = rowNodes.length > limits.maxRowsPerTable;
      if (rowsTruncated) truncated = true;
      const rows = Array.from(rowNodes).slice(0, limits.maxRowsPerTable).filter(visible);
      const headerNodes = table.querySelectorAll("thead th,[role='columnheader']");
      const headerTruncated = headerNodes.length > limits.maxColumnsPerTable;
      const headerCells = Array.from(headerNodes).slice(0, limits.maxColumnsPerTable).filter(visible);
      const firstRowCellNodes = rows[0]
        ? rows[0].querySelectorAll("td,th,[role='gridcell']")
        : [];
      const firstRowCellsTruncated = firstRowCellNodes.length > limits.maxColumnsPerTable;
      const firstRowCells = Array.from(firstRowCellNodes).slice(0, limits.maxColumnsPerTable);
      const columnsTruncated = headerTruncated || firstRowCellsTruncated;
      if (columnsTruncated) truncated = true;
      const columnCount = Math.max(headerCells.length, firstRowCells.length);
      const columnsObserved = Math.max(headerNodes.length, firstRowCellNodes.length);
      let scope = table;
      for (let depth = 0; depth < 3 && scope.parentElement; depth += 1) {
        scope = scope.parentElement;
        if (scope.matches("section,article,[role='region'],[data-table-container],.table-container,.data-table-container")) break;
      }
      const nearby = [scope, scope.parentElement, scope.parentElement?.parentElement].filter(Boolean);
      const hasSearch = nearby.some((root) => root.querySelector(
        "input[type='search'],[role='search'] input,input[aria-label*='search' i],input[placeholder*='search' i],input[aria-label*='buscar' i],input[placeholder*='buscar' i]"
      ));
      const hasFilter = nearby.some((root) => root.querySelector(
        "select,input[type='date'],input[placeholder*='filter' i],input[placeholder*='filtrar' i],[data-filter]"
      ));
      const hasPagination = nearby.some((root) => root.querySelector(
        "[aria-current='page'],[aria-label*='pagination' i],[aria-label*='paginación' i],[class*='pagination'],button[aria-label*='next' i],button[aria-label*='siguiente' i]"
      ));
      const rect = table.getBoundingClientRect();
      const containerRect = scope.getBoundingClientRect();
      const containerStyle = getComputedStyle(scope);
      const containerScrollWidthPx = scope.scrollWidth;
      const containerClientWidthPx = scope.clientWidth;
      const containerOverflowX = containerStyle.overflowX;
      const containerClippedHorizontally = containerScrollWidthPx > containerClientWidthPx + 2 &&
        ["hidden", "clip"].includes(containerOverflowX);
      return {
        selector: selectorFor(table),
        containerSelector: selectorFor(scope),
        containerWidthPx: Math.round(containerRect.width),
        containerScrollWidthPx,
        containerClientWidthPx,
        containerOverflowX,
        containerClippedHorizontally,
        rowCount: rows.length,
        rowCountObserved: rowNodes.length,
        rowsTruncated,
        columnCount,
        columnCountObserved: columnsObserved,
        columnsTruncated,
        hasHeader: headerCells.length > 0 || firstRowCells.some((cell) => cell.tagName === "TH"),
        hasSearch,
        hasFilter,
        hasPagination,
        widthPx: Math.round(rect.width),
        scrollWidthPx: table.scrollWidth,
        clientWidthPx: table.clientWidth
      };
    });

    return {
      status: truncated ? "truncated" : "measured",
      viewport: { width: window.innerWidth, height: window.innerHeight },
      forms,
      formCount: forms.length,
      formCountObserved: formNodes.length,
      fieldsMeasured,
      fieldsObserved,
      actionsMeasured,
      actionsObserved,
      kpiCards,
      kpiCardCount: kpiCards.length,
      kpiCardCountObserved: kpiNodes.length,
      kpiCardGroups,
      tables,
      tableCount: tables.length,
      tableCountObserved: tableNodes.length,
      scanLimits: limits
    };
  }, ERP_ADMIN_LIMITS);
}
