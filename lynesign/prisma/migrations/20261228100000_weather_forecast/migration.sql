-- One weather forecast per place, shared by every screen there. It belongs to no
-- organization, so it carries no row level security.

-- CreateTable
CREATE TABLE "WeatherForecast" (
    "key" TEXT NOT NULL,
    "timeZone" TEXT,
    "data" JSONB,
    "fetchedAt" TIMESTAMPTZ(3),
    "attemptedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "WeatherForecast_pkey" PRIMARY KEY ("key")
);
