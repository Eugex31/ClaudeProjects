-- AlterTable
-- A canvas airing records which canvas was on screen.
ALTER TABLE "PlaybackEvent" ADD COLUMN "canvasId" TEXT;

-- CreateIndex
CREATE INDEX "PlaybackEvent_organizationId_canvasId_airedAt_idx" ON "PlaybackEvent"("organizationId", "canvasId", "airedAt");

-- AddForeignKey
ALTER TABLE "PlaybackEvent" ADD CONSTRAINT "PlaybackEvent_canvasId_fkey" FOREIGN KEY ("canvasId") REFERENCES "Canvas"("id") ON DELETE SET NULL ON UPDATE CASCADE;
