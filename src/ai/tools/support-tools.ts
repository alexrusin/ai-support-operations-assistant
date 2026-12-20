import { tool } from "ai";
import { z } from "zod";
import { getCustomer } from "../../domain/customers/get-customer.js";
import { getPaymentHistory } from "../../domain/payments/get-payment-history.js";
import { searchPolicies } from "../../domain/policies/search-policies.js";
import type { Database } from "../../infrastructure/database/client.js";

interface SupportToolsOptions {
  db: Database;
  // From the ticket, never from the model.
  customerId: string;
}

// Make one set for each ticket. The model has no input that selects a
// customer, so it cannot read another customer's account.
export function createSupportTools({ db, customerId }: SupportToolsOptions) {
  return {
    getCustomer: tool({
      description: "Get the name, plan and sign-up date of the customer who opened the ticket.",
      inputSchema: z.object({}),
      execute: () => getCustomer(db, customerId),
    }),
    getPaymentHistory: tool({
      description:
        "Get the charges and refunds of the customer who opened the ticket, newest first. " +
        "Amounts are in cents. refundedTransactionId is the charge that a refund paid back. " +
        "hasMore is true when older transactions are not in the list.",
      inputSchema: z.object({}),
      execute: () => getPaymentHistory(db, customerId),
    }),
    searchPolicies: tool({
      description:
        "Search the company policies by keyword, for example refunds, billing or account access. " +
        "Returns the best matches first, or an empty list. maxRefundCents is in cents.",
      inputSchema: z.object({
        query: z.string().trim().min(1).max(200).describe("Keywords to search for"),
      }),
      execute: ({ query }) => searchPolicies(db, query),
    }),
  };
}
