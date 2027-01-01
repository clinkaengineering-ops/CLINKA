-- Structural assistant: the copy of a project an engineer chose to keep on the account (a new table; nothing else changes)
CREATE TABLE "StructuralProject" (
    "id" SERIAL NOT NULL,
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sheet" TEXT NOT NULL DEFAULT '',
    "project" TEXT NOT NULL DEFAULT '',
    "savedAt" TIMESTAMP(3) NOT NULL,
    "drawing" BYTEA,
    "drawingMark" TEXT,
    "state" BYTEA,
    "bytes" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StructuralProject_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StructuralProject_userId_key_key" ON "StructuralProject"("userId", "key");
ALTER TABLE "StructuralProject" ADD CONSTRAINT "StructuralProject_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
