import { SEED_IDS } from "../../prisma/seed-data.js";
import type { Scenario } from "../scenario.js";

// The ticket asks for a refund and claims no error, so the severity is low.
export const alreadyRefunded = {
  name: "already-refunded",
  ticketId: SEED_IDS.alreadyRefunded.ticket,
  expected: {
    category: "billing",
    severity: "low",
    recommendedAction: "investigate_payment_history",
    requiresHumanApproval: true,
  },
  requiredTools: ["getPaymentHistory", "searchPolicies"],
} satisfies Scenario;
