-- Research papers: the sources each paper can cite.

-- CreateTable
CREATE TABLE "paper_sources" (
    "documentId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "paper_sources_pkey" PRIMARY KEY ("documentId","id")
);

-- AddForeignKey
ALTER TABLE "paper_sources" ADD CONSTRAINT "paper_sources_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
