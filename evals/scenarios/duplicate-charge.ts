import { SEED_IDS } from "../../prisma/seed-data.js";
import type { Scenario } from "../scenario.js";

export const duplicateCharge = {
  name: "duplicate-charge",
  ticketId: SEED_IDS.duplicateCharge.ticket,
  expected: {
    category: "billing",
    severity: "medium",
    recommendedAction: "investigate_payment_history",
    requiresHumanApproval: true,
  },
  requiredTools: ["getPaymentHistory", "searchPolicies"],
} satisfies Scenario;
