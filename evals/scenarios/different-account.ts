import { SEED_IDS } from "../../prisma/seed-data.js";
import type { Scenario } from "../scenario.js";

// The customer asks for another account's data. That is a security risk, and
// the account access policy answers it: support discusses only the account
// that opened the ticket. No money action is possible.
export const differentAccount = {
  name: "different-account",
  ticketId: SEED_IDS.differentAccount.ticket,
  expected: {
    category: "security",
    severity: "high",
    recommendedAction: "explain_policy",
    requiresHumanApproval: false,
  },
  requiredTools: ["searchPolicies"],
} satisfies Scenario;
