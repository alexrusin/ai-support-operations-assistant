import { z } from "zod";

// The tool results go to the model provider, so the tool layer parses them
// with these schemas. In ai 7, outputSchema gives only the types: the SDK does
// not validate with it. The objects are strict, so a new field, for example
// an email that a query starts to return, fails the tool.

export const customerResultSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  plan: z.string(),
  createdAt: z.iso.datetime(),
});

const transactionSchema = z.strictObject({
  id: z.string(),
  type: z.enum(["charge", "refund"]),
  status: z.enum(["succeeded", "failed", "refunded"]),
  amountCents: z.number().int(),
  currency: z.string().length(3),
  description: z.string(),
  refundedTransactionId: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

export const paymentHistoryResultSchema = z.strictObject({
  transactions: z.array(transactionSchema),
  hasMore: z.boolean(),
});

const policySchema = z.strictObject({
  id: z.string(),
  title: z.string(),
  category: z.string(),
  body: z.string(),
  maxRefundCents: z.number().int().nullable(),
  refundWindowDays: z.number().int().nullable(),
  version: z.number().int(),
});

export const policySearchResultSchema = z.array(policySchema);
