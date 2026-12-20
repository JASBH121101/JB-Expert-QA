/**
 * Wait for visible visual assets to settle before measuring layout or capturing screenshots.
 * This collector is bounded, reports no resource URLs, and never blocks indefinitely.
 */
export const VISUAL_READINESS_LIMITS = Object.freeze({ maxImages: 120, maxWaitMs: 1800 });

export async function collectVisualReadiness(page, {
  maxWaitMs = VISUAL_READINESS_LIMITS.maxWaitMs,
  maxImages = VISUAL_READINESS_LIMITS.maxImages
} = {}) {
  if (!page || typeof page.evaluate !== "function") throw new TypeError("Visual readiness requires a Playwright page");
  if (!Number.isSafeInteger(maxWaitMs) || maxWaitMs < 250 || maxWaitMs > 5000) {
    throw new TypeError("maxWaitMs must be an integer between 250 and 5000");
  }
  if (!Number.isSafeInteger(maxImages) || maxImages < 1 || maxImages > 200) {
    throw new TypeError("maxImages must be an integer between 1 and 200");
  }

  return page.evaluate(async ({ waitMs, imageLimit }) => {
    const selectorFor = (element) => {
      if (element.id) return "#" + CSS.escape(element.id);
      const classes = [...element.classList].slice(0, 2);
      return "img" + (classes.length ? "." + classes.map((name) => CSS.escape(name)).join(".") : "");
    };
    const visibleInViewport = (image) => {
      const rect = image.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || rect.right <= 0 || rect.bottom <= 0 ||
          rect.left >= window.innerWidth || rect.top >= window.innerHeight) return false;
      let opacity = 1;
      for (let current = image; current; current = current.parentElement) {
        const style = getComputedStyle(current);
        if (style.display === "none" || style.visibility === "hidden" ||
            style.visibility === "collapse" || style.contentVisibility === "hidden") return false;
        const value = Number.parseFloat(style.opacity);
        if (Number.isFinite(value)) opacity *= value;
        if (opacity <= 0.01) return false;
      }
      return true;
    };

    const candidates = [...document.images].filter(visibleInViewport);
    const selected = candidates.slice(0, imageLimit);
    const settleImage = async (image) => {
      if (!image.complete) {
        await new Promise((resolve) => {
          const finish = () => {
            image.removeEventListener("load", finish);
            image.removeEventListener("error", finish);
            resolve();
          };
          image.addEventListener("load", finish, { once: true });
          image.addEventListener("error", finish, { once: true });
        });
      }
      if (image.complete && typeof image.decode === "function") await image.decode().catch(() => {});
    };

    const fontsPromise = document.fonts?.ready ? document.fonts.ready.catch(() => null) : Promise.resolve(null);
    const imagePromises = selected.map((image) => settleImage(image).catch(() => {}));
    let timer = null;
    const timedOut = await Promise.race([
      Promise.all([fontsPromise, ...imagePromises]).then(() => false),
      new Promise((resolve) => { timer = setTimeout(() => resolve(true), waitMs); })
    ]);
    if (timer !== null) clearTimeout(timer);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

    const images = selected.map((image) => {
      const rect = image.getBoundingClientRect();
      const style = getComputedStyle(image);
      const sourcePresent = Boolean(image.currentSrc || image.src);
      const complete = image.complete === true;
      const naturalWidth = Number(image.naturalWidth) || 0;
      const naturalHeight = Number(image.naturalHeight) || 0;
      const renderedWidth = Number(rect.width.toFixed(2));
      const renderedHeight = Number(rect.height.toFixed(2));
      const objectFit = style.objectFit || "fill";
      const naturalRatio = naturalWidth > 0 && naturalHeight > 0 ? naturalWidth / naturalHeight : null;
      const renderedRatio = renderedWidth > 0 && renderedHeight > 0 ? renderedWidth / renderedHeight : null;
      const aspectRatioScale = naturalRatio && renderedRatio
        ? Number(Math.max(renderedRatio / naturalRatio, naturalRatio / renderedRatio).toFixed(3))
        : null;
      const upscaleRatio = naturalWidth > 0 && naturalHeight > 0
        ? Number(Math.max(renderedWidth / naturalWidth, renderedHeight / naturalHeight).toFixed(3))
        : null;
      const status = !sourcePresent ? "empty" :
        complete && naturalWidth > 0 && naturalHeight > 0 ? "loaded" :
          complete ? "broken" : "pending";
      return {
        selector: selectorFor(image), status, sourcePresent,
        loading: image.loading || "eager",
        naturalWidth, naturalHeight, renderedWidth, renderedHeight,
        objectFit, aspectRatioScale, upscaleRatio,
        distorted: status === "loaded" && objectFit === "fill" &&
          renderedWidth >= 24 && renderedHeight >= 24 &&
          Number.isFinite(aspectRatioScale) && aspectRatioScale >= 1.5
      };
    });

    const fontsReady = !document.fonts || document.fonts.status === "loaded";
    const brokenImages = images.filter((image) => image.status === "broken").length;
    const pendingImages = images.filter((image) => image.status === "pending").length;
    const loadedImages = images.filter((image) => image.status === "loaded").length;
    const truncated = candidates.length > selected.length;
    const incomplete = timedOut === true || !fontsReady || pendingImages > 0 || truncated;
    return {
      status: incomplete ? "incomplete" : "ready",
      timedOut: timedOut === true, fontsReady,
      visibleImages: candidates.length, measuredImages: images.length,
      loadedImages, brokenImages, pendingImages, truncated, images
    };
  }, { waitMs: maxWaitMs, imageLimit: maxImages });
}
