-- Blog posts: the summary and tags of each post. A post without a row has neither, so existing
-- posts need no backfill.

-- CreateTable
CREATE TABLE "blog_details" (
    "documentId" TEXT NOT NULL,
    "summary" TEXT NOT NULL DEFAULT '',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "blog_details_pkey" PRIMARY KEY ("documentId")
);

-- AddForeignKey
ALTER TABLE "blog_details" ADD CONSTRAINT "blog_details_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
