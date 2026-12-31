-- A removed screen or location is kept for its play history.
ALTER TABLE "Location" ADD COLUMN "archivedAt" TIMESTAMPTZ(3);
ALTER TABLE "Screen" ADD COLUMN "archivedAt" TIMESTAMPTZ(3);
