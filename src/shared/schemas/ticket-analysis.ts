import { z } from "zod";

// The one schema for the model output and the HTTP response. Code reads the
// enum fields, so it can compare them with exact match.
export const ticketAnalysisSchema = z.object({
  category: z.enum(["billing", "account", "security", "technical", "other"]),
  severity: z.enum(["low", "medium", "high"]),
  summary: z.string(),
  // The next step after the investigation. No code acts on it yet.
  recommendedAction: z.enum([
    "investigate_payment_history",
    "propose_refund",
    "explain_policy",
    "escalate",
    "no_action",
  ]),
  // True when a refund or a credit is still possible after the investigation.
  // The model sets it.
  // Code starts to enforce approval in week 8.
  requiresHumanApproval: z.boolean(),
});

export type TicketAnalysis = z.infer<typeof ticketAnalysisSchema>;
