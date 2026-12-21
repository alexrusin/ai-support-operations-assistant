// Helpers for the tests that analyze a ticket with a mock model.
import { MockLanguageModelV4 } from "ai/test";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, inject } from "vitest";
import { SEED_IDS, seedDatabase } from "../../prisma/seed-data.js";
import type { AnalyzeLimits } from "../../src/ai/agents/analyze-ticket.js";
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

// Waits until the signal aborts, then rejects with its reason, as a real
// provider call does. Without a signal it never settles.
function untilAborted(signal: AbortSignal | undefined): Promise<never> {
  return new Promise((_, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason as Error), { once: true });
  });
}

// A model that never answers.
export function hangingModel() {
  return new MockLanguageModelV4({
    modelId: "mock-model",
    doGenerate: ({ abortSignal }) => untilAborted(abortSignal),
  });
}

interface SetupOptions {
  // Replaces the client that the app uses.
  wrapDb?: (db: Database) => Database;
  // Short limits, so that a timeout test does not wait for the real ones.
  limits?: Partial<AnalyzeLimits>;
}

// Seeds the database and builds an app with the given model for one describe
// block.
export function setupApp(model: Model, { wrapDb = (db) => db, limits }: SetupOptions = {}) {
  const ctx = {} as { db: Database; app: FastifyInstance };

  beforeAll(async () => {
    ctx.db = createPrismaClient(inject("databaseUrl"));
    await seedDatabase(ctx.db);
    ctx.app = await buildApp({ db: wrapDb(ctx.db), model, limits }, { logger: false });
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

type Steps = (ReturnType<typeof answer> | ReturnType<typeof callTools>)[];

// Returns one step for each model call, in order.
export function modelWithSteps(steps: Steps) {
  return new MockLanguageModelV4({ modelId: "mock-model", doGenerate: steps });
}

// Analyzes the duplicate-charge ticket and reads the run that it wrote.
export async function analyzeAndGetRun(ctx: ReturnType<typeof setupApp>) {
  const res = await analyze(ctx.app, SEED_IDS.duplicateCharge.ticket);
  const { runId } = res.json<{ runId: string }>();
  return { res, run: await ctx.db.run.findUniqueOrThrow({ where: { id: runId } }) };
}
