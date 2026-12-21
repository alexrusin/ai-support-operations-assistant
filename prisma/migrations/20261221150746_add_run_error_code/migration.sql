-- CreateEnum
CREATE TYPE "run_error_code" AS ENUM ('timeout', 'model_error', 'output_invalid', 'unknown');

-- AlterTable
ALTER TABLE "runs" ADD COLUMN     "error_code" "run_error_code";

-- Older failed runs have only the message. Then error_code is null only on success.
UPDATE "runs" SET "error_code" = 'unknown' WHERE "error" IS NOT NULL;
