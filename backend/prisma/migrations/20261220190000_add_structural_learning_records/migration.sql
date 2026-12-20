-- Structural assistant: anonymous learning records (numbers only)
CREATE TABLE "StructuralLearningRecord" (
    "id" SERIAL NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "profile" TEXT NOT NULL,
    "buildingType" TEXT NOT NULL,
    "data" JSONB NOT NULL,

    CONSTRAINT "StructuralLearningRecord_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "StructuralLearningRecord_createdAt_idx" ON "StructuralLearningRecord"("createdAt");