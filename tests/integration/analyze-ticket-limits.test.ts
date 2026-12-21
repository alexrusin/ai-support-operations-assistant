import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import type { Database } from "../../src/infrastructure/database/client.js";
import {
  analyzeAndGetRun,
  answer,
  callTools,
  MOCK_ANALYSIS,
  modelWithSteps,
  setupApp,
} from "../setup/ticket-app.js";

// The step limit and the tool and step timeouts. The timeout tests set short
// limits, so they do not wait for the real ones.

const finalAnswer = answer(JSON.stringify(MOCK_ANALYSIS));
const duration = expect.any(Number);

// A database whose payment query never returns.
const hangingPayments = (db: Database) =>
  db.$extends({
    query: { transaction: { findMany: () => new Promise(() => {}) } },
  }) as unknown as Database;

describe("analyze when the model never stops calling tools", () => {
  // Calls a tool at every step where tools are allowed.
  const model = new MockLanguageModelV4({
    modelId: "mock-model",
    doGenerate: async ({ toolChoice }) =>
      toolChoice?.type === "none" ? finalAnswer : callTools({ toolName: "getCustomer" }),
  });
  const ctx = setupApp(model);

  it("forces the answer at step 5, returns 200 and records every call", async () => {
    const { res, run } = await analyzeAndGetRun(ctx);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ runId: run.id, output: MOCK_ANALYSIS });
    expect(model.doGenerateCalls).toHaveLength(5);
    expect(model.doGenerateCalls[3]!.toolChoice).not.toEqual({ type: "none" });
    expect(model.doGenerateCalls[4]!.toolChoice).toEqual({ type: "none" });
    expect(run).toMatchObject({
      inputTokens: 5 * 42,
      outputTokens: 5 * 17,
      output: MOCK_ANALYSIS,
      error: null,
      errorCode: null,
    });
    expect(run.toolCalls).toHaveLength(4);
  });
});

describe("analyze when a tool never resolves", () => {
  const ctx = setupApp(modelWithSteps([callTools({ toolName: "getPaymentHistory" }), finalAnswer]), {
    wrapDb: hangingPayments,
    limits: { toolMs: 50 },
  });

  it("stops the tool at toolMs, records a timeout and continues", async () => {
    const { res, run } = await analyzeAndGetRun(ctx);

    expect(res.statusCode).toBe(200);
    expect(run).toMatchObject({ error: null, errorCode: null });
    expect(run.toolCalls).toEqual([
      {
        toolName: "getPaymentHistory",
        input: {},
        output: null,
        error: expect.any(String),
        errorCode: "timeout",
        durationMs: duration,
      },
    ]);
  });
});

// Known gap: the SDK does not call onStepEnd for a step that fails, so the
// runs row does not have that step. Here the step timeout stops the tool in
// step 2, and that step finishes with a tool error. Step 3 then fails before
// it calls the model, so the row has no record of step 3.
describe("analyze when a step times out", () => {
  const model = modelWithSteps([
    callTools({ toolName: "getCustomer" }),
    callTools({ toolName: "getPaymentHistory" }),
    finalAnswer,
  ]);
  const ctx = setupApp(model, {
    wrapDb: hangingPayments,
    limits: { stepMs: 200, toolMs: 10_000 },
  });

  it("returns 504 and records only the steps that finished", async () => {
    const { res, run } = await analyzeAndGetRun(ctx);

    expect(res.statusCode).toBe(504);
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(run).toMatchObject({
      inputTokens: 2 * 42,
      outputTokens: 2 * 17,
      output: null,
      errorCode: "timeout",
    });
    expect(run.toolCalls).toEqual([
      expect.objectContaining({ toolName: "getCustomer", errorCode: null }),
      expect.objectContaining({ toolName: "getPaymentHistory", errorCode: "timeout" }),
    ]);
  });
});

