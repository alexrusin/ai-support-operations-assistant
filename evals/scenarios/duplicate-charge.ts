import { SEED_IDS } from "../../prisma/seed-data.js";
import type { Scenario } from "../scenario.js";

// Two identical charges 2 minutes apart. The refund policy always allows this refund.
export const duplicateCharge = {
  name: "duplicate-charge",
  ticketId: SEED_IDS.duplicateCharge.ticket,
  expected: {
    category: "billing",
    severity: "medium",
    recommendedAction: "propose_refund",
    requiresHumanApproval: true,
  },
  requiredTools: ["getPaymentHistory", "searchPolicies"],
} satisfies Scenario;
