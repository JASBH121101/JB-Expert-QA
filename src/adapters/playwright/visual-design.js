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
    const overlayMetrics = [];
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


    // Measure complete filter bars, including two-control groups that the
    // generic component comparison intentionally does not evaluate.
    const filterToolbarSelector = [
      "[data-qa-filter-toolbar]", "[data-filter-toolbar]",
      "[data-qa-design-group]", "[data-qa-layout-group]",
      "[role='search']", "[class*='filters' i]", "[class*='filter-bar' i]",
      "[class*='filter-row' i]", "[class*='filter-toolbar' i]",
      "[class*='filter-container' i]", "[class*='filter-group' i]",
      "[class*='filter-controls' i]", "[class*='toolbar' i]"
    ].join(",");
    const filterToolbarControlSelector = [
      "input:not([type='hidden']):not([type='checkbox']):not([type='radio']):not([type='file']):not([type='color'])",
      "select", "textarea", "[role='combobox']", "button", "[role='button']"
    ].join(",");
    const toolbarCandidates = [...document.querySelectorAll(filterToolbarSelector)].slice(0, 180);
    const toolbarControlsFor = (root) => [...root.querySelectorAll(filterToolbarControlSelector)]
      .filter((element) =>
        !element.closest("[data-qa-design-ignore],[aria-hidden='true'],[inert]") &&
        visible(element)
      );
    const toolbarRoots = toolbarCandidates.filter((root) => {
      if (!visible(root) || root.closest("[aria-hidden='true'],[inert]")) return false;
      const hint = [
        root.className?.baseVal ?? root.className ?? "",
        root.getAttribute("data-qa-filter-toolbar") ?? "",
        root.getAttribute("data-filter-toolbar") ?? "",
        root.getAttribute("data-qa-design-group") ?? "",
        root.getAttribute("data-qa-layout-group") ?? "",
        root.getAttribute("aria-label") ?? ""
      ].join(" ").toLowerCase();
      if (!/filter|filters|search|buscar/.test(hint) &&
          root.getAttribute("role") !== "search") return false;
      if (toolbarControlsFor(root).length < 2) return false;
      return ![...root.querySelectorAll(filterToolbarSelector)].some((child) => {
        const childHint = [
          child.className?.baseVal ?? child.className ?? "",
          child.getAttribute("data-qa-filter-toolbar") ?? "",
          child.getAttribute("data-filter-toolbar") ?? "",
          child.getAttribute("data-qa-design-group") ?? "",
          child.getAttribute("data-qa-layout-group") ?? "",
          child.getAttribute("aria-label") ?? ""
        ].join(" ").toLowerCase();
        return child !== root && visible(child) &&
          /filter|filters|search|buscar/.test(childHint) &&
          toolbarControlsFor(child).length >= 2;
      });
    }).slice(0, 100);
    const filterToolbars = [];
    for (const root of toolbarRoots) {
      const controls = toolbarControlsFor(root).slice(0, 40);
      if (controls.length < 2) continue;
      const rootRect = root.getBoundingClientRect();
      const rootStyle = getComputedStyle(root);
      const toolbarItems = controls.map((element) => {
        const tag = element.tagName.toLowerCase();
        const type = (element.getAttribute("type") || "text").toLowerCase();
        const role = element.getAttribute("role") || "";
        const label = [
          element.getAttribute("aria-label"),
          element.getAttribute("name"),
          element.getAttribute("placeholder"),
          element.id,
          element.closest("label")?.innerText
        ].filter(Boolean).join(" ").toLowerCase();
        let semanticType = "text-filter";
        if (tag === "button" || role === "button") semanticType = "action";
        else if (tag === "select" || role === "combobox") semanticType = "select-filter";
        else if (["date", "datetime-local", "month", "week"].includes(type) ||
          /\b(date|fecha|desde|hasta|from|to)\b/i.test(label)) semanticType = "date-filter";
        else if (type === "search" || /\b(search|buscar|query|consulta)\b/i.test(label)) semanticType = "search-filter";
        else if (type === "number" || /\b(amount|monto|price|precio|quantity|cantidad)\b/i.test(label)) semanticType = "numeric-filter";
        const rect = element.getBoundingClientRect();
        return {
          selector: selectorFor(element),
          semanticType,
          widthPx: round(rect.width),
          heightPx: round(rect.height),
          leftPx: round(rect.left),
          topPx: round(rect.top),
          rightPx: round(rect.right),
          bottomPx: round(rect.bottom),
          centerYPx: round(rect.top + rect.height / 2),
          widthToToolbarRatio: rootRect.width > 0 ? round(rect.width / rootRect.width) : 0,
          labelHint: label.slice(0, 80)
        };
      });
      const medianToolbarHeight = median(toolbarItems.map((item) => item.heightPx));
      const rowTolerance = Math.max(12, medianToolbarHeight * 0.45);
      const rowCenters = [];
      for (const item of [...toolbarItems].sort((a, b) => a.centerYPx - b.centerYPx)) {
        if (!rowCenters.some((center) => Math.abs(center - item.centerYPx) <= rowTolerance)) {
          rowCenters.push(item.centerYPx);
        }
      }
      const appearsSingleRow = rowCenters.length === 1;
      const sizeAnomalies = [];
      const semanticGroups = new Map();
      for (const item of toolbarItems) {
        if (item.semanticType === "action") continue;
        if (!semanticGroups.has(item.semanticType)) semanticGroups.set(item.semanticType, []);
        semanticGroups.get(item.semanticType).push(item);
      }
      for (const [semanticType, members] of semanticGroups) {
        if (members.length < 2) continue;
        for (const item of members) {
          const peers = members.filter((peer) => peer !== item);
          const medianWidth = median(peers.map((peer) => peer.widthPx));
          const medianHeight = median(peers.map((peer) => peer.heightPx));
          const widthRatio = medianWidth > 0 ? item.widthPx / medianWidth : 1;
          const heightRatio = medianHeight > 0 ? item.heightPx / medianHeight : 1;
          const widthOutlier = Math.abs(item.widthPx - medianWidth) >= 48 &&
            (widthRatio >= 1.85 || widthRatio <= 0.54);
          const heightOutlier = Math.abs(item.heightPx - medianHeight) >= 12 &&
            (heightRatio >= 1.45 || heightRatio <= 0.69);
          if (widthOutlier || heightOutlier) {
            sizeAnomalies.push({
              selector: item.selector,
              semanticType,
              widthPx: item.widthPx,
              heightPx: item.heightPx,
              medianWidthPx: round(medianWidth),
              medianHeightPx: round(medianHeight),
              widthRatio: round(widthRatio),
              heightRatio: round(heightRatio),
              reason: widthOutlier && heightOutlier ? "combined-size-outlier"
                : widthOutlier ? "width-outlier" : "height-outlier",
              peerCount: peers.length
            });
          }
        }
      }
      const alignmentAnomalies = [];
      if (appearsSingleRow && toolbarItems.length >= 2) {
        const peerCenter = median(toolbarItems.map((item) => item.centerYPx));
        const tolerancePx = Math.max(7, medianToolbarHeight * 0.18);
        for (const item of toolbarItems) {
          const deltaPx = Math.abs(item.centerYPx - peerCenter);
          if (deltaPx > tolerancePx) {
            alignmentAnomalies.push({
              selector: item.selector,
              centerYPx: item.centerYPx,
              peerCenterYPx: round(peerCenter),
              deltaPx: round(deltaPx),
              tolerancePx: round(tolerancePx),
              peerCount: toolbarItems.length - 1
            });
          }
        }
      }
      const outOfBoundsControls = toolbarItems.filter((item) =>
        item.leftPx < rootRect.left - 2 || item.rightPx > rootRect.right + 2
      ).map((item) => ({
        selector: item.selector,
        leftPx: item.leftPx,
        rightPx: item.rightPx
      }));
      const scrollWidthPx = root.scrollWidth;
      const clientWidthPx = root.clientWidth;
      const overflowX = rootStyle.overflowX;
      const hasHorizontalOverflow = scrollWidthPx > clientWidthPx + 2 ||
        outOfBoundsControls.length > 0;
      filterToolbars.push({
        selector: selectorFor(root),
        groupKind: root.matches("[data-qa-filter-toolbar],[data-filter-toolbar]") ? "explicit-filter-toolbar"
          : root.matches("[data-qa-design-group],[data-qa-layout-group]") ? "explicit-design-group"
            : root.getAttribute("role") === "search" ? "semantic-group" : "inferred-toolbar",
        widthPx: round(rootRect.width),
        heightPx: round(rootRect.height),
        scrollWidthPx,
        clientWidthPx,
        overflowX,
        hasHorizontalOverflow,
        clipped: hasHorizontalOverflow && ["hidden", "clip"].includes(overflowX),
        controlCount: toolbarItems.length,
        rowCount: rowCenters.length,
        appearsSingleRow,
        controls: toolbarItems,
        sizeAnomalies,
        alignmentAnomalies,
        outOfBoundsControls
      });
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
      filterToolbars: filterToolbars.slice(0, 100),
      groups: groups.slice(0, limits.maxGroups),
      scanLimits: limits
    };
  }, VISUAL_DESIGN_LIMITS);
}
