/**
 * Wait for visible visual assets to settle before measuring layout or capturing screenshots.
 * A bounded vertical pass reveals lazy-loaded catalog imagery without triggering
 * commercial controls; scroll position is restored before the primary screenshot.
 * The collector is bounded, reports no resource URLs, and never blocks indefinitely.
 */
export const VISUAL_READINESS_LIMITS = Object.freeze({
  maxImages: 120,
  maxWaitMs: 1800,
  maxScrollCheckpoints: 12,
  scrollSettleMs: 80
});

export async function collectVisualReadiness(page, {
  maxWaitMs = VISUAL_READINESS_LIMITS.maxWaitMs,
  maxImages = VISUAL_READINESS_LIMITS.maxImages,
  maxScrollCheckpoints = VISUAL_READINESS_LIMITS.maxScrollCheckpoints,
  scrollSettleMs = VISUAL_READINESS_LIMITS.scrollSettleMs
} = {}) {
  if (!page || typeof page.evaluate !== "function") throw new TypeError("Visual readiness requires a Playwright page");
  if (!Number.isSafeInteger(maxWaitMs) || maxWaitMs < 250 || maxWaitMs > 5000) {
    throw new TypeError("maxWaitMs must be an integer between 250 and 5000");
  }
  if (!Number.isSafeInteger(maxImages) || maxImages < 1 || maxImages > 200) {
    throw new TypeError("maxImages must be an integer between 1 and 200");
  }
  if (!Number.isSafeInteger(maxScrollCheckpoints) || maxScrollCheckpoints < 1 || maxScrollCheckpoints > 12) {
    throw new TypeError("maxScrollCheckpoints must be an integer between 1 and 12");
  }
  if (!Number.isSafeInteger(scrollSettleMs) || scrollSettleMs < 0 || scrollSettleMs > 250) {
    throw new TypeError("scrollSettleMs must be an integer between 0 and 250");
  }

  return page.evaluate(async ({ waitMs, imageLimit, scrollLimit, settleMs }) => {
    const selectorFor = (element) => {
      if (element.id) return "#" + CSS.escape(element.id);
      const classes = [...element.classList].slice(0, 2);
      return "img" + (classes.length ? "." + classes.map((name) => CSS.escape(name)).join(".") : "");
    };
    const photographyRoleFor = (image) => {
      const identityParts = [];
      for (let current = image, depth = 0; current && depth < 6; current = current.parentElement, depth += 1) {
        identityParts.push(
          current.id || "",
          typeof current.className === "string" ? current.className : "",
          current.getAttribute?.("role") || "",
          current.getAttribute?.("data-product-image-frame") !== null ? "product-image-frame" : "",
          current.getAttribute?.("data-aromatic-scene") !== null ? "aromatic-scene" : ""
        );
      }
      const identity = identityParts.join(" ").toLowerCase();
      if (/(?:^|[\s_-])(?:logo|wordmark|brand-mark|icon|avatar|badge|sprite|favicon|payment|social|qrcode|qr-code)(?:$|[\s_-])/u.test(identity)) {
        return "interface-asset";
      }
      if (/(?:detail-gallery-thumb|related-product-image|product-thumbnail|thumbnail)/u.test(identity)) {
        return "product-thumbnail";
      }
      if (/(?:product-visual|product-image-frame|product-detail-media|detail-gallery-main|product-main-image|data-product-image-frame|product-image)/u.test(identity)) {
        return "product-photography";
      }
      if (/(?:editorial-photo|occasion-slide|campaign-art|hero-photograph)/u.test(identity)) {
        return "editorial-photography";
      }
      return "unclassified";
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
    const waitForPaint = async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (settleMs > 0) await new Promise((resolve) => setTimeout(resolve, settleMs));
    };
    const scrollTo = (top) => {
      try {
        window.scrollTo({ left: 0, top, behavior: "instant" });
      } catch {
        window.scrollTo(0, top);
      }
    };

    const allImages = [...document.images];
    const truncated = allImages.length > imageLimit;
    const selected = allImages.slice(0, imageLimit);
    const initialScroll = { x: window.scrollX, y: window.scrollY };
    const encountered = new Set(selected.filter(visibleInViewport));
    const documentHeight = Math.max(
      document.documentElement?.scrollHeight ?? 0,
      document.body?.scrollHeight ?? 0,
      window.innerHeight
    );
    const maxScroll = Math.max(0, documentHeight - window.innerHeight);
    const requiredScrollCheckpoints = maxScroll <= 0 ? 1 :
      Math.max(2, Math.ceil(documentHeight / Math.max(1, window.innerHeight)));
    const checkpointCount = Math.min(scrollLimit, requiredScrollCheckpoints);
    const scrollCoverageTruncated = requiredScrollCheckpoints > scrollLimit;
    const checkpoints = [];
    for (let index = 0; index < checkpointCount; index += 1) {
      const position = checkpointCount === 1 ? 0 : Math.round(maxScroll * index / (checkpointCount - 1));
      if (!checkpoints.includes(position)) checkpoints.push(position);
    }

    // Trigger native lazy-loading at a bounded set of vertical positions.
    // Only internal scrolling and image decode are performed; no links/buttons
    // are clicked and no form or commerce controls are submitted.
    try {
      for (const position of checkpoints) {
        scrollTo(position);
        await waitForPaint();
        for (const image of selected) {
          if (visibleInViewport(image)) encountered.add(image);
        }
      }
    } finally {
      scrollTo(initialScroll.y);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (window.scrollX !== initialScroll.x) window.scrollTo(initialScroll.x, initialScroll.y);
    }

    const candidates = [...encountered];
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
    const imagePromises = candidates.map((image) => settleImage(image).catch(() => {}));
    let timer = null;
    const timedOut = await Promise.race([
      Promise.all([fontsPromise, ...imagePromises]).then(() => false),
      new Promise((resolve) => { timer = setTimeout(() => resolve(true), waitMs); })
    ]);
    if (timer !== null) clearTimeout(timer);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

    const images = candidates.map((image) => {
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
        selector: selectorFor(image),
        photographyRole: photographyRoleFor(image),
        status,
        sourcePresent,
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
    const incomplete = timedOut === true || !fontsReady || pendingImages > 0 ||
      truncated || scrollCoverageTruncated;
    return {
      status: incomplete ? "incomplete" : "ready",
      timedOut: timedOut === true,
      fontsReady,
      pageImagesFound: allImages.length,
      verticalCheckpoints: checkpoints.length,
      requiredScrollCheckpoints,
      scrollCoverageTruncated,
      initialViewportImages: selected.filter((image) => {
        const rect = image.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 &&
          rect.left < window.innerWidth && rect.top < window.innerHeight;
      }).length,
      visibleImages: candidates.length,
      measuredImages: images.length,
      loadedImages,
      brokenImages,
      pendingImages,
      truncated,
      images
    };
  }, {
    waitMs: maxWaitMs,
    imageLimit: maxImages,
    scrollLimit: maxScrollCheckpoints,
    settleMs: scrollSettleMs
  });
}
