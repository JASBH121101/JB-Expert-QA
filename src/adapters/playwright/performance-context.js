/**
 * Collects only the browser evidence consumed by the performance specialist.
 * This avoids layout, theme, localization and interactive-overlap analysis when
 * an audit explicitly requests the isolated performance mode.
 */
export async function collectPerformanceContext(page, { thresholds = {} } = {}) {
  return page.evaluate((settings) => {
    const selectorFor = (element) => {
      if (element.id) return "#" + CSS.escape(element.id);
      const classes = [...element.classList].slice(0, 2);
      return element.tagName.toLowerCase() +
        (classes.length ? "." + classes.map((name) => CSS.escape(name)).join(".") : "");
    };
    const visible = (element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" &&
        Number(style.opacity) !== 0 && rect.width > 0 && rect.height > 0;
    };

    // Keep the same evidence ceilings and measurements as the full collector.
    const images = [...document.images].slice(0, 500).map((image) => ({
      selector: selectorFor(image),
      hasWidth: image.hasAttribute("width") || image.style.width !== "",
      hasHeight: image.hasAttribute("height") || image.style.height !== "",
      visible: visible(image)
    }));
    const resources = performance.getEntriesByType("resource").slice(0, 500).map((entry) => ({
      name: entry.name,
      durationMs: entry.duration,
      transferSize: Number(entry.transferSize ?? 0),
      encodedBodySize: Number(entry.encodedBodySize ?? 0),
      initiatorType: entry.initiatorType
    }));

    return {
      url: location.href,
      title: document.title,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      documentScrollWidth: document.documentElement.scrollWidth,
      documentScrollHeight: document.documentElement.scrollHeight,
      domNodeCount: document.getElementsByTagName("*").length,
      images,
      resources,
      thresholds: settings.thresholds
    };
  }, { thresholds });
}
