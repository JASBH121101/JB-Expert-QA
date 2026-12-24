import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { auditUrl, auditViewports } from "../../src/adapters/playwright/audit-url.js";

const config = {
  profile: "visual-localization",
  weights: { "ui-ux": 100 },
  severityPenalties: { critical: 25, high: 12, medium: 5, low: 2, info: 0 },
  thresholds: { minimumScore: 0, failOnCritical: false, minimumBodyFontPx: 12 }
};

test("localization audit checks visible text and accessibility attributes without translating loanwords", { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end("<!doctype html><html lang='es'><head><meta charset='utf-8'><title>Prueba de idioma</title></head><body><main><h1>Catálogo de productos</h1><p>Esta landing page presenta nuestros productos.</p><button>Iniciar sesión</button><button>Sign in</button><img src='/product.png' alt='View details'><input type='submit' value='Save changes'><button aria-label='Delete account'>Eliminar</button></main></body></html>");
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      config,
      viewport: { width: 390, height: 844 },
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      targetLanguage: "es"
    });
    const findings = report.diagnostics.filter((item) => item.id.startsWith("UIUX-010-"));
    const matched = findings.map((item) => item.evidence?.text);
    assert.ok(matched.some((value) => value === "Sign in"));
    assert.ok(matched.some((value) => value === "View details"));
    assert.ok(matched.some((value) => value === "Save changes"));
    assert.ok(matched.some((value) => value === "Delete account"));
    assert.equal(matched.some((value) => value?.toLowerCase().includes("landing page")), false);
    assert.equal(report.evidence.localizationAudit.language, "es");
    assert.equal(report.evidence.localizationAudit.status, "checked");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});


test("does not treat an unclamped webkit box with visible overflow as clipped text", { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Clipping regression</title></head><body>
      <p id="intentional-overflow" style="display:-webkit-box;width:40px;overflow:visible;white-space:nowrap">This overflow is intentionally visible</p>
      <p id="actual-line-clamp" style="display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1;overflow:hidden;width:80px;height:18px">This paragraph is intentionally clamped to one line and must be reported</p>
    </body></html>`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      config,
      viewport: { width: 1280, height: 800 },
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      targetLanguage: "en"
    });
    const clipping = report.diagnostics.filter((item) => item.id.startsWith("UIUX-008-"));
    assert.equal(clipping.some((item) => item.location === "#intentional-overflow"), false);
    assert.equal(clipping.some((item) => item.location === "#actual-line-clamp"), true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});


test("does not flag intentionally visually-hidden accessible headings as clipped text", { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Screen reader text</title></head><body>
      <h1 class="sr-only" style="position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap">Accessible heading</h1>
      <main><p>Visible page content</p></main>
    </body></html>`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      config,
      viewport: { width: 390, height: 844 },
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      targetLanguage: "en"
    });
    const clipping = report.diagnostics.filter((item) => item.id.startsWith("UIUX-008-"));
    assert.equal(clipping.some((item) => item.location === "h1.sr-only"), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});


