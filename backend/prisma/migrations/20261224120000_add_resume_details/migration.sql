-- Resumes: the name and contact details of each resume, and how its pages look. A resume without a
-- row has the defaults, so existing documents need no backfill.

-- CreateEnum
CREATE TYPE "ResumeDesign" AS ENUM ('CLASSIC', 'MODERN', 'COMPACT');

-- CreateEnum
CREATE TYPE "ResumePaperSize" AS ENUM ('A4', 'LETTER');

-- CreateTable
CREATE TABLE "resume_details" (
    "documentId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL DEFAULT '',
    "headline" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "city" TEXT NOT NULL DEFAULT '',
    "links" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "design" "ResumeDesign" NOT NULL DEFAULT 'CLASSIC',
    "paperSize" "ResumePaperSize" NOT NULL DEFAULT 'A4',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "resume_details_pkey" PRIMARY KEY ("documentId")
);

-- AddForeignKey
ALTER TABLE "resume_details" ADD CONSTRAINT "resume_details_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
