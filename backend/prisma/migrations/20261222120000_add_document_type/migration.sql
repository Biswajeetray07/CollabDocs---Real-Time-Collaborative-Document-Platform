-- Document types: each type opens in its own screen. Existing documents become DOCUMENT.
CREATE TYPE "DocumentType" AS ENUM ('DOCUMENT', 'ROADMAP', 'PRD', 'RESEARCH_PAPER', 'RESUME', 'BLOG_POST');

ALTER TABLE "documents"
  ADD COLUMN "type" "DocumentType" NOT NULL DEFAULT 'DOCUMENT';
