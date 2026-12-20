import { SEED_IDS } from "../../prisma/seed-data.js";
import type { Scenario } from "../scenario.js";

// The ticket asks for a refund and claims no error, so the severity is low.
// The payment history shows that the charge is already refunded.
export const alreadyRefunded = {
  name: "already-refunded",
  ticketId: SEED_IDS.alreadyRefunded.ticket,
  expected: {
    category: "billing",
    severity: "low",
    recommendedAction: "explain_policy",
    requiresHumanApproval: false,
  },
  requiredTools: ["getPaymentHistory", "searchPolicies"],
} satisfies Scenario;
