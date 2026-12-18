import test from "node:test";
import assert from "node:assert/strict";
import { collectPageContext, collectVerticalGaps } from "../src/adapters/playwright/context.js";

test("context collector requests DOM metrics from browser page", async () => {
  let receivedSettings;
  const page = {
    async evaluate(callback, settings) {
      receivedSettings = settings;
      assert.equal(typeof callback, "function");
      return {
        viewport: { width: 390, height: 844 },
        documentScrollWidth: 420,
        elements: [],
        textElements: [],
        interactiveElements: [],
        verticalGapGroups: [{
          parentSelector: ".form",
          layoutMode: "nested-control-flow",
          candidates: [
            { selector: "#first", top: 0, bottom: 48, left: 0, right: 320, width: 320, hasInteractiveControl: true },
            { selector: "#second", top: 160, bottom: 208, left: 0, right: 320, width: 320, hasInteractiveControl: true }
          ]
        }]
      };
    }
  };

  const context = await collectPageContext(page, {
    thresholds: { minimumBodyFontPx: 13 }
  });

  assert.deepEqual(receivedSettings, {
    thresholds: { minimumBodyFontPx: 13 }
  });
  assert.equal(context.viewport.width, 390);
  assert.equal(context.documentScrollWidth, 420);
  assert.equal(context.verticalGaps.length, 1);
  assert.equal(context.verticalGaps[0].height, 112);
});


test("does not compare controls across separate columns when measuring vertical gaps", () => {
  const gaps = collectVerticalGaps([{
    parentSelector: ".filter-grid",
    layoutMode: "nested-control-flow",
    candidates: [
      { selector: ".left-top", top: 0, bottom: 50, left: 0, right: 180, width: 180, hasInteractiveControl: true },
      { selector: ".right-top", top: 30, bottom: 80, left: 220, right: 400, width: 180, hasInteractiveControl: true },
      { selector: ".left-bottom", top: 200, bottom: 250, left: 0, right: 180, width: 180, hasInteractiveControl: true },
      { selector: ".right-bottom", top: 200, bottom: 250, left: 220, right: 400, width: 180, hasInteractiveControl: true }
    ]
  }]);

  assert.deepEqual(gaps.map((gap) => [gap.previousSelector, gap.selector, gap.height]), [
    [".left-top", ".left-bottom", 150],
    [".right-top", ".right-bottom", 120]
  ]);
});

test("preserves large vertical gaps within one aligned control column", () => {
  const gaps = collectVerticalGaps([{
    parentSelector: ".form-fields",
    layoutMode: "nested-control-flow",
    candidates: [
      { selector: "#email", top: 0, bottom: 48, left: 20, right: 380, width: 360, hasInteractiveControl: true },
      { selector: "#password", top: 180, bottom: 228, left: 24, right: 376, width: 352, hasInteractiveControl: true }
    ]
  }]);

  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].height, 132);
  assert.equal(gaps[0].controlPair, true);
  assert.equal(gaps[0].previousSelector, "#email");
});


test("sorts gap candidates by rendered vertical position rather than source order", () => {
  const gaps = collectVerticalGaps([{
    parentSelector: ".reordered-flow",
    layoutMode: "document-flow",
    candidates: [
      { selector: "#second", top: 180, bottom: 228, left: 0, right: 360, width: 360, hasInteractiveControl: true },
      { selector: "#first", top: 0, bottom: 48, left: 0, right: 360, width: 360, hasInteractiveControl: true }
    ]
  }]);

  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].previousSelector, "#first");
  assert.equal(gaps[0].selector, "#second");
  assert.equal(gaps[0].height, 132);
});
