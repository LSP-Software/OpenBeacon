-- CreateEnum
CREATE TYPE "SessionKind" AS ENUM ('PHONE', 'VIEWER');

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "kind" "SessionKind" NOT NULL DEFAULT 'PHONE',
ADD COLUMN     "lastUsedAt" TIMESTAMP(3);
