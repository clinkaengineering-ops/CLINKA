-- Structural assistant: the free allowance is shared by the accounts of one person (same mailbox) and of one device
ALTER TABLE "StructuralUsage" ADD COLUMN "free" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StructuralUsage" ADD COLUMN "emailKey" TEXT;
ALTER TABLE "StructuralUsage" ADD COLUMN "deviceId" TEXT;
CREATE INDEX "StructuralUsage_emailKey_idx" ON "StructuralUsage"("emailKey");
CREATE INDEX "StructuralUsage_deviceId_idx" ON "StructuralUsage"("deviceId");
ALTER TABLE "StructuralUsage" ADD COLUMN "ipKey" TEXT;
CREATE INDEX "StructuralUsage_ipKey_createdAt_idx" ON "StructuralUsage"("ipKey", "createdAt");
