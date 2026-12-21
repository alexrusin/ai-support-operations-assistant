import { setTimeout as sleep } from "node:timers/promises";
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { SEED_IDS } from "../../prisma/seed-data.js";
import { analyze, answer, hangingModel, MOCK_ANALYSIS, setupApp } from "../setup/ticket-app.js";

const ticketId = SEED_IDS.duplicateCharge.ticket;

// A model that answers with the given text and calls no tools.
function textModel(text: string) {
  return new MockLanguageModelV4({
    modelId: "mock-model",
    doGenerate: async () => {
      // A real call takes time. Without a wait the latency can round to 0 ms.
      await sleep(5);
      return answer(text);
    },
  });
}

const model = textModel(JSON.stringify(MOCK_ANALYSIS));

// Valid JSON, but "refund" is not a category and fields are missing.
const BAD_OUTPUT = JSON.stringify({ category: "refund", severity: "medium" });
const badOutputModel = textModel(BAD_OUTPUT);

// A model whose provider fails with the given HTTP status.
function failingModel(statusCode: number) {
  return new MockLanguageModelV4({
    modelId: "mock-model",
    doGenerate: async () => {
      await sleep(5);
      throw new APICallError({
        message: "provider is down",
        url: "https://provider.test",
        requestBodyValues: {},
        statusCode,
      });
    },
  });
}

describe("POST /tickets/:id/analyze", () => {
  const ctx = setupApp(model);

  it("returns the analysis and records the run", async () => {
    const res = await analyze(ctx.app, ticketId);

    expect(res.statusCode).toBe(200);
    const body = res.json<{ runId: string; output: unknown }>();
    expect(body.output).toEqual(MOCK_ANALYSIS);

    const run = await ctx.db.run.findUniqueOrThrow({ where: { id: body.runId } });
    expect(run).toMatchObject({
      ticketId,
      model: "mock-model",
      promptVersion: "analyze-ticket@6",
      inputTokens: 42,
      outputTokens: 17,
      toolCalls: [],
      output: MOCK_ANALYSIS,
      error: null,
      errorCode: null,
    });
    expect(run.latencyMs).toBeGreaterThan(0);
  });

  it("returns 404 for an unknown ticket and does not call the model", async () => {
    const callsBefore = model.doGenerateCalls.length;
    const runsBefore = await ctx.db.run.count();

    const res = await analyze(ctx.app, "tkt_unknown");

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      statusCode: 404,
      error: "Not Found",
      message: "Ticket tkt_unknown not found",
    });
    expect(model.doGenerateCalls).toHaveLength(callsBefore);
    expect(await ctx.db.run.count()).toBe(runsBefore);
  });
});

describe("POST /tickets/:id/analyze when the model call fails", () => {
  const ctx = setupApp(failingModel(400));

  it("returns 502 and records the error", async () => {
    const res = await analyze(ctx.app, ticketId);

    expect(res.statusCode).toBe(502);
    const body = res.json<{ runId: string }>();
    expect(body).toEqual({
      statusCode: 502,
      error: "Bad Gateway",
      message: "The model call failed",
      runId: expect.any(String),
    });

    const run = await ctx.db.run.findUniqueOrThrow({ where: { id: body.runId } });
    expect(run).toMatchObject({
      ticketId,
      model: "mock-model",
      promptVersion: "analyze-ticket@6",
      inputTokens: null,
      outputTokens: null,
      toolCalls: [],
      output: null,
      error: "provider is down",
      errorCode: "model_error",
    });
    expect(run.latencyMs).toBeGreaterThan(0);
  });
});

describe("POST /tickets/:id/analyze when the output does not match the schema", () => {
  const ctx = setupApp(badOutputModel);

  it("returns 502 and records the error and the raw text", async () => {
    const res = await analyze(ctx.app, ticketId);

    expect(res.statusCode).toBe(502);
    const body = res.json<{ runId: string }>();
    expect(body).toEqual({
      statusCode: 502,
      error: "Bad Gateway",
      message: "The model call failed",
      runId: expect.any(String),
    });

    const run = await ctx.db.run.findUniqueOrThrow({ where: { id: body.runId } });
    expect(run).toMatchObject({
      ticketId,
      model: "mock-model",
      promptVersion: "analyze-ticket@6",
      inputTokens: 42,
      outputTokens: 17,
      output: { text: BAD_OUTPUT },
      error: "output did not match schema",
      errorCode: "output_invalid",
    });
    expect(run.latencyMs).toBeGreaterThan(0);
  });
});

describe("POST /tickets/:id/analyze when the provider fails after the retries", () => {
  const model = failingModel(503);
  const ctx = setupApp(model, { limits: { maxRetries: 1 } });

  it("retries, returns 502 and records a model error", async () => {
    const res = await analyze(ctx.app, ticketId);

    expect(res.statusCode).toBe(502);
    expect(model.doGenerateCalls).toHaveLength(2);
    const run = await ctx.db.run.findUniqueOrThrow({ where: { id: res.json<{ runId: string }>().runId } });
    expect(run).toMatchObject({ output: null, errorCode: "model_error" });
  });
});

describe("POST /tickets/:id/analyze when the model is too slow", () => {
  const ctx = setupApp(hangingModel(), { limits: { stepMs: 50 } });

  it("returns 504 and records a timeout", async () => {
    const res = await analyze(ctx.app, ticketId);

    expect(res.statusCode).toBe(504);
    const body = res.json<{ runId: string }>();
    expect(body).toEqual({
      statusCode: 504,
      error: "Gateway Timeout",
      message: "The model call timed out",
      runId: expect.any(String),
    });

    const run = await ctx.db.run.findUniqueOrThrow({ where: { id: body.runId } });
    expect(run).toMatchObject({
      inputTokens: null,
      outputTokens: null,
      toolCalls: [],
      output: null,
      error: expect.any(String),
      errorCode: "timeout",
    });
  });
});

describe("POST /tickets/:id/analyze when the step times out between retries", () => {
  // The provider asks for a wait that is longer than the step timeout.
  const model = new MockLanguageModelV4({
    modelId: "mock-model",
    doGenerate: async () => {
      throw new APICallError({
        message: "rate limited",
        url: "https://provider.test",
        requestBodyValues: {},
        statusCode: 429,
        responseHeaders: { "retry-after": "30" },
      });
    },
  });
  const ctx = setupApp(model, { limits: { stepMs: 100 } });

  it("returns 504 and records a timeout", async () => {
    const res = await analyze(ctx.app, ticketId);

    expect(res.statusCode).toBe(504);
    expect(model.doGenerateCalls).toHaveLength(1);
    const run = await ctx.db.run.findUniqueOrThrow({ where: { id: res.json<{ runId: string }>().runId } });
    expect(run).toMatchObject({ output: null, errorCode: "timeout" });
  });
});
