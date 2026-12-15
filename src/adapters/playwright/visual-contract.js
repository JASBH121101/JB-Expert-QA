const MAX_SELECTORS = 24;

function validateSelectorList(value, field) {
  if (!Array.isArray(value) || value.length > MAX_SELECTORS ||
      value.some((selector) => typeof selector !== "string" || !selector.trim() || selector.length > 240)) {
    throw new TypeError(field + " must contain up to " + MAX_SELECTORS + " valid CSS selector strings");
  }
  return value.map((selector) => selector.trim());
}

export function normalizeVisualContract(value) {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError("visualContract must be a plain object");
  }
  const allowed = new Set(["requiredVisible", "requiredAtTop", "order"]);
  if (Reflect.ownKeys(value).some((key) => typeof key !== "string" || !allowed.has(key))) {
    throw new TypeError("visualContract contains an unsupported field");
  }
  const requiredVisible = validateSelectorList(value.requiredVisible ?? [], "requiredVisible");
  const requiredAtTop = (value.requiredAtTop ?? []).map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item) ||
        typeof item.selector !== "string" || !item.selector.trim() || item.selector.length > 240) {
      throw new TypeError("requiredAtTop entries require a CSS selector");
    }
    const maxTopPx = item.maxTopPx ?? 160;
    if (!Number.isFinite(maxTopPx) || maxTopPx < 0 || maxTopPx > 2000) {
      throw new TypeError("requiredAtTop maxTopPx must be between 0 and 2000");
    }
    return Object.freeze({ selector: item.selector.trim(), maxTopPx });
  });
  if (requiredAtTop.length > MAX_SELECTORS) throw new TypeError("requiredAtTop exceeds the selector limit");
  const order = (value.order ?? []).map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item) ||
        typeof item.before !== "string" || !item.before.trim() ||
        typeof item.after !== "string" || !item.after.trim() ||
        item.before.length > 240 || item.after.length > 240) {
      throw new TypeError("order entries require before and after CSS selectors");
    }
    return Object.freeze({ before: item.before.trim(), after: item.after.trim() });
  });
  if (order.length > MAX_SELECTORS) throw new TypeError("order exceeds the selector limit");
  if (!requiredVisible.length && !requiredAtTop.length && !order.length) {
    throw new TypeError("visualContract must contain at least one assertion");
  }
  return Object.freeze({
    requiredVisible: Object.freeze(requiredVisible),
    requiredAtTop: Object.freeze(requiredAtTop),
    order: Object.freeze(order)
  });
}

export async function collectVisualContract(page, value) {
  const contract = normalizeVisualContract(value);
  if (!contract) return null;
  return page.evaluate((spec) => {
    const visible = (element) => {
      if (!element) return false;
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return !element.hidden && style.display !== "none" &&
        style.visibility !== "hidden" && Number(style.opacity) !== 0 &&
        rect.width > 0 && rect.height > 0;
    };
    const checks = [];
    for (const selector of spec.requiredVisible) {
      let element = null;
      try { element = document.querySelector(selector); } catch {}
      checks.push({
        type: "required-visible", selector, passed: visible(element),
        reason: visible(element) ? "visible" : "missing-or-hidden"
      });
    }
    for (const item of spec.requiredAtTop) {
      let element = null;
      try { element = document.querySelector(item.selector); } catch {}
      const rect = element?.getBoundingClientRect();
      const passed = visible(element) && rect.top >= -1 && rect.top <= item.maxTopPx;
      checks.push({
        type: "required-at-top", selector: item.selector, passed,
        maxTopPx: item.maxTopPx,
        actualTopPx: rect ? Math.round(rect.top) : null,
        reason: !visible(element) ? "missing-or-hidden" : passed ? "within-top-bound" : "outside-top-bound"
      });
    }
    for (const item of spec.order) {
      let before = null;
      let after = null;
      try {
        before = document.querySelector(item.before);
        after = document.querySelector(item.after);
      } catch {}
      const passed = Boolean(before && after &&
        (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING));
      checks.push({
        type: "document-order", before: item.before, after: item.after, passed,
        reason: passed ? "correct-order" : "missing-or-reversed"
      });
    }
    return {
      enabled: true,
      passed: checks.every((check) => check.passed),
      checks,
      failedChecks: checks.filter((check) => !check.passed).length
    };
  }, contract);
}
