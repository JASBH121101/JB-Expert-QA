export function collectVerticalGaps(groups = []) {
  const verticalGaps = [];
  const recordedGapPairs = new Set();

  for (const group of Array.isArray(groups) ? groups : []) {
    if (!group || typeof group !== "object") continue;
    const candidates = Array.isArray(group.candidates)
      ? [...group.candidates].sort((left, right) => {
          const leftTop = Number(left?.top);
          const rightTop = Number(right?.top);
          if (!Number.isFinite(leftTop)) return 1;
          if (!Number.isFinite(rightTop)) return -1;
          return leftTop - rightTop;
        })
      : [];
    const parentSelector = group.parentSelector ?? null;

    for (let currentIndex = 0; currentIndex < candidates.length; currentIndex += 1) {
      const current = candidates[currentIndex];
      const currentTop = Number(current?.top);
      const currentBottom = Number(current?.bottom);
      const currentLeft = Number(current?.left);
      const currentRight = Number(current?.right);
      const currentWidth = Number(current?.width);
      if (![currentTop, currentBottom, currentLeft, currentRight, currentWidth].every(Number.isFinite) ||
          currentWidth <= 0 || currentBottom <= currentTop) continue;

      let previous = null;
      for (let previousIndex = 0; previousIndex < currentIndex; previousIndex += 1) {
        const candidate = candidates[previousIndex];
        const top = Number(candidate?.top);
        const bottom = Number(candidate?.bottom);
        const left = Number(candidate?.left);
        const right = Number(candidate?.right);
        const width = Number(candidate?.width);
        if (![top, bottom, left, right, width].every(Number.isFinite) ||
            width <= 0 || bottom <= top || bottom > currentTop + 1) continue;

        const horizontalOverlap = Math.max(0, Math.min(right, currentRight) - Math.max(left, currentLeft));
        const narrowerWidth = Math.min(width, currentWidth);
        if (narrowerWidth <= 0 || horizontalOverlap / narrowerWidth < 0.5) continue;

        if (!previous || bottom > Number(previous.bottom)) previous = candidate;
      }

      if (!previous) continue;
      const gap = currentTop - Number(previous.bottom);
      if (gap <= 0) continue;

      const selector = current.selector ?? null;
      const previousSelector = previous.selector ?? null;
      if (!selector || !previousSelector) continue;
      const key = parentSelector + "|" + previousSelector + "|" + selector;
      if (recordedGapPairs.has(key)) continue;
      recordedGapPairs.add(key);

      verticalGaps.push({
        selector,
        previousSelector,
        parentSelector,
        height: gap,
        containsContent: false,
        visible: true,
        layoutMode: group.layoutMode ?? "document-flow",
        controlPair: previous.hasInteractiveControl === true && current.hasInteractiveControl === true
      });
    }
  }
  return verticalGaps;
}

