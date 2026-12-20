import type { Database } from "../../infrastructure/database/client.js";

const MAX_TRANSACTIONS = 20;

// Facts only, newest first. It does not mark possible duplicates, because that
// is a business rule.
export async function getPaymentHistory(db: Database, customerId: string) {
  const rows = await db.transaction.findMany({
    where: { customerId },
    select: {
      id: true,
      type: true,
      status: true,
      amountCents: true,
      currency: true,
      description: true,
      refundedTransactionId: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    // One extra row shows if there are more.
    take: MAX_TRANSACTIONS + 1,
  });

  return {
    transactions: rows
      .slice(0, MAX_TRANSACTIONS)
      .map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
    hasMore: rows.length > MAX_TRANSACTIONS,
  };
}
