-- AlterEnum
ALTER TYPE "AccountNoticeType" ADD VALUE 'WEB_VIEWER_LINKED';

-- CreateTable
CREATE TABLE "ViewerLink" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "collectTokenHash" TEXT NOT NULL,
    "enc" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ViewerLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ViewerLink_deviceId_idx" ON "ViewerLink"("deviceId");

-- CreateIndex
CREATE INDEX "ViewerLink_expiresAt_idx" ON "ViewerLink"("expiresAt");

-- AddForeignKey
ALTER TABLE "ViewerLink" ADD CONSTRAINT "ViewerLink_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "UserDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
