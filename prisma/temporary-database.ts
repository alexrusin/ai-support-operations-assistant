// A temporary Postgres for the tests and the evals. Docker must run.
import { execSync } from "node:child_process";
import { PostgreSqlContainer } from "@testcontainers/postgresql";

// Same image as docker-compose.yml, so tests run on the same Postgres version.
const POSTGRES_IMAGE = "postgres:18.7-alpine";

// Starts a new container and applies the migrations. It has no rows yet.
// The caller must call stop().
export async function startTemporaryDatabase() {
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  const databaseUrl = container.getConnectionUri();
  const stop = async () => {
    await container.stop();
  };

  try {
    execSync("npx prisma migrate deploy", {
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: "pipe",
    });
  } catch (error) {
    await stop();
    throw error;
  }

  return { databaseUrl, stop };
}