export async function collectPageContext(page, { thresholds = {} } = {}) {
  const collected = await page.evaluate((settings) => {
    const visible = (element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" &&
        Number(style.opacity) !== 0 && rect.width > 0 && rect.height > 0;
    };

    const selectorFor = (element) => {
      if (element.id) return "#" + CSS.escape(element.id);
      const classes = [...element.classList].slice(0, 2);
      return element.tagName.toLowerCase() +
        (classes.length ? "." + classes.map((name) => CSS.escape(name)).join(".") : "");
    };
    const textOf = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();

    const elements = [...document.body.querySelectorAll("*")].filter(visible).slice(0, 1500).map((element) => {
      const rect = element.getBoundingClientRect();
      return {
        selector: selectorFor(element),
        tagName: element.tagName.toLowerCase(),
        right: rect.right,
        width: rect.width,
        height: rect.height,
        fixedWidth: (/^(?:\d+(?:\.\d+)?)(?:px|rem|em)$/.test(element.style.width) ||
          /^\d+$/.test(element.getAttribute("width") ?? "")),
        visible: true
      };
    });

    const textElements = [...document.body.querySelectorAll("h1,h2,h3,h4,h5,h6,p,a,button,label,small,li,span")]
      .filter(visible).slice(0, 1000).map((element) => ({
        selector: selectorFor(element),
        fontSize: Number.parseFloat(getComputedStyle(element).fontSize),
        visible: true
      }));

    const interactiveSelector = "a,button,input,select,textarea,[role='button'],[tabindex]";
    // When a modal, image lightbox or navigation disclosure is open, controls
    // behind that foreground surface are intentionally unavailable. Use both
    // explicit semantics and common, non-semantic overlay patterns; never infer
    // an overlay merely from a high z-index or a large fixed element alone.
    const explicitOverlayRoots = [...document.querySelectorAll(
      "dialog:modal,dialog[open],[role='dialog'][aria-modal='true'],[aria-modal='true']," +
      ".sidebar.open,.drawer.open,[data-qa-overlay-root].open," +
      "[class*='lightbox'][aria-hidden='false']:not([hidden])," +
      "[id*='viewer'][aria-hidden='false']:not([hidden])," +
      "[class*='modal'].open[aria-hidden='false']:not([hidden])"
    )].filter(visible);
    const menuDisclosureRoots = [...document.querySelectorAll("details[open]")].filter((element) => {
      if (!visible(element) || !element.querySelector(":scope > nav, [role='menu']")) return false;
      const summary = element.querySelector(":scope > summary");
      const identity = [
        element.id,
        typeof element.className === "string" ? element.className : "",
        summary?.getAttribute("aria-label"),
        summary?.textContent
      ].filter(Boolean).join(" ");
      return /menu|navigation|nav|drawer|sidebar|men[uú]|navegaci[oó]/iu.test(identity);
    });
    const activeOverlayRoots = [...new Set([...explicitOverlayRoots, ...menuDisclosureRoots])];
    const activeOverlayRoot = activeOverlayRoots
      .sort((left, right) => {
        const leftZ = Number.parseInt(getComputedStyle(left).zIndex, 10);
        const rightZ = Number.parseInt(getComputedStyle(right).zIndex, 10);
        return (Number.isFinite(rightZ) ? rightZ : 0) - (Number.isFinite(leftZ) ? leftZ : 0);
      })[0] ?? null;
    const interactiveNodes = [...document.body.querySelectorAll(interactiveSelector)]
      .filter((element) => visible(element) &&
        getComputedStyle(element).pointerEvents !== "none" &&
        (!activeOverlayRoot || activeOverlayRoot.contains(element)))
      .slice(0, 300);

    const interactiveElements = interactiveNodes.map((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        selector: selectorFor(element),
        tagName: element.tagName.toLowerCase(),
        role: element.getAttribute("role") || "",
        width: rect.width,
        height: rect.height,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        position: style.position,
        zIndex: style.zIndex,
        pointerEvents: style.pointerEvents,
        disabled: Boolean(element.disabled),
        visible: true
      };
    });

    const relatedNodes = (left, right) =>
      left === right || left.contains(right) || right.contains(left);
    const interactiveOverlaps = [];
    for (let leftIndex = 0; leftIndex < interactiveNodes.length; leftIndex += 1) {
      const leftNode = interactiveNodes[leftIndex];
      const leftRect = leftNode.getBoundingClientRect();
      const leftArea = leftRect.width * leftRect.height;
      if (leftArea < 1) continue;

      for (let rightIndex = leftIndex + 1; rightIndex < interactiveNodes.length; rightIndex += 1) {
        const rightNode = interactiveNodes[rightIndex];
        if (relatedNodes(leftNode, rightNode)) continue;
        const rightRect = rightNode.getBoundingClientRect();
        const rightArea = rightRect.width * rightRect.height;
        if (rightArea < 1) continue;

        const overlapLeft = Math.max(leftRect.left, rightRect.left, 0);
        const overlapTop = Math.max(leftRect.top, rightRect.top, 0);
        const overlapRight = Math.min(leftRect.right, rightRect.right, window.innerWidth);
        const overlapBottom = Math.min(leftRect.bottom, rightRect.bottom, window.innerHeight);
        const overlapWidth = Math.max(0, overlapRight - overlapLeft);
        const overlapHeight = Math.max(0, overlapBottom - overlapTop);
        const overlapArea = overlapWidth * overlapHeight;
        const smallerArea = Math.min(leftArea, rightArea);
        const overlapRatio = smallerArea > 0 ? overlapArea / smallerArea : 0;
        if (overlapArea < 16 || overlapRatio < 0.08) continue;

        const insetX = Math.min(2, overlapWidth * 0.1);
        const insetY = Math.min(2, overlapHeight * 0.1);
        const middleX = (overlapLeft + overlapRight) / 2;
        const middleY = (overlapTop + overlapBottom) / 2;
        const samplePoints = [
          [middleX, middleY],
          [overlapLeft + insetX, overlapTop + insetY],
          [overlapRight - insetX, overlapTop + insetY],
          [overlapLeft + insetX, overlapBottom - insetY],
          [overlapRight - insetX, overlapBottom - insetY]
        ];

        let leftWins = 0;
        let rightWins = 0;
        let leftBlockedByOther = 0;
        let rightBlockedByOther = 0;
        const externalBlockers = new Map();

        for (const [x, y] of samplePoints) {
          const stack = document.elementsFromPoint(x, y);
          const topElement = stack[0];
          if (!topElement) continue;

          const topControl = topElement.closest(interactiveSelector);
          if (topControl === leftNode || (topControl && leftNode.contains(topControl))) {
            leftWins += 1;
          } else if (topControl === rightNode || (topControl && rightNode.contains(topControl))) {
            rightWins += 1;
          } else {
            const topStyle = getComputedStyle(topElement);
            const blocksPointer = topStyle.pointerEvents !== "none" &&
              !relatedNodes(topElement, leftNode) && !relatedNodes(topElement, rightNode);
            if (blocksPointer) {
              const stackContainsLeft = stack.some((item) => item === leftNode || leftNode.contains(item));
              const stackContainsRight = stack.some((item) => item === rightNode || rightNode.contains(item));
              if (stackContainsLeft) leftBlockedByOther += 1;
              if (stackContainsRight) rightBlockedByOther += 1;
              if (stackContainsLeft || stackContainsRight) {
                const blocker = selectorFor(topElement);
                externalBlockers.set(blocker, (externalBlockers.get(blocker) ?? 0) + 1);
              }
            }
          }
        }

        let blockedSelector = null;
        let blockingSelector = null;
        let blockedSamples = 0;
        if (leftWins > rightWins) {
          blockedSelector = selectorFor(rightNode);
          blockingSelector = selectorFor(leftNode);
          blockedSamples = leftWins;
        } else if (rightWins > leftWins) {
          blockedSelector = selectorFor(leftNode);
          blockingSelector = selectorFor(rightNode);
          blockedSamples = rightWins;
        } else if (leftBlockedByOther > rightBlockedByOther && leftBlockedByOther > 0) {
          blockedSelector = selectorFor(leftNode);
          blockedSamples = leftBlockedByOther;
        } else if (rightBlockedByOther > leftBlockedByOther && rightBlockedByOther > 0) {
          blockedSelector = selectorFor(rightNode);
          blockedSamples = rightBlockedByOther;
        }
        if (blockedSelector && !blockingSelector && externalBlockers.size) {
          blockingSelector = [...externalBlockers.entries()].sort((a, b) => b[1] - a[1])[0][0];
        }

        interactiveOverlaps.push({
          selectorA: selectorFor(leftNode),
          selectorB: selectorFor(rightNode),
          tagA: leftNode.tagName.toLowerCase(),
          tagB: rightNode.tagName.toLowerCase(),
          overlapAreaPx2: Math.round(overlapArea),
          overlapPercentOfSmallerTarget: Number((overlapRatio * 100).toFixed(1)),
          blockedSelector,
          blockingSelector,
          blockedSampleRatio: Number((blockedSamples / samplePoints.length).toFixed(2)),
          sampleCount: samplePoints.length,
          positionA: getComputedStyle(leftNode).position,
          positionB: getComputedStyle(rightNode).position,
          zIndexA: getComputedStyle(leftNode).zIndex,
          zIndexB: getComputedStyle(rightNode).zIndex
        });
      }
    }

    const verticalGapGroups = [];
    const hasInteractiveControl = (element) =>
      element.matches("input,select,textarea,button,a,[role='button'],[role='link'],[tabindex]") ||
      Boolean(element.querySelector("input,select,textarea,button,a,[role='button'],[role='link'],[tabindex]"));
    const recordVerticalGaps = (parent, candidates, layoutMode) => {
      if (candidates.length < 2) return;
      verticalGapGroups.push({
        parentSelector: selectorFor(parent),
        layoutMode,
        candidates: candidates.map((element) => {
          const rect = element.getBoundingClientRect();
          return {
            selector: selectorFor(element),
            top: rect.top,
            bottom: rect.bottom,
            left: rect.left,
            right: rect.right,
            width: rect.width,
            hasInteractiveControl: hasInteractiveControl(element)
          };
        })
      });
    };

    // Preserve page-level section spacing checks.
    const bodyChildren = [...document.body.children].filter(visible).slice(0, 100);
    recordVerticalGaps(document.body, bodyChildren, "document-flow");

    // Also inspect nested vertical layout groups. A page can have no gap between
    // its top-level sections while a nested control group contains a huge blank
    // area between two adjacent controls (for example, stacked catalogue filters).
    // The previous body.children-only collector never visited these containers.
    const layoutParents = [...document.body.querySelectorAll("*")].filter(visible).slice(0, 1000);
    for (const parent of layoutParents) {
      const style = getComputedStyle(parent);
      const flexColumn = (style.display === "flex" || style.display === "inline-flex") &&
        style.flexDirection.startsWith("column");
      const gridColumns = style.gridTemplateColumns.trim().split(/\s+/u).filter(Boolean);
      const singleColumnGrid = (style.display === "grid" || style.display === "inline-grid") &&
        gridColumns.length === 1;

      const children = [...parent.children]
        .filter((child) => visible(child) &&
          !["absolute", "fixed"].includes(getComputedStyle(child).position))
        .map((element) => ({ element, top: element.getBoundingClientRect().top }))
        .sort((left, right) => left.top - right.top)
        .map((item) => item.element)
        .slice(0, 100);
      const controlChildren = children.filter(hasInteractiveControl);
      const adjacentControlGroup = controlChildren.length >= 2;
      // Inspect vertical layout containers as before, but also inspect any
      // nested parent that directly groups multiple controls. Some real-world
      // responsive forms use block flow or custom wrappers rather than flex/grid.
      if (!flexColumn && !singleColumnGrid && !adjacentControlGroup) continue;
      if (children.length > 1) {
        const layoutMode = flexColumn ? "flex-column"
          : singleColumnGrid ? "single-column-grid"
            : "nested-control-flow";
        recordVerticalGaps(parent, children, layoutMode);
      }
    }

    const images = [...document.images].slice(0, 500).map((image) => {
      const rect = image.getBoundingClientRect();
      return {
        selector: selectorFor(image),
        hasAlt: image.hasAttribute("alt"),
        alt: image.getAttribute("alt"),
        hasWidth: image.hasAttribute("width") || image.style.width !== "",
        hasHeight: image.hasAttribute("height") || image.style.height !== "",
        naturalWidth: image.naturalWidth,
        naturalHeight: image.naturalHeight,
        renderedWidth: rect.width,
        renderedHeight: rect.height,
        visible: visible(image)
      };
    });

    const formControls = [...document.querySelectorAll("input,select,textarea")]
      .filter(visible).slice(0, 300).map((control) => ({
        selector: selectorFor(control),
        tagName: control.tagName.toLowerCase(),
        type: control.getAttribute("type") ?? "text",
        labelsText: [...(control.labels ?? [])].map(textOf).join(" ").trim(),
        ariaLabel: control.getAttribute("aria-label"),
        ariaLabelledByText: (control.getAttribute("aria-labelledby") ?? "")
          .split(/\s+/).filter(Boolean)
          .map((id) => textOf(document.getElementById(id))).join(" ").trim(),
        title: control.getAttribute("title"),
        visible: true
      }));

    const headings = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")]
      .filter(visible).map((heading) => ({
        level: Number(heading.tagName.slice(1)),
        selector: selectorFor(heading),
        text: textOf(heading).slice(0, 120)
      }));

    const resources = performance.getEntriesByType("resource").slice(0, 500).map((entry) => ({
      name: entry.name,
      durationMs: entry.duration,
      transferSize: Number(entry.transferSize ?? 0),
      encodedBodySize: Number(entry.encodedBodySize ?? 0),
      initiatorType: entry.initiatorType
    }));

    const cards = [...document.querySelectorAll(
      "[data-qa-card],[data-card],.product-card,.product-item,.catalog-item"
    )].slice(0, 100).map((card) => {
      const cardImages = [...card.querySelectorAll("img")].filter(visible);
      // Compare only actionable controls with an explicit button/action role or
      // button-like class. A link wrapping the whole card is layout, not a CTA.
      const buttons = [...card.querySelectorAll(
        "button:not(.product-open):not(.product-image-open):not(.product-image-zoom)," +
        "[role='button']:not(.product-open):not(.product-image-open):not(.product-image-zoom)," +
        "a.button,a.text-link,a.product-card-action"
      )].filter(visible);
      const buttonMetrics = buttons.map((button) => {
        const actionClasses = [...button.classList]
          .filter((name) => /button|action|cta|text-link/iu.test(name))
          .sort();
        const signature = [
          button.tagName.toLowerCase(),
          button.getAttribute("role") || "",
          actionClasses.join(".") || "unclassified"
        ].join("|");
        return {
          signature,
          height: button.getBoundingClientRect().height
        };
      }).filter((item) => Number.isFinite(item.height) && item.height > 0);
      return {
        selector: selectorFor(card),
        imageRatios: cardImages.map((image) => {
          const rect = image.getBoundingClientRect();
          return rect.height > 0 ? rect.width / rect.height : null;
        }).filter((ratio) => Number.isFinite(ratio) && ratio > 0),
        buttonMetrics,
        buttonHeights: buttonMetrics.map((item) => item.height)
      };
    });

    return {
      url: location.href,
      title: document.title,
      documentLang: document.documentElement.getAttribute("lang") ?? "",
      viewport: { width: window.innerWidth, height: window.innerHeight },
      documentScrollWidth: document.documentElement.scrollWidth,
      documentScrollHeight: document.documentElement.scrollHeight,
      domNodeCount: document.getElementsByTagName("*").length,
      elements,
      textElements,
      interactiveElements,
      interactiveOverlaps,
      activeOverlay: activeOverlayRoot ? selectorFor(activeOverlayRoot) : null,
      verticalGapGroups,
      images,
      formControls,
      headings,
      resources,
      cards,
      thresholds: settings.thresholds
    };
  }, { thresholds });

  const { verticalGapGroups = [], ...context } = collected ?? {};
  return {
    ...context,
    verticalGaps: collectVerticalGaps(verticalGapGroups)
  };
}
