-- AlterTable
ALTER TABLE "MediaAsset" ADD COLUMN "previewKey" TEXT;

-- Queue every video again, so the worker makes the preview (and the poster,
-- where it never had the tools to) for those uploaded before.
INSERT INTO "MediaProcessingJob" ("id", "mediaAssetId", "status", "attempts", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, asset."id", 'PENDING', 0, now(), now()
FROM "MediaAsset" asset
WHERE asset."kind" = 'VIDEO' AND asset."status" = 'READY' AND asset."archivedAt" IS NULL
ON CONFLICT ("mediaAssetId")
DO UPDATE SET "status" = 'PENDING', "attempts" = 0, "lastError" = NULL, "updatedAt" = now();
