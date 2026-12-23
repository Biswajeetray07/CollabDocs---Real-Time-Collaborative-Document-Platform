-- Blog publishing: the public address and publish request of each post, and the public copy of
-- published posts. Nothing is published by this migration.

-- AlterEnum
ALTER TYPE "NotificationEventType" ADD VALUE 'BLOG_PUBLISH_REQUESTED';
ALTER TYPE "NotificationEventType" ADD VALUE 'BLOG_PUBLISHED';

-- AlterTable
ALTER TABLE "blog_details" ADD COLUMN "slug" TEXT,
ADD COLUMN "publishRequestedAt" TIMESTAMP(3),
ADD COLUMN "publishRequestedById" TEXT;

-- CreateTable
CREATE TABLE "published_posts" (
    "documentId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "tags" TEXT[],
    "content" JSONB NOT NULL,
    "author" TEXT,
    "contentRevision" INTEGER NOT NULL,
    "publishedById" TEXT,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "published_posts_pkey" PRIMARY KEY ("documentId")
);

-- CreateIndex
CREATE UNIQUE INDEX "blog_details_slug_key" ON "blog_details"("slug");

-- CreateIndex
CREATE INDEX "blog_details_publishRequestedById_idx" ON "blog_details"("publishRequestedById");

-- CreateIndex
CREATE INDEX "published_posts_publishedById_idx" ON "published_posts"("publishedById");

-- AddForeignKey
ALTER TABLE "blog_details" ADD CONSTRAINT "blog_details_publishRequestedById_fkey" FOREIGN KEY ("publishRequestedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "published_posts" ADD CONSTRAINT "published_posts_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "published_posts" ADD CONSTRAINT "published_posts_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
