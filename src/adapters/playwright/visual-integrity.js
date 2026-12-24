const DEFAULT_PRESERVED_TERMS = Object.freeze(["landing page", "landing pages"]);
const LANGUAGE_MARKERS = Object.freeze({
  en: Object.freeze([
    "sign in", "sign up", "log in", "log out", "create account", "forgot password",
    "add to cart", "view cart", "checkout", "continue shopping", "search products",
    "no results found", "view details", "read more", "load more", "contact us",
    "my account", "all products", "new arrivals", "out of stock", "coming soon",
    "save changes", "delete account", "confirm password", "email address",
    "select an option", "back to top", "welcome to", "shop now", "learn more",
    "track order", "order history", "shipping address", "payment method",
    "reset password", "your profile"
  ]),
  ar: Object.freeze([
    "تسجيل الدخول", "إنشاء حساب", "تسجيل الخروج", "إضافة إلى السلة", "عرض السلة",
    "إتمام الشراء", "متابعة التسوق", "لا توجد نتائج", "عرض التفاصيل", "اتصل بنا",
    "حسابي", "حفظ التغييرات", "حذف الحساب", "تأكيد كلمة المرور", "البريد الإلكتروني",
    "اختر خيارًا", "إعادة تعيين كلمة المرور", "تتبع الطلب", "سجل الطلبات", "طريقة الدفع"
  ]),
  es: Object.freeze([
    "iniciar sesión", "iniciar sesion", "registrarse", "crear cuenta",
    "cerrar sesión", "cerrar sesion", "agregar al carrito", "añadir al carrito",
    "ver carrito", "finalizar compra", "seguir comprando", "buscar productos",
    "no se encontraron resultados", "ver detalles", "leer más", "leer mas",
    "cargar más", "cargar mas", "contáctanos", "contactanos", "mi cuenta",
    "todos los productos", "nuevos productos", "agotado", "próximamente",
    "proximamente", "guardar cambios", "eliminar cuenta", "confirmar contraseña",
    "confirmar contrasena", "correo electrónico", "correo electronico",
    "selecciona una opción", "selecciona una opcion", "volver arriba",
    "bienvenido a", "comprar ahora", "más información", "mas informacion",
    "rastrear pedido", "historial de pedidos", "dirección de envío",
    "direccion de envio", "método de pago", "metodo de pago",
    "restablecer contraseña", "restablecer contrasena", "tu perfil",
    "contraseña", "contrasena"
  ])
});
const UI_TEXT_SELECTOR = [
  "button", "a", "[role='button']", "[role='link']", "label", "input", "textarea",
  "select", "h1", "h2", "h3", "h4", "h5", "h6", "p", "li", "summary",
  "[aria-label]", "[aria-description]", "[title]", "[data-tooltip]", "img[alt]"
].join(",");

function normalizeLanguage(value) {
  if (typeof value !== "string") return null;
  const primary = value.trim().toLowerCase().replace("_", "-").split("-")[0];
  return ["en", "es", "ar"].includes(primary) ? primary : null;
}

function validatePreservedTerms(value) {
  if (value === undefined) return DEFAULT_PRESERVED_TERMS;
  if (!Array.isArray(value) || value.length > 100 ||
      value.some((term) => typeof term !== "string" || !term.trim() || term.length > 100)) {
    throw new TypeError("preserveTerms must be an array of up to 100 non-empty strings");
  }
  return Object.freeze([...new Set(
    [...DEFAULT_PRESERVED_TERMS, ...value].map((term) => term.trim().toLowerCase())
  )]);
}

