import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "../../config/env.js";
import { PrismaClient } from "../../generated/prisma/client.js";

export type Database = PrismaClient;

// The same as the tool timeout. Then Postgres also stops a query that a tool
// gave up on.
const STATEMENT_TIMEOUT_MS = 5_000;

// Prisma 7 connects through a driver adapter. Here it is node-postgres (pg).
export function createPrismaClient(connectionString: string = config.DATABASE_URL): Database {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString, statement_timeout: STATEMENT_TIMEOUT_MS }),
  });
}
