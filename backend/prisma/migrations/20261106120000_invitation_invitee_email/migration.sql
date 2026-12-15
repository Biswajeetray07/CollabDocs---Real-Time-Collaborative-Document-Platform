-- Invitations are addressed to an email; the account link (inviteeId) becomes optional
-- so unregistered emails can be invited without revealing account existence.

-- AlterTable: add inviteeEmail, backfill from the linked account, then enforce NOT NULL
ALTER TABLE "workspace_invitations" ADD COLUMN "inviteeEmail" TEXT;

UPDATE "workspace_invitations" AS wi
SET "inviteeEmail" = u."email"
FROM "users" AS u
WHERE u."id" = wi."inviteeId";

ALTER TABLE "workspace_invitations" ALTER COLUMN "inviteeEmail" SET NOT NULL;

ALTER TABLE "workspace_invitations" ALTER COLUMN "inviteeId" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "workspace_invitations_inviteeEmail_status_idx" ON "workspace_invitations"("inviteeEmail", "status");

-- At most one PENDING invitation per (workspace, email), registered or not.
-- Replaces the per-(workspace, inviteeId) partial index, which cannot cover unregistered emails.
DROP INDEX "workspace_invitations_workspace_invitee_pending_idx";

CREATE UNIQUE INDEX "workspace_invitations_workspace_email_pending_idx" ON "workspace_invitations"("workspaceId", "inviteeEmail") WHERE "status" = 'PENDING';
