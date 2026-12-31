-- CreateTable
CREATE TABLE "DeviceOutage" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "screenId" TEXT NOT NULL,
    "customer" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "screen" TEXT NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "endedAt" TIMESTAMPTZ(3),
    "backSentAt" TIMESTAMPTZ(3),

    CONSTRAINT "DeviceOutage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DeviceOutage_deviceId_idx" ON "DeviceOutage"("deviceId");

-- CreateIndex
CREATE INDEX "DeviceOutage_endedAt_idx" ON "DeviceOutage"("endedAt");

-- CreateIndex
CREATE INDEX "DeviceOutage_backSentAt_idx" ON "DeviceOutage"("backSentAt");

-- AddForeignKey
ALTER TABLE "DeviceOutage" ADD CONSTRAINT "DeviceOutage_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;
