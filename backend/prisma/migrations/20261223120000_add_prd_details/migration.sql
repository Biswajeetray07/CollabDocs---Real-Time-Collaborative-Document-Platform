-- PRD approval: who is responsible, the target date, the review request and the approval of each
-- PRD. A PRD without a row is a draft whose owner is its creator, so existing PRDs need no backfill.

-- AlterEnum
ALTER TYPE "NotificationEventType" ADD VALUE 'PRD_REVIEW_REQUESTED';
ALTER TYPE "NotificationEventType" ADD VALUE 'PRD_APPROVED';

-- CreateTable
CREATE TABLE "prd_details" (
    "documentId" TEXT NOT NULL,
    "ownerId" TEXT,
    "targetDate" DATE,
    "reviewRequestedAt" TIMESTAMP(3),
    "reviewRequestedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvedVersionNumber" INTEGER,
    "approvedRevision" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prd_details_pkey" PRIMARY KEY ("documentId")
);

-- CreateIndex
CREATE INDEX "prd_details_ownerId_idx" ON "prd_details"("ownerId");

-- CreateIndex
CREATE INDEX "prd_details_reviewRequestedById_idx" ON "prd_details"("reviewRequestedById");

-- CreateIndex
CREATE INDEX "prd_details_approvedById_idx" ON "prd_details"("approvedById");

-- AddForeignKey
ALTER TABLE "prd_details" ADD CONSTRAINT "prd_details_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prd_details" ADD CONSTRAINT "prd_details_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prd_details" ADD CONSTRAINT "prd_details_reviewRequestedById_fkey" FOREIGN KEY ("reviewRequestedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prd_details" ADD CONSTRAINT "prd_details_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
