-- Resumes: what someone changed about their design (colour, font, text size, spacing, margins).
-- Existing resumes changed nothing, so they keep looking as they do.

-- AlterTable
ALTER TABLE "resume_details" ADD COLUMN "style" JSONB NOT NULL DEFAULT '{}';
