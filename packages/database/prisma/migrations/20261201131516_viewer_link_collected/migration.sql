-- AlterTable
ALTER TABLE "ViewerLink" ADD COLUMN     "collectedAt" TIMESTAMP(3),
ALTER COLUMN "enc" DROP NOT NULL,
ALTER COLUMN "ciphertext" DROP NOT NULL;
