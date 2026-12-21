import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { SEED_IDS } from "../../prisma/seed-data.js";
import type { Database } from "../../src/infrastructure/database/client.js";
import {
  analyzeAndGetRun,
  answer,
  callTools,
  MOCK_ANALYSIS,
  modelWithSteps,
  setupApp,
} from "../setup/ticket-app.js";

const { firstCharge, secondCharge } = SEED_IDS.duplicateCharge;
const finalAnswer = answer(JSON.stringify(MOCK_ANALYSIS));
const duration = expect.any(Number);

describe("analyze with tool calls", () => {
  const ctx = setupApp(
    modelWithSteps([
      callTools({ toolName: "getPaymentHistory" }),
      callTools({ toolName: "searchPolicies", input: { query: "duplicate refund" } }),
      finalAnswer,
    ]),
  );

  it("records the calls in order and the tokens of all steps", async () => {
    const { res, run } = await analyzeAndGetRun(ctx);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ runId: run.id, output: MOCK_ANALYSIS });
    expect(run).toMatchObject({
      inputTokens: 3 * 42,
      outputTokens: 3 * 17,
      output: MOCK_ANALYSIS,
      error: null,
    });
    expect(run.toolCalls).toEqual([
      {
        toolName: "getPaymentHistory",
        input: {},
        output: {
          transactions: [
            expect.objectContaining({ id: secondCharge }),
            expect.objectContaining({ id: firstCharge }),
          ],
          hasMore: false,
        },
        error: null,
        errorCode: null,
        durationMs: duration,
      },
      {
        toolName: "searchPolicies",
        input: { query: "duplicate refund" },
        output: expect.arrayContaining([
          expect.objectContaining({ id: SEED_IDS.policies.refund }),
        ]),
        error: null,
        errorCode: null,
        durationMs: duration,
      },
    ]);
  });
});

describe("analyze when a tool throws", () => {
  const model = modelWithSteps([callTools({ toolName: "getPaymentHistory" }), finalAnswer]);
  const ctx = setupApp(model, {
    wrapDb: (db) =>
      db.$extends({
        query: {
          transaction: {
            findMany: () => {
              throw new Error("secret query detail");
            },
          },
        },
      }) as unknown as Database,
  });

  it("records the real error and sends the model a generic one", async () => {
    const { res, run } = await analyzeAndGetRun(ctx);

    expect(res.statusCode).toBe(200);
    expect(run.error).toBeNull();
    expect(run.toolCalls).toEqual([
      {
        toolName: "getPaymentHistory",
        input: {},
        output: null,
        error: "secret query detail",
        errorCode: "failed",
        durationMs: duration,
      },
    ]);

    const sentToModel = JSON.stringify(model.doGenerateCalls[1]!.prompt);
    expect(sentToModel).toContain("The tool failed");
    expect(sentToModel).not.toContain("secret query detail");
  });
});

// The Zod issues go to the runs row. The model gets only the generic message.
interface InvalidResultCase {
  ctx: ReturnType<typeof setupApp>;
  model: MockLanguageModelV4;
  toolName: string;
  // A Zod issue that the runs row must have.
  issue: object;
  // Text that the model must not get.
  hidden: string[];
}

async function expectInvalidResult({ ctx, model, toolName, issue, hidden }: InvalidResultCase) {
  const { res, run } = await analyzeAndGetRun(ctx);

  expect(res.statusCode).toBe(200);
  expect(run.error).toBeNull();
  expect(run.toolCalls).toEqual([
    {
      toolName,
      input: {},
      output: null,
      error: expect.any(String),
      errorCode: "invalid_result",
      durationMs: duration,
    },
  ]);
  const [call] = run.toolCalls as { error: string }[];
  expect(JSON.parse(call!.error)).toContainEqual(expect.objectContaining(issue));

  const sentToModel = JSON.stringify(model.doGenerateCalls[1]!.prompt);
  expect(sentToModel).toContain("The tool failed");
  for (const text of hidden) expect(sentToModel).not.toContain(text);
}

