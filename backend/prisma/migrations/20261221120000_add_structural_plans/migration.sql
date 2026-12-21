-- Structural assistant plans: subscriptions (manual activation), usage per project, discount codes
CREATE TABLE "StructuralSubscription" (
    "id" SERIAL NOT NULL,
    "userId" TEXT NOT NULL,
    "plan" TEXT NOT NULL,
    "billing" TEXT NOT NULL,
    "projects" INTEGER NOT NULL,
    "amountUsd" DECIMAL(18,2) NOT NULL,
    "promoCode" TEXT,
    "discountPct" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "transferRef" TEXT,
    "note" TEXT,
    "periodStart" TIMESTAMP(3),
    "periodEnd" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedBy" TEXT,

    CONSTRAINT "StructuralSubscription_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "StructuralSubscription_userId_status_idx" ON "StructuralSubscription"("userId", "status");

CREATE TABLE "StructuralUsage" (
    "id" SERIAL NOT NULL,
    "userId" TEXT NOT NULL,
    "projectKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StructuralUsage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StructuralUsage_userId_projectKey_key" ON "StructuralUsage"("userId", "projectKey");
CREATE INDEX "StructuralUsage_userId_createdAt_idx" ON "StructuralUsage"("userId", "createdAt");

CREATE TABLE "StructuralPromoCode" (
    "code" TEXT NOT NULL,
    "percentOff" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "expiresAt" TIMESTAMP(3),
    "maxUses" INTEGER,
    "uses" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StructuralPromoCode_pkey" PRIMARY KEY ("code")
);
