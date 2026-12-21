import { describe, expect, it } from "vitest";
import { type Target, scoreScenario, summarize } from "../../evals/score.js";
import type { AnalysisResult, ToolCallRecord } from "../../src/domain/runs/record-run.js";
import type { TicketAnalysis } from "../../src/shared/schemas/ticket-analysis.js";

const expected = {
  category: "billing",
  severity: "medium",
  recommendedAction: "investigate_payment_history",
  requiresHumanApproval: true,
} as const;

const scenario: Target = {
  expected,
  requiredTools: ["getPaymentHistory", "searchPolicies"],
};

function toolCall(toolName: string, error: string | null = null): ToolCallRecord {
  return {
    toolName,
    input: {},
    output: error ? null : [],
    error,
    errorCode: error ? "failed" : null,
    durationMs: 1,
  };
}

const info = {
  model: "mock-model",
  promptVersion: "analyze-ticket@6",
  latencyMs: 10,
  inputTokens: 1,
  outputTokens: 1,
  toolCalls: [toolCall("getPaymentHistory"), toolCall("searchPolicies")],
};

function success(analysis: Partial<TicketAnalysis>): AnalysisResult {
  return {
    ...info,
    ok: true,
    analysis: { ...expected, summary: "Any summary", ...analysis },
  };
}

const allPass = {
  category: true,
  severity: true,
  recommendedAction: true,
  requiresHumanApproval: true,
  requiredTools: true,
};
const allFail = {
  category: false,
  severity: false,
  recommendedAction: false,
  requiresHumanApproval: false,
  requiredTools: false,
};

describe("scoreScenario", () => {
  it("passes every field when all match", () => {
    expect(scoreScenario(scenario, success({}))).toEqual(allPass);
  });

  it("does not score the summary", () => {
    const result = success({});
    if (result.ok) result.analysis.summary = "A different summary";
    expect(scoreScenario(scenario, result)).toEqual(allPass);
  });

  it("fails only the field that does not match", () => {
    expect(scoreScenario(scenario, success({ severity: "high" }))).toEqual({
      ...allPass,
      severity: false,
    });
  });

  it("fails all fields for a failed call", () => {
    const failed: AnalysisResult = {
      ...info,
      ok: false,
      error: "provider is down",
      errorCode: "model_error",
    };
    expect(scoreScenario(scenario, failed)).toEqual(allFail);
  });

  it("fails all fields for output that does not match the schema", () => {
    const badOutput: AnalysisResult = {
      ...info,
      ok: false,
      error: "output did not match schema",
      errorCode: "output_invalid",
      rawText: "{}",
    };
    expect(scoreScenario(scenario, badOutput)).toEqual(allFail);
  });

  it.each([
    { name: "passes with extra calls", tools: ["getCustomer", "searchPolicies", "getPaymentHistory"], pass: true },
    { name: "fails when one is missing", tools: ["getPaymentHistory"], pass: false },
    { name: "fails with no calls", tools: [], pass: false },
  ])("requiredTools $name", ({ tools, pass }) => {
    const result = { ...success({}), toolCalls: tools.map((name) => toolCall(name)) };
    expect(scoreScenario(scenario, result)).toEqual({ ...allPass, requiredTools: pass });
  });

  it("does not count a required tool that failed", () => {
    const toolCalls = [toolCall("getPaymentHistory", "db is down"), toolCall("searchPolicies")];
    expect(scoreScenario(scenario, { ...success({}), toolCalls }).requiredTools).toBe(false);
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
        requiredTools: 0.75,
      },
      // 12 passed fields out of 20.
      total: 12 / 20,
    });
  });
});
