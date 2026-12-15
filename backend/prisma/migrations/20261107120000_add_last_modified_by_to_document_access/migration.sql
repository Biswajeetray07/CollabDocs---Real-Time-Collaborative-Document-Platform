-- AlterTable: actor who most recently changed an override's role.
-- Nullable with no backfill: existing overrides have no recorded modifier, so they stay NULL.
ALTER TABLE "document_access" ADD COLUMN     "lastModifiedById" TEXT;

-- CreateIndex
CREATE INDEX "document_access_lastModifiedById_idx" ON "document_access"("lastModifiedById");

-- AddForeignKey
ALTER TABLE "document_access" ADD CONSTRAINT "document_access_lastModifiedById_fkey" FOREIGN KEY ("lastModifiedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