test("visual QA fails when hidden carousel slides remain visible and desktop composition is unbalanced", { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Visual composition regression</title>
      <style>
        body { margin: 0; font-family: Arial, sans-serif; }
        main { width: 1000px; margin: 0 auto; }
        [data-qa-carousel] { display: block; width: 1000px; }
        [data-qa-slide] { display: grid; grid-template-columns: 25% 75%; width: 100%; min-height: 240px; }
        [data-qa-slide][hidden] { display: grid; }
        [data-qa-layout-side="media"] { min-height: 220px; background: #171416; }
        [data-qa-layout-side="copy"] { min-height: 220px; padding: 12px; }
        #tiny-commercial-copy { font-size: 11px; }
        #scaled-copy-parent { transform: scale(0.75); transform-origin: top left; }
        #scaled-copy { font-size: 16px; }
      </style>
    </head><body><main>
      <section id="bad-carousel" data-qa-carousel="fixture">
        <article data-qa-slide data-qa-layout-pair="media-copy" data-qa-layout-desktop="columns" data-qa-layout-mobile="stack">
          <div data-qa-layout-side="media"><span>Fragrance photo</span></div>
          <div data-qa-layout-side="copy">
            <h2>Fragrance name</h2>
            <p id="tiny-commercial-copy">Commercial description that is too small for comfortable reading.</p>
            <div id="scaled-copy-parent"><p id="scaled-copy">Text reduced by ancestor transform scaling.</p></div>
          </div>
        </article>
        <article data-qa-slide data-qa-layout-pair="media-copy" data-qa-layout-desktop="columns" data-qa-layout-mobile="stack" hidden>
          <div data-qa-layout-side="media"><span>Second fragrance photo</span></div>
          <div data-qa-layout-side="copy"><h2>Second fragrance</h2><p>Visible only because the hidden rule is overridden.</p></div>
        </article>
      </section>
      <section id="multi-card-carousel" data-qa-carousel="multi-card">
        <article data-qa-slide><h2>Card one</h2></article>
        <article data-qa-slide><h2>Card two</h2></article>
        <article data-qa-slide><h2>Card three</h2></article>
      </section>
    </main></body></html>`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      config: {
        ...config,
        thresholds: {
          ...config.thresholds,
          minimumBodyFontPx: 14,
          minimumScore: 100,
          failOnCritical: true
        }
      },
      viewport: { width: 1366, height: 900 },
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      specialist: "ui-ux",
      targetLanguage: "es"
    });
    assert.ok(report.diagnostics.some((item) => item.ruleId === "ui-ux.minimum-readable-typography" &&
      item.location === "#tiny-commercial-copy"));
    const scaledTypography = report.diagnostics.find((item) =>
      item.ruleId === "ui-ux.minimum-readable-typography" &&
      item.location === "#scaled-copy");
    assert.ok(scaledTypography, "text reduced by an ancestor transform must be detected");
    assert.equal(scaledTypography.evidence.fontSizePx, 16);
    assert.equal(scaledTypography.evidence.effectiveFontSizePx, 12);
    assert.equal(scaledTypography.evidence.visualScale, 0.75);
    assert.ok(report.evidence.layoutIntegrity.typographyBelowMinimumCount >= 2,
      "aggregate typography counters must include text reduced by CSS transforms");
    assert.ok(report.diagnostics.some((item) => item.ruleId === "ui-ux.layout-pair-balance" &&
      item.evidence?.reason === "column-balance"));
    assert.ok(report.diagnostics.some((item) => item.ruleId === "ui-ux.carousel-single-active-slide" &&
      item.evidence?.hiddenButVisibleCount === 1 &&
      item.classification === "failure"));
    const multiCardFinding = report.diagnostics.find((item) =>
      item.ruleId === "ui-ux.carousel-single-active-slide" &&
      item.location === "#multi-card-carousel");
    assert.ok(multiCardFinding);
    assert.equal(multiCardFinding.classification, "warning");
    assert.equal(multiCardFinding.severity, "medium");
    assert.equal(multiCardFinding.evidence.expectedActiveCountDeclared, false);
    assert.equal(report.evidence.layoutIntegrity.carouselsWithSingleActiveSlide, 0);
    assert.ok(report.evidence.layoutIntegrity.typographyElementsMeasured > 0);
    assert.equal(report.scoring.passed, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});



test("measures reversed media/copy order with a positive gap and warns only when separation is excessive", { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Reversed columns</title>
      <style>
        body { margin: 0; font-family: Arial, sans-serif; }
        main { width: 1000px; margin: 0 auto; }
        #reversed-pair {
          display: grid;
          grid-template-columns: 360px 360px;
          column-gap: 160px;
          width: 880px;
          min-height: 260px;
        }
        [data-qa-layout-side="media"], [data-qa-layout-side="copy"] { min-height: 220px; }
      </style>
    </head><body><main>
      <section id="reversed-pair" data-qa-layout-pair="media-copy"
        data-qa-layout-desktop="columns" data-qa-layout-mobile="stack">
        <div data-qa-layout-side="copy"><h2>Fragrance name</h2><p>Supporting description</p></div>
        <div data-qa-layout-side="media"><span>Fragrance photo</span></div>
      </section>
    </main></body></html>`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      config,
      viewport: { width: 1366, height: 900 },
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      specialist: "ui-ux",
      targetLanguage: "es"
    });
    const pair = report.evidence.layoutPairs.find((item) => item.selector === "#reversed-pair");
    assert.ok(pair);
    assert.equal(pair.actualDirection, "columns");
    assert.equal(pair.mediaCopyGapPx, 160);
    const gapFinding = report.diagnostics.find((item) =>
      item.ruleId === "ui-ux.layout-pair-balance" && item.evidence?.reason === "column-gap");
    assert.ok(gapFinding);
    assert.equal(gapFinding.classification, "warning");
    assert.equal(gapFinding.severity, "medium");
    assert.equal(report.diagnostics.some((item) =>
      item.ruleId === "ui-ux.layout-pair-balance" && item.evidence?.reason === "direction"), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("ignores content hidden by ancestor opacity while auditing visible translucent content", { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Ancestor visibility</title></head><body>
      <main>
        <section id="closed-panel" style="opacity: 0"><button>Sign in</button></section>
        <section id="translucent-panel" style="opacity: 0.5"><button>Sign up</button></section>
      </main>
    </body></html>`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      config,
      viewport: { width: 390, height: 844 },
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      targetLanguage: "es"
    });
    const findings = report.diagnostics.filter((item) => item.id.startsWith("UIUX-010-"));
    const texts = findings.map((item) => item.evidence?.text);
    assert.equal(texts.includes("Sign in"), false);
    assert.equal(texts.includes("Sign up"), true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});


test("infers an unannotated media/copy composition and warns about a cramped mobile text column", { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Inferred layout fixture</title>
      <style>
        * { box-sizing: border-box; }
        body { margin: 0; font-family: Arial, sans-serif; }
        main { width: 100%; }
        #unmarked-feature {
          display: grid;
          grid-template-columns: minmax(0, 1fr) 120px;
          width: 100%;
          min-height: 220px;
        }
        #unmarked-feature .media { min-height: 220px; background: #222; }
        #unmarked-feature .copy { min-width: 0; padding: 8px; }
        #unmarked-feature h2 { margin: 0 0 8px; }
        #unmarked-feature p { margin: 0; }
      </style>
    </head><body><main>
      <section id="unmarked-feature">
        <div class="media"><svg role="img" aria-label="Producto" viewBox="0 0 200 200" width="100%" height="220"><rect width="200" height="200" fill="#333"/></svg></div>
        <div class="copy"><h2>Fragancia destacada</h2><p>Una descripción comercial suficientemente extensa para demostrar que la columna de texto queda demasiado estrecha en un teléfono.</p></div>
      </section>
    </main></body></html>`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      config,
      viewport: { width: 390, height: 844 },
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      specialist: "ui-ux",
      targetLanguage: "es"
    });
    const inferred = report.evidence.inferredLayoutPairs.find((item) =>
      item.selector === "#unmarked-feature");
    assert.ok(inferred);
    assert.equal(inferred.inferenceMode, "semantic-sibling-geometry");
    assert.equal(inferred.actualDirection, "columns");
    assert.equal(inferred.narrowCopyLikely, true);
    const finding = report.diagnostics.find((item) =>
      item.ruleId === "ui-ux.inferred-media-copy-integrity" &&
      item.evidence?.reason === "mobile-copy-column-too-narrow");
    assert.ok(finding);
    assert.equal(finding.classification, "warning");
    assert.equal(report.evidence.layoutIntegrity.inferredLayoutPairsMeasured, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("does not infer a cramped mobile column when an unannotated feature is properly stacked", { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Stacked layout fixture</title>
      <style>
        * { box-sizing: border-box; }
        body { margin: 0; font-family: Arial, sans-serif; }
        main { width: 100%; }
        #stacked-feature { display: grid; grid-template-columns: 1fr; width: 100%; }
        #stacked-feature .media { height: 180px; background: #222; }
        #stacked-feature .copy { width: 100%; padding: 12px; }
      </style>
    </head><body><main>
      <section id="stacked-feature">
        <div class="media"><svg role="img" aria-label="Producto" viewBox="0 0 200 200" width="100%" height="180"><rect width="200" height="200" fill="#333"/></svg></div>
        <div class="copy"><h2>Fragancia destacada</h2><p>Una descripción comercial suficientemente extensa que se presenta correctamente debajo de la imagen.</p></div>
      </section>
    </main></body></html>`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      config,
      viewport: { width: 390, height: 844 },
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      specialist: "ui-ux",
      targetLanguage: "es"
    });
    const inferred = report.evidence.inferredLayoutPairs.find((item) =>
      item.selector === "#stacked-feature");
    assert.ok(inferred);
    assert.equal(inferred.actualDirection, "stack");
    assert.equal(inferred.narrowCopyLikely, false);
    assert.equal(report.diagnostics.some((item) =>
      item.ruleId === "ui-ux.inferred-media-copy-integrity"), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});


test("waits for visible image readiness and diagnoses broken or stretched image assets", { timeout: 30000 }, async () => {
  const svg = "<svg xmlns='http://www.w3.org/2000/svg' width='100' height='50' viewBox='0 0 100 50'><rect width='100' height='50' fill='#456'/></svg>";
  const server = createServer((request, response) => {
    if (request.url === "/valid.svg") {
      response.writeHead(200, { "content-type": "image/svg+xml" });
      response.end(svg);
      return;
    }
    if (request.url === "/broken.svg") {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("not found");
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Image readiness</title>
      <style>
        body { margin: 0; font-family: Arial, sans-serif; }
        img { display: block; margin: 8px 0; }
        #stretched { width: 240px; height: 240px; object-fit: fill; }
        #offscreen-lazy { position: absolute; top: 1800px; width: 120px; height: 60px; }
      </style>
    </head><body><main>
      <img id="valid-image" src="/valid.svg" width="200" height="100" alt="Valid asset">
      <img id="broken-image" src="/broken.svg" width="240" height="240" alt="Broken asset">
      <img id="stretched" src="/valid.svg" alt="Stretched asset">
      <img id="offscreen-lazy" loading="lazy" src="/missing-lazy.svg" alt="Offscreen lazy asset">
    </main></body></html>`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      config, viewport: { width: 390, height: 844 }, timeout: 10000,
      runAxe: false, interactionExploration: false,
      allowPrivateNetworks: true, specialist: "ui-ux", targetLanguage: "en"
    });
    const readiness = report.evidence.visualReadiness;
    assert.equal(readiness.status, "ready");
    assert.equal(readiness.fontsReady, true);
    assert.ok(readiness.loadedImages >= 2);
    assert.equal(readiness.brokenImages, 1);
    assert.equal(readiness.pendingImages, 0);
    assert.equal(readiness.images.some((image) => image.selector === "#offscreen-lazy"), false);
    assert.ok(report.diagnostics.some((item) =>
      item.ruleId === "ui-ux.media-resource-integrity" &&
      item.evidence?.kind === "broken-visible-image" &&
      item.location === "#broken-image" && item.classification === "failure"));
    assert.ok(report.diagnostics.some((item) =>
      item.ruleId === "ui-ux.media-resource-integrity" &&
      item.evidence?.kind === "image-aspect-ratio-distortion" &&
      item.location === "#stretched" && item.classification === "warning"));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});


test("detects a genuine mobile document overflow and identifies the wide element", { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Overflow fixture</title>
      <style>
        * { box-sizing: border-box; }
        html, body { margin: 0; }
        main { width: 100%; }
        #wide-panel { width: 560px; height: 180px; background: #345; }
      </style>
    </head><body><main><section id="wide-panel"><p>Wide content</p></section></main></body></html>`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      config, viewport: { width: 390, height: 844 }, timeout: 10000,
      runAxe: false, interactionExploration: false,
      allowPrivateNetworks: true, specialist: "ui-ux", targetLanguage: "en"
    });
    const overflow = report.evidence.viewportOverflow;
    assert.equal(overflow.hasHorizontalOverflow, true);
    assert.equal(overflow.horizontalOverflowPx, 170);
    assert.ok(overflow.offenders.some((item) => item.selector === "#wide-panel"));
    const finding = report.diagnostics.find((item) =>
      item.ruleId === "ui-ux.viewport-horizontal-overflow");
    assert.ok(finding);
    assert.equal(finding.classification, "warning");
    assert.equal(finding.evidence.horizontalOverflowPx, 170);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("keeps intentional horizontal carousels from being reported as page overflow", { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Contained scroller fixture</title>
      <style>
        * { box-sizing: border-box; }
        html, body { margin: 0; }
        main { width: 100%; }
        #rail { width: 100%; overflow-x: auto; white-space: nowrap; }
        #track { display: inline-flex; width: 920px; height: 150px; }
        .card { flex: 0 0 230px; height: 150px; background: #345; }
      </style>
    </head><body><main><section id="rail" data-qa-carousel><div id="track">
      <div class="card">One</div><div class="card">Two</div><div class="card">Three</div><div class="card">Four</div>
    </div></section></main></body></html>`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      config, viewport: { width: 390, height: 844 }, timeout: 10000,
      runAxe: false, interactionExploration: false,
      allowPrivateNetworks: true, specialist: "ui-ux", targetLanguage: "en"
    });
    const overflow = report.evidence.viewportOverflow;
    assert.equal(overflow.hasHorizontalOverflow, false);
    assert.equal(report.diagnostics.some((item) =>
      item.ruleId === "ui-ux.viewport-horizontal-overflow"), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});


