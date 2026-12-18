export const FINDING_CLASSIFICATIONS = Object.freeze([
  "failure",
  "warning",
  "observation",
  "inconclusive"
]);

export function assertFindingClassification(classification) {
  if (!FINDING_CLASSIFICATIONS.includes(classification)) {
    throw new TypeError("Unknown finding classification: " + classification);
  }
  return classification;
}
