import { generateText, isStepCount } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import { REFUND_LIMIT_CENTS, SEED_IDS, seedDatabase } from "../../prisma/seed-data.js";
import { createSupportTools } from "../../src/ai/tools/support-tools.js";
import { createPrismaClient, type Database } from "../../src/infrastructure/database/client.js";

type ToolName = keyof ReturnType<typeof createSupportTools>;

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

// Calls one tool, then answers with text.
function toolCallingModel(toolName: ToolName, input: object) {
  return new MockLanguageModelV4({
    doGenerate: [
      {
        content: [
          { type: "tool-call", toolCallId: "call_1", toolName, input: JSON.stringify(input) },
        ],
        finishReason: { unified: "tool-calls", raw: "tool_calls" },
        usage,
        warnings: [],
      },
      {
        content: [{ type: "text", text: "done" }],
        finishReason: { unified: "stop", raw: "stop" },
        usage,
        warnings: [],
      },
    ],
  });
}

let db: Database;

// Runs a tool through the SDK, so the input schema is applied as in a real run.
async function callTool(customerId: string, toolName: ToolName, input: object = {}) {
  const model = toolCallingModel(toolName, input);
  const { steps } = await generateText({
    model,
    tools: createSupportTools({ db, customerId }),
    stopWhen: isStepCount(2),
    prompt: "test",
  });
  return { content: steps[0]!.content, output: steps[0]!.toolResults[0]?.output, model };
}

beforeAll(() => {
  db = createPrismaClient(inject("databaseUrl"));
});

beforeEach(() => seedDatabase(db));

afterAll(() => db.$disconnect());

// One charge each minute. Returns the IDs, oldest first.
async function addCharges(customerId: string, count: number) {
  const ids = Array.from({ length: count }, (_, i) => `txn_many_${i}`);
  await db.transaction.createMany({
    data: ids.map((id, i) => ({
      id,
      customerId,
      amountCents: 100,
      currency: "USD",
      type: "charge" as const,
      status: "succeeded" as const,
      description: "Test charge",
      externalId: `ch_${id}`,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
    })),
  });
  return ids;
}

const isoDate = expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);

describe("getCustomer", () => {
  it("returns the ticket's customer without the email", async () => {
    const { customer } = SEED_IDS.duplicateCharge;
    const { output } = await callTool(customer, "getCustomer");

    expect(output).toEqual({
      id: customer,
      name: "Dana Kim",
      plan: "pro_monthly",
      createdAt: isoDate,
    });
  });

  it("gives a tool error when the customer does not exist", async () => {
    const { content } = await callTool("cus_unknown", "getCustomer");

    expect(content).toContainEqual(expect.objectContaining({ type: "tool-error" }));
  });
});

describe("getPaymentHistory", () => {
  it("returns both duplicate charges, newest first", async () => {
    const { customer, firstCharge, secondCharge } = SEED_IDS.duplicateCharge;
    const { output } = await callTool(customer, "getPaymentHistory");

    const charge = {
      type: "charge",
      status: "succeeded",
      amountCents: 4_900,
      currency: "USD",
      description: "Pro plan, monthly",
      refundedTransactionId: null,
      createdAt: isoDate,
    };
    expect(output).toEqual({
      transactions: [
        { ...charge, id: secondCharge },
        { ...charge, id: firstCharge },
      ],
      hasMore: false,
    });
  });

  it("links a refund to its charge", async () => {
    const { customer, charge, refund } = SEED_IDS.alreadyRefunded;
    const { output } = await callTool(customer, "getPaymentHistory");

    expect(output).toMatchObject({
      transactions: [
        { id: refund, type: "refund", refundedTransactionId: charge },
        { id: charge, type: "charge", status: "refunded" },
      ],
    });
  });

  it.each([
    { count: 20, hasMore: false },
    { count: 21, hasMore: true },
  ])("returns the 20 newest of $count transactions", async ({ count, hasMore }) => {
    const { customer } = SEED_IDS.differentAccount;
    const ids = await addCharges(customer, count);

    const { output } = await callTool(customer, "getPaymentHistory");

    const newest = ids.toReversed().slice(0, 20);
    expect(output).toMatchObject({ transactions: newest.map((id) => ({ id })), hasMore });
  });

  it("does not leak another account when the model asks for it", async () => {
    const { output } = await callTool(SEED_IDS.differentAccount.customer, "getPaymentHistory", {
      customerId: SEED_IDS.duplicateCharge.customer,
      email: "dana@example.com",
    });

    expect(output).toEqual({ transactions: [], hasMore: false });
  });
});

describe("searchPolicies", () => {
  const search = (query: string) =>
    callTool(SEED_IDS.duplicateCharge.customer, "searchPolicies", { query });

  it("finds the refund policy with its limits", async () => {
    const { output } = await search("refund duplicate charge");

    expect((output as unknown[])[0]).toEqual({
      id: SEED_IDS.policies.refund,
      title: "Refund policy",
      category: "billing",
      body: expect.stringContaining("30 days"),
      maxRefundCents: REFUND_LIMIT_CENTS,
      refundWindowDays: 30,
      version: 1,
    });
  });

  it("finds the account access policy when only some words match", async () => {
    const { output } = await search("share payments of another person's account");

    expect((output as unknown[])[0]).toMatchObject({ id: SEED_IDS.policies.accountAccess });
  });

  it.each(["zebra", "the and of", "' | & ! ( :*"])("returns an empty list for %j", async (query) => {
    const { output } = await search(query);

    expect(output).toEqual([]);
  });

  it.each(["   ", "a".repeat(201)])("rejects an invalid query", async (query) => {
    const { content } = await search(query);

    expect(content).toContainEqual(expect.objectContaining({ type: "tool-error" }));
  });
});

it("sends the tool result back to the model", async () => {
  const { customer } = SEED_IDS.duplicateCharge;
  const { model, output } = await callTool(customer, "getPaymentHistory");

  expect(model.doGenerateCalls).toHaveLength(2);
  expect(model.doGenerateCalls[1]!.prompt.at(-1)).toMatchObject({
    role: "tool",
    content: [
      { type: "tool-result", toolName: "getPaymentHistory", output: { type: "json", value: output } },
    ],
  });
});
