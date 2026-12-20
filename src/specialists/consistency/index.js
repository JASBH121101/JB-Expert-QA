import { getElements } from "../shared/context.js";

export const consistencyRules = [
  {
    id: "consistency.card-image-ratio",
    specialist: "consistency",
    evaluate(context) {
      const samples = getElements(context, "cards")
        .flatMap((card) => getElements(card, "imageRatios").map((ratio) => ({
          selector: card.selector ?? null,
          ratio: Number(ratio)
        })))
        .filter((item) => Number.isFinite(item.ratio) && item.ratio > 0);
      if (samples.length < 2) return [];
      const ratios = samples.map((item) => item.ratio);
      const spread = Math.max(...ratios) - Math.min(...ratios);
      const threshold = Number(context.thresholds?.cardImageRatioSpread ?? 0.2);
      if (spread < threshold) return [];
      return {
        id: "CONS-001",
        title: "Repeated card images have inconsistent proportions",
        description: "Image aspect ratios differ by " + spread.toFixed(2) + " across detected card components.",
        severity: "low",
        evidence: { samples, spread, threshold },
        recommendation: "Use a consistent image container ratio and object-fit strategy for repeated cards."
      };
    }
  },
  {
    id: "consistency.card-button-height",
    specialist: "consistency",
    evaluate(context) {
      const cards = getElements(context, "cards");
      const grouped = new Map();
      let hasSemanticMetrics = false;
      for (const card of cards) {
        const metrics = getElements(card, "buttonMetrics");
        if (metrics.length > 0) hasSemanticMetrics = true;
        for (const metric of metrics) {
          const signature = typeof metric.signature === "string" && metric.signature.trim()
            ? metric.signature.trim()
            : "unknown-action";
          const height = Number(metric.height);
          if (!Number.isFinite(height) || height <= 0) continue;
          if (!grouped.has(signature)) grouped.set(signature, []);
          grouped.get(signature).push({
            selector: card.selector ?? null,
            signature,
            height
          });
        }
      }

      let samples = [];
      let spread = 0;
      let comparedSignature = null;
      if (hasSemanticMetrics) {
        for (const [signature, group] of grouped) {
          if (group.length < 2) continue;
          const heights = group.map((item) => item.height);
          const groupSpread = Math.max(...heights) - Math.min(...heights);
          if (groupSpread > spread) {
            spread = groupSpread;
            samples = group;
            comparedSignature = signature;
          }
        }
      } else {
        // Backward-compatible fallback for legacy contexts without semantic action metrics.
        samples = cards
          .flatMap((card) => getElements(card, "buttonHeights").map((height) => ({
            selector: card.selector ?? null,
            height: Number(height)
          })))
          .filter((item) => Number.isFinite(item.height) && item.height > 0);
        if (samples.length >= 2) {
          const heights = samples.map((item) => item.height);
          spread = Math.max(...heights) - Math.min(...heights);
        }
      }

      const threshold = Number(context.thresholds?.cardButtonHeightSpreadPx ?? 8);
      if (samples.length < 2 || spread <= threshold) return [];
      return {
        id: "CONS-002",
        title: "Repeated card controls have inconsistent heights",
        description: "Equivalent card action heights differ by " + spread.toFixed(1) + "px" +
          (comparedSignature ? " for " + comparedSignature : "") + ".",
        severity: "low",
        evidence: { samples, spread, threshold, comparedSignature },
        recommendation: "Align equivalent repeated actions with shared component styles or consistent minimum heights."
      };
    }
  }
];
