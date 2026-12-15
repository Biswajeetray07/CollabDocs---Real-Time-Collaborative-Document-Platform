-- AlterEnum
ALTER TYPE "NotificationEventType" ADD VALUE 'WORKSPACE_INVITATION_RECEIVED';

-- CreateIndex
CREATE UNIQUE INDEX "workspace_invitations_workspace_invitee_pending_idx" ON "workspace_invitations"("workspaceId", "inviteeId") WHERE "status" = 'PENDING';
