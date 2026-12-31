-- CreateTable
CREATE TABLE "DeletedDrive" (
    "userId" TEXT NOT NULL,
    "driveId" TEXT NOT NULL,
    "deletedHour" INTEGER NOT NULL,

    CONSTRAINT "DeletedDrive_pkey" PRIMARY KEY ("userId","driveId")
);

-- CreateIndex
CREATE INDEX "DeletedDrive_deletedHour_idx" ON "DeletedDrive"("deletedHour");

-- AddForeignKey
ALTER TABLE "DeletedDrive" ADD CONSTRAINT "DeletedDrive_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