test("desktop visual audit detects hyphenated words, tiny buttons and a sticky sidebar outside the viewport, then blocks PASS", { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Desktop navigation integrity fixture</title>
      <style>
        * { box-sizing: border-box; }
        html, body { margin: 0; }
        main { display: flex; align-items: flex-start; min-height: 1800px; gap: 24px; }
        #admin-sidebar { position: sticky; top: 280px; flex: 0 0 260px; width: 260px; height: 730px; overflow-y: hidden; }
        #nav-label { display: block; width: 40px; word-break: break-all; }
        #hyphen-copy { width: 56px; font-size: 16px; hyphens: manual; }
        #small-control { width: 28px; height: 24px; padding: 0; font-size: 14px; }
        #page-content { min-height: 1600px; }
      </style>
    </head><body><main>
      <aside id="admin-sidebar" class="admin-nav sidebar">
        <a id="nav-label" href="#">ConfigurationSettings</a>
        ${Array.from({ length: 36 }, (_, index) => `<a href="#">Navigation item ${index + 1}</a>`).join("")}
      </aside>
      <section id="page-content">
        <p id="hyphen-copy">extra&shy;ordinary</p>
        <button id="small-control" type="button">Go</button>
      </section>
    </main></body></html>`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditViewports(url, {
      viewports: [{ name: "desktop-sidebar-overflow", width: 1365, height: 900 }],
      themes: ["light"],
      timeout: 10000,
      runAxe: false,
      interactionExploration: false,
      allowPrivateNetworks: true,
      specialist: "ui-ux",
      targetLanguage: "en"
    });
    const viewport = report.viewports[0];
    const evidence = viewport.evidence;
    assert.ok(evidence.wordWrapMetrics.some((item) =>
      item.text.toLowerCase().includes("extra") && item.hyphens === "manual"
    ), "manual syllable hyphenation must be measured");
    assert.ok(evidence.wordWrapMetrics.some((item) =>
      item.selector === "#nav-label" && item.control === true
    ), "split navigation labels must be identified as interactive text");
    assert.ok(evidence.interactiveTargetMetrics.some((item) =>
      item.selector === "#small-control" && item.widthPx === 28 && item.heightPx === 24
    ), "undersized buttons must be reported");
    const sidebar = evidence.sidebarViewportMetrics.find((item) =>
      item.selector === "#admin-sidebar" && item.scrollPosition === "top"
    );
    assert.ok(sidebar);
    assert.ok(sidebar.outsideViewportEdges.includes("bottom"));
    assert.ok(evidence.sidebarViewportMetrics.some((item) =>
      item.selector === "#admin-sidebar" && item.scrollPosition === "middle"
    ), "sticky navigation must be checked while the document is scrolled");
    assert.ok(evidence.sidebarViewportMetrics.some((item) =>
      item.selector === "#admin-sidebar" && item.scrollPosition === "bottom"
    ), "sticky navigation must be checked at the document end");
    assert.ok(viewport.findings.some((item) =>
      item.ruleId === "ui-ux.sidebar-viewport-containment" &&
      item.classification === "failure"
    ));
    assert.ok(viewport.findings.some((item) =>
      item.ruleId === "ui-ux.broken-word-wrapping" &&
      item.location === "#nav-label" && item.classification === "failure"
    ));
    assert.ok(viewport.findings.some((item) =>
      item.ruleId === "ui-ux.minimum-interactive-target-size" &&
      item.location === "#small-control" && item.classification === "failure"
    ));
    assert.equal(viewport.passed, false,
      "a numeric score must not let blocking UI/UX failures pass the viewport");
    assert.equal(report.passed, false,
      "the visual matrix must fail when a desktop sidebar exceeds the viewport");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});


test("desktop visual audit can prepare an isolated synthetic Admin session before collecting its UI", { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Authenticated Admin visual fixture</title>
      <style>
        * { box-sizing: border-box; }
        html, body { margin: 0; }
        main { display: flex; align-items: flex-start; min-height: 1800px; gap: 24px; }
        #admin-sidebar { position: sticky; top: 280px; flex: 0 0 260px; width: 260px; height: 730px; overflow-y: hidden; }
        #nav-label { display: block; width: 40px; word-break: break-all; }
        #small-control { width: 28px; height: 24px; padding: 0; font-size: 14px; }
      </style>
    </head><body>
      <section id="login-panel">
        <form id="login-form">
          <label>Username <input name="username"></label>
          <label>Password <input name="password" type="password"></label>
          <button type="submit">Sign in</button>
        </form>
      </section>
      <section id="dashboard" hidden>
        <main>
          <aside id="admin-sidebar" class="admin-nav sidebar" aria-label="Admin navigation">
            <a id="nav-label" href="#">ConfigurationSettings</a>
            ${Array.from({ length: 36 }, (_, index) => `<a href="#">Navigation item ${index + 1}</a>`).join("")}
          </aside>
          <section id="page-content"><button id="small-control" type="button">Go</button></section>
        </main>
      </section>
      <script>
        document.querySelector("#login-form").addEventListener("submit", async (event) => {
          event.preventDefault();
          const response = await fetch("/api/auth/login", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              username: document.querySelector('[name="username"]').value,
              password: document.querySelector('[name="password"]').value
            })
          });
          const result = await response.json();
          if (result.success) {
            sessionStorage.setItem("admin-session", result.sessionToken);
            document.querySelector("#login-panel").hidden = true;
            document.querySelector("#dashboard").hidden = false;
          }
        });
      </script>
    </body></html>`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  const pageSetup = {
    beforeNavigate: async ({ page }) => {
      await page.route("**/api/auth/login", async (route) => {
        const payload = route.request().postDataJSON();
        if (payload?.username === "qa-owner" && payload?.password === "Synthetic-Password-123!") {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ success: true, sessionToken: "synthetic-admin-session" })
          });
          return;
        }
        await route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ success: false }) });
      });
    },
    afterNavigate: async ({ page }) => {
      await page.locator("#login-panel").waitFor({ state: "visible" });
      await page.locator('[name="username"]').fill("qa-owner");
      await page.locator('[name="password"]').fill("Synthetic-Password-123!");
      await page.locator('#login-form button[type="submit"]').click();
      await page.locator("#dashboard").waitFor({ state: "visible" });
      assert.equal(await page.evaluate(() => sessionStorage.getItem("admin-session")), "synthetic-admin-session");
    }
  };

  try {
    const report = await auditViewports(url, {
      viewports: [{ name: "desktop-authenticated-admin", width: 1365, height: 900 }],
      themes: ["light"],
      timeout: 10000,
      runAxe: false,
      interactionExploration: false,
      allowPrivateNetworks: true,
      specialist: "ui-ux",
      targetLanguage: "en",
      pageSetup
    });
    const viewport = report.viewports[0];
    assert.equal(viewport.evidence.sidebarViewportMetrics.length > 0, true,
      "the authenticated sidebar must be present in the collected evidence");
    assert.ok(viewport.evidence.sidebarViewportMetrics.some((item) =>
      item.selector === "#admin-sidebar" && item.outsideViewportEdges.includes("bottom")
    ), "the authenticated sticky sidebar must be measured against the desktop viewport");
    assert.ok(viewport.findings.some((item) =>
      item.ruleId === "ui-ux.sidebar-viewport-containment" &&
      item.location === "#admin-sidebar" && item.classification === "failure"
    ));
    assert.equal(viewport.passed, false,
      "the authenticated Admin sidebar failure must block viewport PASS");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});


