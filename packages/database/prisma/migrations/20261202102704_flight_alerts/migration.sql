-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'FLIGHTS';

-- CreateTable
CREATE TABLE "FlightAlert" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "epochId" TEXT NOT NULL,
    "senderDeviceId" TEXT NOT NULL,
    "senderUserId" TEXT NOT NULL,
    "payload" BYTEA NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FlightAlert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FlightAlert_groupId_receivedAt_idx" ON "FlightAlert"("groupId", "receivedAt");

-- CreateIndex
CREATE INDEX "FlightAlert_receivedAt_idx" ON "FlightAlert"("receivedAt");

-- CreateIndex
CREATE INDEX "FlightAlert_senderDeviceId_idx" ON "FlightAlert"("senderDeviceId");

-- CreateIndex
CREATE INDEX "FlightAlert_senderUserId_idx" ON "FlightAlert"("senderUserId");

-- CreateIndex
CREATE INDEX "FlightAlert_epochId_idx" ON "FlightAlert"("epochId");

-- CreateIndex
CREATE UNIQUE INDEX "FlightAlert_groupId_messageId_key" ON "FlightAlert"("groupId", "messageId");

-- AddForeignKey
ALTER TABLE "FlightAlert" ADD CONSTRAINT "FlightAlert_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FlightAlert" ADD CONSTRAINT "FlightAlert_epochId_fkey" FOREIGN KEY ("epochId") REFERENCES "GroupEpoch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FlightAlert" ADD CONSTRAINT "FlightAlert_senderDeviceId_fkey" FOREIGN KEY ("senderDeviceId") REFERENCES "UserDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FlightAlert" ADD CONSTRAINT "FlightAlert_senderUserId_fkey" FOREIGN KEY ("senderUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
