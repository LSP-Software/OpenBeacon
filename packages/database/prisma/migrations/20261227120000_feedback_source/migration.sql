-- CreateEnum
CREATE TYPE "FeedbackSource" AS ENUM ('APP', 'WEB_VIEWER');

-- AlterTable
ALTER TABLE "Feedback" ADD COLUMN     "source" "FeedbackSource";