test("button label geometry ignores decorative icon fragments and long copy inside card surfaces", { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Button label geometry</title>
      <style>
        * { box-sizing: border-box; }
        body { margin: 0; font-family: Arial, sans-serif; }
        main { width: 1000px; padding: 24px; }
        button { font: 13px Arial, sans-serif; }
        #normal-icon-label {
          display: inline-flex; align-items: center; gap: 10px;
          width: 280px; min-height: 48px; padding: 10px 14px;
        }
        #compressed-label {
          display: block; width: 100px; padding: 8px;
          white-space: normal; line-height: 1.2;
        }
        #product-card-action {
          display: grid; grid-template-columns: 90px minmax(0,1fr);
          gap: 10px; width: 340px; min-height: 260px; padding: 12px;
          text-align: left;
        }
        #product-card-action .product-copy { display: grid; gap: 7px; }
      </style>
    </head><body><main>
      <button id="normal-icon-label" type="button">
        <span aria-hidden="true">▥</span>
        <span><strong>Análisis del negocio</strong></span>
        <span aria-hidden="true">›</span>
      </button>
      <button id="compressed-label" type="button">
        Guardar configuración completa del catálogo
      </button>
      <button id="product-card-action" type="button">
        <div class="product-media" aria-hidden="true">Imagen</div>
        <div class="product-copy">
          <strong>Invictus clásico</strong>
          <span>Perfil aromático: cítrico, amaderado, fresco y acuático.</span>
          <span>Disponibles: 2 unidades</span>
          <strong>C$ 780.00</strong>
          <span>Ver detalles</span>
        </div>
      </button>
    </main></body></html>`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  try {
    const report = await auditUrl(url, {
      config: { ...config, thresholds: { ...config.thresholds, minimumScore: 0 } },
      viewport: { width: 1280, height: 900 },
      timeout: 10000,
      runAxe: false,
      allowPrivateNetworks: true,
      specialist: "ui-ux",
      targetLanguage: "es"
    });
    const metrics = report.evidence.buttonLabelMetrics;
    assert.equal(metrics.some(item => item.selector === "#normal-icon-label"), false,
      "decorative icon and arrow fragments must not make a one-line label appear multi-line");
    const compressed = metrics.find(item => item.selector === "#compressed-label");
    assert.ok(compressed, "a genuinely compressed multi-line label must remain detectable");
    assert.equal(compressed.wrappingTooDeep, true);
    assert.ok(compressed.lineCount >= 3);
    assert.equal(metrics.some(item => item.selector === "#product-card-action"), false,
      "structured product-card copy must not be classified as one compressed button label");
    assert.ok(report.diagnostics.some(item =>
      item.ruleId === "ui-ux.narrow-interactive-labels" &&
      item.location === "#compressed-label" &&
      item.classification === "failure"
    ));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
