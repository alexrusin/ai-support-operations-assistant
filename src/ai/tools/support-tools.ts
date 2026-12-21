import { tool } from "ai";
import { z } from "zod";
import { getCustomer } from "../../domain/customers/get-customer.js";
import { getPaymentHistory } from "../../domain/payments/get-payment-history.js";
import { searchPolicies } from "../../domain/policies/search-policies.js";
import type { Database } from "../../infrastructure/database/client.js";
import {
  customerResultSchema,
  paymentHistoryResultSchema,
  policySearchResultSchema,
} from "../../shared/schemas/tool-results.js";

interface SupportToolsOptions {
  db: Database;
  // From the ticket, never from the model.
  customerId: string;
}

// Runs a tool and parses its result with the schema. The SDK sends the
// message of a thrown error to the model provider. A database error can
// contain query details, and a Zod error can contain the data, so the model
// gets a generic message. The cause keeps the real error for the runs row.
async function checkedResult<S extends z.ZodType>(
  schema: S,
  signal: AbortSignal | undefined,
  run: () => Promise<unknown>,
): Promise<z.output<S>> {
  try {
    return schema.parse(await untilAborted(run(), signal));
  } catch (cause) {
    throw new Error("The tool failed", { cause });
  }
}

// The SDK aborts the signal at the tool timeout, but it does not stop the
// tool. Stop waiting for the result here. Postgres stops the query itself
// at its statement timeout.
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise;
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason as Error);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

export type SupportToolName = keyof ReturnType<typeof createSupportTools>;

// Make one set for each ticket. The model has no input that selects a
// customer, so it cannot read another customer's account.
export function createSupportTools({ db, customerId }: SupportToolsOptions) {
  return {
    getCustomer: tool({
      description:
        "Get the name, plan and sign-up date of the customer who opened the ticket.",
      inputSchema: z.object({}),
      outputSchema: customerResultSchema,
      execute: (_input, { abortSignal }) =>
        checkedResult(customerResultSchema, abortSignal, () => getCustomer(db, customerId)),
    }),
    getPaymentHistory: tool({
      description:
        "Get the charges and refunds of the customer who opened the ticket, newest first. " +
        "Amounts are in cents. refundedTransactionId is the charge that a refund paid back. " +
        "hasMore is true when older transactions are not in the list.",
      inputSchema: z.object({}),
      outputSchema: paymentHistoryResultSchema,
      execute: (_input, { abortSignal }) =>
        checkedResult(paymentHistoryResultSchema, abortSignal, () =>
          getPaymentHistory(db, customerId),
        ),
    }),
    searchPolicies: tool({
      description:
        "Search the company policies by keyword, for example refunds, billing or account access. " +
        "Returns the best matches first, or an empty list. maxRefundCents is in cents.",
      inputSchema: z.object({
        query: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .describe("Keywords to search for"),
      }),
      outputSchema: policySearchResultSchema,
      execute: ({ query }, { abortSignal }) =>
        checkedResult(policySearchResultSchema, abortSignal, () =>
          searchPolicies(db, query),
        ),
    }),
  };
}
