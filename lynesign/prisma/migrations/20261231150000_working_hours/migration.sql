-- Working hours of a week; null is "not set", and the screen runs all day.
ALTER TABLE "Location" ADD COLUMN "hours" JSONB;

-- A screen's own hours; null is "as its location".
ALTER TABLE "Screen" ADD COLUMN "hours" JSONB;
