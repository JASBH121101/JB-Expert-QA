export const ERP_ADMIN_LIMITS = Object.freeze({
  maxForms: 80,
  maxFields: 800,
  maxActions: 500,
  maxKpiCards: 120,
  maxTables: 60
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
    const text = (element) => (element?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const selectorFor = (element) => {
      if (element.id) return "#" + CSS.escape(element.id);
      const testId = element.getAttribute("data-testid");
      if (testId) return '[data-testid="' + testId.replace(/["\\\\]/g, "\\\\$&") + '"]';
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
        .split(/\\s+/).filter(Boolean)
        .map((id) => text(document.getElementById(id))).filter(Boolean);
      if (labelledBy.length) return true;
      if (element.labels && [...element.labels].some((label) => text(label))) return true;
      const wrappingLabel = element.closest("label");
      return Boolean(wrappingLabel && text(wrappingLabel));
    };
    const fieldLabel = (element) => {
      const direct = element.getAttribute("aria-label")?.trim();
      if (direct) return direct;
      const ids = (element.getAttribute("aria-labelledby") ?? "").split(/\\s+/).filter(Boolean);
      const labelledBy = ids.map((id) => text(document.getElementById(id))).filter(Boolean);
      if (labelledBy.length) return labelledBy.join(" ");
      if (element.labels) {
        const label = [...element.labels].map(text).find(Boolean);
        if (label) return label;
      }
      return text(element.closest("label"));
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
    for (const form of formNodes.slice(0, limits.maxForms)) {
      if (!visible(form)) continue;
      const fieldNodes = [...form.querySelectorAll(fieldSelector)].filter(visible);
      const fields = fieldNodes.slice(0, Math.max(0, limits.maxFields - fieldsMeasured));
      fieldsMeasured += fields.length;
      const unlabeledFields = fields.filter((field) => !hasPersistentLabel(field))
        .slice(0, 20).map((field) => ({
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
      const actions = actionNodes.slice(0, Math.max(0, limits.maxActions - actionsMeasured));
      actionsMeasured += actions.length;
      const unlabeledActions = actions.filter((action) => !actionName(action))
        .slice(0, 12).map((action) => selectorFor(action));
      const sections = [...form.querySelectorAll(
        "fieldset,[data-form-section],[data-qa-form-section],[role='group'],legend,h2,h3,h4"
      )].filter(visible);
      forms.push({
        selector: selectorFor(form),
        fieldCount: fields.length,
        unlabeledFieldCount: unlabeledFields.length,
        unlabeledFields,
        sectionCount: sections.length,
        actionCount: actions.length,
        unlabeledActions
      });
    }

    const kpiSelector = "[data-kpi],[data-stat],[data-qa-kpi],[class*='kpi'],[class*='metric'],[class*='stat-card']";
    const kpiNodes = [...document.querySelectorAll(kpiSelector)];
    const kpiCards = kpiNodes.slice(0, limits.maxKpiCards).filter(visible)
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
          /\\d/.test(value) || /[$€£%]/.test(value)
        ) ?? (/[+-]?\\d[\\d,.]*(?:\\s?%|\\s?(?:USD|NIO|C\\$|\\$))?/i.test(content) ? content : "");
        const hasTrend = /\\b(vs\\.?|versus|compared|previous|last|mes anterior|semana anterior|año anterior|periodo|últimos|últimas)\\b|[+-]\\s?\\d+(?:[.,]\\d+)?\\s?%/i.test(content);
        return {
          selector: selectorFor(element),
          labelPresent: Boolean(label),
          valuePresent: Boolean(numericValue),
          trendContextPresent: hasTrend,
          explicit: element.hasAttribute("data-kpi") ||
            element.hasAttribute("data-stat") || element.hasAttribute("data-qa-kpi"),
          textLength: content.length
        };
      });

    const tableNodes = [...document.querySelectorAll("table,[role='grid'],[data-table]")];
    const tables = tableNodes.slice(0, limits.maxTables).filter(visible).map((table) => {
      const rows = [...table.querySelectorAll("tbody tr,[role='row']")].filter(visible);
      const headerCells = [...table.querySelectorAll("thead th,[role='columnheader']")].filter(visible);
      const firstRowCells = rows[0]
        ? [...rows[0].querySelectorAll("td,th,[role='gridcell']")]
        : [];
      const columnCount = Math.max(headerCells.length, firstRowCells.length);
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
      return {
        selector: selectorFor(table),
        rowCount: rows.length,
        columnCount,
        hasHeader: headerCells.length > 0 || firstRowCells.some((cell) => cell.tagName === "TH"),
        hasSearch,
        hasFilter,
        hasPagination,
        widthPx: Math.round(rect.width),
        scrollWidthPx: table.scrollWidth,
        clientWidthPx: table.clientWidth
      };
    });

    const truncated = formNodes.length > limits.maxForms ||
      fieldsMeasured >= limits.maxFields ||
      actionsMeasured >= limits.maxActions ||
      kpiNodes.length > limits.maxKpiCards ||
      tableNodes.length > limits.maxTables;
    return {
      status: truncated ? "truncated" : "measured",
      viewport: { width: window.innerWidth, height: window.innerHeight },
      forms,
      formCount: forms.length,
      fieldsMeasured,
      actionsMeasured,
      kpiCards,
      kpiCardCount: kpiCards.length,
      tables,
      tableCount: tables.length,
      scanLimits: limits
    };
  }, ERP_ADMIN_LIMITS);
}
