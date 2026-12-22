CREATE INDEX "TrackingPoint_streamId_capturedHour_receivedHour_idx" ON "TrackingPoint"("streamId", "capturedHour", "receivedHour");

DROP INDEX "TrackingPoint_streamId_capturedHour_idx";
