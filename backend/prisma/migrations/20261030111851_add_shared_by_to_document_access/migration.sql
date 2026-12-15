-- AlterTable
ALTER TABLE "document_access" ADD COLUMN     "sharedById" TEXT;

-- CreateIndex
CREATE INDEX "document_access_sharedById_idx" ON "document_access"("sharedById");

-- AddForeignKey
ALTER TABLE "document_access" ADD CONSTRAINT "document_access_sharedById_fkey" FOREIGN KEY ("sharedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
