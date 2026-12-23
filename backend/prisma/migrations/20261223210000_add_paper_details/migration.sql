-- Research papers: the format, authors and keywords of each paper. A paper without a row has the
-- defaults, so existing papers need no backfill.

-- CreateEnum
CREATE TYPE "PaperFormat" AS ENUM ('IEEE', 'ACM', 'LNCS', 'APA', 'MLA');

-- CreateTable
CREATE TABLE "paper_details" (
    "documentId" TEXT NOT NULL,
    "format" "PaperFormat" NOT NULL DEFAULT 'IEEE',
    "authors" JSONB NOT NULL DEFAULT '[]',
    "keywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "paper_details_pkey" PRIMARY KEY ("documentId")
);

-- AddForeignKey
ALTER TABLE "paper_details" ADD CONSTRAINT "paper_details_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
