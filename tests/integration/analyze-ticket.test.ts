import { setTimeout as sleep } from "node:timers/promises";
import { MockLanguageModelV4 } from "ai/test";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { SEED_IDS, seedDatabase } from "../../prisma/seed-data.js";
import type { Model } from "../../src/ai/model.js";
import { buildApp } from "../../src/app.js";
import { createPrismaClient, type Database } from "../../src/infrastructure/database/client.js";

const MOCK_ANALYSIS = {
  category: "billing",
  severity: "medium",
  summary: "The customer was charged two times and wants one refund.",
  recommendedAction: "investigate_payment_history",
  requiresHumanApproval: true,
};
const ticketId = SEED_IDS.duplicateCharge.ticket;

// A model that answers with the given text and fixed token counts.
function textModel(text: string) {
  return new MockLanguageModelV4({
  modelId: "mock-model",
  doGenerate: async () => {
    // A real call takes time. Without a wait the latency can round to 0 ms.
    await sleep(5);
    return {
      content: [{ type: "text", text }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: {
        inputTokens: { total: 42, noCache: 42, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 17, text: 17, reasoning: 0 },
      },
      warnings: [],
    };
  },
});
}

const model = textModel(JSON.stringify(MOCK_ANALYSIS));

// Valid JSON, but "refund" is not a category and fields are missing.
const BAD_OUTPUT = JSON.stringify({ category: "refund", severity: "medium" });
const badOutputModel = textModel(BAD_OUTPUT);

const failingModel = new MockLanguageModelV4({
  modelId: "mock-model",
  doGenerate: async () => {
    await sleep(5);
    throw new Error("provider is down");
  },
});

// Seeds the database and builds an app with the given model for one describe block.
function setupApp(appModel: Model) {
  const ctx = {} as { db: Database; app: FastifyInstance };

  beforeAll(async () => {
    ctx.db = createPrismaClient(inject("databaseUrl"));
    await seedDatabase(ctx.db);
    ctx.app = await buildApp({ db: ctx.db, model: appModel }, { logger: false });
  });

  afterAll(async () => {
    await ctx.app.close();
    await ctx.db.$disconnect();
  });

  return ctx;
}

function analyze(app: FastifyInstance, id: string) {
  return app.inject({ method: "POST", url: `/tickets/${id}/analyze` });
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
      promptVersion: "analyze-ticket@2",
      inputTokens: 42,
      outputTokens: 17,
      toolCalls: [],
      output: MOCK_ANALYSIS,
      error: null,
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
  const ctx = setupApp(failingModel);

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
      promptVersion: "analyze-ticket@2",
      inputTokens: null,
      outputTokens: null,
      output: null,
      error: "provider is down",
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
      promptVersion: "analyze-ticket@2",
      inputTokens: 42,
      outputTokens: 17,
      output: { text: BAD_OUTPUT },
      error: "output did not match schema",
    });
    expect(run.latencyMs).toBeGreaterThan(0);
  });
});
