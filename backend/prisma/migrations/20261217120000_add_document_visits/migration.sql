-- Recent documents: when each user last opened each document (one row per user/document pair).

-- CreateTable
CREATE TABLE "document_visits" (
    "userId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "lastOpenedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_visits_pkey" PRIMARY KEY ("userId","documentId")
);

-- CreateIndex
CREATE INDEX "document_visits_userId_lastOpenedAt_idx" ON "document_visits"("userId", "lastOpenedAt" DESC);

-- CreateIndex
CREATE INDEX "document_visits_documentId_idx" ON "document_visits"("documentId");

-- AddForeignKey
ALTER TABLE "document_visits" ADD CONSTRAINT "document_visits_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_visits" ADD CONSTRAINT "document_visits_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
