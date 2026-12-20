import type { Database } from "../../infrastructure/database/client.js";

// Leaves out the email. Tool results go to the model provider, and no task needs it.
// Throws when the row is missing: every ticket has a customer, so that is a bug.
export async function getCustomer(db: Database, customerId: string) {
  const customer = await db.customer.findUniqueOrThrow({
    where: { id: customerId },
    select: { id: true, name: true, plan: true, createdAt: true },
  });

  return { ...customer, createdAt: customer.createdAt.toISOString() };
}
