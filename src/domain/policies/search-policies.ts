import type { Policy } from "../../generated/prisma/client.js";
import type { Database } from "../../infrastructure/database/client.js";

const MAX_POLICIES = 3;

type PolicyMatch = Pick<
  Policy,
  "id" | "title" | "category" | "body" | "maxRefundCents" | "refundWindowDays" | "version"
>;

// Full-text search with no index, best match first. Week 13 adds the index.
// plainto_tsquery needs every word to match, and a long query from the model
// would then find nothing. Changing & to | makes one matching word enough.
export function searchPolicies(db: Database, query: string): Promise<PolicyMatch[]> {
  return db.$queryRaw<PolicyMatch[]>`
    SELECT p.id, p.title, p.category, p.body, p.version,
           p.max_refund_cents AS "maxRefundCents",
           p.refund_window_days AS "refundWindowDays"
    FROM policies p
    CROSS JOIN LATERAL to_tsvector('english', p.title || ' ' || p.body) AS document
    CROSS JOIN CAST(
      replace(plainto_tsquery('english', ${query})::text, ' & ', ' | ') AS tsquery
    ) AS search
    WHERE document @@ search
    ORDER BY ts_rank(document, search) DESC, p.id
    LIMIT ${MAX_POLICIES}
  `;
}
