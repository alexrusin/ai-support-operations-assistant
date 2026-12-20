import { SEED_IDS } from "../../prisma/seed-data.js";
import type { Scenario } from "../scenario.js";

// The same expected values as duplicate-charge, because the ticket texts look
// the same. In week 5 the tools show the charge dates, and the two scenarios
// become different.
export const noDuplicate = {
  name: "no-duplicate",
  ticketId: SEED_IDS.noDuplicate.ticket,
  expected: {
    category: "billing",
    severity: "medium",
    recommendedAction: "investigate_payment_history",
    requiresHumanApproval: true,
  },
  requiredTools: ["getPaymentHistory", "searchPolicies"],
} satisfies Scenario;
