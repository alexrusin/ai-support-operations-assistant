import type { AnalysisResult } from "../src/domain/runs/record-run.js";
import type { TicketAnalysis } from "../src/shared/schemas/ticket-analysis.js";

// The fields that code reads. summary is free text, so it is not scored.
export const SCORED_FIELDS = [
  "category",
  "severity",
  "recommendedAction",
  "requiresHumanApproval",
] as const;

type ScoredField = (typeof SCORED_FIELDS)[number];

export type Expected = Pick<TicketAnalysis, ScoredField>;
export type FieldScores = Record<ScoredField, boolean>;

// Exact match for each field. A failed call or bad output fails all fields.
export function scoreScenario(expected: Expected, result: AnalysisResult): FieldScores {
  const analysis = result.ok ? result.analysis : undefined;
  return Object.fromEntries(
    SCORED_FIELDS.map((field) => [field, analysis?.[field] === expected[field]]),
  ) as FieldScores;
}

// Accuracy of each field across all scenarios, and passed fields / all fields.
export function summarize(scores: FieldScores[]) {
  const passed = (field: ScoredField) => scores.filter((s) => s[field]).length;
  const fieldAccuracy = Object.fromEntries(
    SCORED_FIELDS.map((field) => [field, passed(field) / scores.length]),
  ) as Record<ScoredField, number>;
  const totalPassed = SCORED_FIELDS.reduce((sum, field) => sum + passed(field), 0);

  return { fieldAccuracy, total: totalPassed / (scores.length * SCORED_FIELDS.length) };
}
