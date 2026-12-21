import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createPrismaClient, type Database } from "../../src/infrastructure/database/client.js";

describe("statement timeout", () => {
  let db: Database;

  beforeAll(() => {
    db = createPrismaClient(inject("databaseUrl"));
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  // The tool timeout stops only the wait in Node. Postgres must stop the
  // query too.
  it("stops a query that runs longer than 5 seconds", { timeout: 10_000 }, async () => {
    await expect(db.$queryRaw`SELECT 1 FROM pg_sleep(6)`).rejects.toThrow(/statement timeout/);
  });
});
