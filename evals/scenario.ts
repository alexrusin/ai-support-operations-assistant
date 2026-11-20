import type { SEED_IDS } from "../prisma/seed-data.js";
import type { Expected } from "./score.js";

// Every ticket ID in SEED_IDS. A scenario with an unknown ID is a type error.
type SeedTicketId = {
  [K in keyof typeof SEED_IDS]: (typeof SEED_IDS)[K] extends { ticket: infer T } ? T : never;
}[keyof typeof SEED_IDS];

export interface Scenario {
  name: string;
  ticketId: SeedTicketId;
  expected: Expected;
}
