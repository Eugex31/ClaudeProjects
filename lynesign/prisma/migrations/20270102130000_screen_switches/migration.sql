-- Each screen switches trivia and network campaigns apart from the weather.
ALTER TABLE "Screen" ADD COLUMN     "triviaEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Screen" ADD COLUMN     "networkEnabled" BOOLEAN NOT NULL DEFAULT true;
-- Until now the one switch stopped trivia too, so a screen switched off stays off.
UPDATE "Screen" SET "triviaEnabled" = "breaksEnabled";
