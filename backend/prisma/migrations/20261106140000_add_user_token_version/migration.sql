-- AlterTable: version counter for access-token revocation (SEC-04).
-- Existing users start at 0, so already-issued access tokens (no `tv` claim = version 0) stay valid.
ALTER TABLE "users" ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 0;
