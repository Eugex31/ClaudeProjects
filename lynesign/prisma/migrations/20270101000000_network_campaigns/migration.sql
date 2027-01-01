-- Network campaigns and their showings. LyneSign's own, across customers: they
-- belong to no organization, so they carry no row level security. "screenId" is
-- no foreign key: an advertiser's count outlives the screen.

-- CreateTable
CREATE TABLE "NetworkCampaign" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "advertiser" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "mediaKey" TEXT NOT NULL,
    "kind" "MediaKind" NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE NOT NULL,
    "allCustomers" BOOLEAN NOT NULL,
    "organizationIds" TEXT[],
    "states" TEXT[],
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NetworkCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NetworkPlay" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "screenId" TEXT NOT NULL,
    "customer" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "screen" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "airedAt" TIMESTAMPTZ(3) NOT NULL,
    "durationSeconds" INTEGER NOT NULL,

    CONSTRAINT "NetworkPlay_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "NetworkCampaign_mediaId_key" ON "NetworkCampaign"("mediaId");

-- CreateIndex
CREATE INDEX "NetworkPlay_day_campaignId_idx" ON "NetworkPlay"("day", "campaignId");

-- CreateIndex
CREATE INDEX "NetworkPlay_campaignId_idx" ON "NetworkPlay"("campaignId");

-- CreateIndex
CREATE INDEX "NetworkPlay_airedAt_idx" ON "NetworkPlay"("airedAt");

-- AddForeignKey
ALTER TABLE "NetworkPlay" ADD CONSTRAINT "NetworkPlay_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "NetworkCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
