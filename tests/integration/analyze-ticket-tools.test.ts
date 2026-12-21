import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { SEED_IDS } from "../../prisma/seed-data.js";
import type { Database } from "../../src/infrastructure/database/client.js";
import { analyze, answer, callTools, MOCK_ANALYSIS, setupApp } from "../setup/ticket-app.js";

const { ticket: ticketId, firstCharge, secondCharge } = SEED_IDS.duplicateCharge;
const finalAnswer = answer(JSON.stringify(MOCK_ANALYSIS));
const duration = expect.any(Number);

type Steps = (ReturnType<typeof answer> | ReturnType<typeof callTools>)[];

// Returns one step for each model call, in order.
function modelWithSteps(steps: Steps) {
  return new MockLanguageModelV4({ modelId: "mock-model", doGenerate: steps });
}

// Analyzes the duplicate-charge ticket and reads the run that it wrote.
async function analyzeAndGetRun(ctx: ReturnType<typeof setupApp>) {
  const res = await analyze(ctx.app, ticketId);
  const { runId } = res.json<{ runId: string }>();
  return { res, run: await ctx.db.run.findUniqueOrThrow({ where: { id: runId } }) };
}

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
        durationMs: duration,
      },
      {
        toolName: "searchPolicies",
        input: { query: "duplicate refund" },
        output: expect.arrayContaining([
          expect.objectContaining({ id: SEED_IDS.policies.refund }),
        ]),
        error: null,
        durationMs: duration,
      },
    ]);
  });
});

describe("analyze when a tool throws", () => {
  const model = modelWithSteps([callTools({ toolName: "getPaymentHistory" }), finalAnswer]);
  const ctx = setupApp(
    model,
    (db) =>
      db.$extends({
        query: {
          transaction: {
            findMany: () => {
              throw new Error("secret query detail");
            },
          },
        },
      }) as unknown as Database,
  );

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
    { toolName, input: {}, output: null, error: expect.any(String), durationMs: duration },
  ]);
  const [call] = run.toolCalls as { error: string }[];
  expect(JSON.parse(call!.error)).toContainEqual(expect.objectContaining(issue));

  const sentToModel = JSON.stringify(model.doGenerateCalls[1]!.prompt);
  expect(sentToModel).toContain("The tool failed");
  for (const text of hidden) expect(sentToModel).not.toContain(text);
}

describe("analyze when a tool result has an unknown field", () => {
  const model = modelWithSteps([callTools({ toolName: "getCustomer" }), finalAnswer]);
  const ctx = setupApp(
    model,
    (db) =>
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
  );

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
  const ctx = setupApp(
    model,
    (db) =>
      db.$extends({
        query: {
          transaction: {
            findMany: async ({ args, query }) =>
              (await query(args)).map((row) => ({ ...row, amountCents: String(row.amountCents) })),
          },
        },
      }) as unknown as Database,
  );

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
        durationMs: null,
      },
      expect.objectContaining({
        toolName: "getPaymentHistory",
        error: null,
        durationMs: duration,
      }),
    ]);
  });
});

describe("analyze when the model never stops calling tools", () => {
  const model = new MockLanguageModelV4({
    modelId: "mock-model",
    doGenerate: async () => callTools({ toolName: "getCustomer" }),
  });
  const ctx = setupApp(model);

  it("stops after 5 steps, returns 502 and records every call", async () => {
    const { res, run } = await analyzeAndGetRun(ctx);

    expect(res.statusCode).toBe(502);
    expect(model.doGenerateCalls).toHaveLength(5);
    expect(run).toMatchObject({
      inputTokens: 5 * 42,
      outputTokens: 5 * 17,
      output: null,
      error: "step limit reached",
    });
    expect(run.toolCalls).toHaveLength(5);
  });
});

describe("analyze when the provider fails after a tool call", () => {
  let calls = 0;
  const ctx = setupApp(
    new MockLanguageModelV4({
      modelId: "mock-model",
      doGenerate: async () => {
        calls += 1;
        if (calls > 1) throw new Error("provider is down");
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
    });
  });
});
