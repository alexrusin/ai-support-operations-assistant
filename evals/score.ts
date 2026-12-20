import type { SupportToolName } from "../src/ai/tools/support-tools.js";
import type { AnalysisResult } from "../src/domain/runs/record-run.js";
import type { TicketAnalysis } from "../src/shared/schemas/ticket-analysis.js";

// The fields that code reads. summary is free text, so it is not scored.
const ANALYSIS_FIELDS = [
  "category",
  "severity",
  "recommendedAction",
  "requiresHumanApproval",
] as const;

// The analysis fields, and whether the agent called the required tools.
export const SCORED_FIELDS = [...ANALYSIS_FIELDS, "requiredTools"] as const;

type ScoredField = (typeof SCORED_FIELDS)[number];

export interface Target {
  expected: Pick<TicketAnalysis, (typeof ANALYSIS_FIELDS)[number]>;
  // The agent must call all of these. Extra calls do not fail the scenario,
  // because every tool only reads data.
  requiredTools: SupportToolName[];
}

export type FieldScores = Record<ScoredField, boolean>;

// Exact match for each analysis field. A failed run fails all fields.
export function scoreScenario(
  { expected, requiredTools }: Target,
  result: AnalysisResult,
): FieldScores {
  const analysis = result.ok ? result.analysis : undefined;
  const fields = ANALYSIS_FIELDS.map((field) => [field, analysis?.[field] === expected[field]]);
  return {
    ...Object.fromEntries(fields),
    requiredTools: result.ok && requiredTools.every((name) => succeeded(result, name)),
  } as FieldScores;
}

// A call that failed gave the model no data, so it does not count.
function succeeded(result: AnalysisResult, toolName: string): boolean {
  return result.toolCalls.some((call) => call.toolName === toolName && call.error === null);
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
