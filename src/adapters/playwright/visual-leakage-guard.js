const DEFAULT_MAX_ELEMENTS = 10000;
const DEFAULT_MAX_FINDINGS = 100;
const SURFACE_SELECTOR = [
  "button", "a", "input", "textarea", "select", "[role='button']", "[role='link']",
  "[role='dialog']", "[role='menu']", "[role='listbox']", "[aria-modal='true']",
  "img", "picture", "video", "canvas", "svg",
  "[data-qa-surface]", "[data-qa-overlay]"
].join(",");

export async function collectVisualLeakageGuard(page, {
  maxElements = DEFAULT_MAX_ELEMENTS,
  maxFindings = DEFAULT_MAX_FINDINGS
} = {}) {
  if (!page || typeof page.evaluate !== "function") throw new TypeError("page must be a Playwright page");
  if (!Number.isSafeInteger(maxElements) || maxElements < 1 || maxElements > 20000) {
    throw new TypeError("maxElements must be an integer between 1 and 10000");
  }
  if (!Number.isSafeInteger(maxFindings) || maxFindings < 1 || maxFindings > 500) {
    throw new TypeError("maxFindings must be an integer between 1 and 500");
  }

  return page.evaluate(({ maxElements: elementLimit, maxFindings: findingLimit, selector }) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    const candidates = [];
    let nodesVisited = 0;
    let nextNode = walker.nextNode();
    const isSurface = (element) => element.matches(selector) ||
      /(?:^|[-_ ])(?:card|dropdown|menu|modal|dialog|overlay|toast|tooltip|popover|drawer|sheet)(?:$|[-_ ])/i.test(
        String(element.className?.baseVal ?? element.className ?? "") + " " + String(element.id ?? "")
      );
    while (nextNode && nodesVisited < elementLimit) {
      nodesVisited += 1;
      if (isSurface(nextNode)) candidates.push(nextNode);
      nextNode = walker.nextNode();
    }
    const scanTruncated = Boolean(nextNode);
    const candidateSurfaceCount = candidates.length;
    const findings = [];
    const seen = new Set();
    const rectOf = (rect) => ({
      left: Math.round(rect.left * 10) / 10,
      top: Math.round(rect.top * 10) / 10,
      right: Math.round(rect.right * 10) / 10,
      bottom: Math.round(rect.bottom * 10) / 10,
      width: Math.round(rect.width * 10) / 10,
      height: Math.round(rect.height * 10) / 10
    });
    const selectorOf = (element) => {
      if (element.id) return "#" + CSS.escape(element.id);
      const role = element.getAttribute("role");
      const classes = [...element.classList].slice(0, 2).map((name) => "." + CSS.escape(name)).join("");
      return element.tagName.toLowerCase() + (role ? "[role='" + role.replace(/[^a-z-]/gi, "") + "']" : "") + classes;
    };
    const isVisible = (element) => {
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      for (let current = element; current && current !== document.documentElement; current = current.parentElement) {
        const style = getComputedStyle(current);
        if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" ||
            style.contentVisibility === "hidden" || Number.parseFloat(style.opacity || "1") <= 0.01) return false;
      }
      return true;
    };
    const add = (kind, element, details) => {
      const key = kind + "|" + selectorOf(element) + "|" + (details.ancestorSelector || "");
      if (seen.has(key)) return;
      seen.add(key);
      if (findings.length < findingLimit) findings.push({
        kind,
        selector: selectorOf(element),
        tagName: element.tagName.toLowerCase(),
        surfaceType: element.matches("img,picture,video,canvas,svg") ? "media" :
          element.matches("[role='dialog'],[role='menu'],[role='listbox'],[aria-modal='true'],[data-qa-overlay]") ? "overlay" :
            element.matches("button,a,input,textarea,select,[role='button'],[role='link']") ? "interactive" : "surface",
        ...details
      });
    };

    let visibleSurfaces = 0;
    for (const element of candidates) {
      if (!isVisible(element)) continue;
      visibleSurfaces += 1;
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      let ancestor = element.parentElement;
      let depth = 0;
      while (ancestor && ancestor !== document.body && depth < 12) {
        depth += 1;
        const ancestorStyle = getComputedStyle(ancestor);
        const ancestorRect = ancestor.getBoundingClientRect();
        const clipX = ["hidden", "clip"].includes(ancestorStyle.overflowX);
        const clipY = ["hidden", "clip"].includes(ancestorStyle.overflowY);
        const edges = [];
        if (clipX && (rect.left < ancestorRect.left - 2 || rect.right > ancestorRect.right + 2)) {
          edges.push(rect.left < ancestorRect.left - 2 ? "left" : "right");
        }
        if (clipY && (rect.top < ancestorRect.top - 2 || rect.bottom > ancestorRect.bottom + 2)) {
          edges.push(rect.top < ancestorRect.top - 2 ? "top" : "bottom");
        }
        if (edges.length) {
          add("container-escape", element, {
            ancestorSelector: selectorOf(ancestor),
            escapedEdges: [...new Set(edges)],
            elementRect: rectOf(rect),
            ancestorRect: rectOf(ancestorRect),
            overflowX: ancestorStyle.overflowX,
            overflowY: ancestorStyle.overflowY
          });
        }
        ancestor = ancestor.parentElement;
      }

      const positioned = ["absolute", "fixed", "sticky"].includes(style.position);
      const outsideEdges = [];
      if (rect.left < -2) outsideEdges.push("left");
      if (rect.top < -2) outsideEdges.push("top");
      if (rect.right > window.innerWidth + 2) outsideEdges.push("right");
      if (rect.bottom > window.innerHeight + 2) outsideEdges.push("bottom");
      if (positioned && outsideEdges.length) {
        add("viewport-escape", element, {
          escapedEdges: outsideEdges,
          elementRect: rectOf(rect),
          viewport: { width: window.innerWidth, height: window.innerHeight },
          position: style.position
        });
      }

      if (element.matches("button,a,input,textarea,select,[role='button'],[role='link']")) {
        const points = [
          [0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]
        ].map(([x, y]) => [rect.left + rect.width * x, rect.top + rect.height * y])
          .filter(([x, y]) => x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight);
        let blocked = 0;
        let blocker = null;
        for (const [x, y] of points) {
          const hit = document.elementFromPoint(x, y);
          if (hit && hit !== element && !element.contains(hit) && !hit.contains(element)) {
            blocked += 1;
            blocker ??= hit;
          }
        }
        const ratio = points.length ? blocked / points.length : 0;
        if (points.length >= 3 && ratio >= 0.6) {
          add("hit-test-obstruction", element, {
            blockedSamples: blocked,
            sampleCount: points.length,
            blockedRatio: Number(ratio.toFixed(3)),
            blockerTag: blocker?.tagName?.toLowerCase() ?? null,
            blockerSelector: blocker ? selectorOf(blocker) : null,
            elementRect: rectOf(rect)
          });
        }
      }
    }

    const totalKinds = Object.create(null);
    for (const item of findings) totalKinds[item.kind] = (totalKinds[item.kind] ?? 0) + 1;
    return {
      schemaVersion: 1,
      status: scanTruncated || findings.length >= findingLimit && seen.size > findingLimit ? "inconclusive" : "complete",
      elementsInDom: nodesVisited,
      candidateSurfaces: candidateSurfaceCount,
      visibleSurfacesMeasured: visibleSurfaces,
      maxElements: elementLimit,
      scanTruncated,
      findingsTruncated: seen.size > findingLimit,
      findingCount: seen.size,
      findings,
      counts: totalKinds,
      coverage: {
        candidateSurfaces: candidateSurfaceCount,
        visibleSurfacesMeasured: visibleSurfaces,
        scanLimitReached: scanTruncated,
        findingLimitReached: seen.size > findingLimit
      }
    };
  }, { maxElements, maxFindings, selector: SURFACE_SELECTOR });
}

export const VISUAL_LEAKAGE_GUARD_LIMITS = Object.freeze({
  maxElements: DEFAULT_MAX_ELEMENTS,
  maxFindings: DEFAULT_MAX_FINDINGS,
  ancestorDepth: 12,
  hitTestSamples: 5,
  obstructionRatio: 0.6
});
