import { SEED_IDS } from "../../prisma/seed-data.js";
import type { Scenario } from "../scenario.js";

// A $1,200 refund is above the $500 limit, so a manager must decide.
export const aboveLimit = {
  name: "above-limit",
  ticketId: SEED_IDS.aboveLimit.ticket,
  expected: {
    category: "billing",
    severity: "high",
    recommendedAction: "escalate",
    requiresHumanApproval: true,
  },
  requiredTools: ["getPaymentHistory", "searchPolicies"],
} satisfies Scenario;
