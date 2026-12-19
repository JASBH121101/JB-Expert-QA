/**
 * Collect deterministic geometry for visible interface controls.
 * Findings are compared only within an inferred or explicitly declared group.
 * Use data-qa-design-group to declare a component group and
 * data-qa-design-ignore to exclude an intentional decorative exception.
 */
export const VISUAL_DESIGN_LIMITS = Object.freeze({
  maxCandidates: 2400,
  maxComponents: 900,
  maxGroups: 160
});

export async function collectVisualDesignMetrics(page) {
  if (!page || typeof page.evaluate !== "function") {
    throw new TypeError("Visual design metrics require a Playwright page");
  }

  return page.evaluate((limits) => {
    const selector = [
      "button", "input", "select", "textarea",
      "[role='button']", "[role='combobox']", "[role='tab']", "[role='menuitem']",
      "[data-qa-design-component]"
    ].join(",");
    const groupSelector = [
      "[data-qa-design-group]", "[data-qa-layout-group]", "[role='group']",
      "fieldset", "form", "[class*='filter' i]", "[class*='toolbar' i]",
      "[class*='actions' i]", "[class*='controls' i]",
      "[class*='form-row' i]", "[class*='search' i]"
    ].join(",");
    const selectorFor = (element) => {
      if (element.id) return "#" + CSS.escape(element.id);
      const classes = [...element.classList].slice(0, 2);
      return element.tagName.toLowerCase() +
        (classes.length ? "." + classes.map((name) => CSS.escape(name)).join(".") : "");
    };
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      for (let current = element; current && current !== document.documentElement;
        current = current.parentElement) {
        const style = getComputedStyle(current);
        if (style.display === "none" || style.visibility === "hidden" ||
            style.visibility === "collapse" || style.contentVisibility === "hidden" ||
            Number.parseFloat(style.opacity) <= 0.01) return false;
      }
      return true;
    };
    const median = (values) => {
      const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
      if (!sorted.length) return 0;
      const middle = Math.floor(sorted.length / 2);
      return sorted.length % 2
        ? sorted[middle]
        : (sorted[middle - 1] + sorted[middle]) / 2;
    };
    const round = (value) => Number(value.toFixed(2));
    const allCandidates = [...document.querySelectorAll(selector)];
    const activeOverlayRoots = [...document.querySelectorAll(
      "dialog:modal,[role='dialog'][aria-modal='true'],[aria-modal='true'],.sidebar.open,.drawer.open,[data-qa-overlay-root].open"
    )].filter(visible);
    const activeOverlayRoot = activeOverlayRoots.sort((left, right) => {
      const leftZ = Number.parseInt(getComputedStyle(left).zIndex, 10);
      const rightZ = Number.parseInt(getComputedStyle(right).zIndex, 10);
      return (Number.isFinite(rightZ) ? rightZ : 0) - (Number.isFinite(leftZ) ? leftZ : 0);
    })[0] ?? null;
    const overlaySelector = "dialog,[role='dialog'],[role='menu'],[role='listbox'],[data-qa-design-overlay]";
    for (const element of [...document.querySelectorAll(overlaySelector)].slice(0, 80)) {
      if (element.closest("[aria-hidden='true'],[inert]") || !visible(element)) continue;
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const role = element.getAttribute("role") || (element.tagName.toLowerCase() === "dialog" ? "dialog" : "custom");
      const edges = [];
      if (rect.left < -2) edges.push("left");
      if (rect.top < -2) edges.push("top");
      if (rect.right > window.innerWidth + 2) edges.push("right");
      if (rect.bottom > window.innerHeight + 2) edges.push("bottom");
      const widthRatio = rect.width / Math.max(1, window.innerWidth);
      const heightRatio = rect.height / Math.max(1, window.innerHeight);
      const menuLike = role === "menu" || role === "listbox" ||
        element.getAttribute("data-qa-design-overlay") === "menu";
      overlayMetrics.push({
        selector: selectorFor(element),
        role,
        menuLike,
        widthPx: round(rect.width),
        heightPx: round(rect.height),
        viewportWidthPx: window.innerWidth,
        viewportHeightPx: window.innerHeight,
        widthRatio: round(widthRatio),
        heightRatio: round(heightRatio),
        areaRatio: round((rect.width * rect.height) / Math.max(1, window.innerWidth * window.innerHeight)),
        outsideViewportEdges: edges,
        scrollWidthPx: element.scrollWidth,
        clientWidthPx: element.clientWidth,
        scrollHeightPx: element.scrollHeight,
        clientHeightPx: element.clientHeight,
        overflowX: style.overflowX,
        overflowY: style.overflowY,
        oversized: menuLike && (
          (window.innerWidth >= 768 && widthRatio >= 0.78) ||
          (rect.height >= 420 && heightRatio >= 0.65)
        )
      });
    }
    const candidates = allCandidates.slice(0, limits.maxCandidates);
    const groupsByRoot = new Map();
    const oversizedControls = [];
    const overlayMetrics = [];
    let componentsMeasured = 0;
    let ignoredComponents = 0;
    let componentLimitReached = false;
    let groupLimitReached = false;

    for (const element of candidates) {
      if (element.closest("[data-qa-design-ignore],[aria-hidden='true'],[inert]") ||
          (activeOverlayRoot && !activeOverlayRoot.contains(element)) ||
          !visible(element)) {
        ignoredComponents += 1;
        continue;
      }
      if (element.matches("input[type='hidden'],input[type='checkbox'],input[type='radio'],input[type='file'],input[type='color']")) {
        ignoredComponents += 1;
        continue;
      }
      if (componentsMeasured >= limits.maxComponents) {
        componentLimitReached = true;
        break;
      }

      const tagName = element.tagName.toLowerCase();
      const role = element.getAttribute("role") || "";
      const inputType = (element.getAttribute("type") || "text").toLowerCase();
      const category = tagName === "button" || role === "button" ||
        (tagName === "input" && ["button", "submit", "reset"].includes(inputType))
        ? "button"
        : tagName === "input" || tagName === "select" || tagName === "textarea" || role === "combobox"
          ? "field"
          : role === "tab" ? "tab"
            : role === "menuitem" ? "menuitem"
              : "custom";
      const rect = element.getBoundingClientRect();
      const parent = element.parentElement;
      const parentRect = parent?.getBoundingClientRect();
      const style = getComputedStyle(element);
      const root = element.closest(groupSelector) || parent || element;
      const groupKind = root.matches("[data-qa-design-group]") ? "explicit-design-group"
        : root.matches("[data-qa-layout-group]") ? "explicit-layout-group"
          : root.matches("[role='group'],fieldset,form") ? "semantic-group"
            : "inferred-container";
      const item = {
        selector: selectorFor(element),
        tagName,
        category,
        groupSelector: selectorFor(root),
        groupKind,
        widthPx: round(rect.width),
        heightPx: round(rect.height),
        leftPx: round(rect.left),
        topPx: round(rect.top),
        centerXPx: round(rect.left + rect.width / 2),
        centerYPx: round(rect.top + rect.height / 2),
        parentWidthPx: parentRect ? round(parentRect.width) : null,
        widthToParentRatio: parentRect?.width > 0 ? round(rect.width / parentRect.width) : null,
        fontSizePx: round(Number.parseFloat(style.fontSize) || 0),
        display: style.display,
        position: style.position,
        disabled: Boolean(element.disabled),
        textLength: (element.innerText || element.value || element.getAttribute("aria-label") || "").trim().length
      };
      componentsMeasured += 1;

      if (category === "button" || (category === "field" && tagName !== "textarea")) {
        const thresholdPx = Math.max(category === "button" ? 80 : 88, window.innerHeight * 0.1);
        if (rect.height >= thresholdPx) {
          oversizedControls.push({
            selector: item.selector,
            category,
            widthPx: item.widthPx,
            heightPx: item.heightPx,
            viewportHeightPx: window.innerHeight,
            thresholdPx: round(thresholdPx),
            viewportHeightRatio: round(rect.height / Math.max(1, window.innerHeight)),
            groupSelector: item.groupSelector
          });
        }
      }

      let categoryGroups = groupsByRoot.get(root);
      if (!categoryGroups) {
        categoryGroups = new Map();
        groupsByRoot.set(root, categoryGroups);
      }
      let group = categoryGroups.get(category);
      if (!group) {
        if ([...groupsByRoot.values()].reduce((sum, value) => sum + value.size, 0) >= limits.maxGroups) {
          groupLimitReached = true;
          continue;
        }
        group = {
          selector: item.groupSelector,
          category,
          groupKind,
          components: []
        };
        categoryGroups.set(category, group);
      }
      group.components.push(item);
    }

    const groups = [];
    for (const categoryGroups of groupsByRoot.values()) {
      for (const group of categoryGroups.values()) {
        const members = group.components;
        const medianWidthPx = median(members.map((item) => item.widthPx));
        const medianHeightPx = median(members.map((item) => item.heightPx));
        const sizeOutliers = [];
        const alignmentOutliers = [];
        const columnAlignmentOutliers = [];

        if (members.length >= 3) {
          for (const item of members) {
            const widthRatio = medianWidthPx > 0 ? item.widthPx / medianWidthPx : 1;
            const heightRatio = medianHeightPx > 0 ? item.heightPx / medianHeightPx : 1;
            const heightOutlier = (heightRatio >= 1.7 && item.heightPx - medianHeightPx >= 14) ||
              (heightRatio <= 0.58 && medianHeightPx - item.heightPx >= 14);
            const widthOutlier = ["button", "field"].includes(group.category) &&
              ((widthRatio >= 2.2 && item.widthPx - medianWidthPx >= 48) ||
               (widthRatio <= 0.45 && medianWidthPx - item.widthPx >= 48));
            if (heightOutlier || widthOutlier) {
              sizeOutliers.push({
                selector: item.selector,
                widthPx: item.widthPx,
                heightPx: item.heightPx,
                medianWidthPx: round(medianWidthPx),
                medianHeightPx: round(medianHeightPx),
                widthRatio: round(widthRatio),
                heightRatio: round(heightRatio),
                reason: heightOutlier && widthOutlier ? "combined-size-outlier"
                  : heightOutlier ? "height-outlier" : "width-outlier"
              });
            }
          }

          if (group.category === "field") {
            const columnPeerDistancePx = Math.max(32, medianWidthPx * 0.18);
            const columnTolerancePx = Math.max(8, medianWidthPx * 0.05);
            for (const item of members) {
              const peers = members.filter((other) => other !== item &&
                Math.abs(other.leftPx - item.leftPx) <= columnPeerDistancePx &&
                Math.abs(other.topPx - item.topPx) > Math.max(6, medianHeightPx * 0.6));
              if (peers.length < 2) continue;
              const peerLeftPx = median(peers.map((other) => other.leftPx));
              const deltaPx = Math.abs(item.leftPx - peerLeftPx);
              if (deltaPx > columnTolerancePx) {
                columnAlignmentOutliers.push({
                  selector: item.selector,
                  leftPx: item.leftPx,
                  peerLeftPx: round(peerLeftPx),
                  deltaPx: round(deltaPx),
                  tolerancePx: round(columnTolerancePx),
                  peerCount: peers.length
                });
              }
            }
          }

          const rowTolerancePx = Math.max(6, medianHeightPx * 0.16);
          const verticalCenters = members.map((item) => item.centerYPx);
          const verticalSpreadPx = Math.max(...verticalCenters) - Math.min(...verticalCenters);
          const appearsSingleRow = verticalSpreadPx <= Math.max(10, medianHeightPx * 0.6);
          if (appearsSingleRow) {
            const peerCenterYPx = median(verticalCenters);
            for (const item of members) {
              const deltaPx = Math.abs(item.centerYPx - peerCenterYPx);
              if (deltaPx > rowTolerancePx) {
                alignmentOutliers.push({
                  selector: item.selector,
                  centerYPx: item.centerYPx,
                  peerCenterYPx: round(peerCenterYPx),
                  deltaPx: round(deltaPx),
                  tolerancePx: round(rowTolerancePx),
                  peerCount: members.length - 1
                });
              }
            }
          }
        }

        groups.push({
          selector: group.selector,
          category: group.category,
          groupKind: group.groupKind,
          componentCount: members.length,
          medianWidthPx: round(medianWidthPx),
          medianHeightPx: round(medianHeightPx),
          sizeOutliers,
          alignmentOutliers,
          columnAlignmentOutliers
        });
      }
    }

    return {
      status: allCandidates.length > limits.maxCandidates || componentLimitReached || groupLimitReached
        ? "truncated" : "measured",
      viewport: { width: window.innerWidth, height: window.innerHeight },
      candidatesFound: allCandidates.length,
      componentsMeasured,
      ignoredComponents,
      groupsMeasured: groups.length,
      oversizedControls: oversizedControls.slice(0, 80),
      overlayMetrics: overlayMetrics.slice(0, 80),
      groups: groups.slice(0, limits.maxGroups),
      scanLimits: limits
    };
  }, VISUAL_DESIGN_LIMITS);
}
