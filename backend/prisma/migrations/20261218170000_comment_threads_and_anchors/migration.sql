-- Line and selection comments, replies and resolving. Every new column is optional, so the
-- existing comments carry on unchanged as general (whole-document) comments.

-- AlterTable
ALTER TABLE "comments" ADD COLUMN "anchor" JSONB,
ADD COLUMN "quote" TEXT,
ADD COLUMN "parentId" TEXT,
ADD COLUMN "resolvedAt" TIMESTAMP(3),
ADD COLUMN "resolvedById" TEXT,
ADD COLUMN "editedAt" TIMESTAMP(3);

-- Comments edited before this change: updatedAt was only ever moved by an edit. (On creation
-- the two timestamps are set separately and can differ by a few milliseconds.)
UPDATE "comments" SET "editedAt" = "updatedAt" WHERE "updatedAt" > "createdAt" + INTERVAL '1 second';

-- CreateIndex
CREATE INDEX "comments_parentId_createdAt_idx" ON "comments"("parentId", "createdAt");

-- CreateIndex
CREATE INDEX "comments_resolvedById_idx" ON "comments"("resolvedById");

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
