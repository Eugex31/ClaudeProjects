-- Whether the player last said it sleeps, outside the working hours.
ALTER TABLE "Screen" ADD COLUMN "asleep" BOOLEAN NOT NULL DEFAULT false;
