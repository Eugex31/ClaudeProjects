-- The weather forecast of the breaks can be stopped for every screen.
ALTER TABLE "BreakSettings" ADD COLUMN     "weather" BOOLEAN NOT NULL DEFAULT true;
