import type { TestProject } from "vitest/node";
import { startTemporaryDatabase } from "../../prisma/temporary-database.js";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

// Starts a new Postgres container for this test run and gives the URL to the
// tests. The container stops after the run.
export default async function setup(project: TestProject) {
  const { databaseUrl, stop } = await startTemporaryDatabase();

  // src/config/env.ts needs DATABASE_URL when a test imports it.
  // This value wins over .env, because dotenv does not replace set variables.
  process.env.DATABASE_URL = databaseUrl;
  project.provide("databaseUrl", databaseUrl);

  return stop;
}