describe("analyze when a tool result has an unknown field", () => {
  const model = modelWithSteps([callTools({ toolName: "getCustomer" }), finalAnswer]);
  const ctx = setupApp(model, {
    wrapDb: (db) =>
      db.$extends({
        query: {
          customer: {
            findUniqueOrThrow: async ({ args, query }) => ({
              ...(await query(args)),
              email: "dana@example.com",
            }),
          },
        },
      }) as unknown as Database,
  });

  it("fails the tool, records the Zod issues and continues", () =>
    expectInvalidResult({
      ctx,
      model,
      toolName: "getCustomer",
      issue: { code: "unrecognized_keys", keys: ["email"] },
      hidden: ["dana@example.com", "unrecognized_keys"],
    }));
});

describe("analyze when a tool result has a wrong type", () => {
  const model = modelWithSteps([callTools({ toolName: "getPaymentHistory" }), finalAnswer]);
  const ctx = setupApp(model, {
    wrapDb: (db) =>
      db.$extends({
        query: {
          transaction: {
            findMany: async ({ args, query }) =>
              (await query(args)).map((row) => ({ ...row, amountCents: String(row.amountCents) })),
          },
        },
      }) as unknown as Database,
  });

  it("fails the tool, records the Zod issues and continues", () =>
    expectInvalidResult({
      ctx,
      model,
      toolName: "getPaymentHistory",
      issue: { code: "invalid_type", path: ["transactions", 0, "amountCents"] },
      hidden: ["invalid_type"],
    }));
});

describe("analyze when the tool input is invalid", () => {
  const ctx = setupApp(
    modelWithSteps([
      callTools(
        { toolName: "searchPolicies", input: { query: "" } },
        { toolName: "getPaymentHistory" },
      ),
      finalAnswer,
    ]),
  );

  it("records the invalid call without a duration, and the valid call too", async () => {
    const { res, run } = await analyzeAndGetRun(ctx);

    expect(res.statusCode).toBe(200);
    expect(run.toolCalls).toEqual([
      {
        toolName: "searchPolicies",
        input: { query: "" },
        output: null,
        error: expect.stringContaining("searchPolicies"),
        errorCode: "invalid_input",
        durationMs: null,
      },
      expect.objectContaining({
        toolName: "getPaymentHistory",
        error: null,
        errorCode: null,
        durationMs: duration,
      }),
    ]);
  });
});

describe("analyze when the provider fails after a tool call", () => {
  let calls = 0;
  const ctx = setupApp(
    new MockLanguageModelV4({
      modelId: "mock-model",
      doGenerate: async () => {
        calls += 1;
        if (calls > 1) {
          throw new APICallError({
            message: "provider is down",
            url: "https://provider.test",
            requestBodyValues: {},
            statusCode: 400,
            isRetryable: false,
          });
        }
        return callTools({ toolName: "getPaymentHistory" });
      },
    }),
  );

  it("keeps the tool calls and the tokens of the first step", async () => {
    const { res, run } = await analyzeAndGetRun(ctx);

    expect(res.statusCode).toBe(502);
    expect(run).toMatchObject({
      inputTokens: 42,
      outputTokens: 17,
      toolCalls: [{ toolName: "getPaymentHistory", error: null }],
      output: null,
      error: "provider is down",
      errorCode: "model_error",
    });
  });
});

describe("analyze when the output is bad after a tool call", () => {
  const ctx = setupApp(
    modelWithSteps([callTools({ toolName: "getPaymentHistory" }), answer("not JSON")]),
  );

  it("records the raw text, the calls and the tokens of all steps", async () => {
    const { res, run } = await analyzeAndGetRun(ctx);

    expect(res.statusCode).toBe(502);
    expect(run).toMatchObject({
      inputTokens: 2 * 42,
      outputTokens: 2 * 17,
      toolCalls: [{ toolName: "getPaymentHistory", error: null }],
      output: { text: "not JSON" },
      error: "output did not match schema",
      errorCode: "output_invalid",
    });
  });
});
