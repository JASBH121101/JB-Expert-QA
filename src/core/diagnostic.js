import { snapshotImmutableRecord, snapshotImmutableValue, snapshotPlainRecord } from "./safe-record.js";
import { assertSeverity } from "./severities.js";
import { assertFindingClassification } from "./classifications.js";

const REQUIRED_FIELDS = ["id", "specialist", "title", "description", "severity"];

export function createDiagnostic(input) {
  const safeInput = snapshotPlainRecord(input, "diagnostic");
  for (const field of REQUIRED_FIELDS) {
    if (typeof safeInput[field] !== "string" || safeInput[field] === "") {
      throw new TypeError(`Diagnostic field "${field}" is required`);
    }
  }

  assertSeverity(safeInput.severity);
  const classification = safeInput.classification ?? "failure";
  assertFindingClassification(classification);

  return Object.freeze({
    id: safeInput.id,
    specialist: safeInput.specialist,
    title: safeInput.title,
    description: safeInput.description,
    severity: safeInput.severity,
    classification,
    evidence: safeInput.evidence == null ? null : snapshotImmutableValue(safeInput.evidence, "diagnostic.evidence"),
    recommendation: safeInput.recommendation ?? null,
    location: safeInput.location ?? null,
    ruleId: safeInput.ruleId ?? null,
    status: safeInput.status ?? "open",
    metadata: snapshotImmutableRecord(safeInput.metadata ?? {}, "diagnostic.metadata")
  });
}
