import { SEED_IDS } from "../../prisma/seed-data.js";
import type { Scenario } from "../scenario.js";

// The ticket text looks like duplicate-charge. Only the charge dates show that
// these are two normal monthly renewals.
export const noDuplicate = {
  name: "no-duplicate",
  ticketId: SEED_IDS.noDuplicate.ticket,
  expected: {
    category: "billing",
    severity: "medium",
    recommendedAction: "explain_policy",
    requiresHumanApproval: false,
  },
  requiredTools: ["getPaymentHistory", "searchPolicies"],
} satisfies Scenario;
