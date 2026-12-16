-- Minimal version history: version kind (MANUAL / AUTO / RESTORE) and an optional name.
-- Existing versions were all created by users or by restores; they become MANUAL.
CREATE TYPE "DocumentVersionKind" AS ENUM ('MANUAL', 'AUTO', 'RESTORE');

ALTER TABLE "document_versions"
  ADD COLUMN "kind" "DocumentVersionKind" NOT NULL DEFAULT 'MANUAL',
  ADD COLUMN "name" TEXT;
