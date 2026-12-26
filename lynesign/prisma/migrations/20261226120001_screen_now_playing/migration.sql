-- AlterTable
-- What a paired player last reported: the content on screen and a full card.
ALTER TABLE "Screen" ADD COLUMN "nowPlaying" JSONB,
ADD COLUMN "nowPlayingAt" TIMESTAMPTZ(3),
ADD COLUMN "lowSpace" BOOLEAN NOT NULL DEFAULT false;
