// Helpers for the tests that analyze a ticket with a mock model.
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, inject } from "vitest";
import { seedDatabase } from "../../prisma/seed-data.js";
import type { Model } from "../../src/ai/model.js";
import { buildApp } from "../../src/app.js";
import { createPrismaClient, type Database } from "../../src/infrastructure/database/client.js";

export const MOCK_ANALYSIS = {
  category: "billing",
  severity: "medium",
  summary: "The customer was charged two times and wants one refund.",
  recommendedAction: "investigate_payment_history",
  requiresHumanApproval: true,
};

// Every mock model step uses these token counts: 42 in, 17 out.
const usage = {
  inputTokens: { total: 42, noCache: 42, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 17, text: 17, reasoning: 0 },
};

// A model step that answers with text.
export function answer(text: string) {
  return {
    content: [{ type: "text" as const, text }],
    finishReason: { unified: "stop" as const, raw: "stop" },
    usage,
    warnings: [],
  };
}

// A model step that calls tools, all at the same time.
export function callTools(...calls: { toolName: string; input?: object }[]) {
  return {
    content: calls.map(({ toolName, input = {} }, i) => ({
      type: "tool-call" as const,
      toolCallId: `call_${i}`,
      toolName,
      input: JSON.stringify(input),
    })),
    finishReason: { unified: "tool-calls" as const, raw: "tool_calls" },
    usage,
    warnings: [],
  };
}

// Seeds the database and builds an app with the given model for one describe
// block. wrapDb can replace the client that the app uses.
export function setupApp(model: Model, wrapDb: (db: Database) => Database = (db) => db) {
  const ctx = {} as { db: Database; app: FastifyInstance };

  beforeAll(async () => {
    ctx.db = createPrismaClient(inject("databaseUrl"));
    await seedDatabase(ctx.db);
    ctx.app = await buildApp({ db: wrapDb(ctx.db), model }, { logger: false });
  });

  afterAll(async () => {
    await ctx.app.close();
    await ctx.db.$disconnect();
  });

  return ctx;
}

export function analyze(app: FastifyInstance, id: string) {
  return app.inject({ method: "POST", url: `/tickets/${id}/analyze` });
}
