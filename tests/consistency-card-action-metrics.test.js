import assert from "node:assert/strict";
import test from "node:test";
import { consistencyRules } from "../src/specialists/consistency/index.js";

const cardButtonRule = consistencyRules.find((rule) => rule.id === "consistency.card-button-height");

test("card action consistency ignores links that wrap the entire card", () => {
  const result = cardButtonRule.evaluate({
    cards: [
      {
        selector: ".product-card:nth-child(1)",
        buttonMetrics: [{ signature: "a|link|text-link", height: 40 }]
      },
      {
        selector: ".product-card:nth-child(2)",
        buttonMetrics: [{ signature: "a|link|text-link", height: 42 }]
      }
    ]
  });
  assert.deepEqual(result, []);
});

test("card action consistency compares equivalent controls by semantic signature", () => {
  const result = cardButtonRule.evaluate({
    cards: [
      {
        selector: ".product-card:nth-child(1)",
        buttonMetrics: [
          { signature: "a|link|text-link", height: 40 },
          { signature: "button||dialog-close", height: 24 }
        ]
      },
      {
        selector: ".product-card:nth-child(2)",
        buttonMetrics: [
          { signature: "a|link|text-link", height: 56 },
          { signature: "button||dialog-close", height: 24 }
        ]
      },
      {
        selector: ".product-card:nth-child(3)",
        buttonMetrics: [
          { signature: "a|link|text-link", height: 42 },
          { signature: "button||dialog-close", height: 24 }
        ]
      }
    ]
  });
  assert.equal(result.id, "CONS-002");
  assert.match(result.description, /16\.0px/u);
  assert.equal(result.evidence.comparedSignature, "a|link|text-link");
  assert.equal(result.evidence.samples.length, 3);
});

test("legacy card contexts retain the original height check when semantic metrics are absent", () => {
  const result = cardButtonRule.evaluate({
    cards: [
      { selector: ".legacy-card-a", buttonHeights: [24] },
      { selector: ".legacy-card-b", buttonHeights: [42] }
    ]
  });
  assert.equal(result.id, "CONS-002");
  assert.match(result.description, /18\.0px/u);
});
