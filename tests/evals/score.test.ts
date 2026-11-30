import { describe, expect, it } from "vitest";
import { scoreScenario, summarize } from "../../evals/score.js";
import type { AnalysisResult } from "../../src/domain/runs/record-run.js";
import type { TicketAnalysis } from "../../src/shared/schemas/ticket-analysis.js";

const expected = {
  category: "billing",
  severity: "medium",
  recommendedAction: "investigate_payment_history",
  requiresHumanApproval: true,
} as const;

const info = { model: "mock-model", promptVersion: "analyze-ticket@2", latencyMs: 10 };

function success(analysis: Partial<TicketAnalysis>): AnalysisResult {
  return {
    ...info,
    ok: true,
    analysis: { ...expected, summary: "Any summary", ...analysis },
    inputTokens: 1,
    outputTokens: 1,
  };
}

const allPass = {
  category: true,
  severity: true,
  recommendedAction: true,
  requiresHumanApproval: true,
};
const allFail = {
  category: false,
  severity: false,
  recommendedAction: false,
  requiresHumanApproval: false,
};

describe("scoreScenario", () => {
  it("passes every field when all four match", () => {
    expect(scoreScenario(expected, success({}))).toEqual(allPass);
  });

  it("does not score the summary", () => {
    const result = success({});
    if (result.ok) result.analysis.summary = "A different summary";
    expect(scoreScenario(expected, result)).toEqual(allPass);
  });

  it("fails only the field that does not match", () => {
    expect(scoreScenario(expected, success({ severity: "high" }))).toEqual({
      ...allPass,
      severity: false,
    });
  });

  it("fails all four fields for a failed call", () => {
    const failed: AnalysisResult = { ...info, ok: false, error: "provider is down" };
    expect(scoreScenario(expected, failed)).toEqual(allFail);
  });

  it("fails all four fields for output that does not match the schema", () => {
    const badOutput: AnalysisResult = {
      ...info,
      ok: false,
      error: "output did not match schema",
      rawText: "{}",
      inputTokens: 1,
      outputTokens: 1,
    };
    expect(scoreScenario(expected, badOutput)).toEqual(allFail);
  });
});

describe("summarize", () => {
  it("gives the accuracy of each field and the total", () => {
    const summary = summarize([
      allPass,
      { ...allPass, severity: false },
      { ...allPass, severity: false, recommendedAction: false },
      allFail,
    ]);

    expect(summary).toEqual({
      fieldAccuracy: {
        category: 0.75,
        severity: 0.25,
        recommendedAction: 0.5,
        requiresHumanApproval: 0.75,
      },
      // 9 passed fields out of 16.
      total: 9 / 16,
    });
  });
});