export async function collectVisualIntegrity(page, { targetLanguage = null, preserveTerms } = {}) {
  const requestedLanguage = normalizeLanguage(targetLanguage);
  const preserved = validatePreservedTerms(preserveTerms);

  return page.evaluate(({ requestedLanguage: requested, preservedTerms, markerMap, textSelector }) => {
    const visible = (element) => {
      const ownStyle = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      if (ownStyle.visibility === "hidden" || ownStyle.visibility === "collapse" ||
          rect.width <= 0 || rect.height <= 0) return false;

      let effectiveOpacity = 1;
      for (let current = element; current; current = current.parentElement) {
        const style = current === element ? ownStyle : getComputedStyle(current);
        if (style.display === "none" || style.contentVisibility === "hidden") return false;
        const opacity = Number.parseFloat(style.opacity);
        if (Number.isFinite(opacity)) effectiveOpacity *= opacity;
        if (effectiveOpacity <= 0.01) return false;
      }
      return true;
    };
    const selectorFor = (element) => {
      if (element.id) return "#" + CSS.escape(element.id);
      const classes = [...element.classList].slice(0, 2);
      return element.tagName.toLowerCase() +
        (classes.length ? "." + classes.map((name) => CSS.escape(name)).join(".") : "");
    };
    const elementIndexes = new WeakMap();
    let nextElementIndex = 0;
    const elementIndexFor = (element) => {
      if (!elementIndexes.has(element)) {
        nextElementIndex += 1;
        elementIndexes.set(element, nextElementIndex);
      }
      return elementIndexes.get(element);
    };
    const clean = (value) => String(value ?? "").normalize("NFKC")
      .toLowerCase().replace(/\s+/g, " ").trim();
    const language = requested || (() => {
      const declared = document.documentElement.getAttribute("lang") || "";
      const primary = declared.toLowerCase().replace("_", "-").split("-")[0];
      return primary === "es" || primary === "en" || primary === "ar" ? primary : null;
    })();
    const languageSource = requested ? "option" : (language ? "document-lang" : "undetermined");
    const expectedDirection = language === "ar" ? "rtl" : "ltr";
    const computedDirection = getComputedStyle(document.documentElement).direction;
    const directionAudit = {
      expected: expectedDirection,
      declared: document.documentElement.getAttribute("dir") || null,
      computed: computedDirection,
      status: language ? (computedDirection === expectedDirection ? "passed" : "review-required") : "skipped"
    };
    const ignored = (element) =>
      element.closest("[data-localization-ignore],pre,code,kbd,samp,script,style,noscript") !== null;
    const stripTerms = (value) => {
      let result = value;
      for (const term of preservedTerms) result = result.split(term).join(" ");
      return result.replace(/\s+/g, " ").trim();
    };
    const findMarker = (value) => {
      const candidate = stripTerms(clean(value));
      for (const [candidateLanguage, phrases] of Object.entries(markerMap)) {
        if (candidateLanguage === language) continue;
        const marker = phrases.find((phrase) => candidate.includes(phrase));
        if (marker) return { language: candidateLanguage, marker };
      }
      return null;
    };

    const localizationFindings = [];
    const seenTexts = new Set();
    let textsInspected = 0;
    if (language) {
      for (const element of [...document.querySelectorAll(textSelector)].slice(0, 1800)) {
        if (!visible(element) || ignored(element)) continue;
        const values = [];
        const text = (element.innerText ?? element.textContent ?? "").replace(/\s+/g, " ").trim();
        if (text) values.push({ attribute: "text", value: text });
        for (const attribute of ["aria-label", "aria-description", "title", "placeholder", "alt", "data-tooltip"]) {
          const value = element.getAttribute(attribute);
          if (value?.trim()) values.push({ attribute, value: value.trim() });
        }
        if (element.matches("input[type=button],input[type=submit],input[type=reset]")) {
          const value = element.getAttribute("value");
          if (value?.trim()) values.push({ attribute: "value", value: value.trim() });
        }
        for (const entry of values) {
          const normalized = clean(entry.value);
          if (normalized.length < 2 || normalized.length > 500 ||
              /^[\d\s.,:;/%$€£¥+-]+$/.test(normalized) ||
              /^https?:\/\//i.test(normalized) || normalized.includes("@")) continue;
          const key = selectorFor(element) + "|" + entry.attribute + "|" + normalized;
          if (seenTexts.has(key)) continue;
          seenTexts.add(key);
          textsInspected += 1;
          const match = findMarker(entry.value);
          if (!match) continue;
          localizationFindings.push({
            selector: selectorFor(element),
            tagName: element.tagName.toLowerCase(),
            attribute: entry.attribute,
            text: entry.value.slice(0, 180),
            expectedLanguage: language,
            detectedLanguage: match.language,
            marker: match.marker,
            control: /^(button|input|textarea|select)$/.test(element.tagName.toLowerCase()) ||
              element.matches("a,[role='button'],[role='link']")
          });
        }
      }
    }

    const semanticTextTargets = [...document.querySelectorAll(
      "button,a,[role='button'],[role='link'],label,input,textarea,select,small,h1,h2,h3,h4,h5,h6,p,li,summary,[aria-label],[title],[data-qa-text]"
    )];
    // Include generic div/span/container text when it owns a real text node.
    // This closes the previous gap where non-semantic visible copy escaped layout inspection.
    const directTextTargets = [];
    const MAX_DIRECT_TEXT_ELEMENTS = 2500;
    const directTextWalker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    let directTextElementsInspected = 0;
    let currentDirectTextElement = directTextWalker.nextNode();
    while (currentDirectTextElement &&
        directTextElementsInspected < MAX_DIRECT_TEXT_ELEMENTS) {
      directTextElementsInspected += 1;
      const element = currentDirectTextElement;
      let ownsDirectText = false;
      for (const node of element.childNodes) {
        if (node.nodeType === Node.TEXT_NODE && node.textContent.trim().length > 0) {
          ownsDirectText = true;
          break;
        }
      }
      if (ownsDirectText && visible(element) && !ignored(element) &&
          !element.matches(".sr-only,.visually-hidden,.screen-reader-only")) {
        directTextTargets.push(element);
      }
      currentDirectTextElement = directTextWalker.nextNode();
    }
    const directTextScanTruncated = Boolean(currentDirectTextElement);
    const textTargets = [...new Set([...semanticTextTargets, ...directTextTargets])]
      .filter((element) => visible(element) && !ignored(element) &&
        !element.matches(".sr-only,.visually-hidden,.screen-reader-only")).slice(0, 2200);

    // Inspect long tokens at text-node level. Multiple rendered line fragments for a
    // single unbroken word, combined with break-all/anywhere rules, is a strong signal
    // of pathological wrapping rather than ordinary wrapping at spaces.
    const wordWrapMetrics = [];
    const MAX_TEXT_NODES = 2500;
    const MAX_WORD_SAMPLES = 800;
    const textWalker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let textNodesInspected = 0;
    let wordSamplesInspected = 0;
    let wordSampleScanTruncated = false;
    let currentTextNode = textWalker.nextNode();
    const longTokenPattern = /[\p{L}\p{N}](?:[\p{L}\p{N}_-\u00ad]){7,}/gu;
    while (currentTextNode && textNodesInspected < MAX_TEXT_NODES &&
        wordSamplesInspected < MAX_WORD_SAMPLES) {
      textNodesInspected += 1;
      const parent = currentTextNode.parentElement;
      const rawText = currentTextNode.textContent ?? "";
      let remainingWordTokenInNode = false;
      if (parent && rawText.trim() && visible(parent) && !ignored(parent)) {
        const style = getComputedStyle(parent);
        const forcedBreak = style.wordBreak === "break-all" || style.wordBreak === "break-word" ||
          style.overflowWrap === "anywhere" || style.overflowWrap === "break-word";
        const explicitHyphenation = style.hyphens === "auto" || rawText.includes("\u00ad");
        if (forcedBreak || explicitHyphenation) {
          longTokenPattern.lastIndex = 0;
          let tokenMatch;
          while (wordSamplesInspected < MAX_WORD_SAMPLES &&
              (tokenMatch = longTokenPattern.exec(rawText))) {
            wordSamplesInspected += 1;
            const range = document.createRange();
            range.setStart(currentTextNode, tokenMatch.index);
            range.setEnd(currentTextNode, tokenMatch.index + tokenMatch[0].length);
            const fragments = [...range.getClientRects()].filter((rect) =>
              rect.width > 0 && rect.height > 0
            );
            const lineTops = [...new Set(fragments.map((rect) => Math.round(rect.top * 2) / 2))];
            if (lineTops.length < 2) continue;
            const controlOwner = parent.closest(
              "button,a[href],[role='button'],[role='link'],label,[role='menuitem']"
            );
            const owner = controlOwner ?? parent;
            wordWrapMetrics.push({
              selector: selectorFor(owner),
              text: tokenMatch[0].slice(0, 100),
              tokenLength: tokenMatch[0].length,
              lineCount: lineTops.length,
              fragmentCount: fragments.length,
              wordBreak: style.wordBreak,
              overflowWrap: style.overflowWrap,
              hyphens: style.hyphens,
              fontSizePx: Number.parseFloat(style.fontSize) || null,
              control: Boolean(controlOwner),
              controlElementIndex: controlOwner ? elementIndexFor(controlOwner) : null
            });
          }
          if (wordSamplesInspected >= MAX_WORD_SAMPLES) {
            remainingWordTokenInNode = Boolean(longTokenPattern.exec(rawText));
          }
        }
      }
      currentTextNode = textWalker.nextNode();
      if (wordSamplesInspected >= MAX_WORD_SAMPLES &&
          (remainingWordTokenInNode || Boolean(currentTextNode))) {
        wordSampleScanTruncated = true;
        break;
      }
    }
    const textNodeScan = {
      inspected: textNodesInspected,
      truncated: wordSampleScanTruncated ||
        (Boolean(currentTextNode) && textNodesInspected >= MAX_TEXT_NODES),
      wordSamplesInspected,
      wordWrapIssues: wordWrapMetrics.length,
      directTextElementsInspected,
      directTextScanTruncated
    };

    // Measure only rendered label text, excluding decorative icons/arrows marked aria-hidden.
    // A full product/card surface is not a single button label: its structured copy is
    // checked by the text, typography and word-wrap scanners instead.
    const buttonLabelMetrics = [];
    for (const element of textTargets.filter((item) => item.matches("button,[role='button']"))) {
      const style = getComputedStyle(element);
      const fontSizePx = Number.parseFloat(style.fontSize) || 0;
      const visibleLabelFragments = [];
      const visibleLabelTextParts = [];
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const textNode = walker.currentNode;
        const rawText = textNode.nodeValue ?? "";
        if (!rawText.trim()) continue;
        const parent = textNode.parentElement;
        if (!parent || parent.closest("[aria-hidden='true'],svg,script,style,[hidden]")) continue;
        const parentStyle = getComputedStyle(parent);
        if (parentStyle.display === "none" || parentStyle.visibility === "hidden" ||
            Number.parseFloat(parentStyle.opacity) === 0) continue;
        const textRange = document.createRange();
        textRange.selectNodeContents(textNode);
        visibleLabelFragments.push(...[...textRange.getClientRects()].filter((rect) =>
          rect.width > 0 && rect.height > 0
        ));
        visibleLabelTextParts.push(rawText.replace(/\s+/g, " ").trim());
      }
      const label = visibleLabelTextParts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
      if (label.length < 5) continue;

      // Inline icon, label and arrow spans can have slightly different vertical offsets.
      // Cluster nearby text fragments so one visual row is counted once.
      const lineTolerancePx = Math.max(2, fontSizePx * 0.45);
      const lineTops = [...visibleLabelFragments]
        .map((rect) => rect.top)
        .sort((left, right) => left - right);
      const distinctLineTops = [];
      for (const top of lineTops) {
        const previous = distinctLineTops.at(-1);
        if (previous === undefined || top - previous > lineTolerancePx) {
          distinctLineTops.push(top);
        }
      }
      const lineCount = distinctLineTops.length;
      const paddingLeftPx = Number.parseFloat(style.paddingLeft) || 0;
      const paddingRightPx = Number.parseFloat(style.paddingRight) || 0;
      const contentWidthPx = Math.max(0,
        element.clientWidth - paddingLeftPx - paddingRightPx);
      const horizontalExcessPx = Math.max(0, element.scrollWidth - element.clientWidth);
      const splitWordCount = wordWrapMetrics.filter((item) =>
        item.control && item.controlElementIndex === elementIndexFor(element)
      ).length;
      const widthTooNarrow = contentWidthPx <= Math.max(24, fontSizePx * 2.25);
      const elementRect = element.getBoundingClientRect();
      const hasStructuredContent = Boolean(element.querySelector(
        ":scope > div, :scope > section, :scope > article, :scope > header, :scope > footer, :scope > dl, :scope > ul, :scope > ol, :scope > h1, :scope > h2, :scope > h3, :scope > p"
      ));
      const contentCardSurface = hasStructuredContent &&
        elementRect.height >= Math.max(120, elementRect.width * 0.55);
      const wrappingTooDeep = !contentCardSurface && lineCount >= 3;
      const clippedLabel = horizontalExcessPx > 2;
      const splitInsideButton = splitWordCount > 0 && contentWidthPx < fontSizePx * 4;
      if (!widthTooNarrow && !wrappingTooDeep && !clippedLabel && !splitInsideButton) continue;
      buttonLabelMetrics.push({
        selector: selectorFor(element),
        text: label.slice(0, 140),
        textLength: label.length,
        widthPx: Math.round(elementRect.width),
        heightPx: Math.round(elementRect.height),
        contentWidthPx: Math.round(contentWidthPx),
        fontSizePx: Number(fontSizePx.toFixed(2)),
        lineCount,
        lineTolerancePx: Number(lineTolerancePx.toFixed(2)),
        textFragmentCount: visibleLabelFragments.length,
        contentCardSurface,
        horizontalExcessPx,
        splitWordCount,
        widthTooNarrow,
        wrappingTooDeep,
        clippedLabel
      });
    }

    const interactiveTargetMetrics = [];
    const touchLayout = window.innerWidth <= 900;
    const minimumLabeledTargetPx = touchLayout ? 44 : 40;
    const minimumIconTargetPx = touchLayout ? 40 : 32;
    for (const element of textTargets.filter((item) =>
      item.matches("button,[role='button']")
    )) {
      const rect = element.getBoundingClientRect();
      const label = (element.innerText ?? element.textContent ?? "").replace(/\s+/g, " ").trim();
      const iconOnly = !/[\p{L}\p{N}]/u.test(label);
      const minimumTargetPx = iconOnly ? minimumIconTargetPx : minimumLabeledTargetPx;
      const widthPx = Math.round(rect.width);
      const heightPx = Math.round(rect.height);
      if (widthPx >= minimumTargetPx && heightPx >= minimumTargetPx) continue;
      interactiveTargetMetrics.push({
        selector: selectorFor(element),
        text: label.slice(0, 120),
        textLength: label.length,
        iconOnly,
        widthPx,
        heightPx,
        minimumTargetPx,
        viewportWidthPx: window.innerWidth,
        viewportHeightPx: window.innerHeight,
        position: getComputedStyle(element).position
      });
    }

    const clippedText = [];
    const clippedByAncestor = [];
    const seenClipping = new Set();
    for (const element of textTargets) {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const tag = element.tagName.toLowerCase();
      const control = tag === "button" || tag === "a" ||
        element.matches("[role='button'],[role='link']");
      const text = (element.innerText ?? element.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!text) continue;
      const clipsX = ["hidden", "clip"].includes(style.overflowX);
      const clipsY = ["hidden", "clip"].includes(style.overflowY);
      const horizontalExcess = Math.max(0, element.scrollWidth - element.clientWidth);
      const verticalExcess = Math.max(0, element.scrollHeight - element.clientHeight);
      const lineClamp = Number.parseInt(style.webkitLineClamp, 10);
      const clamped = style.textOverflow === "ellipsis" ||
        (Number.isInteger(lineClamp) && lineClamp > 0);
      if ((clipsX && horizontalExcess > 2) || (clipsY && verticalExcess > 2) ||
          (clamped && (horizontalExcess > 2 || verticalExcess > 2))) {
        const key = selectorFor(element) + "|self";
        if (!seenClipping.has(key)) {
          seenClipping.add(key);
          clippedText.push({
            selector: selectorFor(element), tagName: tag, control, text: text.slice(0, 180),
            widthPx: Math.round(rect.width), heightPx: Math.round(rect.height),
            clientWidthPx: element.clientWidth, scrollWidthPx: element.scrollWidth,
            clientHeightPx: element.clientHeight, scrollHeightPx: element.scrollHeight,
            overflowX: style.overflowX, overflowY: style.overflowY,
            textOverflow: style.textOverflow, lineClamp: style.webkitLineClamp || null,
            clippedHorizontally: horizontalExcess > 2, clippedVertically: verticalExcess > 2
          });
        }
      }

      let ancestor = element.parentElement;
      let depth = 0;
      while (ancestor && ancestor !== document.body && depth < 8) {
        depth += 1;
        const ancestorStyle = getComputedStyle(ancestor);
        const ancestorRect = ancestor.getBoundingClientRect();
        const clipX = ["hidden", "clip"].includes(ancestorStyle.overflowX);
        const clipY = ["hidden", "clip"].includes(ancestorStyle.overflowY);
        const edges = [];
        if (clipX && rect.left < ancestorRect.left - 1) edges.push("left");
        if (clipX && rect.right > ancestorRect.right + 1) edges.push("right");
        if (clipY && rect.top < ancestorRect.top - 1) edges.push("top");
        if (clipY && rect.bottom > ancestorRect.bottom + 1) edges.push("bottom");
        if (edges.length) {
          const key = selectorFor(element) + "|" + selectorFor(ancestor);
          if (!seenClipping.has(key)) {
            seenClipping.add(key);
            clippedByAncestor.push({
              selector: selectorFor(element), ancestorSelector: selectorFor(ancestor),
              tagName: tag, control, text: text.slice(0, 180), clippedEdges: edges,
              elementRect: {
                left: Math.round(rect.left), top: Math.round(rect.top),
                right: Math.round(rect.right), bottom: Math.round(rect.bottom)
              },
              ancestorRect: {
                left: Math.round(ancestorRect.left), top: Math.round(ancestorRect.top),
                right: Math.round(ancestorRect.right), bottom: Math.round(ancestorRect.bottom)
              },
              ancestorOverflowX: ancestorStyle.overflowX, ancestorOverflowY: ancestorStyle.overflowY
            });
          }
        }
        ancestor = ancestor.parentElement;
      }
    }

    const containerSelector = [
      "main", "section", "[data-container]", ".container", "[class*='container']",
      "[id*='container']", ".page-content", ".content-wrapper", ".content-area",
      ".catalog-grid", ".dashboard-content"
    ].join(",");
    const containerMetrics = [...new Set(document.querySelectorAll(containerSelector))]
      .filter((element) => visible(element)).slice(0, 250).map((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        const parent = element.parentElement;
        const parentRect = parent?.getBoundingClientRect();
        const parentWidth = parent ? parent.clientWidth : window.innerWidth;
        return {
          selector: selectorFor(element), tagName: element.tagName.toLowerCase(),
          className: String(element.className?.baseVal ?? element.className ?? "").slice(0, 160),
          widthPx: Math.round(rect.width), parentContentWidthPx: parentWidth,
          widthToParentRatio: parentWidth > 0 ? Number((rect.width / parentWidth).toFixed(3)) : null,
          viewportWidthPx: window.innerWidth, maxWidth: style.maxWidth,
          minWidth: style.minWidth, width: style.width, boxSizing: style.boxSizing,
          paddingLeftPx: Number.parseFloat(style.paddingLeft) || 0,
          paddingRightPx: Number.parseFloat(style.paddingRight) || 0,
          parentWidthPx: parentRect ? Math.round(parentRect.width) : null,
          scrollWidthPx: element.scrollWidth, clientWidthPx: element.clientWidth
        };
      });

    const typographyMetrics = textTargets.map((element) => {
      const tagName = element.tagName.toLowerCase();
      const style = getComputedStyle(element);
      const fontSizePx = Number.parseFloat(style.fontSize) || 0;
      const viewportWidthPx = window.innerWidth;
      const headingMinimums = {
        h1: viewportWidthPx <= 480 ? 26 : 28,
        h2: viewportWidthPx <= 480 ? 20 : 22,
        h3: viewportWidthPx <= 480 ? 17 : 18,
        h4: 16, h5: 16, h6: 16
      };
      const control = tagName === "button" || tagName === "a" ||
        element.matches("input,textarea,select,[role='button'],[role='link']");
      const bodyCopy = ["p", "li", "label", "summary"].includes(tagName);
      const category = headingMinimums[tagName] ? "heading" : control ? "control" : bodyCopy ? "body" : "secondary";
      const responsiveMinimums = viewportWidthPx <= 480
        ? { body: 14, control: 13, secondary: 12 }
        : viewportWidthPx <= 1024
          ? { body: 15, control: 14, secondary: 13 }
          : { body: 16, control: 14, secondary: 13 };
      const minimumFontSizePx = headingMinimums[tagName] ?? responsiveMinimums[category];
      let visualScale = 1;
      let scaleDepth = 0;
      for (let current = element; current && scaleDepth < 20; current = current.parentElement) {
        scaleDepth += 1;
        const currentStyle = current === element ? style : getComputedStyle(current);
        const zoomValue = Number.parseFloat(currentStyle.zoom);
        if (Number.isFinite(zoomValue) && zoomValue > 0) visualScale *= Math.min(zoomValue, 4);
        if (currentStyle.transform && currentStyle.transform !== "none" &&
            typeof DOMMatrixReadOnly !== "undefined") {
          try {
            const matrix = new DOMMatrixReadOnly(currentStyle.transform);
            const factor = Math.min(Math.hypot(matrix.a, matrix.b), Math.hypot(matrix.c, matrix.d));
            if (Number.isFinite(factor) && factor > 0) visualScale *= Math.min(factor, 4);
          } catch { /* Ignore transforms that cannot be parsed as a 2D matrix. */ }
        }
      }
      visualScale = Math.min(visualScale, 8);
      const effectiveFontSizePx = fontSizePx * visualScale;
      const text = (element.innerText ?? element.textContent ?? "").replace(/\s+/g, " ").trim();
      return {
        selector: selectorFor(element), tagName, category, text: text.slice(0, 140),
        fontSizePx: Number(fontSizePx.toFixed(2)),
        visualScale: Number(visualScale.toFixed(3)),
        effectiveFontSizePx: Number(effectiveFontSizePx.toFixed(2)),
        minimumFontSizePx, viewportWidthPx,
        lineHeightPx: Number.parseFloat(style.lineHeight) || null,
        fontWeight: style.fontWeight
      };
    }).filter((item) => item.text.length >= 2 && !/^[\d\s.,:;/%$€£¥+-]+$/u.test(item.text));

    const layoutPairs = [...document.querySelectorAll("[data-qa-layout-pair]")]
      .filter((element) => visible(element))
      .slice(0, 100)
      .map((element) => {
        const media = element.querySelector('[data-qa-layout-side="media"]');
        const copy = element.querySelector('[data-qa-layout-side="copy"]');
        const mediaRect = media?.getBoundingClientRect();
        const copyRect = copy?.getBoundingClientRect();
        const rootRect = element.getBoundingClientRect();
        const mediaVisible = Boolean(media && visible(media));
        const copyVisible = Boolean(copy && visible(copy));
        const horizontalOverlap = Boolean(mediaRect && copyRect &&
          Math.min(mediaRect.right, copyRect.right) > Math.max(mediaRect.left, copyRect.left) + 2);
        const verticalOverlap = Boolean(mediaRect && copyRect &&
          Math.min(mediaRect.bottom, copyRect.bottom) > Math.max(mediaRect.top, copyRect.top) + 2);
        // Direction describes the axis of the composition, not which side is first.
        // Valid media-right/copy-left and copy-above/media-below layouts must pass too.
        const horizontalSeparation = Boolean(mediaRect && copyRect && (
          mediaRect.right <= copyRect.left + 2 || copyRect.right <= mediaRect.left + 2
        ));
        const verticalSeparation = Boolean(mediaRect && copyRect && (
          mediaRect.bottom <= copyRect.top + 2 || copyRect.bottom <= mediaRect.top + 2
        ));
        const columns = horizontalSeparation && verticalOverlap;
        const stack = verticalSeparation && horizontalOverlap;
        const mediaCopyGapPx = (() => {
          if (!mediaRect || !copyRect) return null;
          if (columns) {
            const mediaPrecedesCopy = mediaRect.right <= copyRect.left + 2;
            const gap = mediaPrecedesCopy
              ? copyRect.left - mediaRect.right
              : mediaRect.left - copyRect.right;
            return Math.max(0, Math.round(gap));
          }
          if (stack) {
            const mediaPrecedesCopy = mediaRect.bottom <= copyRect.top + 2;
            const gap = mediaPrecedesCopy
              ? copyRect.top - mediaRect.bottom
              : mediaRect.top - copyRect.bottom;
            return Math.max(0, Math.round(gap));
          }
          return null;
        })();
        return {
          selector: selectorFor(element),
          mediaSelector: media ? selectorFor(media) : null,
          copySelector: copy ? selectorFor(copy) : null,
          expectedDesktopDirection: element.dataset.qaLayoutDesktop || "columns",
          expectedMobileDirection: element.dataset.qaLayoutMobile || "stack",
          actualDirection: columns ? "columns" : stack ? "stack" : "overlap-or-gapped",
          viewportWidth: window.innerWidth,
          rootWidthPx: Math.round(rootRect.width),
          rootHeightPx: Math.round(rootRect.height),
          mediaVisible,
          copyVisible,
          mediaWidthPx: mediaRect ? Math.round(mediaRect.width) : 0,
          copyWidthPx: copyRect ? Math.round(copyRect.width) : 0,
          mediaHeightPx: mediaRect ? Math.round(mediaRect.height) : 0,
          copyHeightPx: copyRect ? Math.round(copyRect.height) : 0,
          mediaCopyWidthRatio: mediaRect && copyRect && copyRect.width > 0
            ? Number((mediaRect.width / copyRect.width).toFixed(3)) : null,
          topDeltaPx: mediaRect && copyRect ? Math.round(Math.abs(mediaRect.top - copyRect.top)) : null,
          mediaCopyGapPx
        };
      });

    // Infer high-level media/copy pairs without requiring project-specific data-qa attributes.
    // The heuristic is deliberately conservative: full-width section-like roots, exactly
    // two visible sibling regions, one rendered media region and one substantial heading/copy region.
    const inferredLayoutPairs = [];
    const inferredRoots = [...document.querySelectorAll("main section, main article, main > div, [role='region']")]
      .filter((element) => visible(element) && !element.matches("[data-qa-layout-pair]"))
      .slice(0, 120);
    for (const root of inferredRoots) {
      if (root.querySelector("[data-qa-layout-pair]")) continue;
      const rootRect = root.getBoundingClientRect();
      if (rootRect.width < Math.max(320, window.innerWidth * 0.68) || rootRect.height < 150) continue;
      const children = [...root.children].filter((child) => visible(child));
      if (children.length !== 2) continue;

      const mediaSelector = "img,picture,video,canvas,svg,[role='img']";
      const hasRenderedMedia = (child) => {
        const candidates = [
          ...(child.matches(mediaSelector) ? [child] : []),
          ...[...child.querySelectorAll(mediaSelector)].slice(0, 40)
        ];
        const hasElementMedia = candidates.some((media) => {
          if (!visible(media)) return false;
          const rect = media.getBoundingClientRect();
          if (rect.width < 64 || rect.height < 64) return false;
          if (media.tagName === "IMG") return media.complete && media.naturalWidth > 0;
          if (media.tagName === "VIDEO") return media.videoWidth > 0 || Boolean(media.poster);
          return true;
        });
        if (hasElementMedia) return true;
        return [child, ...[...child.querySelectorAll("*")].slice(0, 120)].some((element) => {
          if (!visible(element)) return false;
          const rect = element.getBoundingClientRect();
          return rect.width >= 64 && rect.height >= 64 &&
            getComputedStyle(element).backgroundImage !== "none";
        });
      };
      const copyTextFor = (child) =>
        (child.innerText ?? child.textContent ?? "").replace(/\s+/g, " ").trim();
      const hasSubstantialCopy = (child) => {
        const text = copyTextFor(child);
        return text.length >= 36 && Boolean(child.querySelector("h1,h2,h3,h4,h5,h6"));
      };

      const mediaChildren = children.filter(hasRenderedMedia);
      const copyChildren = children.filter(hasSubstantialCopy);
      if (mediaChildren.length !== 1 || copyChildren.length !== 1 ||
          mediaChildren[0] === copyChildren[0]) continue;

      const media = mediaChildren[0];
      const copy = copyChildren[0];
      const mediaRect = media.getBoundingClientRect();
      const copyRect = copy.getBoundingClientRect();
      const mediaStyle = getComputedStyle(media);
      const copyStyle = getComputedStyle(copy);
      const horizontalOverlap = Math.max(0,
        Math.min(mediaRect.right, copyRect.right) - Math.max(mediaRect.left, copyRect.left));
      const verticalOverlap = Math.max(0,
        Math.min(mediaRect.bottom, copyRect.bottom) - Math.max(mediaRect.top, copyRect.top));
      const mediaArea = Math.max(0, mediaRect.width * mediaRect.height);
      const copyArea = Math.max(0, copyRect.width * copyRect.height);
      const smallerArea = Math.min(mediaArea, copyArea);
      const overlapArea = horizontalOverlap * verticalOverlap;
      const overlapRatio = smallerArea > 0 ? Number((overlapArea / smallerArea).toFixed(3)) : 0;
      const columns = horizontalOverlap <= 2 && verticalOverlap > 2;
      const stack = verticalOverlap <= 2 && horizontalOverlap > 2;
      const actualDirection = columns ? "columns" : stack ? "stack" :
        overlapRatio >= 0.08 ? "overlap" : "disjoint";
      const copyTextLength = copyTextFor(copy).length;
      const narrowCopyLikely = window.innerWidth <= 650 && columns &&
        copyRect.width < Math.max(170, rootRect.width * 0.38) && copyTextLength >= 60;

      inferredLayoutPairs.push({
        selector: selectorFor(root),
        mediaSelector: selectorFor(media),
        copySelector: selectorFor(copy),
        inferenceMode: "semantic-sibling-geometry",
        confidence: 0.78,
        viewportWidth: window.innerWidth,
        rootWidthPx: Math.round(rootRect.width),
        rootHeightPx: Math.round(rootRect.height),
        mediaWidthPx: Math.round(mediaRect.width),
        copyWidthPx: Math.round(copyRect.width),
        mediaHeightPx: Math.round(mediaRect.height),
        copyHeightPx: Math.round(copyRect.height),
        mediaCopyWidthRatio: copyRect.width > 0
          ? Number((mediaRect.width / copyRect.width).toFixed(3)) : null,
        actualDirection,
        overlapRatio,
        narrowCopyLikely,
        copyTextLength,
        mediaPosition: mediaStyle.position,
        copyPosition: copyStyle.position,
        rootDisplay: getComputedStyle(root).display
      });
    }

    const carouselMetrics = [...document.querySelectorAll("[data-qa-carousel]")]
      .filter((element) => visible(element))
      .slice(0, 80)
      .map((element) => {
        const slides = [...element.querySelectorAll("[data-qa-slide]")];
        const states = slides.map((slide) => {
          const style = getComputedStyle(slide);
          const rect = slide.getBoundingClientRect();
          const visibleInLayout = style.display !== "none" && style.visibility !== "hidden" &&
            Number(style.opacity) !== 0 && rect.width > 0 && rect.height > 0;
          let visibleInCarouselViewport = visibleInLayout;
          for (let ancestor = slide.parentElement;
            visibleInCarouselViewport && ancestor && ancestor !== document.body &&
            ancestor !== document.documentElement; ancestor = ancestor.parentElement) {
            const ancestorStyle = getComputedStyle(ancestor);
            const bounds = ancestor.getBoundingClientRect();
            const clipsX = ["hidden", "clip", "auto", "scroll"].includes(ancestorStyle.overflowX);
            const clipsY = ["hidden", "clip", "auto", "scroll"].includes(ancestorStyle.overflowY);
            if ((clipsX && (rect.right <= bounds.left || rect.left >= bounds.right)) ||
                (clipsY && (rect.bottom <= bounds.top || rect.top >= bounds.bottom))) {
              visibleInCarouselViewport = false;
            }
          }
          return {
            hiddenAttribute: slide.hidden === true,
            ariaHidden: slide.getAttribute("aria-hidden"),
            inert: slide.inert === true,
            display: style.display,
            visibleInLayout,
            visibleInCarouselViewport,
            widthPx: Math.round(rect.width),
            heightPx: Math.round(rect.height)
          };
        });
        const activeCount = states.filter((state) => state.visibleInCarouselViewport).length;
        return {
          selector: selectorFor(element),
          slidesDeclared: slides.length,
          expectedActiveCount: Number.parseInt(element.dataset.qaCarouselActiveCount || "1", 10) || 1,
          expectedActiveCountDeclared: element.hasAttribute("data-qa-carousel-active-count"),
          activeCount,
          hiddenButVisibleCount: states.filter((state) =>
            state.hiddenAttribute && state.visibleInCarouselViewport).length,
          visibleButNotCurrentCount: states.filter((state) =>
            state.visibleInCarouselViewport && (state.ariaHidden === "true" || state.inert)).length,
          states
        };
      });


    // Detect page-level horizontal overflow while excluding content inside intentional
    // horizontally scrollable regions (e.g. product carousels and chip rails).
    const viewportWidthPx = window.innerWidth || document.documentElement.clientWidth;
    const documentScrollWidthPx = Math.max(
      document.documentElement.scrollWidth || 0,
      document.body?.scrollWidth || 0
    );
    const horizontalOverflowPx = Math.max(0, documentScrollWidthPx - viewportWidthPx);
    const overflowScan = [...document.querySelectorAll("body *")].slice(0, 2500);
    const overflowCandidates = [];
    const isInsideHorizontalScroller = (element) => {
      for (let ancestor = element.parentElement; ancestor && ancestor !== document.body;
        ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);
        if (["auto", "scroll"].includes(style.overflowX) &&
            ancestor.scrollWidth > ancestor.clientWidth + 2) return true;
        if (ancestor.matches("[data-qa-overflow-ignore],[data-qa-carousel]")) return true;
      }
      return false;
    };
    for (const element of overflowScan) {
      if (!visible(element) || element.closest("[data-qa-overflow-ignore],[data-qa-carousel]") ||
          isInsideHorizontalScroller(element)) continue;
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || rect.bottom <= 0 || rect.top >= window.innerHeight) continue;
      const leftExcessPx = Math.max(0, -rect.left);
      const rightExcessPx = Math.max(0, rect.right - viewportWidthPx);
      if (leftExcessPx <= 2 && rightExcessPx <= 2) continue;
      overflowCandidates.push({
        element, selector: selectorFor(element),
        leftExcessPx: Math.round(leftExcessPx),
        rightExcessPx: Math.round(rightExcessPx),
        widthPx: Math.round(rect.width),
        position: getComputedStyle(element).position
      });
    }
    const candidateElements = new Set(overflowCandidates.map((item) => item.element));
    const viewportOverflowOffenders = overflowCandidates
      .filter((item) => {
        for (let ancestor = item.element.parentElement; ancestor && ancestor !== document.body;
          ancestor = ancestor.parentElement) {
          if (candidateElements.has(ancestor)) return false;
        }
        return true;
      })
      .slice(0, 12)
      .map(({ element, ...item }) => item);
    const viewportOverflow = {
      viewportWidthPx,
      documentScrollWidthPx,
      bodyScrollWidthPx: document.body?.scrollWidth || 0,
      horizontalOverflowPx,
      hasHorizontalOverflow: horizontalOverflowPx > 2,
      offenders: viewportOverflowOffenders,
      offenderCount: viewportOverflowOffenders.length,
      scanLimit: 2500,
      scanTruncated: document.querySelectorAll("body *").length > 2500
    };

    // Sample persistent side navigation at the top, middle and bottom of the
    // document. Sticky geometry can look acceptable at one scroll position and
    // escape the viewport at another.
    const sidebarViewportMetrics = [];
    const sidebarCandidates = [...document.querySelectorAll(
      "aside,nav,[role='navigation'],[data-qa-fixed-navigation],.sidebar,.admin-nav,[class*='sidebar'],[id*='sidebar'],[class*='admin-nav'],[id*='admin-nav']"
    )].filter((element) => visible(element)).slice(0, 80);
    const originalScrollX = window.scrollX;
    const originalScrollY = window.scrollY;
    const rootScrollBehavior = document.documentElement.style.scrollBehavior;
    const documentScrollHeight = Math.max(
      document.documentElement.scrollHeight,
      document.body?.scrollHeight ?? 0
    );
    const maximumScrollY = Math.max(0, documentScrollHeight - window.innerHeight);
    const scrollSamples = [...new Set([
      0,
      Math.round(maximumScrollY / 2),
      maximumScrollY,
      Math.min(maximumScrollY, originalScrollY)
    ])];
    document.documentElement.style.scrollBehavior = "auto";
    try {
      for (const sampleY of scrollSamples) {
        window.scrollTo(originalScrollX, sampleY);
        // Reading layout forces sticky/fixed geometry to reflect the sampled position.
        void document.documentElement.offsetHeight;
        for (const element of sidebarCandidates) {
          const style = getComputedStyle(element);
          if (style.position !== "fixed" && style.position !== "sticky") continue;
          const rect = element.getBoundingClientRect();
          const selector = selectorFor(element);
          const semanticSideNav = element.tagName.toLowerCase() === "aside" ||
            /sidebar|admin-nav/i.test(selector + " " + String(element.className ?? "")) ||
            (element.tagName.toLowerCase() === "nav" && rect.height >= 180 &&
              rect.width <= window.innerWidth * 0.72) ||
            (element.getAttribute("role") === "navigation" && rect.height >= 180 &&
              rect.width <= window.innerWidth * 0.72);
          if (!semanticSideNav) continue;
          const scrollableDescendants = [...element.querySelectorAll("*")].filter((child) => {
            if (!visible(child)) return false;
            const childStyle = getComputedStyle(child);
            return ["auto", "scroll", "overlay"].includes(childStyle.overflowY) &&
              child.scrollHeight > child.clientHeight + 8;
          });
          const ownScrollAvailable = ["auto", "scroll", "overlay"].includes(style.overflowY) &&
            element.scrollHeight > element.clientHeight + 8;
          const internalScrollAvailable = ownScrollAvailable || scrollableDescendants.length > 0;
          const outsideViewportEdges = [];
          if (rect.top < -1) outsideViewportEdges.push("top");
          if (rect.bottom > window.innerHeight + 1) outsideViewportEdges.push("bottom");
          if (rect.left < -1) outsideViewportEdges.push("left");
          if (rect.right > window.innerWidth + 1) outsideViewportEdges.push("right");
          const contentOverflowsWithoutInternalScroll =
            element.scrollHeight > element.clientHeight + 8 && !internalScrollAvailable;
          sidebarViewportMetrics.push({
            selector,
            tagName: element.tagName.toLowerCase(),
            position: style.position,
            topPx: Number(rect.top.toFixed(2)),
            bottomPx: Number(rect.bottom.toFixed(2)),
            leftPx: Number(rect.left.toFixed(2)),
            rightPx: Number(rect.right.toFixed(2)),
            widthPx: Number(rect.width.toFixed(2)),
            heightPx: Number(rect.height.toFixed(2)),
            viewportWidthPx: window.innerWidth,
            viewportHeightPx: window.innerHeight,
            scrollY: window.scrollY,
            scrollPosition: sampleY === 0 ? "top" : sampleY === maximumScrollY ? "bottom" : "middle",
            scrollHeightPx: element.scrollHeight,
            clientHeightPx: element.clientHeight,
            overflowY: style.overflowY,
            maxHeight: style.maxHeight,
            internalScrollAvailable,
            scrollableDescendantCount: scrollableDescendants.length,
            contentOverflowsWithoutInternalScroll,
            outsideViewportEdges,
            navigationItemCount: element.querySelectorAll("a,button,[role='menuitem']").length
          });
        }
      }
    } finally {
      window.scrollTo(originalScrollX, originalScrollY);
      document.documentElement.style.scrollBehavior = rootScrollBehavior;
    }

    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      localizationAudit: {
        status: language ? "checked" : "skipped",
        language, languageSource, supportedLanguages: ["es", "en", "ar"],
        preservedTerms, textsInspected, findings: localizationFindings, directionAudit,
        note: language
          ? "Deterministic phrase matching flags high-confidence opposite-language UI strings; ambiguous wording requires review."
          : "Set html lang to es, en or ar, or pass targetLanguage to audit localization."
      },
      layoutIntegrity: {
        clippedText, clippedByAncestor, containerMetrics, viewportOverflow,
        typographyMetrics, wordWrapMetrics, buttonLabelMetrics, interactiveTargetMetrics,
        sidebarViewportMetrics, textNodeScan, layoutPairs, inferredLayoutPairs, carouselMetrics,
        summary: {
          clippedTextCount: clippedText.length,
          clippedByAncestorCount: clippedByAncestor.length,
          textNodesInspected: textNodeScan.inspected,
          textNodeScanTruncated: textNodeScan.truncated,
          directTextElementsInspected: textNodeScan.directTextElementsInspected,
          directTextScanTruncated: textNodeScan.directTextScanTruncated,
          brokenWordWrapCount: wordWrapMetrics.length,
          narrowInteractiveLabelCount: buttonLabelMetrics.length,
          undersizedInteractiveTargetCount: interactiveTargetMetrics.length,
          sidebarViewportIssueCount: sidebarViewportMetrics.filter((item) =>
            item.outsideViewportEdges.length > 0 || item.contentOverflowsWithoutInternalScroll
          ).length,
          containersMeasured: containerMetrics.length,
          hasHorizontalOverflow: viewportOverflow.hasHorizontalOverflow,
          horizontalOverflowPx: viewportOverflow.horizontalOverflowPx,
          viewportOverflowOffenders: viewportOverflow.offenderCount,
          typographyElementsMeasured: typographyMetrics.length,
          typographyBelowMinimumCount: typographyMetrics.filter((item) => Number(item.effectiveFontSizePx ?? item.fontSizePx) < item.minimumFontSizePx).length,
          layoutPairsMeasured: layoutPairs.length,
          inferredLayoutPairsMeasured: inferredLayoutPairs.length,
          carouselRootsAudited: carouselMetrics.length,
          carouselSlidesMeasured: carouselMetrics.reduce((sum, item) => sum + item.slidesDeclared, 0),
          carouselsWithSingleActiveSlide: carouselMetrics.filter((item) =>
            item.activeCount === item.expectedActiveCount && item.hiddenButVisibleCount === 0 &&
            item.visibleButNotCurrentCount === 0).length
        }
      }
    };
  }, {
    requestedLanguage, preservedTerms: preserved, markerMap: LANGUAGE_MARKERS,
    textSelector: UI_TEXT_SELECTOR
  });
}

export { DEFAULT_PRESERVED_TERMS };
